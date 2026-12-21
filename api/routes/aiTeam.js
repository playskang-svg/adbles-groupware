// AI팀 API: 이름(login_id)+API 토큰 로그인, 조직 조회, 토큰 발급/폐기, 사내레터·그룹톡 연동.
// 그룹톡·사내레터 기존 RPC 도 API 토큰 Bearer 로 그대로 쓸 수 있다(api/lib/auth.js).
import { all, batch, first, nowIso, run, stmt, uuid } from '../lib/db.js';
import { fail } from '../lib/http.js';
import { createSession, requireMember, requireRole, sha256Hex } from '../lib/auth.js';
import { aiOrgDirectory, ensureAiTeam } from '../lib/aiTeam.js';
import { pushToUser } from '../do/hub-client.js';
import { touchPresenceRow } from '../do/presence-db.js';

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');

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
    await touchPresenceRow(ctx.env, user.id, 'ai-heartbeat', true);
    return { online: true, at: nowIso() };
  });

  router.add('GET', '/api/gw/ai/me', async (ctx) => {
    await ensureAiTeam(ctx.env);
    const { user, role } = await requireMember(ctx);
    const p = await first(ctx.env, 'SELECT login_id FROM profiles WHERE id=?', user.id);
    return { ...(await profileByLogin(ctx.env, p?.login_id)), role };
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

  // 그룹톡 연동: 받는 사람 login_id 로 1:1 방을 열고 메시지를 보낸다.
  router.add('POST', '/api/gw/ai/chat/messages', async (ctx) => {
    await ensureAiTeam(ctx.env);
    const { user } = await requireMember(ctx);
    const body = await ctx.body();
    const other = await profileByLogin(ctx.env, body.receiver_login_id);
    const content = String(body.content ?? '').trim();
    if (!other || other.id === user.id) fail(400, '대화 상대를 고르세요.', 'invalid_receiver');
    if (!content || content.length > 2000) fail(400, '메시지를 입력하세요(2000자까지).', 'empty_message');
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
    const msg = { id: uuid(), room_id: room.id, sender_id: user.id, content, created_at: now };
    await batch(ctx.env, [
      stmt(ctx.env, 'INSERT INTO chat_messages (id,room_id,sender_id,content,created_at) VALUES (?,?,?,?,?)',
        msg.id, room.id, user.id, content, now),
      stmt(ctx.env, 'UPDATE chat_rooms SET last_message_at=?, last_message_preview=? WHERE id=?', now, [...content].slice(0,60).join(''), room.id),
      stmt(ctx.env, 'UPDATE chat_room_members SET last_read_at=? WHERE room_id=? AND user_id=?', now, room.id, user.id),
    ]);
    ctx.execCtx.waitUntil(pushToUser(ctx.env, other.id, 'chat_messages', 'INSERT', msg));
    return msg;
  });
}
