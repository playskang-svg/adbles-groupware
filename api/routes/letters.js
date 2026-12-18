// 사내레터(직원 쪽지): 보내기·받은 목록·보낸 목록·읽음 표시·삭제·안 읽은 수.
// 새 레터는 접속 중인 받는 사람에게 소켓으로 바로 알린다(미접속이면 상단 배지가 다음 확인 때 센다).
import { rpc } from '../lib/rpc.js';
import { fail } from '../lib/http.js';
import { all, first, run, uuid, nowIso } from '../lib/db.js';
import { requireMember } from '../lib/auth.js';
import { pushToUser } from '../do/hub-client.js';

const DISPLAY = "COALESCE(NULLIF(p.preferred_name,''), NULLIF(p.full_name,''), p.name, '')";
const MAX_TITLE = 80;
const MAX_BODY = 4000;
const MAX_PER_MIN = 30;

const shape = (r) => ({
  id: r.id,
  sender_id: r.sender_id,
  receiver_id: r.receiver_id,
  sender_name: r.sender_name || '',
  receiver_name: r.receiver_name || '',
  title: r.title || '',
  body: r.body,
  created_at: r.created_at,
  read_at: r.read_at || null,
});

async function listLetters(env, userId, box, limit) {
  const mine = box === 'sent'
    ? 'l.sender_id=?1 AND l.sender_deleted_at IS NULL'
    : 'l.receiver_id=?1 AND l.receiver_deleted_at IS NULL';
  const rows = await all(env,
    `SELECT l.*, ${DISPLAY.replaceAll('p.', 'sp.')} AS sender_name, ${DISPLAY.replaceAll('p.', 'rp.')} AS receiver_name
       FROM letters l
       LEFT JOIN profiles sp ON sp.id=l.sender_id
       LEFT JOIN profiles rp ON rp.id=l.receiver_id
      WHERE ${mine}
      ORDER BY l.created_at DESC LIMIT ?2`, userId, limit);
  return rows.map(shape);
}

export function register(router) {
  rpc('letter_unread_total', async (ctx) => {
    const { user } = await requireMember(ctx);
    const row = await first(ctx.env,
      'SELECT COUNT(*) AS n FROM letters WHERE receiver_id=? AND read_at IS NULL AND receiver_deleted_at IS NULL', user.id);
    return row.n;
  });

  rpc('letter_list', async (ctx, p) => {
    const { user } = await requireMember(ctx);
    const box = p.p_box === 'sent' ? 'sent' : 'inbox';
    const limit = Math.min(Math.max(parseInt(p.p_limit, 10) || 100, 1), 200);
    return listLetters(ctx.env, user.id, box, limit);
  });

  rpc('letter_send', async (ctx, p) => {
    const { env } = ctx;
    const { user } = await requireMember(ctx);
    const receiverId = String(p.p_receiver_id || '');
    const title = String(p.p_title ?? '').trim();
    const body = String(p.p_body ?? '').trim();
    if (!receiverId || receiverId === user.id) fail(400, '받는 사람을 고르세요.', 'invalid_receiver');
    if ([...title].length > MAX_TITLE) fail(400, `제목은 ${MAX_TITLE}자까지 적을 수 있습니다.`, 'title_too_long');
    if (!body) fail(400, '내용을 적으세요.', 'body_required');
    if ([...body].length > MAX_BODY) fail(400, `내용은 ${MAX_BODY}자까지 적을 수 있습니다.`, 'body_too_long');
    const receiver = await first(env,
      "SELECT id FROM profiles WHERE id=? AND membership_status='approved' AND employment_status<>'resigned'", receiverId);
    if (!receiver) fail(404, '받는 사람을 찾을 수 없습니다.', 'receiver_not_found');
    const recent = await first(env,
      'SELECT COUNT(*) AS n FROM letters WHERE sender_id=? AND created_at>?', user.id, new Date(Date.now() - 60_000).toISOString());
    if (recent.n >= MAX_PER_MIN) fail(429, '레터를 너무 빨리 보내고 있습니다.', 'rate_limited');

    const row = {
      id: uuid(), sender_id: user.id, receiver_id: receiverId,
      title, body, created_at: nowIso(), read_at: null,
    };
    await run(env,
      'INSERT INTO letters (id,sender_id,receiver_id,title,body,created_at) VALUES (?,?,?,?,?,?)',
      row.id, row.sender_id, row.receiver_id, row.title, row.body, row.created_at);
    const [saved] = await listLetters(env, user.id, 'sent', 1);
    const letter = saved?.id === row.id ? saved : shape({ ...row, sender_name: '', receiver_name: '' });
    ctx.execCtx.waitUntil(pushToUser(env, receiverId, 'letters', 'INSERT', letter));
    return letter;
  });

  // 받은 레터 열기: 읽음 표시를 찍고 돌려준다. 보낸 사람에게는 읽은 시각을 알린다.
  rpc('letter_read', async (ctx, p) => {
    const { env } = ctx;
    const { user } = await requireMember(ctx);
    const id = String(p.p_id || '');
    const row = await first(env, 'SELECT * FROM letters WHERE id=?', id);
    if (!row || (row.receiver_id !== user.id && row.sender_id !== user.id)) fail(404, '레터를 찾을 수 없습니다.', 'letter_not_found');
    if (row.receiver_id === user.id && !row.read_at) {
      row.read_at = nowIso();
      await run(env, 'UPDATE letters SET read_at=? WHERE id=? AND read_at IS NULL', row.read_at, id);
      ctx.execCtx.waitUntil(pushToUser(env, row.sender_id, 'letters', 'UPDATE', shape(row)));
    }
    const box = row.receiver_id === user.id ? 'inbox' : 'sent';
    const found = (await listLetters(env, user.id, box, 200)).find((l) => l.id === id);
    return found || shape(row);
  });

  rpc('letter_delete', async (ctx, p) => {
    const { env } = ctx;
    const { user } = await requireMember(ctx);
    const id = String(p.p_id || '');
    const row = await first(env, 'SELECT sender_id,receiver_id FROM letters WHERE id=?', id);
    if (!row || (row.receiver_id !== user.id && row.sender_id !== user.id)) fail(404, '레터를 찾을 수 없습니다.', 'letter_not_found');
    const col = row.receiver_id === user.id ? 'receiver_deleted_at' : 'sender_deleted_at';
    await run(env, `UPDATE letters SET ${col}=? WHERE id=?`, nowIso(), id);
    return true;
  });
}
