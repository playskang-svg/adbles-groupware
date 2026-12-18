-- 그룹톡(직원 메신저): 대화방 구조(재경톡 0400~0505 최종형을 한 번에 만든다).
--  - chat_rooms: 1:1(direct)과 그룹(group). direct 방은 direct_key("작은id:큰id")가 유일해서 같은 두 사람은 방이 하나뿐이다.
--  - chat_room_members.last_read_at 보다 늦게 온 남의 메시지가 "안 읽은 메시지"다.
--  - chat_messages: 첨부는 저장소 키(attachment_key)와 이름·종류·크기만 적는다. 30일 뒤 매일 정리 작업이 지운다.
CREATE TABLE IF NOT EXISTS chat_rooms (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('direct','group')),
  name TEXT,
  direct_key TEXT UNIQUE,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  last_message_at TEXT,
  last_message_preview TEXT
);
CREATE INDEX IF NOT EXISTS chat_rooms_last_idx ON chat_rooms(last_message_at);

CREATE TABLE IF NOT EXISTS chat_room_members (
  room_id TEXT NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TEXT NOT NULL,
  last_read_at TEXT NOT NULL,
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS chat_room_members_user_idx ON chat_room_members(user_id);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK (length(content) >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  attachment_key TEXT,
  attachment_name TEXT,
  attachment_type TEXT,
  attachment_size INTEGER
);
CREATE INDEX IF NOT EXISTS chat_messages_room_idx ON chat_messages(room_id, created_at);
CREATE INDEX IF NOT EXISTS chat_messages_sender_idx ON chat_messages(sender_id, created_at);
CREATE INDEX IF NOT EXISTS chat_messages_created_idx ON chat_messages(created_at);
