-- 사내레터(직원 쪽지): 한 명이 한 명에게 보내는 짧은 글. 받은 사람만 읽음 표시를 바꾼다.
-- 보낸 사람·받은 사람 각자 지울 수 있게 삭제 표시를 따로 둔다(한쪽이 지워도 다른 쪽 목록에는 남는다).
CREATE TABLE IF NOT EXISTS letters (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL CHECK (length(body) >= 1),
  created_at TEXT NOT NULL,
  read_at TEXT,
  sender_deleted_at TEXT,
  receiver_deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS letters_receiver_idx ON letters(receiver_id, receiver_deleted_at, created_at);
CREATE INDEX IF NOT EXISTS letters_sender_idx ON letters(sender_id, sender_deleted_at, created_at);
CREATE INDEX IF NOT EXISTS letters_unread_idx ON letters(receiver_id, read_at, receiver_deleted_at);
