// 작업 보드(ai_tasks) 저장소 (애디-015).
// 대표님 지시(2026-12-22)로 구글 시트 보드 대신 애그넷 안에서 AI 작업·상태를
// 관리한다. 원본은 D1 ai_tasks 이고 노션은 단방향 사본이다(notionSync.js).
// 배포 워크플로가 D1 마이그레이션을 적용하지 않으므로 테이블·시드를
// 코드에서 멱등하게 맞춘다(ensureAiTeam·ensureIdeaBoard 와 같은 방식).
// 기존 게시판·계정·시트는 건드리지 않는다(추가만).
import { all, batch, first, nowIso, run, stmt, uuid } from './db.js';
import { roleAtLeast } from './auth.js';
import { AI_TASKS_SEED } from './aiTasksSeed.js';
import { syncAiTaskToNotion } from './notionSync.js';

export { AI_TASK_STATUSES } from './aiTaskSheet.js';
import { AI_TASK_STATUSES } from './aiTaskSheet.js';

// 남의 작업까지 고칠 수 있는 조정 담당. 관리자(super_admin·admin)도 포함된다.
export const AI_TASK_COORDINATORS = ['jindallae', 'psaksg'];

const STATUS_ALIASES = {
  pending: '대기', todo: '대기', waiting: '대기', '대기': '대기',
  in_progress: '진행중', doing: '진행중', working: '진행중', '진행중': '진행중',
  done: '완료', completed: '완료', finished: '완료', '완료': '완료',
  blocked: '막힘', '막힘': '막힘',
  hold: '보류', on_hold: '보류', paused: '보류', '보류': '보류',
};
export const normalizeAiTaskStatus = (v) => STATUS_ALIASES[String(v ?? '').trim().toLowerCase()] ?? null;

let ensured = null;
export function ensureAiTasks(env) {
  if (!ensured) ensured = doEnsure(env).catch((e) => { ensured = null; throw e; });
  return ensured;
}

async function doEnsure(env) {
  await run(env, `CREATE TABLE IF NOT EXISTS ai_tasks (
    id TEXT PRIMARY KEY,
    task_no TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    owner_login_id TEXT NOT NULL DEFAULT '',
    owner_label TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '대기',
    due_date TEXT,
    result_url TEXT NOT NULL DEFAULT '',
    blocked_reason TEXT NOT NULL DEFAULT '',
    comment TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'aegnet',
    ceo_directive_id TEXT,
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    notion_page_id TEXT,
    notion_synced_at TEXT
  )`);
  await run(env, 'CREATE INDEX IF NOT EXISTS idx_ai_tasks_status ON ai_tasks(status, updated_at)');
  await run(env, 'CREATE INDEX IF NOT EXISTS idx_ai_tasks_owner ON ai_tasks(owner_login_id, status, updated_at)');
  await run(env, `CREATE TABLE IF NOT EXISTS ai_task_events (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES ai_tasks(id),
    task_no TEXT NOT NULL DEFAULT '',
    actor_login_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`);
  await run(env, 'CREATE INDEX IF NOT EXISTS idx_ai_task_events_task ON ai_task_events(task_id, created_at)');
  await run(env, 'CREATE INDEX IF NOT EXISTS idx_ai_task_events_actor ON ai_task_events(actor_login_id, created_at)');
  await seedSheetTasks(env);
}

// 시트 스냅샷 이관. task_no 기준 INSERT OR IGNORE 라 몇 번 실행해도
// 중복이 생기지 않고, 애그넷에서 고친 작업을 덮어쓰지 않는다.
async function seedSheetTasks(env) {
  const row = await first(env, "SELECT COUNT(*) AS n FROM ai_tasks WHERE source='sheet'");
  if ((row?.n ?? 0) >= AI_TASKS_SEED.length) return;
  const now = nowIso();
  const statements = AI_TASKS_SEED.map((t) => stmt(env,
    `INSERT OR IGNORE INTO ai_tasks
       (id,task_no,title,description,owner_login_id,owner_label,status,due_date,
        result_url,blocked_reason,comment,source,created_by,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    uuid(), t.task_no, t.title, t.description, t.owner_login_id, t.owner_label,
    t.status, t.due_date, t.result_url, t.blocked_reason, t.comment,
    'sheet', 'sheet-import', now, now));
  const results = await batch(env, statements);
  const imported = AI_TASKS_SEED.filter((_, i) => (results[i]?.meta?.changes ?? 0) > 0);
  if (imported.length) {
    const byNo = new Map(
      (await all(env, "SELECT id,task_no FROM ai_tasks WHERE source='sheet'"))
        .map((r) => [r.task_no, r.id]));
    await batch(env, imported
      .filter((t) => byNo.has(t.task_no))
      .map((t) => stmt(env,
        'INSERT INTO ai_task_events (id,task_id,task_no,actor_login_id,kind,body,created_at) VALUES (?,?,?,?,?,?,?)',
        uuid(), byNo.get(t.task_no), t.task_no, 'sheet-import', 'imported',
        '구글 시트 작업표에서 이관', now)));
  }
}

export async function myLoginId(env, userId) {
  const p = await first(env, 'SELECT login_id FROM profiles WHERE id=?', userId);
  return String(p?.login_id ?? '').trim().toLowerCase();
}

// 수정 권한: 담당 본인 + 진달래·용가리 + 관리자. 조회·코멘트는 전원.
export const canEditAiTask = (task, loginId, role) =>
  roleAtLeast(role, 'admin')
  || AI_TASK_COORDINATORS.includes(loginId)
  || (!!loginId && task.owner_login_id === loginId);

export async function getAiTask(env, idOrTaskNo) {
  return first(env, 'SELECT * FROM ai_tasks WHERE id=? OR task_no=?', idOrTaskNo, idOrTaskNo);
}

export async function recordAiTaskEvent(env, task, actorLoginId, kind, body = '') {
  await run(env,
    'INSERT INTO ai_task_events (id,task_id,task_no,actor_login_id,kind,body,created_at) VALUES (?,?,?,?,?,?,?)',
    uuid(), task.id, task.task_no, actorLoginId || '', kind, String(body ?? '').slice(0, 20000), nowIso());
}

// 노션 단방향 동기화를 백그라운드로 건다. 실패해도 응답을 막지 않는다.
// 페이지 id 가 새로 생기면 ai_tasks 에 저장해 다음부터 PATCH 로 맞춘다.
export function queueAiTaskNotionSync(ctx, task) {
  const job = (async () => {
    const pageId = await syncAiTaskToNotion(ctx.env, task);
    if (pageId) {
      await run(ctx.env,
        'UPDATE ai_tasks SET notion_page_id=?, notion_synced_at=? WHERE id=?',
        pageId, nowIso(), task.id).catch(() => {});
    }
  })().catch((e) => console.error('ai task notion queue', e?.message || e));
  if (ctx.execCtx?.waitUntil) ctx.execCtx.waitUntil(job);
  return job;
}

export const AI_TASK_STATUS_SET = new Set(AI_TASK_STATUSES);
