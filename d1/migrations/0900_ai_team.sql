-- AI팀 조직·계정·API 토큰 (2026-12-21). 실제 시딩은 api/lib/aiTeam.js 가 멱등하게 수행한다
-- (배포 워크플로가 D1 마이그레이션을 적용하지 않기 때문). 이 파일은 스키마 기록용이다.
CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'AI API 토큰', token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT, created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT, expires_at TEXT);
CREATE INDEX IF NOT EXISTS api_tokens_user_idx ON api_tokens(user_id, revoked_at);
