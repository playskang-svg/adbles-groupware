// 작업 보드 API (애디-015). 웹 화면(/groupware/tasks)과 AI API가 같은 핸들러를 쓴다.
//   웹:  /api/gw/tasks*
//   AI:  /api/gw/ai/tasks*  (AI 토큰 로그인 세션 또는 API 토큰 Bearer, 크롬 불필요)
// 인증은 requireMember. 조회·코멘트는 전원, 수정·상태변경은 담당 본인 +
// 진달래(jindallae)·용가리(psaksg)·관리자만. 생성은 전원(담당 지정 배정 가능).
// 생성·상태변경·코멘트 저장 시 노션 단방향 동기화를 백그라운드로 건다.
// 애디-018: 대표 지시(ceo_directives)를 통합 뷰로 합쳐 보여 준다. 원본은
// ceo_directives 그대로 두고 중복 레코드를 만들지 않으며, 대표 지시 항목
// (id 'ceo:<uuid>', is_ceo_directive=true, source='ceo')의 수정·코멘트는
// ceo_directives 로 위임한다. ?filter=ceo 는 대표 지시만, ?ceo_directive_id=
// 는 기존대로 연결된 ai_tasks 만 돌려준다.
import { all, first, nowIso, run, uuid } from '../lib/db.js';
import { fail } from '../lib/http.js';
import { requireMember } from '../lib/auth.js';
import { AI_ONLINE_WINDOW_MS } from '../do/presence-db.js';
import {
  AI_TASK_STATUSES, canEditAiTask, ensureAiTasks, getAiTask, myLoginId,
  normalizeAiTaskStatus, queueAiTaskNotionSync, recordAiTaskEvent,
} from '../lib/aiTasks.js';
import {
  TASK_STATUS_TO_CEO, ceoDirectiveAsTask, createCeoDirectiveRow,
  ensureCeoDirectives, getCeoDirectiveRow, listCeoDirectiveRows,
  updateCeoDirectiveRow,
} from './ceoDirectives.js';

const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const cleanLogin = (v) => clean(v, 60).toLowerCase();

const STATUS_RANK = { '진행중': 0, '막힘': 1, '대기': 2, '보류': 3, '완료': 4 };
const sortBoardRows = (rows) => rows.sort((a, b) =>
  (STATUS_RANK[a.status] ?? 4) - (STATUS_RANK[b.status] ?? 4)
  || Number(!a.due_date) - Number(!b.due_date)
  || String(a.due_date ?? '').localeCompare(String(b.due_date ?? ''))
  || String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')));

const presentTask = (t, me, role) => ({
  ...t,
  is_ceo_directive: false,
  is_ceo_linked: !!t.ceo_directive_id,
  can_edit: canEditAiTask(t, me, role),
});

// 'ceo:<uuid>' 또는 대표 지시 원본 uuid 면 그 행을, 아니면 null 을 돌려준다.
async function findCeoDirective(env, idOrTaskNo) {
  const raw = String(idOrTaskNo ?? '');
  const id = raw.startsWith('ceo:') ? raw.slice(4) : raw;
  if (!id) return null;
  const row = await getCeoDirectiveRow(env, id);
  return row ?? null;
}
const presentCeo = (row, me, role) => ceoDirectiveAsTask(
  row, canEditAiTask({ owner_login_id: row.assignee_login_id ?? '' }, me, role));

const OWNER_DISPLAY_NAME_SQL = `COALESCE(NULLIF(p.preferred_name,''),NULLIF(p.full_name,''),NULLIF(p.name,''))`;

async function ownerDisplayName(env, loginId) {
  if (!loginId) return null;
  const row = await first(env,
    `SELECT ${OWNER_DISPLAY_NAME_SQL} AS owner_display_name
       FROM profiles p WHERE lower(p.login_id)=lower(?) LIMIT 1`, loginId);
  return row?.owner_display_name || null;
}

async function presentWithEvents(env, task) {
  const [events, displayName] = await Promise.all([
    all(env,
      'SELECT id,actor_login_id,kind,body,created_at FROM ai_task_events WHERE task_id=? ORDER BY created_at ASC, rowid ASC LIMIT 500',
      task.id),
    ownerDisplayName(env, task.owner_login_id),
  ]);
  // 담당자 표시는 저장된 owner_label보다 프로필 최신 표시명을 우선한다(애디-019 후속).
  // 기존 owner_label과 API 계약은 유지하고 owner_display_name만 추가한다.
  return { ...task, owner_display_name: displayName, events };
}

// 접속자 목록용 짧은 작업 제목(애디-022): 대괄호 접두·괄호 부연을 떼고 24자로 줄인다.
export function shortenTaskTitle(title) {
  let t = String(title ?? '').trim();
  t = t.replace(/^\[[^\]]*\]\s*/g, '');
  t = t.split(/[(（\[]/)[0].trim();
  t = t.split(/\s*[·:：|]\s*/)[0].trim() || t;
  if (t.length > 24) t = `${t.slice(0, 24).trim()}…`;
  return t;
}

export function register(router) {
  const bases = ['/api/gw/ai/tasks', '/api/gw/tasks'];
  for (const base of bases) {
    // 접속자별 현재 작업 현황(대시보드 위젯). :id 보다 먼저 등록한다.
    router.add('GET', `${base}/presence-summary`, async (ctx) => {
      await Promise.all([ensureAiTasks(ctx.env), requireMember(ctx)]);
      const [profiles, running, counts, lastEvents] = await Promise.all([
        all(ctx.env,
          `SELECT p.login_id,
                  COALESCE(NULLIF(p.preferred_name,''),NULLIF(p.full_name,''),p.name,'') AS display_name,
                  p.role_label, p.company_email, p.last_seen_at, p.org_sort,
                  d.name AS department_name, d.sort_order AS department_sort
             FROM profiles p
             LEFT JOIN departments d ON d.id=p.department_id
            WHERE p.member_type='ai' AND p.membership_status='approved'
              AND p.employment_status<>'resigned' AND p.login_id<>''
            ORDER BY COALESCE(d.sort_order,999), p.org_sort, p.login_id`),
        all(ctx.env,
          `SELECT owner_login_id, task_no, title, updated_at FROM ai_tasks
            WHERE status='진행중' AND owner_login_id<>''
            ORDER BY updated_at DESC`),
        all(ctx.env,
          `SELECT owner_login_id, status, COUNT(*) AS n FROM ai_tasks
            WHERE owner_login_id<>'' GROUP BY owner_login_id, status`),
        all(ctx.env,
          `SELECT actor_login_id, MAX(created_at) AS at FROM ai_task_events
            WHERE actor_login_id<>'' GROUP BY actor_login_id`),
      ]);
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
          department_name: p.department_name ?? '',
          department_sort: p.department_sort ?? 999,
          org_sort: p.org_sort ?? 999,
          email: p.company_email ?? '',
          online: !!p.last_seen_at && now - Date.parse(p.last_seen_at) < AI_ONLINE_WINDOW_MS,
          last_seen_at: p.last_seen_at ?? null,
          last_activity_at: lastActivity,
          current_task: current
            ? { task_no: current.task_no, title: current.title, short_title: shortenTaskTitle(current.title), updated_at: current.updated_at }
            : null,
          counts: Object.fromEntries(
            AI_TASK_STATUSES.map((s) => [s, countsByOwner.get(p.login_id)?.[s] ?? 0])),
        };
      });
      // 팀(부서)별 소팅: 부서 순서는 그 부서 첫 멤버의 조직 순서로 정하고,
      // 부서 안에서는 조직 순서대로 둔다. 온라인/오프라인 구분은 화면이 한다.
      const deptRank = new Map();
      for (const m of members) {
        const key = m.department_name || '';
        if (!deptRank.has(key) || m.org_sort < deptRank.get(key)) deptRank.set(key, m.org_sort);
      }
      members.sort((a, b) => (deptRank.get(a.department_name || '') - deptRank.get(b.department_name || ''))
        || (a.org_sort - b.org_sort)
        || String(a.login_id).localeCompare(String(b.login_id)));
      return { members, online_window_ms: AI_ONLINE_WINDOW_MS, at: nowIso() };
    });

    // 목록: 기본 내 할 일. ?all=1 전체, ?owner_login_id=adi, ?status=진행중,
    // ?ceo_directive_id=... 대표님 지시 연결 건(기존 동작 유지), ?q=검색어,
    // ?filter=ceo 대표 지시만(애디-018). 그 밖에는 ai_tasks 와 대표 지시를
    // 합쳐 돌려준다(전체면 둘 다 전부, 담당 지정·내 할 일은 그 담당 것만).
    router.add('GET', base, async (ctx) => {
      const [, , { user, role }] = await Promise.all([
        ensureAiTasks(ctx.env),
        ensureCeoDirectives(ctx.env),
        requireMember(ctx),
      ]);
      const me = await myLoginId(ctx.env, user.id);
      const ceoOnly = ctx.query.filter === 'ceo' || ctx.query.source === 'ceo';
      const linkedOnly = !ceoOnly && !!ctx.query.ceo_directive_id;
      const status = ctx.query.status ? normalizeAiTaskStatus(ctx.query.status) : null;
      if (ctx.query.status && !status) fail(400, '상태 값이 올바르지 않습니다.', 'invalid_status');
      const ownerFilter = ctx.query.owner_login_id
        ? cleanLogin(ctx.query.owner_login_id)
        : (ceoOnly || ctx.query.all === '1' || ctx.query.all === 'true' ? null : me);
      const q = ctx.query.q ? clean(ctx.query.q, 100).toLowerCase() : '';

      const taskQuery = (() => {
        if (ceoOnly) return Promise.resolve([]);
        const where = [];
        const args = [];
        if (status) { where.push('t.status=?'); args.push(status); }
        if (ownerFilter !== null) { where.push('t.owner_login_id=?'); args.push(ownerFilter); }
        if (ctx.query.ceo_directive_id) {
          where.push('t.ceo_directive_id=?'); args.push(clean(ctx.query.ceo_directive_id, 100));
        }
        if (q) {
          where.push('(t.task_no LIKE ? OR t.title LIKE ? OR t.owner_label LIKE ? OR p.preferred_name LIKE ? OR p.full_name LIKE ? OR p.name LIKE ?)');
          const like = `%${clean(ctx.query.q, 100)}%`;
          args.push(like, like, like, like, like, like);
        }
        return all(ctx.env,
          `SELECT t.*, ${OWNER_DISPLAY_NAME_SQL} AS owner_display_name
             FROM ai_tasks t
             LEFT JOIN profiles p ON lower(p.login_id)=lower(t.owner_login_id)
            ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
            ORDER BY CASE t.status WHEN '진행중' THEN 0 WHEN '막힘' THEN 1 WHEN '대기' THEN 2 WHEN '보류' THEN 3 ELSE 4 END,
                     (t.due_date IS NULL OR t.due_date=''), t.due_date, t.updated_at DESC
            LIMIT 500`, ...args);
      })();

      const [taskRows, profileRows, ceoRowsAll, countRows, owners] = await Promise.all([
        taskQuery,
        all(ctx.env,
          `SELECT p.login_id, ${OWNER_DISPLAY_NAME_SQL} AS owner_display_name
             FROM profiles p WHERE p.login_id IS NOT NULL AND p.login_id<>''`),
        listCeoDirectiveRows(ctx.env),
        all(ctx.env, 'SELECT status, COUNT(*) AS n FROM ai_tasks GROUP BY status'),
        all(ctx.env,
          `SELECT t.owner_login_id, MAX(t.owner_label) AS owner_label,
                  ${OWNER_DISPLAY_NAME_SQL} AS owner_display_name, COUNT(*) AS n
             FROM ai_tasks t
             LEFT JOIN profiles p ON lower(p.login_id)=lower(t.owner_login_id)
            GROUP BY t.owner_login_id, owner_display_name ORDER BY n DESC`),
      ]);
      const displayByLogin = new Map(profileRows.map((p) => [String(p.login_id).toLowerCase(), p.owner_display_name || null]));
      let ceoRows = [];
      if (!linkedOnly) {
        ceoRows = ceoRowsAll.filter((r) => {
          const asTask = ceoDirectiveAsTask(r);
          if (status && asTask.status !== status) return false;
          if (ownerFilter !== null && asTask.owner_login_id !== ownerFilter) return false;
          if (ctx.query.ceo_directive_id && r.id !== clean(ctx.query.ceo_directive_id, 100)) return false;
          if (q && !`${asTask.task_no} ${asTask.title} ${asTask.owner_label} ${displayByLogin.get(String(asTask.owner_login_id || '').toLowerCase()) || ''}`.toLowerCase().includes(q)) return false;
          return true;
        });
      }

      const limit = Math.min(Math.max(Number(ctx.query.limit) || 300, 1), 500);
      const merged = sortBoardRows([
        ...taskRows.map((row) => presentTask(row, me, role)),
        ...ceoRows.map((row) => ({
          ...presentCeo(row, me, role),
          owner_display_name: displayByLogin.get(String(row.assignee_login_id || '').toLowerCase()) || null,
        })),
      ]).slice(0, limit);

      const taskCounts = Object.fromEntries(
        AI_TASK_STATUSES.map((s) => [s, countRows.find((c) => c.status === s)?.n ?? 0]));
      const ceoCounts = Object.fromEntries(AI_TASK_STATUSES.map((s) => [s, 0]));
      for (const r of ceoRowsAll) {
        const s = ceoDirectiveAsTask(r).status;
        if (s in ceoCounts) ceoCounts[s] += 1;
      }
      const taskTotal = Object.values(taskCounts).reduce((a, n) => a + n, 0);
      const ownerById = new Map(owners.map((o) => [o.owner_login_id, { ...o }]));
      for (const r of ceoRowsAll) {
        const id = r.assignee_login_id ?? '';
        const cur = ownerById.get(id) ?? { owner_login_id: id, owner_label: id, owner_display_name: displayByLogin.get(String(id).toLowerCase()) || null, n: 0 };
        cur.n += 1;
        if (!cur.owner_label) cur.owner_label = id;
        if (!cur.owner_display_name) cur.owner_display_name = displayByLogin.get(String(id).toLowerCase()) || null;
        ownerById.set(id, cur);
      }
      return {
        tasks: merged,
        counts: Object.fromEntries(
          AI_TASK_STATUSES.map((s) => [s, taskCounts[s] + ceoCounts[s]])),
        task_counts: taskCounts,
        ceo_counts: ceoCounts,
        total: taskTotal + ceoRowsAll.length,
        task_total: taskTotal,
        ceo_total: ceoRowsAll.length,
        owners: [...ownerById.values()].sort((a, b) => b.n - a.n),
        me,
      };
    });

    // 단건: id(uuid) 또는 task_no(예: 애디-015) 모두 받는다. 코멘트 이력 포함.
    // 대표 지시는 'ceo:<uuid>'(원본 uuid 도 허용)로 받아 같은 모양으로 돌려준다.
    router.add('GET', `${base}/:id`, async (ctx) => {
      await ensureAiTasks(ctx.env);
      const { user, role } = await requireMember(ctx);
      const me = await myLoginId(ctx.env, user.id);
      if (String(ctx.params.id).startsWith('ceo:')) {
        const row = await findCeoDirective(ctx.env, ctx.params.id);
        if (!row) fail(404, '대표 지시를 찾을 수 없습니다.', 'task_not_found');
        return { ...presentCeo(row, me, role), owner_display_name: await ownerDisplayName(ctx.env, row.assignee_login_id) };
      }
      const task = await getAiTask(ctx.env, ctx.params.id);
      if (!task) {
        const row = await findCeoDirective(ctx.env, ctx.params.id);
        if (row) return { ...presentCeo(row, me, role), owner_display_name: await ownerDisplayName(ctx.env, row.assignee_login_id) };
        fail(404, '작업을 찾을 수 없습니다.', 'task_not_found');
      }
      return {
        ...(await presentWithEvents(ctx.env, task)),
        is_ceo_directive: false,
        is_ceo_linked: !!task.ceo_directive_id,
        can_edit: canEditAiTask(task, me, role),
      };
    });

    // 생성: title 필수. task_no 생략 시 자동 발급, 중복이면 409.
    router.add('POST', base, async (ctx) => {
      await ensureAiTasks(ctx.env);
      const { user, role } = await requireMember(ctx);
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
      // 대표 지시로 등록하면 ceo_directives 원본에 넣는다(보드 통합 뷰에 바로 뜬다).
      if (body.source === 'ceo' || body.is_ceo_directive === true) {
        if (status === '보류') fail(400, '대표 지시는 보류 상태를 쓰지 않습니다.', 'invalid_status');
        const row = await createCeoDirectiveRow(ctx.env, {
          title,
          body: clean(body.description ?? body.body, 20000),
          status: TASK_STATUS_TO_CEO[status],
          assignee_login_id: owner,
          result_url: clean(body.result_url, 1000),
          note: clean(body.comment ?? body.note, 5000),
          due_at: clean(body.due_date ?? body.due_at, 60) || null,
        }, me || user.id);
        return presentCeo(row, me, role);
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
    // 대표 지시 항목은 ceo_directives 원본으로 위임한다(기존 ceo PATCH 계약은 그대로).
    router.add('PATCH', `${base}/:id`, async (ctx) => {
      await ensureAiTasks(ctx.env);
      const { user, role } = await requireMember(ctx);
      const me = await myLoginId(ctx.env, user.id);
      if (String(ctx.params.id).startsWith('ceo:')) {
        const row = await findCeoDirective(ctx.env, ctx.params.id);
        if (!row) fail(404, '대표 지시를 찾을 수 없습니다.', 'task_not_found');
        if (!canEditAiTask({ owner_login_id: row.assignee_login_id ?? '' }, me, role)) {
          fail(403, '담당 본인과 진달래·용가리·관리자만 수정할 수 있습니다.', 'forbidden');
        }
        const body = await ctx.body();
        const fields = {};
        if (body.status !== undefined) {
          const status = normalizeAiTaskStatus(body.status);
          if (!status || status === '보류') fail(400, '상태 값이 올바르지 않습니다.', 'invalid_status');
          fields.status = TASK_STATUS_TO_CEO[status];
        }
        if (body.title !== undefined) {
          const title = clean(body.title, 300);
          if (!title) fail(400, '작업명이 필요합니다.', 'title_required');
          fields.title = title;
        }
        if (body.description !== undefined) fields.body = clean(body.description, 20000);
        if (body.body !== undefined) fields.body = clean(body.body, 20000);
        if (body.owner_login_id !== undefined) {
          const owner = cleanLogin(body.owner_login_id);
          if (owner && !/^[a-z0-9_.-]+$/.test(owner)) {
            fail(400, '담당 아이디 형식이 올바르지 않습니다.', 'invalid_owner');
          }
          fields.assignee_login_id = owner;
        }
        if (body.assignee_login_id !== undefined) fields.assignee_login_id = cleanLogin(body.assignee_login_id);
        if (body.due_date !== undefined) fields.due_at = clean(body.due_date, 60) || null;
        if (body.due_at !== undefined) fields.due_at = clean(body.due_at, 60) || null;
        if (body.result_url !== undefined) fields.result_url = clean(body.result_url, 1000);
        // 막힌 점·코멘트는 대표 지시의 note 칸으로 간다. 빈 막힌 점으로 기존 note 를 지우지 않는다.
        if (body.comment !== undefined && clean(body.comment, 20000)) fields.note = clean(body.comment, 5000);
        if (body.note !== undefined) fields.note = clean(body.note, 5000);
        if (body.blocked_reason !== undefined && clean(body.blocked_reason, 5000)) {
          fields.note = clean(body.blocked_reason, 5000);
        }
        const updated = await updateCeoDirectiveRow(ctx.env, row.id, fields);
        return presentCeo(updated, me, role);
      }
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
      const { user, role } = await requireMember(ctx);
      const me = await myLoginId(ctx.env, user.id);
      if (String(ctx.params.id).startsWith('ceo:')) {
        const row = await findCeoDirective(ctx.env, ctx.params.id);
        if (!row) fail(404, '대표 지시를 찾을 수 없습니다.', 'task_not_found');
        const body = await ctx.body();
        const text = clean(body.body ?? body.comment, 20000);
        if (!text) fail(400, '코멘트 내용이 필요합니다.', 'comment_required');
        const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 16);
        const line = `[${stamp} ${me || 'member'}] ${text}`;
        const note = row.note ? `${row.note}\n${line}` : line;
        const updated = await updateCeoDirectiveRow(ctx.env, row.id, { note });
        return presentCeo(updated, me, role);
      }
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
