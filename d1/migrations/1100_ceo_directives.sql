-- 대표님 지시사항 (api/routes/ceoDirectives.js 가 멱등 생성도 함께 한다)
CREATE TABLE IF NOT EXISTS ceo_directives (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  assignee_login_id TEXT NOT NULL DEFAULT '',
  result_url TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  due_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ceo_directives_status ON ceo_directives(status, updated_at);
