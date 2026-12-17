-- 애드블스 실제 조직(2026-12-17): 본부·직급·직책 추가. 관리자 > 조직 기준에서 바꿀 수 있다.
INSERT OR IGNORE INTO departments (id,code,name,sort_order) VALUES
 ('00000000-0000-4000-8000-0000000d0011','dev-hq','개발본부',1),
 ('00000000-0000-4000-8000-0000000d0012','marketing-hq','마케팅본부',2);
INSERT OR IGNORE INTO positions (id,code,name,sort_order) VALUES
 ('00000000-0000-4000-8000-0000000e0011','managing-director','상무이사',15);
INSERT OR IGNORE INTO job_titles (id,code,name,sort_order) VALUES
 ('00000000-0000-4000-8000-0000000f0011','hq-head','본부장',15);
