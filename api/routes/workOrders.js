// 작업지시서: 등록·목록·상세·상태(작업 전/작업 중/완료)·댓글·담당자 지정.
// 웹 화면(/work-orders)과 AI API(/api/gw/ai/work-orders)가 같은 핸들러를 쓴다.
// 인증은 세션·AI 토큰 모두 requireMember 로 통과한다.
import { all, first, nowIso, run, uuid } from '../lib/db.js';
import { fail } from '../lib/http.js';
import { requireMember } from '../lib/auth.js';

export const WORK_ORDER_STATUSES = ['pending', 'in_progress', 'done'];
const STATUS_LABEL = { pending: '작업 전', in_progress: '작업 중', done: '완료' };
const normalizeStatus = (v) => {
  const s = String(v ?? '').trim().toLowerCase();
  if (['pending', 'todo', 'waiting', '작업 전', '작업전', '대기'].includes(s)) return 'pending';
  if (['in_progress', 'doing', 'working', '작업 중', '작업중', '진행중'].includes(s)) return 'in_progress';
  if (['done', 'completed', 'finished', '완료'].includes(s)) return 'done';
  return null;
};

// 배포 워크플로가 마이그레이션을 적용하지 않으므로 테이블을 멱등하게 만든다(모듈 캐시로 1회만).
let tablesReady = null;
function ensureTables(env) {
  if (!tablesReady) {
    tablesReady = (async () => {
      await run(env, `CREATE TABLE IF NOT EXISTS work_orders (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        assignee_id TEXT,
        created_by TEXT NOT NULL,
        due_at TEXT,
        started_at TEXT,
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      await run(env, `CREATE TABLE IF NOT EXISTS work_order_comments (
        id TEXT PRIMARY KEY,
        work_order_id TEXT NOT NULL,
        author_id TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'comment',
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`);
      await run(env, 'CREATE INDEX IF NOT EXISTS idx_work_orders_status ON work_orders(status, updated_at)');
      await run(env, 'CREATE INDEX IF NOT EXISTS idx_work_order_comments_order ON work_order_comments(work_order_id, created_at)');
    })().catch((e) => { tablesReady = null; throw e; });
  }
  return tablesReady;
}

const DISPLAY = "COALESCE(NULLIF(p.preferred_name,''),NULLIF(p.full_name,''),p.name,'')";
const ORDER_SELECT = `
  SELECT w.id, w.title, w.body, w.status, w.due_at, w.started_at, w.completed_at,
         w.created_at, w.updated_at,
         w.assignee_id, ap.login_id AS assignee_login_id, ${DISPLAY.replaceAll('p.', 'ap.')} AS assignee_name,
         w.created_by, cp.login_id AS creator_login_id, ${DISPLAY.replaceAll('p.', 'cp.')} AS creator_name,
         (SELECT COUNT(*) FROM work_order_comments c WHERE c.work_order_id=w.id AND c.kind='comment') AS comment_count
    FROM work_orders w
    LEFT JOIN profiles ap ON ap.id=w.assignee_id
    LEFT JOIN profiles cp ON cp.id=w.created_by`;

const present = (r) => (r ? { ...r, status_label: STATUS_LABEL[r.status] ?? r.status } : r);

async function profileByLogin(env, loginId) {
  if (!loginId) return null;
  return first(env,
    `SELECT id, login_id, ${DISPLAY} AS display_name FROM profiles p
      WHERE lower(p.login_id)=? AND p.membership_status='approved' AND p.employment_status<>'resigned'`,
    String(loginId).trim().toLowerCase());
}

async function getOrder(env, id) {
  const row = await first(env, `${ORDER_SELECT} WHERE w.id=?`, id);
  if (!row) fail(404, '작업지시서를 찾을 수 없습니다.', 'work_order_not_found');
  return present(row);
}

async function addComment(env, orderId, authorId, body, kind = 'comment') {
  const id = uuid();
  await run(env,
    'INSERT INTO work_order_comments (id,work_order_id,author_id,kind,body,created_at) VALUES (?,?,?,?,?,?)',
    id, orderId, authorId, kind, body, nowIso());
  return id;
}

async function listMembers(env) {
  return all(env,
    `SELECT p.id, p.login_id, ${DISPLAY} AS display_name, d.name AS department_name, p.member_type
       FROM profiles p LEFT JOIN departments d ON d.id=p.department_id
      WHERE p.membership_status='approved' AND p.employment_status<>'resigned'
      ORDER BY p.login_id`);
}

export function register(router) {
  const bases = ['/api/gw/work-orders', '/api/gw/ai/work-orders'];
  for (const base of bases) {
    // 목록: ?status=pending|in_progress|done &assignee=me|<login_id> &q=검색어
    router.add('GET', base, async (ctx) => {
      await ensureTables(ctx.env);
      const { user } = await requireMember(ctx);
      const where = [];
      const args = [];
      const status = normalizeStatus(ctx.query.status);
      if (ctx.query.status && !status) fail(400, '상태 값이 올바르지 않습니다.', 'invalid_status');
      if (status) { where.push('w.status=?'); args.push(status); }
      if (ctx.query.assignee === 'me') { where.push('w.assignee_id=?'); args.push(user.id); }
      else if (ctx.query.assignee) {
        const p = await profileByLogin(ctx.env, ctx.query.assignee);
        where.push('w.assignee_id=?'); args.push(p?.id ?? '__none__');
      }
      if (ctx.query.q) { where.push('(w.title LIKE ? OR w.body LIKE ?)'); args.push(`%${ctx.query.q}%`, `%${ctx.query.q}%`); }
      const rows = await all(ctx.env,
        `${ORDER_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          ORDER BY CASE w.status WHEN 'in_progress' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, w.updated_at DESC
          LIMIT 200`, ...args);
      const counts = await all(ctx.env, 'SELECT status, COUNT(*) AS n FROM work_orders GROUP BY status');
      return {
        work_orders: rows.map(present),
        counts: Object.fromEntries(WORK_ORDER_STATUSES.map((s) => [s, counts.find((c) => c.status === s)?.n ?? 0])),
        members: await listMembers(ctx.env),
        me: user.id,
      };
    });

    // 등록
    router.add('POST', base, async (ctx) => {
      await ensureTables(ctx.env);
      const { user } = await requireMember(ctx);
      const body = await ctx.body();
      const title = String(body.title ?? '').trim();
      if (!title) fail(400, '제목이 필요합니다.', 'title_required');
      let assigneeId = null;
      if (body.assignee_login_id || body.assignee_id) {
        const p = body.assignee_id
          ? await first(ctx.env, 'SELECT id, login_id FROM profiles WHERE id=?', body.assignee_id)
          : await profileByLogin(ctx.env, body.assignee_login_id);
        if (!p) fail(404, '담당자를 찾을 수 없습니다.', 'assignee_not_found');
        assigneeId = p.id;
      }
      const status = normalizeStatus(body.status) ?? 'pending';
      const id = uuid();
      const now = nowIso();
      await run(ctx.env,
        `INSERT INTO work_orders (id,title,body,status,assignee_id,created_by,due_at,started_at,completed_at,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        id, title.slice(0, 200), String(body.body ?? '').slice(0, 20000), status, assigneeId, user.id,
        body.due_at || null, status === 'in_progress' ? now : null, status === 'done' ? now : null, now, now);
      await addComment(ctx.env, id, user.id, `작업지시서 등록 · 상태 ${STATUS_LABEL[status]}`, 'status');
      return getOrder(ctx.env, id);
    });

    // 상세 + 댓글·상태 이력
    router.add('GET', `${base}/:id`, async (ctx) => {
      await ensureTables(ctx.env);
      await requireMember(ctx);
      const order = await getOrder(ctx.env, ctx.params.id);
      const comments = await all(ctx.env,
        `SELECT c.id, c.kind, c.body, c.created_at, c.author_id, p.login_id AS author_login_id,
                ${DISPLAY} AS author_name
           FROM work_order_comments c LEFT JOIN profiles p ON p.id=c.author_id
          WHERE c.work_order_id=? ORDER BY c.created_at ASC, c.rowid ASC`, ctx.params.id);
      return { ...order, comments };
    });

    // 수정: 상태 변경·담당자 지정·제목/내용/마감
    router.add('PATCH', `${base}/:id`, async (ctx) => {
      await ensureTables(ctx.env);
      const { user } = await requireMember(ctx);
      const before = await getOrder(ctx.env, ctx.params.id);
      const body = await ctx.body();
      const sets = [];
      const args = [];
      const notes = [];
      if (body.status !== undefined) {
        const status = normalizeStatus(body.status);
        if (!status) fail(400, '상태 값이 올바르지 않습니다.', 'invalid_status');
        if (status !== before.status) {
          sets.push('status=?'); args.push(status);
          if (status === 'in_progress' && !before.started_at) { sets.push('started_at=?'); args.push(nowIso()); }
          if (status === 'done') { sets.push('completed_at=?'); args.push(nowIso()); }
          if (status !== 'done' && before.status === 'done') sets.push('completed_at=NULL');
          notes.push(`상태 변경: ${STATUS_LABEL[before.status]} → ${STATUS_LABEL[status]}`);
        }
      }
      if (body.assignee_login_id !== undefined || body.assignee_id !== undefined) {
        let assigneeId = null;
        let assigneeName = '미지정';
        const wanted = body.assignee_id || body.assignee_login_id;
        if (wanted) {
          const p = body.assignee_id
            ? await first(ctx.env, `SELECT id, login_id, ${DISPLAY} AS display_name FROM profiles p WHERE id=?`, body.assignee_id)
            : await profileByLogin(ctx.env, body.assignee_login_id);
          if (!p) fail(404, '담당자를 찾을 수 없습니다.', 'assignee_not_found');
          assigneeId = p.id; assigneeName = p.display_name || p.login_id;
        }
        if (assigneeId !== before.assignee_id) {
          sets.push('assignee_id=?'); args.push(assigneeId);
          notes.push(`담당자 지정: ${assigneeName}`);
        }
      }
      if (body.title !== undefined) {
        const title = String(body.title).trim();
        if (!title) fail(400, '제목이 필요합니다.', 'title_required');
        sets.push('title=?'); args.push(title.slice(0, 200));
      }
      if (body.body !== undefined) { sets.push('body=?'); args.push(String(body.body).slice(0, 20000)); }
      if (body.due_at !== undefined) { sets.push('due_at=?'); args.push(body.due_at || null); }
      if (sets.length) {
        sets.push('updated_at=?'); args.push(nowIso(), ctx.params.id);
        await run(ctx.env, `UPDATE work_orders SET ${sets.join(', ')} WHERE id=?`, ...args);
      }
      for (const note of notes) await addComment(ctx.env, ctx.params.id, user.id, note, 'status');
      if (body.comment) await addComment(ctx.env, ctx.params.id, user.id, String(body.comment).slice(0, 5000));
      return getOrder(ctx.env, ctx.params.id);
    });

    // 댓글
    router.add('POST', `${base}/:id/comments`, async (ctx) => {
      await ensureTables(ctx.env);
      const { user } = await requireMember(ctx);
      await getOrder(ctx.env, ctx.params.id);
      const body = await ctx.body();
      const text = String(body.body ?? body.comment ?? '').trim();
      if (!text) fail(400, '댓글 내용이 필요합니다.', 'comment_required');
      const id = await addComment(ctx.env, ctx.params.id, user.id, text.slice(0, 5000));
      await run(ctx.env, 'UPDATE work_orders SET updated_at=? WHERE id=?', nowIso(), ctx.params.id);
      return { id, work_order_id: ctx.params.id };
    });
  }
}
