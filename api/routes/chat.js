// 그룹톡(직원 메신저, 재경톡 이식판): 대화방(1:1·그룹), 글·첨부, 안 읽은 수.
//  - 애드블스판 차이: 알림톡·구글 드라이브 보관 없음. 첨부는 chatStore(R2 또는 KV, 30일 만료).
//  - 모든 대화는 방(chat_rooms)에 속한다. 방 참여자(chat_room_members)만 읽고 보낼 수 있다.
//  - 안 읽은 수 = 내 last_read_at 보다 늦게 온, 남이 보낸 메시지 수.
//  - 새 메시지·방 변화는 접속 중인 참여자에게 소켓으로 바로 전달한다(미접속이면 다음에 목록을 열 때 보인다).
import { rpc } from '../lib/rpc.js';
import { fail } from '../lib/http.js';
import { all, first, run, batch, stmt, uuid, nowIso, placeholders } from '../lib/db.js';
import { requireMember } from '../lib/auth.js';
import { pushToUser } from '../do/hub-client.js';
import { CHAT_FILE_MAX_BYTES, CHAT_FILE_TYPES, chatStore, extOf, isImageType, safeFileName } from '../lib/chatFiles.js';

const MAX_LEN = 2000;
const MAX_PER_MIN = 60;
const MAX_MEMBERS = 50; // 한 방의 참여자 수(나 포함)
const MAX_ROOMS = 80;
const DISPLAY = "COALESCE(NULLIF(p.preferred_name,''), NULLIF(p.full_name,''), p.name, '')";

// 회의실: 그룹방=회의실, 1:1방=1:1 회의실. 둘 다 회의 상태(meeting_status)를 가진다.
// idle(대기)/in_meeting(회의 중 — 종료 선언 전까지 상주·실시간 대화 유지)/ended(종료).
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
async function setMeetingStatus(env, roomId, status) {
  await ensureMeetingColumns(env);
  const now = nowIso();
  await run(env,
    `UPDATE chat_rooms SET meeting_status=?,
       meeting_started_at=CASE WHEN ?='in_meeting' THEN ? ELSE meeting_started_at END,
       meeting_ended_at=CASE WHEN ?='ended' THEN ? WHEN ?='in_meeting' THEN NULL ELSE meeting_ended_at END
     WHERE id=?`, status, status, now, status, now, status, roomId);
}


// 답장·이모지 반응: 배포가 마이그레이션을 적용하지 않으므로 열·표를 멱등하게 만든다(기존 데이터 그대로).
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

// 답장 원글 인용 모양. 같은 방 글만 답장할 수 있다.
async function replyQuote(env, roomId, replyToId) {
  if (!replyToId) return null;
  const row = await first(env,
    `SELECT c.id, c.sender_id, c.content, c.attachment_name, ${DISPLAY} AS sender_name
       FROM chat_messages c LEFT JOIN profiles p ON p.id=c.sender_id
      WHERE c.id=? AND c.room_id=?`, String(replyToId), roomId);
  if (!row) fail(400, '답장할 원글을 찾을 수 없습니다.', 'reply_not_found');
  return { id: row.id, sender_id: row.sender_id, sender_name: row.sender_name || '',
           content: row.attachment_name ? `📎 ${row.attachment_name}` : [...row.content].slice(0, 120).join('') };
}

// 메시지 묶음의 인용·반응을 한 번에 붙인다.
async function decorateMessages(env, rows, userId) {
  await ensureReplyColumns(env);
  const quoteIds = [...new Set(rows.map((r) => r.reply_to_id).filter(Boolean))];
  const quotes = new Map();
  if (quoteIds.length) {
    const found = await all(env,
      `SELECT c.id, c.sender_id, c.content, c.attachment_name, ${DISPLAY} AS sender_name
         FROM chat_messages c LEFT JOIN profiles p ON p.id=c.sender_id
        WHERE c.id IN (${placeholders(quoteIds.length)})`, ...quoteIds);
    for (const q of found) quotes.set(q.id, { id: q.id, sender_id: q.sender_id, sender_name: q.sender_name || '',
      content: q.attachment_name ? `📎 ${q.attachment_name}` : [...q.content].slice(0, 120).join('') });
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

// 저장소 키는 밖으로 내보내지 않는다. 첨부는 이름·종류·크기만 알려 주고, 받는 것은 /chat/file?id= 로만 한다.
const toMsg = (r, senderName) => {
  if (!r) return r;
  const { attachment_key: key, attachment_name: name, attachment_type: type, attachment_size: size, ...rest } = r;
  const attachment = key ? { name, type, size, is_image: isImageType(type), archived: false, drive_url: null } : null;
  const out = { ...rest, attachment };
  if (senderName !== undefined) out.sender_name = senderName;
  return out;
};

const preview = (content, attachment) => (attachment ? `📎 ${attachment.name}` : [...content].slice(0, 60).join(''));
const directKey = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);

// 방 목록(내 시점). 직원 이름은 한 번에 모아 붙인다. roomId 를 주면 그 방 하나만.
async function listRooms(env, userId, roomId = null) {
  await ensureMeetingColumns(env);
  const rooms = await all(env,
    `SELECT r.id, r.kind, r.name, r.created_at, r.last_message_at, r.last_message_preview, m.last_read_at,
            r.meeting_status, r.meeting_started_at, r.meeting_ended_at,
            (SELECT COUNT(*) FROM chat_messages c WHERE c.room_id=r.id AND c.sender_id<>?1 AND c.created_at>m.last_read_at) AS unread
       FROM chat_room_members m JOIN chat_rooms r ON r.id=m.room_id
      WHERE m.user_id=?1 ${roomId ? 'AND r.id=?2' : "AND (r.kind='group' OR r.last_message_at IS NOT NULL)"}
      ORDER BY COALESCE(r.last_message_at, r.created_at) DESC LIMIT ${MAX_ROOMS}`, ...(roomId ? [userId, roomId] : [userId]));
  if (!rooms.length) return [];
  const members = await all(env,
    `SELECT m.room_id, p.id AS user_id, ${DISPLAY} AS display_name, d.name AS department_name
       FROM chat_room_members m JOIN profiles p ON p.id=m.user_id LEFT JOIN departments d ON d.id=p.department_id
      WHERE m.room_id IN (${placeholders(rooms.length)})`, ...rooms.map((r) => r.id));
  const byRoom = new Map();
  for (const m of members) {
    if (!byRoom.has(m.room_id)) byRoom.set(m.room_id, []);
    byRoom.get(m.room_id).push({ user_id: m.user_id, display_name: m.display_name, department_name: m.department_name });
  }
  return rooms.map((r) => {
    const list = byRoom.get(r.id) || [];
    const others = list.filter((m) => m.user_id !== userId);
    const title = r.kind === 'direct' ? (others[0]?.display_name || '(알 수 없음)') : (r.name || others.map((m) => m.display_name).join(', '));
    return { ...r, title, members: list,
             room_type: r.kind === 'group' ? 'meeting_room' : 'direct_meeting',
             room_label: r.kind === 'group' ? '회의실' : '1:1 회의실',
             meeting_status: normalizeMeetingStatus(r.meeting_status) || 'idle' };
  });
}

// 방 하나를 아직 읽음 처리하지 않은 상태 그대로 다른 참여자에게 알릴 때 쓰는 모양(안 읽은 수 0).
const roomForOthers = (room) => ({ ...room, unread: 0 });

async function assertMemberOf(env, roomId, userId) {
  const row = await first(env, 'SELECT r.kind FROM chat_room_members m JOIN chat_rooms r ON r.id=m.room_id WHERE m.room_id=? AND m.user_id=?', String(roomId || ''), userId);
  if (!row) fail(404, '대화방을 찾을 수 없습니다.', 'room_not_found');
  return row;
}

async function approvedIds(env, ids) {
  if (!ids.length) return [];
  const rows = await all(env, `SELECT id FROM profiles WHERE membership_status='approved' AND id IN (${placeholders(ids.length)})`, ...ids);
  return rows.map((r) => r.id);
}

const cleanIds = (value, exclude) => [...new Set((Array.isArray(value) ? value : []).map(String).filter((id) => id && id !== exclude))];

async function assertRate(env, user) {
  const recent = await first(env, 'SELECT COUNT(*) AS n FROM chat_messages WHERE sender_id=? AND created_at>?', user.id, new Date(Date.now() - 60_000).toISOString());
  if (recent.n >= MAX_PER_MIN) fail(429, '메시지를 너무 빨리 보내고 있습니다.', 'rate_limited');
}

const senderName = async (env, id) => (await first(env, `SELECT ${DISPLAY} AS n FROM profiles p WHERE p.id=?`, id))?.n || '';

// 방에 새 글을 넣고(방의 마지막 글·보낸 사람의 읽음 시각 갱신) 다른 참여자에게 밀어 준다.
async function deliver(ctx, user, roomId, row) {
  const { env } = ctx;
  const name = await senderName(env, user.id);
  const att = row.attachment_key ? { name: row.attachment_name } : null;
  await ensureReplyColumns(env);
  await batch(env, [
    stmt(env, `INSERT INTO chat_messages (id,room_id,sender_id,content,created_at,attachment_key,attachment_name,attachment_type,attachment_size,reply_to_id)
               VALUES (?,?,?,?,?,?,?,?,?,?)`, row.id, roomId, user.id, row.content, row.created_at,
      row.attachment_key ?? null, row.attachment_name ?? null, row.attachment_type ?? null, row.attachment_size ?? null,
      row.reply_to_id ?? null),
    stmt(env, 'UPDATE chat_rooms SET last_message_at=?, last_message_preview=? WHERE id=?', row.created_at, preview(row.content, att), roomId),
    stmt(env, 'UPDATE chat_room_members SET last_read_at=? WHERE room_id=? AND user_id=?', row.created_at, roomId, user.id),
  ]);
  const msg = { ...toMsg({ ...row, room_id: roomId, sender_id: user.id }, name),
                reply_to: row.reply_quote ?? null, reactions: [] };
  const others = await all(env, 'SELECT user_id FROM chat_room_members WHERE room_id=? AND user_id<>?', roomId, user.id);
  ctx.execCtx.waitUntil(Promise.all(others.map((o) => pushToUser(env, o.user_id, 'chat_messages', 'INSERT', msg))));
  return msg;
}

export function register(router) {
  rpc('chat_list_rooms', async (ctx) => {
    const { user } = await requireMember(ctx);
    return listRooms(ctx.env, user.id);
  });

  rpc('chat_unread_total', async (ctx) => {
    const { user } = await requireMember(ctx);
    const row = await first(ctx.env,
      `SELECT COUNT(*) AS n FROM chat_messages c JOIN chat_room_members m ON m.room_id=c.room_id AND m.user_id=?1
        WHERE c.sender_id<>?1 AND c.created_at>m.last_read_at`, user.id);
    return row.n;
  });

  // 1:1 방 열기(없으면 만든다). 같은 두 사람은 방이 하나뿐이다.
  rpc('chat_open_direct', async (ctx, p) => {
    const { env } = ctx;
    const { user } = await requireMember(ctx);
    const other = String(p.p_user_id || '');
    if (!other || other === user.id) fail(400, '자기 자신과는 대화할 수 없습니다.', 'invalid_receiver');
    if (!(await approvedIds(env, [other])).length) fail(404, '대화 상대를 찾을 수 없습니다.', 'receiver_not_found');
    const key = directKey(user.id, other);
    let room = await first(env, 'SELECT id FROM chat_rooms WHERE direct_key=?', key);
    if (!room) {
      const id = uuid(); const now = nowIso();
      try {
        await batch(env, [
          stmt(env, "INSERT INTO chat_rooms (id,kind,direct_key,created_by,created_at) VALUES (?,'direct',?,?,?)", id, key, user.id, now),
          stmt(env, 'INSERT INTO chat_room_members (room_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)', id, user.id, now, now),
          stmt(env, 'INSERT INTO chat_room_members (room_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)', id, other, now, now),
        ]);
        room = { id };
      } catch (e) {
        room = await first(env, 'SELECT id FROM chat_rooms WHERE direct_key=?', key); // 동시에 만든 쪽이 있으면 그 방을 쓴다
        if (!room) throw e;
      }
    }
    const ms = p.p_meeting_status === undefined ? null : normalizeMeetingStatus(p.p_meeting_status);
    if (p.p_meeting_status !== undefined && !ms) fail(400, 'meeting_status는 idle/in_meeting/ended 중 하나입니다.', 'invalid_meeting_status');
    if (ms) await setMeetingStatus(env, room.id, ms);
    return (await listRooms(env, user.id, room.id))[0];
  });

  rpc('chat_create_group', async (ctx, p) => {
    const { env } = ctx;
    const { user } = await requireMember(ctx);
    const name = String(p.p_name ?? '').trim();
    if ([...name].length > 40) fail(400, '대화방 이름은 40자까지 적을 수 있습니다.', 'name_too_long');
    const wanted = cleanIds(p.p_member_ids, user.id);
    // 애드블스는 직원이 적어 이름을 붙이면 1명과도 그룹방을 만들 수 있다(나중에 사람 추가). 이름이 없으면 2명 이상.
    if (wanted.length < 1 || (wanted.length < 2 && !name)) fail(400, '회의실은 회의실 이름을 적거나 2명 이상을 골라야 합니다.', 'too_few_members');
    if (wanted.length + 1 > MAX_MEMBERS) fail(400, `한 대화방에는 ${MAX_MEMBERS}명까지 들어갈 수 있습니다.`, 'too_many_members');
    const members = await approvedIds(env, wanted);
    if (members.length !== wanted.length) fail(404, '대화 상대를 찾을 수 없습니다.', 'receiver_not_found');
    const ms = p.p_meeting_status === undefined ? 'idle' : normalizeMeetingStatus(p.p_meeting_status);
    if (!ms) fail(400, 'meeting_status는 idle/in_meeting/ended 중 하나입니다.', 'invalid_meeting_status');
    await ensureMeetingColumns(env);
    const id = uuid(); const now = nowIso();
    await batch(env, [
      stmt(env, "INSERT INTO chat_rooms (id,kind,name,created_by,created_at,meeting_status,meeting_started_at) VALUES (?,'group',?,?,?,?,?)", id, name || null, user.id, now, ms, ms === 'in_meeting' ? now : null),
      ...[user.id, ...members].map((uid) => stmt(env, 'INSERT INTO chat_room_members (room_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)', id, uid, now, now)),
    ]);
    const room = (await listRooms(env, user.id, id))[0];
    ctx.execCtx.waitUntil(Promise.all(members.map((uid) => pushToUser(env, uid, 'chat_rooms', 'INSERT', roomForOthers(room)))));
    return room;
  });

  rpc('chat_add_members', async (ctx, p) => {
    const { env } = ctx;
    const { user } = await requireMember(ctx);
    const roomId = String(p.p_room_id || '');
    const { kind } = await assertMemberOf(env, roomId, user.id);
    if (kind !== 'group') fail(400, '1:1 회의실에는 사람을 추가할 수 없습니다. 새 회의실을 만드세요.', 'not_group');
    const existing = new Set((await all(env, 'SELECT user_id FROM chat_room_members WHERE room_id=?', roomId)).map((r) => r.user_id));
    const fresh = cleanIds(p.p_member_ids, user.id).filter((id) => !existing.has(id));
    if (!fresh.length) fail(400, '추가할 사람을 고르세요.', 'no_members');
    if (existing.size + fresh.length > MAX_MEMBERS) fail(400, `한 대화방에는 ${MAX_MEMBERS}명까지 들어갈 수 있습니다.`, 'too_many_members');
    if ((await approvedIds(env, fresh)).length !== fresh.length) fail(404, '대화 상대를 찾을 수 없습니다.', 'receiver_not_found');
    const now = nowIso();
    await batch(env, fresh.map((uid) => stmt(env, 'INSERT INTO chat_room_members (room_id,user_id,joined_at,last_read_at) VALUES (?,?,?,?)', roomId, uid, now, now)));
    const room = (await listRooms(env, user.id, roomId))[0];
    const everyone = [...existing].filter((id) => id !== user.id);
    ctx.execCtx.waitUntil(Promise.all([
      ...fresh.map((uid) => pushToUser(env, uid, 'chat_rooms', 'INSERT', roomForOthers(room))),
      ...everyone.map((uid) => pushToUser(env, uid, 'chat_rooms', 'UPDATE', roomForOthers(room))),
    ]));
    return room;
  });

  rpc('chat_rename_room', async (ctx, p) => {
    const { env } = ctx;
    const { user } = await requireMember(ctx);
    const roomId = String(p.p_room_id || '');
    const { kind } = await assertMemberOf(env, roomId, user.id);
    if (kind !== 'group') fail(400, '회의실만 이름을 바꿀 수 있습니다.', 'not_group');
    const name = String(p.p_name ?? '').trim();
    if ([...name].length > 40) fail(400, '대화방 이름은 40자까지 적을 수 있습니다.', 'name_too_long');
    await run(env, 'UPDATE chat_rooms SET name=? WHERE id=?', name || null, roomId);
    const room = (await listRooms(env, user.id, roomId))[0];
    const others = await all(env, 'SELECT user_id FROM chat_room_members WHERE room_id=? AND user_id<>?', roomId, user.id);
    ctx.execCtx.waitUntil(Promise.all(others.map((o) => pushToUser(env, o.user_id, 'chat_rooms', 'UPDATE', roomForOthers(room)))));
    return room;
  });

  // 그룹 나가기. 1:1 방은 나갈 수 없다(30일 뒤 대화가 지워지면 방도 정리된다).
  rpc('chat_leave_room', async (ctx, p) => {
    const { env } = ctx;
    const { user } = await requireMember(ctx);
    const roomId = String(p.p_room_id || '');
    const { kind } = await assertMemberOf(env, roomId, user.id);
    if (kind !== 'group') fail(400, '1:1 회의실은 나갈 수 없습니다.', 'not_group');
    await run(env, 'DELETE FROM chat_room_members WHERE room_id=? AND user_id=?', roomId, user.id);
    const remaining = await memberIds(env, roomId);
    if (remaining.length) {
      const room = (await listRooms(env, remaining[0], roomId))[0];
      ctx.execCtx.waitUntil(Promise.all(remaining.map((uid) => pushToUser(env, uid, 'chat_rooms', 'UPDATE', roomForOthers(room)))));
    }
    return true;
  });

  // 회의 상태 변경: 회의실·1:1 회의실 모두. in_meeting이면 종료 선언(ended) 전까지 상주·실시간 대화 유지.
  rpc('chat_set_meeting_status', async (ctx, p) => {
    const { env } = ctx;
    const { user } = await requireMember(ctx);
    const roomId = String(p.p_room_id || '');
    await assertMemberOf(env, roomId, user.id);
    const status = normalizeMeetingStatus(p.p_meeting_status ?? p.p_status);
    if (!status) fail(400, 'meeting_status는 idle/in_meeting/ended 중 하나입니다.', 'invalid_meeting_status');
    await setMeetingStatus(env, roomId, status);
    const room = (await listRooms(env, user.id, roomId))[0];
    const others = await all(env, 'SELECT user_id FROM chat_room_members WHERE room_id=? AND user_id<>?', roomId, user.id);
    ctx.execCtx.waitUntil(Promise.all(others.map((o) => pushToUser(env, o.user_id, 'chat_rooms', 'UPDATE', roomForOthers(room)))));
    return room;
  });

  rpc('chat_get_history', async (ctx, p) => {
    const { env } = ctx;
    const { user } = await requireMember(ctx);
    const roomId = String(p.p_room_id || '');
    await assertMemberOf(env, roomId, user.id);
    await ensureReplyColumns(env);
    const limit = Math.min(Math.max(parseInt(p.p_limit, 10) || 100, 1), 200);
    const beforeId = String(p.p_before_id || '');
    // 가장 최근 limit 건을 시간순으로. p_before_id 를 주면 그 글보다 앞선 내역을 이어서 준다(회의 내역 전체 조회).
    const rows = beforeId
      ? await all(env,
        `SELECT c.*, ${DISPLAY} AS sender_name FROM chat_messages c LEFT JOIN profiles p ON p.id=c.sender_id
          WHERE c.room_id=? AND (c.created_at < (SELECT created_at FROM chat_messages WHERE id=?)
            OR (c.created_at = (SELECT created_at FROM chat_messages WHERE id=?) AND c.id < ?))
          ORDER BY c.created_at DESC, c.id DESC LIMIT ?`, roomId, beforeId, beforeId, beforeId, limit)
      : await all(env,
        `SELECT c.*, ${DISPLAY} AS sender_name FROM chat_messages c LEFT JOIN profiles p ON p.id=c.sender_id
          WHERE c.room_id=? ORDER BY c.created_at DESC, c.id DESC LIMIT ?`, roomId, limit);
    await ensureReplyColumns(env);
    const decorated = await decorateMessages(env, rows.reverse(), user.id);
    const messages = decorated.map(({ sender_name, ...r }) => ({ ...toMsg(r, sender_name), reply_to: r.reply_to, reactions: r.reactions }));
    // 상대가 어디까지 읽었는지(내 글 옆의 "1" 계산용). 내 것은 뺀다.
    const reads = await all(env, 'SELECT user_id, last_read_at FROM chat_room_members WHERE room_id=? AND user_id<>?', roomId, user.id);
    return { messages, reads };
  });

  rpc('chat_send_message', async (ctx, p) => {
    const { env } = ctx;
    const { user } = await requireMember(ctx);
    const roomId = String(p.p_room_id || '');
    const content = String(p.p_content ?? '').trim();
    if (!content) fail(400, '메시지를 입력하세요.', 'empty_message');
    if (content.length > MAX_LEN) fail(400, `메시지는 ${MAX_LEN}자까지 보낼 수 있습니다.`, 'message_too_long');
    await assertMemberOf(env, roomId, user.id);
    await assertRate(env, user);
    await ensureReplyColumns(env);
    const replyToId = String(p.p_reply_to_id || p.p_reply_to || '') || null;
    const reply_quote = replyToId ? await replyQuote(env, roomId, replyToId) : null;
    return deliver(ctx, user, roomId, { id: uuid(), content, created_at: nowIso(), reply_to_id: replyToId, reply_quote });
  });


  // 이모지 반응 토글: 같은 이모지를 다시 누르면 취소된다.
  rpc('chat_toggle_reaction', async (ctx, p) => {
    const { env } = ctx;
    const { user } = await requireMember(ctx);
    const roomId = String(p.p_room_id || '');
    const messageId = String(p.p_message_id || '');
    const emoji = String(p.p_emoji || '');
    if (!REACTION_EMOJIS.includes(emoji)) fail(400, '쓸 수 없는 이모지입니다.', 'invalid_emoji');
    await assertMemberOf(env, roomId, user.id);
    await ensureReplyColumns(env);
    const target = await first(env, 'SELECT id FROM chat_messages WHERE id=? AND room_id=?', messageId, roomId);
    if (!target) fail(404, '메시지를 찾을 수 없습니다.', 'message_not_found');
    const mine = await first(env, 'SELECT emoji FROM chat_message_reactions WHERE message_id=? AND user_id=? AND emoji=?', messageId, user.id, emoji);
    if (mine) await run(env, 'DELETE FROM chat_message_reactions WHERE message_id=? AND user_id=? AND emoji=?', messageId, user.id, emoji);
    else await run(env, 'INSERT INTO chat_message_reactions (message_id,user_id,emoji,created_at) VALUES (?,?,?,?)', messageId, user.id, emoji, nowIso());
    const reactionsFor = async (uid) => (await decorateMessages(env, [{ id: messageId, reply_to_id: null }], uid))[0].reactions;
    const others = await memberIds(env, roomId);
    ctx.execCtx.waitUntil(Promise.all(others.filter((id) => id !== user.id).map(async (id) =>
      pushToUser(env, id, 'chat_reactions', 'UPDATE', { room_id: roomId, message_id: messageId, reactions: await reactionsFor(id) }))));
    return { message_id: messageId, reactions: await reactionsFor(user.id) };
  });

  // 방을 열어 보고 있다: 내 읽은 시각을 지금으로.
  rpc('chat_mark_read', async (ctx, p) => {
    const { user } = await requireMember(ctx);
    const roomId = String(p.p_room_id || '');
    const at = nowIso();
    const res = await run(ctx.env, 'UPDATE chat_room_members SET last_read_at=? WHERE room_id=? AND user_id=?', at, roomId, user.id);
    const changed = res.meta?.changes ?? 0;
    // 다른 참여자의 화면에서 내 글 옆 "1"이 바로 사라지도록 읽은 시각을 알린다.
    if (changed) {
      const others = await memberIds(ctx.env, roomId);
      ctx.execCtx.waitUntil(Promise.all(others.filter((id) => id !== user.id)
        .map((id) => pushToUser(ctx.env, id, 'chat_reads', 'UPDATE', { room_id: roomId, user_id: user.id, last_read_at: at }))));
    }
    return changed;
  });

  // 첨부 보내기. 본문은 파일 그대로(multipart 아님), 방·이름은 주소에 붙인다: /chat/upload?room_id=&name=
  // 파일을 Worker 안에서 읽지 않고 저장소로 바로 흘려보낸다(무료 요금제 CPU 시간 절약).
  router.add('POST', '/api/gw/chat/upload', async (ctx) => {
    const { env, request } = ctx;
    const { user } = await requireMember(ctx);
    const store = chatStore(env);
    if (!store.ready) fail(503, '파일 저장소가 아직 준비되지 않았습니다.', 'store_not_ready');
    const roomId = String(ctx.query.room_id ?? '');
    const size = Number(request.headers.get('Content-Length') || 0);
    if (!request.body || size < 1) fail(400, '빈 파일은 보낼 수 없습니다.', 'empty_file');
    if (size > CHAT_FILE_MAX_BYTES) fail(413, `파일은 ${CHAT_FILE_MAX_BYTES / 1048576}MB까지 보낼 수 있습니다.`, 'file_too_large');
    const name = safeFileName(ctx.query.name);
    const type = CHAT_FILE_TYPES[extOf(name)];
    if (!type) fail(415, '이 종류의 파일은 보낼 수 없습니다.', 'file_type_not_allowed');
    await assertMemberOf(env, roomId, user.id);
    await assertRate(env, user);
    await ensureReplyColumns(env);
    const replyToId = String(ctx.query.reply_to || '') || null;
    const reply_quote = replyToId ? await replyQuote(env, roomId, replyToId) : null;

    const key = `chat/${uuid()}`;
    await store.put(key, request.body, type);
    try {
      return await deliver(ctx, user, roomId, { id: uuid(), content: name, created_at: nowIso(),
        attachment_key: key, attachment_name: name, attachment_type: type, attachment_size: size, reply_to_id: replyToId, reply_quote });
    } catch (e) { await store.del([key]); throw e; }
  });

  // 첨부 받기: 그 방 참여자만. 이미지는 화면에 바로(inline), 나머지는 내려받기로만 연다.
  router.add('GET', '/api/gw/chat/file', async (ctx) => {
    const { env } = ctx;
    const { user } = await requireMember(ctx);
    const row = await first(env,
      `SELECT c.attachment_key, c.attachment_name, c.attachment_type FROM chat_messages c
         JOIN chat_room_members m ON m.room_id=c.room_id AND m.user_id=?
        WHERE c.id=? AND c.attachment_key IS NOT NULL`, user.id, String(ctx.query.id ?? ''));
    if (!row) fail(404, '파일을 찾을 수 없습니다.', 'not_found');
    const body = await chatStore(env).get(row.attachment_key);
    if (!body) fail(404, '서버에서 파일을 찾을 수 없습니다.', 'file_expired');
    return new Response(body, {
      headers: {
        'Content-Type': row.attachment_type,
        'Content-Disposition': `${isImageType(row.attachment_type) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.attachment_name)}`,
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  });
}

const memberIds = async (env, roomId) => (await all(env, 'SELECT user_id FROM chat_room_members WHERE room_id=?', roomId)).map((r) => r.user_id);
