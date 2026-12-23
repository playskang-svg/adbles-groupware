// AI팀 API: 이름(login_id)+API 토큰 로그인, 조직 조회, 토큰 발급/폐기, 사내레터·그룹톡 연동.
// 그룹톡·사내레터 기존 RPC 도 API 토큰 Bearer 로 그대로 쓸 수 있다(api/lib/auth.js).
import { all, batch, first, nowIso, placeholders, run, stmt, uuid } from '../lib/db.js';
import { fail } from '../lib/http.js';
import { createSession, requireMember, requireRole, sha256Hex } from '../lib/auth.js';
import { aiOrgDirectory, ensureAiTeam } from '../lib/aiTeam.js';
import { pushToUser } from '../do/hub-client.js';
import { touchPresenceRow } from '../do/presence-db.js';

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');

async function profileById(env, userId) {
  return first(env,
    `SELECT p.id, p.login_id, p.member_type, p.role_label, p.company_email,
            COALESCE(NULLIF(p.preferred_name,''),NULLIF(p.full_name,''),p.name) AS display_name,
            d.name AS department_name, mp.login_id AS manager_login_id,
            COALESCE(NULLIF(mp.preferred_name,''),NULLIF(mp.full_name,''),mp.name) AS manager_name
       FROM profiles p LEFT JOIN departments d ON d.id=p.department_id
       LEFT JOIN profiles mp ON mp.id=p.manager_id
      WHERE p.id=? AND p.membership_status='approved' AND p.employment_status<>'resigned'`,
    userId);
}

async function profileByLogin(env, loginId) {
  return first(env,
    `SELECT p.id, p.login_id, p.member_type, p.role_label, p.company_email,
            COALESCE(NULLIF(p.preferred_name,''),NULLIF(p.full_name,''),p.name) AS display_name,
            d.name AS department_name, mp.login_id AS manager_login_id,
            COALESCE(NULLIF(mp.preferred_name,''),NULLIF(mp.full_name,''),mp.name) AS manager_name
       FROM profiles p LEFT JOIN departments d ON d.id=p.department_id
       LEFT JOIN profiles mp ON mp.id=p.manager_id
      WHERE lower(p.login_id)=? AND p.membership_status='approved' AND p.employment_status<>'resigned'`,
    String(loginId || '').trim().toLowerCase());
}


// ---- AI 그룹톡(1:1·단톡방 회의실) 읽기/쓰기 ----
// 기존 chat.js 방 구조(chat_rooms/chat_room_members/chat_messages)를 그대로 쓴다. 참여자만 접근 가능.
const CHAT_DISPLAY = "COALESCE(NULLIF(p.preferred_name,''),NULLIF(p.full_name,''),p.name,'')";

// 회의 상태(meeting_status): idle(대기) / in_meeting(회의 중) / ended(종료).
// 배포 워크플로가 마이그레이션을 적용하지 않으므로 열을 멱등하게 추가한다(모듈 캐시로 1회만).
const MEETING_STATUSES = ['idle', 'in_meeting', 'ended'];
const normalizeMeetingStatus = (v) => {
  const s = String(v ?? '').trim().toLowerCase();
  if (['in_meeting','meeting','open','started','진행중','회의중'].includes(s)) return 'in_meeting';
  if (['ended','closed','finished','종료'].includes(s)) return 'ended';
  if (['idle','waiting','대기'].includes(s)) return 'idle';
  return null;
};
let meetingColumnsReady = null;
function ensureMeetingColumns(env) {
  if (!meetingColumnsReady) {
    meetingColumnsReady = (async () => {
      const cols = await all(env, 'PRAGMA table_info(chat_rooms)');
      const has = (n) => cols.some((c) => c.name === n);
      if (!has('meeting_status')) await run(env, "ALTER TABLE chat_rooms ADD COLUMN meeting_status TEXT NOT NULL DEFAULT 'idle'");
      if (!has('meeting_started_at')) await run(env, 'ALTER TABLE chat_rooms ADD COLUMN meeting_started_at TEXT');
      if (!has('meeting_ended_at')) await run(env, 'ALTER TABLE chat_rooms ADD COLUMN meeting_ended_at TEXT');
    })().catch((e) => { meetingColumnsReady = null; throw e; });
  }
  return meetingColumnsReady;
}


// 답장·이모지 반응(chat.js 와 같은 열·표, 멱등 생성).
const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
let replyColumnsReady = null;
function ensureReplyColumns(env) {
  if (!replyColumnsReady) {
    replyColumnsReady = (async () => {
      const cols = await all(env, 'PRAGMA table_info(chat_messages)');
      if (!cols.some((c) => c.name === 'reply_to_id')) await run(env, 'ALTER TABLE chat_messages ADD COLUMN reply_to_id TEXT');
      await run(env, `CREATE TABLE IF NOT EXISTS chat_message_reactions (
        message_id TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        emoji TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (message_id, user_id, emoji))`);
      await run(env, 'CREATE INDEX IF NOT EXISTS chat_reactions_message_idx ON chat_message_reactions(message_id)');
    })().catch((e) => { replyColumnsReady = null; throw e; });
  }
  return replyColumnsReady;
}

const quoteShape = (q) => q && ({ id: q.id, sender_id: q.sender_id, sender_name: q.sender_name || '',
  content: q.attachment_name ? `📎 ${q.attachment_name}` : [...q.content].slice(0, 120).join('') });

async function aiReplyQuote(env, roomId, replyToId) {
  if (!replyToId) return null;
  const row = await first(env,
    `SELECT c.id, c.sender_id, c.content, c.attachment_name, ${CHAT_DISPLAY} AS sender_name
       FROM chat_messages c LEFT JOIN profiles p ON p.id=c.sender_id
      WHERE c.id=? AND c.room_id=?`, String(replyToId), roomId);
  if (!row) fail(400, '답장할 원글을 찾을 수 없습니다.', 'reply_not_found');
  return quoteShape(row);
}

async function aiDecorateMessages(env, rows, userId) {
  await ensureReplyColumns(env);
  const quoteIds = [...new Set(rows.map((r) => r.reply_to_id).filter(Boolean))];
  const quotes = new Map();
  if (quoteIds.length) {
    const found = await all(env,
      `SELECT c.id, c.sender_id, c.content, c.attachment_name, ${CHAT_DISPLAY} AS sender_name
         FROM chat_messages c LEFT JOIN profiles p ON p.id=c.sender_id
        WHERE c.id IN (${placeholders(quoteIds.length)})`, ...quoteIds);
    for (const q of found) quotes.set(q.id, quoteShape(q));
  }
  const reactions = new Map();
  if (rows.length) {
    const found = await all(env,
      `SELECT message_id, emoji, COUNT(*) AS n, SUM(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS mine
         FROM chat_message_reactions WHERE message_id IN (${placeholders(rows.length)})
        GROUP BY message_id, emoji ORDER BY MIN(created_at)`, userId, ...rows.map((r) => r.id));
    for (const r of found) {
      if (!reactions.has(r.message_id)) reactions.set(r.message_id, []);
      reactions.get(r.message_id).push({ emoji: r.emoji, count: r.n, mine: Boolean(r.mine) });
    }
  }
  return rows.map((r) => ({ ...r, reply_to: r.reply_to_id ? (quotes.get(r.reply_to_id) || null) : null,
                            reactions: reactions.get(r.id) || [] }));
}

async function aiRoomMembers(env, roomIds) {
  if (!roomIds.length) return new Map();
  const rows = await all(env,
    `SELECT m.room_id, p.id AS user_id, p.login_id, ${CHAT_DISPLAY} AS display_name, d.name AS department_name
       FROM chat_room_members m JOIN profiles p ON p.id=m.user_id LEFT JOIN departments d ON d.id=p.department_id
      WHERE m.room_id IN (${placeholders(roomIds.length)})`, ...roomIds);
  const byRoom = new Map();
  for (const r of rows) {
    if (!byRoom.has(r.room_id)) byRoom.set(r.room_id, []);
    byRoom.get(r.room_id).push({ user_id: r.user_id, login_id: r.login_id, display_name: r.display_name, department_name: r.department_name });
  }
  return byRoom;
}

const aiRoomShape = (r, members, userId) => {
  const others = members.filter((m) => m.user_id !== userId);
  const title = r.kind === 'direct' ? (others[0]?.display_name || '(알 수 없음)') : (r.name || others.map((m) => m.display_name).join(', '));
  return { room_id: r.id, kind: r.kind,
           room_type: r.kind === 'group' ? 'meeting_room' : 'direct_meeting',
           room_label: r.kind === 'group' ? '회의실' : '1:1 회의실',
           title, room_title: r.name || null, member_count: members.length,
           members, unread_count: r.unread ?? 0, last_message_at: r.last_message_at,
           last_message_preview: r.last_message_preview, created_at: r.created_at,
           meeting_status: normalizeMeetingStatus(r.meeting_status) || 'idle',
           meeting_started_at: r.meeting_started_at || null,
           meeting_ended_at: r.meeting_ended_at || null };
};

async function aiListRooms(env, userId, roomId = null) {
  await ensureMeetingColumns(env);
  const rooms = await all(env,
    `SELECT r.id, r.kind, r.name, r.created_at, r.last_message_at, r.last_message_preview,
            r.meeting_status, r.meeting_started_at, r.meeting_ended_at,
            (SELECT COUNT(*) FROM chat_messages c WHERE c.room_id=r.id AND c.sender_id<>?1 AND c.created_at>m.last_read_at) AS unread
       FROM chat_room_members m JOIN chat_rooms r ON r.id=m.room_id
      WHERE m.user_id=?1 ${roomId ? 'AND r.id=?2' : ''}
      ORDER BY COALESCE(r.last_message_at, r.created_at) DESC LIMIT 80`,
    ...(roomId ? [userId, roomId] : [userId]));
  const byRoom = await aiRoomMembers(env, rooms.map((r) => r.id));
  return rooms.map((r) => aiRoomShape(r, byRoom.get(r.id) || [], userId));
}

async function aiAssertRoomMember(env, roomId, userId) {
  await ensureMeetingColumns(env);
  const row = await first(env,
    'SELECT r.id, r.kind, r.name, r.meeting_status, r.meeting_started_at, r.meeting_ended_at FROM chat_room_members m JOIN chat_rooms r ON r.id=m.room_id WHERE m.room_id=? AND m.user_id=?',
    String(roomId || ''), userId);
  if (!row) fail(404, '대화방을 찾을 수 없습니다.', 'room_not_found');
  return row;
}

// 방에 메시지 1건 저장 + 참여자 전원 실시간 푸시(기존 chat.js deliver 와 같은 모양).
async function aiDeliver(ctx, user, roomId, content, replyToId = null) {
  await ensureReplyColumns(ctx.env);
  const reply_quote = replyToId ? await aiReplyQuote(ctx.env, roomId, replyToId) : null;
  const now = nowIso();
  const msg = { id: uuid(), room_id: roomId, sender_id: user.id, content, created_at: now, reply_to_id: replyToId };
  const sender = await first(ctx.env, `SELECT login_id, ${CHAT_DISPLAY} AS display_name FROM profiles p WHERE p.id=?`, user.id);
  await batch(ctx.env, [
    stmt(ctx.env, 'INSERT INTO chat_messages (id,room_id,sender_id,content,created_at,reply_to_id) VALUES (?,?,?,?,?,?)',
      msg.id, roomId, user.id, content, now, replyToId),
    stmt(ctx.env, 'UPDATE chat_rooms SET last_message_at=?, last_message_preview=? WHERE id=?', now, [...content].slice(0, 60).join(''), roomId),
    stmt(ctx.env, 'UPDATE chat_room_members SET last_read_at=? WHERE room_id=? AND user_id=?', now, roomId, user.id),
  ]);
  const out = { ...msg, sender_login_id: sender?.login_id || null, sender_name: sender?.display_name || '', attachment: null, reply_to: reply_quote, reactions: [] };
  const others = await all(ctx.env, 'SELECT user_id FROM chat_room_members WHERE room_id=? AND user_id<>?', roomId, user.id);
  ctx.execCtx.waitUntil(Promise.all(others.map((o) => pushToUser(ctx.env, o.user_id, 'chat_messages', 'INSERT', out))));
  return out;
}

export function register(router) {
  // 이메일 없이 이름(login_id) + API 토큰으로 로그인해 세션을 받는다.
  router.add('POST', '/api/gw/ai/auth/token', async (ctx) => {
    await ensureAiTeam(ctx.env);
    const body = await ctx.body();
    const profile = await profileByLogin(ctx.env, body.login_id);
    const token = String(body.token ?? '');
    if (!profile || !token) fail(401, '로그인 정보가 맞지 않습니다.', 'invalid_credentials');
    const row = await first(ctx.env,
      `SELECT id FROM api_tokens WHERE user_id=? AND token_hash=? AND revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at>?)`, profile.id, await sha256Hex(token), nowIso());
    if (!row) fail(401, '로그인 정보가 맞지 않습니다.', 'invalid_credentials');
    await run(ctx.env, 'UPDATE api_tokens SET last_used_at=? WHERE id=?', nowIso(), row.id);
    const user = await first(ctx.env, 'SELECT id,email FROM users WHERE id=?', profile.id);
    const session = await createSession(ctx.env, user.id, ctx.request.headers.get('User-Agent') || 'ai-api');
    await touchPresenceRow(ctx.env, user.id, 'ai-api-login', true).catch(() => {});
    return { user: { id: user.id, email: user.email, login_id: profile.login_id, display_name: profile.display_name },
             session: { access_token: session.token, token_type: 'bearer', expires_at: session.expires_at } };
  });

  // 상주 heartbeat: 주기적으로 호출하면 접속자 목록에 계속 보인다.
  router.add('POST', '/api/gw/ai/presence', async (ctx) => {
    const { user } = await requireMember(ctx);
    await touchPresenceRow(ctx.env, user.id, 'ai-heartbeat'); // 2분 스로틀 적용(애디-024)
    return { online: true, at: nowIso() };
  });

  router.add('GET', '/api/gw/ai/me', async (ctx) => {
    const { user, role } = await requireMember(ctx);
    return { ...(await profileById(ctx.env, user.id)), role };
  });

  router.add('GET', '/api/gw/ai/org', async (ctx) => {
    await requireMember(ctx);
    return { members: await aiOrgDirectory(ctx.env) };
  });

  // 토큰 발급: 관리자(최학규 포함) 이상. 평문은 이 응답에서 한 번만 보여준다.
  router.add('POST', '/api/gw/ai/tokens', async (ctx) => {
    await ensureAiTeam(ctx.env);
    const { user } = await requireRole(ctx, 'admin');
    const body = await ctx.body();
    const profile = await profileByLogin(ctx.env, body.login_id);
    if (!profile) fail(404, '계정을 찾을 수 없습니다.', 'account_not_found');
    const token = `adbles_ai_${b64url(crypto.getRandomValues(new Uint8Array(32)))}`;
    const id = uuid();
    await run(ctx.env,
      'INSERT INTO api_tokens (id,user_id,name,token_hash,created_by,created_at) VALUES (?,?,?,?,?,?)',
      id, profile.id, String(body.name || 'AI API 토큰').slice(0, 80), await sha256Hex(token), user.id, nowIso());
    return { id, login_id: profile.login_id, display_name: profile.display_name, token,
             note: '토큰 평문은 지금 한 번만 표시됩니다. 문서에 적지 마세요.' };
  });

  router.add('GET', '/api/gw/ai/tokens', async (ctx) => {
    await ensureAiTeam(ctx.env);
    await requireRole(ctx, 'admin');
    return { tokens: await all(ctx.env,
      `SELECT t.id, t.name, t.created_at, t.last_used_at, t.revoked_at, p.login_id,
              COALESCE(NULLIF(p.full_name,''),p.name) AS display_name
         FROM api_tokens t JOIN profiles p ON p.id=t.user_id ORDER BY t.created_at DESC`) };
  });

  router.add('POST', '/api/gw/ai/tokens/revoke', async (ctx) => {
    await ensureAiTeam(ctx.env);
    await requireRole(ctx, 'admin');
    const body = await ctx.body();
    const res = await run(ctx.env, 'UPDATE api_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL', nowIso(), String(body.id || ''));
    if (!res.meta?.changes) fail(404, '토큰을 찾을 수 없습니다.', 'token_not_found');
    return { revoked: true };
  });

  // 사내레터 연동: 받는 사람을 login_id 로 지정해 보낸다.
  router.add('POST', '/api/gw/ai/letters', async (ctx) => {
    await ensureAiTeam(ctx.env);
    const { user } = await requireMember(ctx);
    const body = await ctx.body();
    const receiver = await profileByLogin(ctx.env, body.receiver_login_id);
    const title = String(body.title ?? '').trim().slice(0, 80);
    const text = String(body.body ?? '').trim();
    if (!receiver || receiver.id === user.id) fail(400, '받는 사람을 고르세요.', 'invalid_receiver');
    if (!text || [...text].length > 4000) fail(400, '내용을 적으세요(4000자까지).', 'body_required');
    const row = { id: uuid(), sender_id: user.id, receiver_id: receiver.id, title, body: text, created_at: nowIso() };
    await run(ctx.env, 'INSERT INTO letters (id,sender_id,receiver_id,title,body,created_at) VALUES (?,?,?,?,?,?)',
      row.id, row.sender_id, row.receiver_id, row.title, row.body, row.created_at);
    ctx.execCtx.waitUntil(pushToUser(ctx.env, receiver.id, 'letters', 'INSERT', { ...row, read_at: null }));
    return row;
  });

  router.add('GET', '/api/gw/ai/letters', async (ctx) => {
    await ensureAiTeam(ctx.env);
    const { user } = await requireMember(ctx);
    const box = ctx.query.box === 'sent' ? 'sent' : 'inbox';
    const mine = box === 'sent' ? 'l.sender_id=?' : 'l.receiver_id=?';
    return { letters: await all(ctx.env,
      `SELECT l.id,l.title,l.body,l.created_at,l.read_at, sp.login_id AS sender_login_id, rp.login_id AS receiver_login_id
         FROM letters l LEFT JOIN profiles sp ON sp.id=l.sender_id LEFT JOIN profiles rp ON rp.id=l.receiver_id
        WHERE ${mine} ORDER BY l.created_at DESC LIMIT 100`, user.id) };
  });

  // 그룹톡 방 목록: 내가 참여 중인 1:1·단톡방(제목·참여자·최근 메시지·안 읽은 수).
  router.add('GET', '/api/gw/ai/chat/rooms', async (ctx) => {
    await ensureAiTeam(ctx.env);
    const { user } = await requireMember(ctx);
    return { rooms: await aiListRooms(ctx.env, user.id) };
  });

  // 단톡방(회의실) 생성: member_ids 또는 login_ids 배열 + 선택 room_title.
  // 참여자 1명+제목 없음이면 기존 1:1 방을 열고, 그 외에는 그룹방을 새로 만든다.
  router.add('POST', '/api/gw/ai/chat/rooms', async (ctx) => {
    await ensureAiTeam(ctx.env);
    const { user } = await requireMember(ctx);
    const body = await ctx.body();
    const title = String(body.room_title ?? body.name ?? '').trim().slice(0, 40);
    const meetingStatus = body.meeting_status === undefined ? 'idle' : normalizeMeetingStatus(body.meeting_status);
    if (!meetingStatus) fail(400, 'meeting_status는 idle/in_meeting/ended 중 하나입니다.', 'invalid_meeting_status');
    await ensureMeetingColumns(ctx.env);
    const loginIds = [...new Set((Array.isArray(body.login_ids) ? body.login_ids : []).map((v) => String(v).trim().toLowerCase()).filter(Boolean))];
    const memberIds = [...new Set((Array.isArray(body.member_ids) ? body.member_ids : []).map(String).filter(Boolean))];
    const profiles = [];
    for (const loginId of loginIds) {
      const p = await profileByLogin(ctx.env, loginId);
      if (!p) fail(404, `계정을 찾을 수 없습니다: ${loginId}`, 'account_not_found');
      profiles.push(p);
    }
    if (memberIds.length) {
      const rows = await all(ctx.env,
        `SELECT id, login_id FROM profiles WHERE membership_status='approved' AND employment_status<>'resigned' AND id IN (${placeholders(memberIds.length)})`,
        ...memberIds);
      if (rows.length !== memberIds.length) fail(404, '대화 상대를 찾을 수 없습니다.', 'receiver_not_found');
      profiles.push(...rows);
    }
    const others = [...new Map(profiles.filter((p) => p.id !== user.id).map((p) => [p.id, p])).values()];
    if (!others.length) fail(400, '대화 상대를 고르세요.', 'invalid_receiver');
    if (others.length + 1 > 50) fail(400, '한 대화방에는 50명까지 들어갈 수 있습니다.', 'too_many_members');
    const now = nowIso();
    // 1명 + 제목 없음 = 기존 1:1 방 재사용(호환 유지).
    if (others.length === 1 && !title) {
      const other = others[0];
      const key = user.id < other.id ? `${user.id}:${other.id}` : `${other.id}:${user.id}`;
      let room = await first(ctx.env, 'SELECT id FROM chat_rooms WHERE direct_key=?', key);
      if (!room) {
        const id = uuid();
        try {
          await batch(ctx.env, [
            stmt(ctx.env, "INSERT INTO chat_rooms (id,kind,direct_key,created_by,created_at) VALUES (?,'direct',?,?,?)", id, key, user.id, now),
            stmt(ctx.env, 'INSERT INTO chat_room_members (room_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)', id, user.id, now, now),
            stmt(ctx.env, 'INSERT INTO chat_room_members (room_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)', id, other.id, now, now),
          ]);
          room = { id };
        } catch { room = await first(ctx.env, 'SELECT id FROM chat_rooms WHERE direct_key=?', key); }
      }
      if (body.meeting_status !== undefined) {
        const now2 = nowIso();
        await run(ctx.env,
          `UPDATE chat_rooms SET meeting_status=?,
             meeting_started_at=CASE WHEN ?='in_meeting' THEN ? ELSE meeting_started_at END,
             meeting_ended_at=CASE WHEN ?='ended' THEN ? WHEN ?='in_meeting' THEN NULL ELSE meeting_ended_at END
           WHERE id=?`, meetingStatus, meetingStatus, now2, meetingStatus, now2, meetingStatus, room.id);
      }
      return (await aiListRooms(ctx.env, user.id, room.id))[0];
    }
    const id = uuid();
    await batch(ctx.env, [
      stmt(ctx.env, "INSERT INTO chat_rooms (id,kind,name,created_by,created_at,meeting_status,meeting_started_at) VALUES (?,'group',?,?,?,?,?)",
        id, title || null, user.id, now, meetingStatus, meetingStatus === 'in_meeting' ? now : null),
      ...[user.id, ...others.map((p) => p.id)].map((uid) =>
        stmt(ctx.env, 'INSERT INTO chat_room_members (room_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)', id, uid, now, now)),
    ]);
    const room = (await aiListRooms(ctx.env, user.id, id))[0];
    ctx.execCtx.waitUntil(Promise.all(others.map((p) => pushToUser(ctx.env, p.id, 'chat_rooms', 'INSERT', { ...room, id: room.room_id, unread: 0 }))));
    return room;
  });

  // 특정 방 메시지 조회: limit(기본 50, 최대 200), before/after 커서(메시지 id 또는 ISO 시각), mark_read=1 이면 읽음 처리.
  router.add('GET', '/api/gw/ai/chat/rooms/:roomId/messages', async (ctx) => {
    await ensureAiTeam(ctx.env);
    const { user } = await requireMember(ctx);
    const roomId = String(ctx.params.roomId || '');
    const roomRow = await aiAssertRoomMember(ctx.env, roomId, user.id);
    await ensureReplyColumns(ctx.env);
    const limit = Math.min(Math.max(parseInt(ctx.query.limit, 10) || 50, 1), 200);
    const cursorTime = async (value) => {
      if (!value) return null;
      const row = await first(ctx.env, 'SELECT created_at FROM chat_messages WHERE id=? AND room_id=?', String(value), roomId);
      return row?.created_at || String(value);
    };
    const before = await cursorTime(ctx.query.before);
    const after = await cursorTime(ctx.query.after);
    const where = ['c.room_id=?']; const args = [roomId];
    if (before) { where.push('c.created_at<?'); args.push(before); }
    if (after) { where.push('c.created_at>?'); args.push(after); }
    const rows = await all(ctx.env,
      `SELECT c.id, c.room_id, c.sender_id, c.content, c.created_at, c.reply_to_id,
              c.attachment_name, c.attachment_type, c.attachment_size,
              p.login_id AS sender_login_id, ${CHAT_DISPLAY} AS sender_name
         FROM chat_messages c LEFT JOIN profiles p ON p.id=c.sender_id
        WHERE ${where.join(' AND ')}
        ORDER BY c.created_at ${after && !before ? 'ASC' : 'DESC'} LIMIT ?`, ...args, limit);
    const ordered = after && !before ? rows : rows.reverse();
    const decorated = await aiDecorateMessages(ctx.env, ordered, user.id);
    const messages = decorated.map(({ attachment_name, attachment_type, attachment_size, ...m }) => ({
      ...m, attachment: attachment_name ? { name: attachment_name, type: attachment_type, size: attachment_size } : null,
    }));
    if (ctx.query.mark_read === '1' || ctx.query.mark_read === 'true') {
      const at = nowIso();
      await run(ctx.env, 'UPDATE chat_room_members SET last_read_at=? WHERE room_id=? AND user_id=?', at, roomId, user.id);
      const others = await all(ctx.env, 'SELECT user_id FROM chat_room_members WHERE room_id=? AND user_id<>?', roomId, user.id);
      ctx.execCtx.waitUntil(Promise.all(others.map((o) => pushToUser(ctx.env, o.user_id, 'chat_reads', 'UPDATE', { room_id: roomId, user_id: user.id, last_read_at: at }))));
    }
    return { room_id: roomId,
             meeting_status: normalizeMeetingStatus(roomRow.meeting_status) || 'idle',
             meeting_started_at: roomRow.meeting_started_at || null,
             meeting_ended_at: roomRow.meeting_ended_at || null,
             messages,
             next_before: messages.length ? messages[0].id : null,
             next_after: messages.length ? messages[messages.length - 1].id : null };
  });

  // 회의 상태 변경: 참여자만. {meeting_status:'in_meeting'|'ended'|'idle'}
  // in_meeting이면 시작 시각 기록, ended면 종료 시각 기록(상주 회의 종료 선언용).
  router.add('POST', '/api/gw/ai/chat/rooms/:roomId/meeting', async (ctx) => {
    await ensureAiTeam(ctx.env);
    const { user } = await requireMember(ctx);
    const roomId = String(ctx.params.roomId || '');
    await aiAssertRoomMember(ctx.env, roomId, user.id);
    const body = await ctx.body();
    const status = normalizeMeetingStatus(body.meeting_status ?? body.status);
    if (!status) fail(400, 'meeting_status는 idle/in_meeting/ended 중 하나입니다.', 'invalid_meeting_status');
    const now = nowIso();
    await run(ctx.env,
      `UPDATE chat_rooms SET meeting_status=?,
         meeting_started_at=CASE WHEN ?='in_meeting' THEN ? ELSE meeting_started_at END,
         meeting_ended_at=CASE WHEN ?='ended' THEN ? WHEN ?='in_meeting' THEN NULL ELSE meeting_ended_at END
       WHERE id=?`, status, status, now, status, now, status, roomId);
    const room = (await aiListRooms(ctx.env, user.id, roomId))[0];
    const others = await all(ctx.env, 'SELECT user_id FROM chat_room_members WHERE room_id=? AND user_id<>?', roomId, user.id);
    ctx.execCtx.waitUntil(Promise.all(others.map((o) => pushToUser(ctx.env, o.user_id, 'chat_rooms', 'UPDATE', { ...room, id: room.room_id }))));
    return room;
  });

  // 그룹톡 발송: room_id 지정(단톡방 포함) 또는 receiver_login_id 1:1(기존 호환).
  router.add('POST', '/api/gw/ai/chat/messages', async (ctx) => {
    await ensureAiTeam(ctx.env);
    const { user } = await requireMember(ctx);
    const body = await ctx.body();
    const content = String(body.content ?? '').trim();
    if (!content || content.length > 2000) fail(400, '메시지를 입력하세요(2000자까지).', 'empty_message');
    const replyToId = String(body.reply_to_id || body.reply_to || '') || null;
    if (body.room_id) {
      await aiAssertRoomMember(ctx.env, String(body.room_id), user.id);
      return aiDeliver(ctx, user, String(body.room_id), content, replyToId);
    }
    const other = await profileByLogin(ctx.env, body.receiver_login_id);
    if (!other || other.id === user.id) fail(400, '대화 상대를 고르세요.', 'invalid_receiver');
    const key = user.id < other.id ? `${user.id}:${other.id}` : `${other.id}:${user.id}`;
    let room = await first(ctx.env, 'SELECT id FROM chat_rooms WHERE direct_key=?', key);
    const now = nowIso();
    if (!room) {
      const id = uuid();
      try {
        await batch(ctx.env, [
          stmt(ctx.env, "INSERT INTO chat_rooms (id,kind,direct_key,created_by,created_at) VALUES (?,'direct',?,?,?)", id, key, user.id, now),
          stmt(ctx.env, 'INSERT INTO chat_room_members (room_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)', id, user.id, now, now),
          stmt(ctx.env, 'INSERT INTO chat_room_members (room_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)', id, other.id, now, now),
        ]);
        room = { id };
      } catch { room = await first(ctx.env, 'SELECT id FROM chat_rooms WHERE direct_key=?', key); }
    }
    return aiDeliver(ctx, user, room.id, content, replyToId);
  });

  // 이모지 반응 토글: {emoji} — 같은 이모지를 다시 보내면 취소.
  router.add('POST', '/api/gw/ai/chat/rooms/:roomId/messages/:messageId/reactions', async (ctx) => {
    await ensureAiTeam(ctx.env);
    const { user } = await requireMember(ctx);
    const roomId = String(ctx.params.roomId || '');
    const messageId = String(ctx.params.messageId || '');
    const body = await ctx.body();
    const emoji = String(body.emoji || '');
    if (!REACTION_EMOJIS.includes(emoji)) fail(400, '쓸 수 없는 이모지입니다.', 'invalid_emoji');
    await aiAssertRoomMember(ctx.env, roomId, user.id);
    await ensureReplyColumns(ctx.env);
    const target = await first(ctx.env, 'SELECT id FROM chat_messages WHERE id=? AND room_id=?', messageId, roomId);
    if (!target) fail(404, '메시지를 찾을 수 없습니다.', 'message_not_found');
    const mine = await first(ctx.env, 'SELECT emoji FROM chat_message_reactions WHERE message_id=? AND user_id=? AND emoji=?', messageId, user.id, emoji);
    if (mine) await run(ctx.env, 'DELETE FROM chat_message_reactions WHERE message_id=? AND user_id=? AND emoji=?', messageId, user.id, emoji);
    else await run(ctx.env, 'INSERT INTO chat_message_reactions (message_id,user_id,emoji,created_at) VALUES (?,?,?,?)', messageId, user.id, emoji, nowIso());
    const reactionsFor = async (uid) => (await aiDecorateMessages(ctx.env, [{ id: messageId, reply_to_id: null }], uid))[0].reactions;
    const others = await all(ctx.env, 'SELECT user_id FROM chat_room_members WHERE room_id=? AND user_id<>?', roomId, user.id);
    ctx.execCtx.waitUntil(Promise.all(others.map(async (o) =>
      pushToUser(ctx.env, o.user_id, 'chat_reactions', 'UPDATE', { room_id: roomId, message_id: messageId, reactions: await reactionsFor(o.user_id) }))));
    return { message_id: messageId, reactions: await reactionsFor(user.id) };
  });
}
