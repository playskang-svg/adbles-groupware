-- 작업 보드 (애디-015). api/lib/aiTasks.js 가 멱등 생성·시트 시드도 함께 한다.
-- 원본은 ai_tasks, 노션은 단방향 사본이다.
CREATE TABLE IF NOT EXISTS ai_tasks (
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
);
CREATE INDEX IF NOT EXISTS idx_ai_tasks_status ON ai_tasks(status, updated_at);
CREATE INDEX IF NOT EXISTS idx_ai_tasks_owner ON ai_tasks(owner_login_id, status, updated_at);
CREATE TABLE IF NOT EXISTS ai_task_events (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES ai_tasks(id),
  task_no TEXT NOT NULL DEFAULT '',
  actor_login_id TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_task_events_task ON ai_task_events(task_id, created_at);
