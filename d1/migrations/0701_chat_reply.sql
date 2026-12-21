-- 커뮤니케이션 답장·이모지 반응 (확장만, 기존 데이터 유지).
-- 배포가 마이그레이션을 적용하지 않아 api/routes/chat.js·aiTeam.js 가 같은 열·표를 멱등하게 만든다.
ALTER TABLE chat_messages ADD COLUMN reply_to_id TEXT;
CREATE TABLE IF NOT EXISTS chat_message_reactions (
  message_id TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);
CREATE INDEX IF NOT EXISTS chat_reactions_message_idx ON chat_message_reactions(message_id);
