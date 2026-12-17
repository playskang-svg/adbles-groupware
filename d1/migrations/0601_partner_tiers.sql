-- 애드블스 파트너 등급 개편 (2026-12-17 작업지시 개정판)
-- 1) 기본 3단계(L1 스타터 · L2 파트너 · L3 마스터), 상품 유형별 요율(구독형 / 구축형 / AI 진단), 실적에 따라 자동 승급
-- 2) 예외 등급(지정 영업 파트너·마케팅 본부장 등): 1년 차(첫 결제) 40%, 2년 차(갱신)부터 15%. 파트너별 개별 요율(custom_first_rate / custom_renewal_rate)도 가능
-- 3) 추천인 보상: 나를 추천한 파트너(1단계 위) 한 명에게만, 회사 몫에서 따로 적립(기본 2%). 2단계까지만, 3단계 이상 적립 없음
-- 4) 쿠키 90일, 결제 후 7일(환불 기간) 지나면 확정, 최소 출금 30,000원, 개인 3.3% 원천징수 / 사업자는 세금계산서(면세사업자는 계산서)
-- 기존 데이터는 지우지 않는다. 열만 더하고, 등급표·설정 값만 새 기준으로 바꾼다. 예전 4·5단계(마스터 30%, 레전드 40%)는 'legacy'로 남긴다.

ALTER TABLE partner_grades ADD COLUMN rate_sub REAL;
ALTER TABLE partner_grades ADD COLUMN rate_build REAL;
ALTER TABLE partner_grades ADD COLUMN rate_diag REAL;
ALTER TABLE partner_grades ADD COLUMN rate_maint REAL NOT NULL DEFAULT 0;
ALTER TABLE partner_grades ADD COLUMN rate_renewal REAL NOT NULL DEFAULT 0;
ALTER TABLE partner_grades ADD COLUMN min_sales INTEGER NOT NULL DEFAULT 0;
ALTER TABLE partner_grades ADD COLUMN min_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE partner_grades ADD COLUMN kind TEXT NOT NULL DEFAULT 'auto';

UPDATE partner_grades SET name = '스타터', rate = 10, rate_sub = 10, rate_build = 8, rate_diag = 15, rate_maint = 0, rate_renewal = 0, min_sales = 0, min_count = 0, kind = 'auto',
  description = 'L1 · 가입하면 바로 시작' WHERE level = 1;
UPDATE partner_grades SET name = '파트너', rate = 15, rate_sub = 15, rate_build = 10, rate_diag = 20, rate_maint = 0, rate_renewal = 0, min_sales = 1000000, min_count = 3, kind = 'auto',
  description = 'L2 · 누적 100만 원 또는 3건이면 자동 승급' WHERE level = 2;
UPDATE partner_grades SET name = '마스터', rate = 20, rate_sub = 20, rate_build = 12, rate_diag = 25, rate_maint = 10, rate_renewal = 0, min_sales = 5000000, min_count = 10, kind = 'auto',
  description = 'L3 · 누적 500만 원 또는 10건이면 자동 승급. 유지보수 12개월 10%' WHERE level = 3;
UPDATE partner_grades SET kind = 'legacy', rate_sub = rate, rate_build = rate, rate_diag = rate, description = '예전 등급(쓰지 않음)' WHERE level IN (4, 5);
INSERT OR IGNORE INTO partner_grades (level, name, rate, description, rate_sub, rate_build, rate_diag, rate_maint, rate_renewal, min_sales, min_count, kind)
  VALUES (9, '예외 등급', 40, '지정 영업 파트너·마케팅 본부장. 1년 차(첫 결제) 40%, 2년 차(갱신)부터 15%', 40, 40, 40, 15, 15, 0, 0, 'exec');

ALTER TABLE partners ADD COLUMN custom_first_rate REAL;
ALTER TABLE partners ADD COLUMN custom_renewal_rate REAL;
ALTER TABLE partners ADD COLUMN parent_id TEXT;
ALTER TABLE partners ADD COLUMN tax_type TEXT NOT NULL DEFAULT 'individual';
ALTER TABLE partners ADD COLUMN biz_no TEXT;
ALTER TABLE partners ADD COLUMN biz_name TEXT;
ALTER TABLE partners ADD COLUMN grade_at TEXT;
CREATE INDEX IF NOT EXISTS partners_parent ON partners (parent_id);

-- 갱신(2년 차 이후) 결제 표시. 커미션 종류: direct(내 주문) / referral(내가 추천한 파트너의 주문, 회사 몫에서) / clawback(지급 뒤 환불 차감)
ALTER TABLE partner_orders ADD COLUMN is_renewal INTEGER NOT NULL DEFAULT 0;
ALTER TABLE partner_commissions ADD COLUMN kind TEXT NOT NULL DEFAULT 'direct';
ALTER TABLE partner_commissions ADD COLUMN src_order_id TEXT;
ALTER TABLE partner_payouts ADD COLUMN tax_type TEXT;

UPDATE partner_settings SET value = '7' WHERE key = 'hold_days';
UPDATE partner_settings SET value = '30000' WHERE key = 'min_payout';
UPDATE partner_settings SET value = '{"hk@adbles.com":9}' WHERE key = 'presets' AND value = '{"hk@adbles.com":5}';
INSERT OR IGNORE INTO partner_settings (key, value) VALUES ('referral_rate', '2'), ('require_prd', '0');

-- 최학규(hk@adbles.com): 예전 레전드(40%) → 예외 등급(첫 결제 40%, 갱신 15%)
UPDATE partners SET grade = 9, grade_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE email = 'hk@adbles.com' AND grade = 5;
