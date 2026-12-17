-- 공용 메일함(그룹메일): 여러 직원이 같은 회사 메일 계정(예: 영업메일 contact@adbles.com)을 함께 본다.
--  - webmail_shared: 공용 메일 계정. user_id 칸은 메일함 ID(예: 'sales')이며 webmail_accounts 와 같은 모양이라 같은 코드를 쓴다.
--    비밀번호는 webmail_accounts 와 같이 암호화한 값(secret)만 둔다. 등록은 메일 관리자(sk)가 /webmail/admin/shared-link 로 한다.
--  - webmail_shared_members: 그 메일함을 볼 수 있는 직원. 지정된 사람만 E-mail 화면에서 '영업메일'로 전환할 수 있다.
CREATE TABLE IF NOT EXISTS webmail_shared (
  user_id TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  secret TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','relink')),
  signature TEXT NOT NULL DEFAULT '',
  notify INTEGER NOT NULL DEFAULT 1,
  last_uid INTEGER NOT NULL DEFAULT 0,
  uid_validity INTEGER NOT NULL DEFAULT 0,
  unseen INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webmail_shared_members (
  box_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (box_id, user_id)
);
CREATE INDEX IF NOT EXISTS webmail_shared_members_user_idx ON webmail_shared_members(user_id);

-- 영업메일(contact@adbles.com): 강석기(sk)·최학규(hk)만 (대표 지시 2026-12-17)
INSERT OR IGNORE INTO webmail_shared_members (box_id, user_id)
  SELECT 'sales', id FROM users WHERE lower(email) IN ('sk@adbles.com','hk@adbles.com');
