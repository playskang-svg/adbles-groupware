-- 강석기 직급 변경: 상무이사 → 전무이사 (대표 지시 2026-12-17). 개발본부·본부장은 그대로.
INSERT OR IGNORE INTO positions (id,code,name,sort_order) VALUES
 ('00000000-0000-4000-8000-0000000e0012','senior-managing-director','전무이사',12);
UPDATE profiles SET position_id='00000000-0000-4000-8000-0000000e0012', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE id IN (SELECT id FROM users WHERE lower(email)='sk@adbles.com');
