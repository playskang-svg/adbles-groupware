-- 애드블스 그룹웨어 기본 게시판 시드. id 고정이라 다시 적용해도 중복되지 않는다.
-- 공지사항(관리자만 글쓰기) · 자유게시판 · 업무게시판 · 사내앨범(갤러리). 나머지는 관리자 화면에서 만든다.

INSERT OR IGNORE INTO board_groups (id, name, code, description, sort_order, is_system) VALUES
 ('00000000-0000-4000-8000-0000000b0001','회사','company','전사 공지와 업무 게시판',10,1),
 ('00000000-0000-4000-8000-0000000b0002','부서','department','부서별 게시판',20,1),
 ('00000000-0000-4000-8000-0000000b0003','프로젝트','project','프로젝트 게시판',30,1),
 ('00000000-0000-4000-8000-0000000b0004','보관','archived','보관된 게시판',999,1);

INSERT OR IGNORE INTO boards (id, group_id, name, slug, description, board_type, settings, sort_order) VALUES
 ('00000000-0000-4000-8000-0000000b1001','00000000-0000-4000-8000-0000000b0001','공지사항','company-notice','전 직원 공지 게시판','notice',
  '{"show_in_sidebar":true,"allow_comments":true,"allow_replies":true,"allow_attachments":true,"allow_images":true,"allow_anonymous":false,"show_views":true,"allow_reactions":true,"show_post_number":true,"search_enabled":true,"page_size":20,"default_sort":"latest","max_file_size_mb":20,"max_inline_image_size_mb":10,"max_inline_images":20,"max_total_attachment_mb":50,"preserve_image_originals":false}',10),
 ('00000000-0000-4000-8000-0000000b1002','00000000-0000-4000-8000-0000000b0001','자유게시판','free-board','자유롭게 의견과 소식을 나누는 게시판','free',
  '{"show_in_sidebar":true,"allow_comments":true,"allow_replies":true,"allow_attachments":true,"allow_images":true,"allow_anonymous":false,"show_views":true,"allow_reactions":true,"show_post_number":true,"search_enabled":true,"page_size":20,"default_sort":"latest","max_file_size_mb":20,"max_inline_image_size_mb":10,"max_inline_images":20,"max_total_attachment_mb":50,"preserve_image_originals":false}',20),
 ('00000000-0000-4000-8000-0000000b1003','00000000-0000-4000-8000-0000000b0001','업무게시판','files','업무 자료·조사·회의록을 공유하는 게시판','files',
  '{"show_in_sidebar":true,"allow_comments":true,"allow_replies":false,"allow_attachments":true,"allow_images":true,"allow_anonymous":false,"show_views":true,"allow_reactions":false,"show_post_number":true,"search_enabled":true,"page_size":20,"default_sort":"latest","max_file_size_mb":30,"max_inline_image_size_mb":10,"max_inline_images":20,"max_total_attachment_mb":100,"preserve_image_originals":false}',30),
 ('00000000-0000-4000-8000-0000000b1004','00000000-0000-4000-8000-0000000b0001','사내앨범','photo-album','행사·워크숍 사진과 영상을 모으는 게시판','gallery',
  '{"show_in_sidebar":true,"allow_comments":true,"allow_replies":true,"allow_attachments":false,"allow_images":true,"allow_anonymous":false,"show_views":true,"allow_reactions":true,"show_post_number":false,"search_enabled":true,"page_size":24,"default_sort":"latest","max_file_size_mb":20,"max_inline_image_size_mb":10,"max_inline_images":30,"max_total_attachment_mb":50,"preserve_image_originals":false}',40);

-- 공지사항: 모두 읽기·댓글. 글쓰기 규칙이 없으므로 관리자만 쓴다.
INSERT OR IGNORE INTO board_permission_rules (id, board_id, action, target_type, target_id, effect)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))),
       b.id, a.value, 'all', NULL, 'allow'
FROM boards b
JOIN json_each('["sidebar_view","list_read","detail_read","comment_create","own_comment_update","own_comment_delete","attachment_view","attachment_download"]') a
WHERE b.slug = 'company-notice'
  AND NOT EXISTS (SELECT 1 FROM board_permission_rules r WHERE r.board_id = b.id);

-- 자유게시판·업무게시판·사내앨범: 모두 읽고 쓰기.
INSERT OR IGNORE INTO board_permission_rules (id, board_id, action, target_type, target_id, effect)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-a' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))),
       b.id, a.value, 'all', NULL, 'allow'
FROM boards b
JOIN json_each('["sidebar_view","list_read","detail_read","post_create","own_post_update","own_post_delete","comment_create","own_comment_update","own_comment_delete","attachment_view","attachment_download","attachment_upload"]') a
WHERE b.slug IN ('free-board','files','photo-album')
  AND NOT EXISTS (SELECT 1 FROM board_permission_rules r WHERE r.board_id = b.id);
