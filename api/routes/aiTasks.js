// 작업 보드 API (애디-015). 웹 화면(/groupware/tasks)과 AI API가 같은 핸들러를 쓴다.
//   웹:  /api/gw/tasks*
//   AI:  /api/gw/ai/tasks*  (AI 토큰 로그인 세션 또는 API 토큰 Bearer, 크롬 불필요)
// 인증은 requireMember. 조회·코멘트는 전원, 수정·상태변경은 담당 본인 +
// 진달래(jindallae)·용가리(psaksg)·관리자만. 생성은 전원(담당 지정 배정 가능).
// 생성·상태변경·코멘트 저장 시 노션 단방향 동기화를 백그라운드로 건다.
import { all, first, nowIso, run, uuid } from '../lib/db.js';
import { fail } from '../lib/http.js';
import { requireMember } from '../lib/auth.js';
import { AI_ONLINE_WINDOW_MS } from '../do/presence-db.js';
import {
  AI_TASK_STATUSES, canEditAiTask, ensureAiTasks, getAiTask, mergeCeoDirectives, myLoginId,
  normalizeAiTaskStatus, queueAiTaskNotionSync, recordAiTaskEvent,
} from '../lib/aiTasks.js';

const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const cleanLogin = (v) => clean(v, 60).toLowerCase();

async function presentWithEvents(env, task) {
  const events = await all(env,
    'SELECT id,actor_login_id,kind,body,created_at FROM ai_task_events WHERE task_id=? ORDER BY created_at ASC, rowid ASC LIMIT 500',
    task.id);
  return { ...task, events };
}

export function register(router) {
  const bases = ['/api/gw/ai/tasks', '/api/gw/tasks'];
  for (const base of bases) {
    // 접속자별 현재 작업 현황(대시보드 위젯). :id 보다 먼저 등록한다.
    router.add('GET', `${base}/presence-summary`, async (ctx) => {
      await ensureAiTasks(ctx.env);
      await requireMember(ctx);
      const profiles = await all(ctx.env,
        `SELECT p.login_id,
                COALESCE(NULLIF(p.preferred_name,''),NULLIF(p.full_name,''),p.name,'') AS display_name,
                p.role_label, p.last_seen_at, p.org_sort
           FROM profiles p
          WHERE p.member_type='ai' AND p.membership_status='approved'
            AND p.employment_status<>'resigned' AND p.login_id<>''
          ORDER BY p.org_sort, p.login_id`);
      const running = await all(ctx.env,
        `SELECT owner_login_id, task_no, title, updated_at FROM ai_tasks
          WHERE status='진행중' AND owner_login_id<>''
          ORDER BY updated_at DESC`);
      const counts = await all(ctx.env,
        `SELECT owner_login_id, status, COUNT(*) AS n FROM ai_tasks
          WHERE owner_login_id<>'' GROUP BY owner_login_id, status`);
      const lastEvents = await all(ctx.env,
        `SELECT actor_login_id, MAX(created_at) AS at FROM ai_task_events
          WHERE actor_login_id<>'' GROUP BY actor_login_id`);
      const now = Date.now();
      const currentByOwner = new Map();
      for (const t of running) {
        if (!currentByOwner.has(t.owner_login_id)) currentByOwner.set(t.owner_login_id, t);
      }
      const countsByOwner = new Map();
      for (const c of counts) {
        if (!countsByOwner.has(c.owner_login_id)) countsByOwner.set(c.owner_login_id, {});
        countsByOwner.get(c.owner_login_id)[c.status] = c.n;
      }
      const eventByActor = new Map(lastEvents.map((e) => [e.actor_login_id, e.at]));
      const members = profiles.map((p) => {
        const current = currentByOwner.get(p.login_id) ?? null;
        const lastActivity = [current?.updated_at, eventByActor.get(p.login_id), p.last_seen_at]
          .filter(Boolean).sort().at(-1) ?? null;
        return {
          login_id: p.login_id,
          display_name: p.display_name || p.login_id,
          role_label: p.role_label ?? '',
          online: !!p.last_seen_at && now - Date.parse(p.last_seen_at) < AI_ONLINE_WINDOW_MS,
          last_seen_at: p.last_seen_at ?? null,
          last_activity_at: lastActivity,
          current_task: current
            ? { task_no: current.task_no, title: current.title, updated_at: current.updated_at }
            : null,
          counts: Object.fromEntries(
            AI_TASK_STATUSES.map((s) => [s, countsByOwner.get(p.login_id)?.[s] ?? 0])),
        };
      });
      members.sort((a, b) => Number(b.online) - Number(a.online));
      return { members, online_window_ms: AI_ONLINE_WINDOW_MS, at: nowIso() };
    });

    // 목록: 기본 내 할 일. ?all=1 전체, ?owner_login_id=adi, ?status=진행중,
    // ?ceo_directive_id=... 대표님 지시 연결 건, ?q=검색어
    router.add('GET', base, async (ctx) => {
      await ensureAiTasks(ctx.env);
      // 새 대표님 지시가 생겼으면 목록 조회 때 병합을 맞춘다(멱등, 애디-018).
      await mergeCeoDirectives(ctx.env).catch(() => {});
      const { user, role } = await requireMember(ctx);
      const me = await myLoginId(ctx.env, user.id);
      const where = [];
      const args = [];
      const status = ctx.query.status ? normalizeAiTaskStatus(ctx.query.status) : null;
      if (ctx.query.status && !status) fail(400, '상태 값이 올바르지 않습니다.', 'invalid_status');
      if (status) { where.push('status=?'); args.push(status); }
      if (ctx.query.owner_login_id) {
        where.push('owner_login_id=?'); args.push(cleanLogin(ctx.query.owner_login_id));
      } else if (ctx.query.all !== '1' && ctx.query.all !== 'true') {
        where.push('owner_login_id=?'); args.push(me);
      }
      if (ctx.query.ceo_directive_id) {
        where.push('ceo_directive_id=?'); args.push(clean(ctx.query.ceo_directive_id, 100));
      }
      if (ctx.query.filter === 'ceo') {
        where.push('ceo_directive_id IS NOT NULL');
      }
      if (ctx.query.q) {
        where.push('(task_no LIKE ? OR title LIKE ? OR owner_label LIKE ?)');
        const like = `%${clean(ctx.query.q, 100)}%`;
        args.push(like, like, like);
      }
      const limit = Math.min(Math.max(Number(ctx.query.limit) || 300, 1), 500);
      const rows = await all(ctx.env,
        `SELECT * FROM ai_tasks ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
          ORDER BY CASE status WHEN '진행중' THEN 0 WHEN '막힘' THEN 1 WHEN '대기' THEN 2 WHEN '보류' THEN 3 ELSE 4 END,
                   (due_date IS NULL OR due_date=''), due_date, updated_at DESC
          LIMIT ?`, ...args, limit);
      const countRows = await all(ctx.env,
        'SELECT status, COUNT(*) AS n FROM ai_tasks GROUP BY status');
      const owners = await all(ctx.env,
        `SELECT owner_login_id, MAX(owner_label) AS owner_label, COUNT(*) AS n
           FROM ai_tasks GROUP BY owner_login_id ORDER BY n DESC`);
      return {
        tasks: rows.map((t) => ({ ...t, can_edit: canEditAiTask(t, me, role) })),
        counts: Object.fromEntries(
          AI_TASK_STATUSES.map((s) => [s, countRows.find((c) => c.status === s)?.n ?? 0])),
        owners,
        ceo_count: (await first(ctx.env,
          'SELECT COUNT(*) AS n FROM ai_tasks WHERE ceo_directive_id IS NOT NULL'))?.n ?? 0,
        me,
      };
    });

    // 단건: id(uuid) 또는 task_no(예: 애디-015) 모두 받는다. 코멘트 이력 포함.
    router.add('GET', `${base}/:id`, async (ctx) => {
      await ensureAiTasks(ctx.env);
      const { user, role } = await requireMember(ctx);
      const task = await getAiTask(ctx.env, ctx.params.id);
      if (!task) fail(404, '작업을 찾을 수 없습니다.', 'task_not_found');
      const me = await myLoginId(ctx.env, user.id);
      return { ...(await presentWithEvents(ctx.env, task)), can_edit: canEditAiTask(task, me, role) };
    });

    // 생성: title 필수. task_no 생략 시 자동 발급, 중복이면 409.
    router.add('POST', base, async (ctx) => {
      await ensureAiTasks(ctx.env);
      const { user } = await requireMember(ctx);
      const me = await myLoginId(ctx.env, user.id);
      const body = await ctx.body();
      const title = clean(body.title, 300);
      if (!title) fail(400, '작업명이 필요합니다.', 'title_required');
      const status = body.status === undefined || body.status === ''
        ? '대기' : normalizeAiTaskStatus(body.status);
      if (!status) fail(400, '상태 값이 올바르지 않습니다.', 'invalid_status');
      const owner = body.owner_login_id === undefined ? me : cleanLogin(body.owner_login_id);
      if (owner && !/^[a-z0-9_.-]+$/.test(owner)) {
        fail(400, '담당 아이디 형식이 올바르지 않습니다.', 'invalid_owner');
      }
      let taskNo = clean(body.task_no, 60);
      if (taskNo) {
        const dup = await first(ctx.env, 'SELECT id FROM ai_tasks WHERE task_no=?', taskNo);
        if (dup) fail(409, '이미 있는 작업번호입니다.', 'task_no_duplicate');
      } else {
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
        taskNo = `작업-${stamp}-${uuid().slice(0, 4)}`;
      }
      const id = uuid();
      const now = nowIso();
      await run(ctx.env,
        `INSERT INTO ai_tasks
           (id,task_no,title,description,owner_login_id,owner_label,status,due_date,
            result_url,blocked_reason,comment,source,ceo_directive_id,
            created_by,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, taskNo, title, clean(body.description, 20000), owner,
        clean(body.owner_label, 200) || owner, status,
        clean(body.due_date, 60) || null, clean(body.result_url, 1000),
        clean(body.blocked_reason, 5000), clean(body.comment, 20000),
        'aegnet', clean(body.ceo_directive_id, 100) || null, me || user.id, now, now);
      const task = await getAiTask(ctx.env, id);
      await recordAiTaskEvent(ctx.env, task, me, 'created', title);
      queueAiTaskNotionSync(ctx, task);
      return presentWithEvents(ctx.env, task);
    });

    // 수정·상태변경: 담당 본인 + 진달래·용가리·관리자만.
    router.add('PATCH', `${base}/:id`, async (ctx) => {
      await ensureAiTasks(ctx.env);
      const { user, role } = await requireMember(ctx);
      const me = await myLoginId(ctx.env, user.id);
      const task = await getAiTask(ctx.env, ctx.params.id);
      if (!task) fail(404, '작업을 찾을 수 없습니다.', 'task_not_found');
      if (!canEditAiTask(task, me, role)) {
        fail(403, '담당 본인과 진달래·용가리·관리자만 수정할 수 있습니다.', 'forbidden');
      }
      const body = await ctx.body();
      const sets = [];
      const args = [];
      const set = (col, value) => { sets.push(`${col}=?`); args.push(value); };
      let statusChanged = null;
      if (body.status !== undefined) {
        const status = normalizeAiTaskStatus(body.status);
        if (!status) fail(400, '상태 값이 올바르지 않습니다.', 'invalid_status');
        if (status !== task.status) statusChanged = status;
        set('status', status);
      }
      if (body.title !== undefined) {
        const title = clean(body.title, 300);
        if (!title) fail(400, '작업명이 필요합니다.', 'title_required');
        set('title', title);
      }
      if (body.description !== undefined) set('description', clean(body.description, 20000));
      if (body.owner_login_id !== undefined) {
        const owner = cleanLogin(body.owner_login_id);
        if (owner && !/^[a-z0-9_.-]+$/.test(owner)) {
          fail(400, '담당 아이디 형식이 올바르지 않습니다.', 'invalid_owner');
        }
        set('owner_login_id', owner);
      }
      if (body.owner_label !== undefined) set('owner_label', clean(body.owner_label, 200));
      if (body.due_date !== undefined) set('due_date', clean(body.due_date, 60) || null);
      if (body.result_url !== undefined) set('result_url', clean(body.result_url, 1000));
      if (body.blocked_reason !== undefined) set('blocked_reason', clean(body.blocked_reason, 5000));
      if (body.ceo_directive_id !== undefined) {
        set('ceo_directive_id', clean(body.ceo_directive_id, 100) || null);
      }
      const comment = body.comment === undefined ? '' : clean(body.comment, 20000);
      if (comment) set('comment', comment);
      if (!sets.length) return presentWithEvents(ctx.env, task);
      set('updated_at', nowIso());
      args.push(task.id);
      await run(ctx.env, `UPDATE ai_tasks SET ${sets.join(', ')} WHERE id=?`, ...args);
      const updated = await getAiTask(ctx.env, task.id);
      if (statusChanged) {
        await recordAiTaskEvent(ctx.env, updated, me, 'status', `${task.status} → ${statusChanged}`);
      }
      if (comment) await recordAiTaskEvent(ctx.env, updated, me, 'comment', comment);
      if (!statusChanged && !comment) {
        await recordAiTaskEvent(ctx.env, updated, me, 'updated', '');
      }
      queueAiTaskNotionSync(ctx, updated);
      return presentWithEvents(ctx.env, updated);
    });

    // 코멘트 추가: 전원 가능(작성자 기록). 최근 코멘트 칸도 함께 갱신한다.
    router.add('POST', `${base}/:id/comments`, async (ctx) => {
      await ensureAiTasks(ctx.env);
      const { user } = await requireMember(ctx);
      const me = await myLoginId(ctx.env, user.id);
      const task = await getAiTask(ctx.env, ctx.params.id);
      if (!task) fail(404, '작업을 찾을 수 없습니다.', 'task_not_found');
      const body = await ctx.body();
      const text = clean(body.body ?? body.comment, 20000);
      if (!text) fail(400, '코멘트 내용이 필요합니다.', 'comment_required');
      const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 16);
      const line = `[${stamp} ${me || 'member'}] ${text}`;
      await run(ctx.env,
        'UPDATE ai_tasks SET comment=?, updated_at=? WHERE id=?', line, nowIso(), task.id);
      const updated = await getAiTask(ctx.env, task.id);
      await recordAiTaskEvent(ctx.env, updated, me, 'comment', text);
      queueAiTaskNotionSync(ctx, updated);
      return presentWithEvents(ctx.env, updated);
    });
  }
}
