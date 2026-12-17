-- 애드블스 파트너(제휴 영업) 프로그램 (2026-12-17)
-- 가입 → 상품별 내 링크(영업코드) → 고객 결제·PRD 접수 → 정한 날짜(기본 30일) 동안 취소 없으면 확정 → 출금 신청 → sk 지급
-- 화면: partner.adbles.com (worker.js → api/partner/portal.js), 관리: 그룹웨어 관리자 > 파트너 관리 (api/routes/partnerAdmin.js)

-- 등급 5단계. 이름·커미션율은 그룹웨어 관리자 화면에서 바꾼다.
CREATE TABLE IF NOT EXISTS partner_grades (
  level INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  rate REAL NOT NULL,
  description TEXT
);
INSERT OR IGNORE INTO partner_grades (level, name, rate, description) VALUES
  (1, '루키', 10, '가입하면 바로 시작하는 첫 등급'),
  (2, '프로', 15, '첫 확정 수익이 생긴 파트너'),
  (3, '에이스', 20, '꾸준히 계약을 만드는 파트너'),
  (4, '마스터', 30, '팀 단위로 영업하는 파트너'),
  (5, '레전드', 40, '최고 등급');

CREATE TABLE IF NOT EXISTS partners (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  channel TEXT,
  channel_url TEXT,
  grade INTEGER NOT NULL DEFAULT 1,
  rate_override REAL,
  is_staff INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  bank_name TEXT,
  bank_holder TEXT,
  bank_account_enc TEXT,
  bank_last4 TEXT,
  marketing_agree INTEGER NOT NULL DEFAULT 0,
  memo TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS partner_sessions (
  token_hash TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS partner_sessions_partner ON partner_sessions (partner_id);

CREATE TABLE IF NOT EXISTS partner_resets (
  token_hash TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

-- 하루 단위 링크 클릭 수
CREATE TABLE IF NOT EXISTS partner_clicks (
  code TEXT NOT NULL,
  product TEXT NOT NULL,
  day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (code, product, day)
);

-- 파트너 코드로 들어온 주문. source: web(web.adbles.com 결제 자동 기록) / manual(관리자 등록)
-- stage: ordered(주문 접수) → paid(결제 완료) → prd(PRD 접수) → building(제작 중) → done(완료), 또는 canceled(취소)
CREATE TABLE IF NOT EXISTS partner_orders (
  id TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL,
  code TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',
  ext_token TEXT UNIQUE,
  product TEXT,
  product_name TEXT,
  customer_name TEXT,
  customer_email TEXT,
  customer_phone4 TEXT,
  pay_method TEXT,
  amount INTEGER,
  stage TEXT NOT NULL DEFAULT 'ordered',
  ordered_at TEXT NOT NULL,
  paid_at TEXT,
  canceled_at TEXT,
  self_flag INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT,
  memo TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS partner_orders_partner ON partner_orders (partner_id, ordered_at);

-- 주문 1건당 커미션 1건. hold(확정 대기) → confirmed(확정·출금 가능) → requested(출금 신청 중) → paid(지급 완료), 또는 canceled
CREATE TABLE IF NOT EXISTS partner_commissions (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  partner_id TEXT NOT NULL,
  base INTEGER NOT NULL,
  rate REAL NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'hold',
  hold_until TEXT NOT NULL,
  confirmed_at TEXT,
  payout_id TEXT,
  memo TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS partner_commissions_partner ON partner_commissions (partner_id, status);

-- 출금 신청. requested → paid(지급 완료) / rejected(반려: 커미션은 다시 확정 상태로)
CREATE TABLE IF NOT EXISTS partner_payouts (
  id TEXT PRIMARY KEY,
  partner_id TEXT NOT NULL,
  gross INTEGER NOT NULL,
  tax INTEGER NOT NULL,
  net INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested',
  bank_snapshot TEXT,
  requested_at TEXT NOT NULL,
  processed_at TEXT,
  memo TEXT
);
CREATE INDEX IF NOT EXISTS partner_payouts_partner ON partner_payouts (partner_id, requested_at);

CREATE TABLE IF NOT EXISTS partner_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- hold_days: 확정까지 기다리는 날(결제일 기준), min_payout: 최소 출금액, tax_rate: 원천징수(사업소득 3.3%)
-- presets: 가입할 때 바로 줄 등급(이메일 → 등급). 최학규(hk@adbles.com)는 최고 등급(40%)으로 시작.
INSERT OR IGNORE INTO partner_settings (key, value) VALUES
  ('hold_days', '30'),
  ('min_payout', '10000'),
  ('tax_rate', '3.3'),
  ('presets', '{"hk@adbles.com":5}');
