-- 작업지시서 (배포 워크플로가 마이그레이션을 적용하지 않아 코드도 멱등하게 만든다)
CREATE TABLE IF NOT EXISTS work_orders (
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
);
CREATE TABLE IF NOT EXISTS work_order_comments (
  id TEXT PRIMARY KEY,
  work_order_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'comment',
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_work_orders_status ON work_orders(status, updated_at);
CREATE INDEX IF NOT EXISTS idx_work_order_comments_order ON work_order_comments(work_order_id, created_at);
