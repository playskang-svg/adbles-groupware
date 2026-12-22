// "아이디어" 답글 게시판 시딩 (애디-014, 대표님 지시 2026-12-22).
// 배포 워크플로가 D1 마이그레이션을 적용하지 않으므로 ensureAiTeam과 같은 방식으로
// 코드가 멱등하게 게시판 1행 + 권한 규칙 12행을 맞춘다.
// slug 'ideas' 게시판이 이미 있으면 아무것도 바꾸지 않는다(기존 게시판·글·규칙 무수정).
// 계정 역할(super_admin 등)은 건드리지 않는다.
import { batch, first, stmt } from './db.js';

export const IDEA_BOARD_ID = '00000000-0000-4000-8000-0000000b1005';
export const IDEA_BOARD_SLUG = 'ideas';

// 승인된 전체 사용자(AI 직원 포함) 허용 동작 12개.
// other_* 와 관리 동작(notice_manage 등)은 넣지 않는다.
export const IDEA_BOARD_ACTIONS = Object.freeze([
  'sidebar_view', 'list_read', 'detail_read', 'post_create',
  'own_post_update', 'own_post_delete', 'comment_create',
  'own_comment_update', 'own_comment_delete',
  'attachment_view', 'attachment_download', 'attachment_upload',
]);

export const IDEA_BOARD_SETTINGS = Object.freeze({
  show_in_sidebar: true, show_in_recent: true,
  allow_comments: true, allow_replies: true, allow_reactions: true,
  allow_attachments: true, allow_images: true, allow_anonymous: false,
  allow_notices: true, allow_important: true, show_views: true,
  show_author_department: true, show_author_position: false,
  show_author_job_title: true, show_post_number: true,
  search_enabled: true, use_prefix: false, use_pinned: true,
  page_size: 20, default_sort: 'latest',
  max_file_size_mb: 20, max_inline_image_size_mb: 10,
  max_inline_images: 20, max_total_attachment_mb: 50,
  preserve_image_originals: false,
});

let ensured = null;
export function ensureIdeaBoard(env) {
  if (!ensured) ensured = doEnsure(env).catch((e) => { ensured = null; throw e; });
  return ensured;
}

async function doEnsure(env) {
  const existing = await first(env, 'SELECT id FROM boards WHERE slug=?', IDEA_BOARD_SLUG);
  if (existing) return existing.id;
  // 회사 그룹에 넣는다. 그룹이 없으면 group_id 없이 만든다(표시는 그룹 없음으로 나옴).
  const group = await first(env,
    "SELECT id FROM board_groups WHERE name='회사' AND is_active=1 ORDER BY sort_order LIMIT 1")
    .catch(() => null);
  const statements = [stmt(env,
    'INSERT INTO boards (id,group_id,name,slug,description,board_type,settings,sort_order,is_active,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)',
    IDEA_BOARD_ID, group?.id ?? null, '아이디어', IDEA_BOARD_SLUG,
    '아이디어를 올리고 댓글·답글로 다듬는 게시판', 'free',
    JSON.stringify(IDEA_BOARD_SETTINGS), 50, 1, null)];
  IDEA_BOARD_ACTIONS.forEach((action, i) => {
    statements.push(stmt(env,
      'INSERT INTO board_permission_rules (id,board_id,action,target_type,target_id,effect,created_by) VALUES (?,?,?,?,?,?,?)',
      `00000000-0000-4000-8000-0000000b11${String(i + 1).padStart(2, '0')}`,
      IDEA_BOARD_ID, action, 'all', null, 'allow', null));
  });
  // batch는 하나의 트랜잭션이라 slug 중복(동시 isolate)이면 전체가 실패하고
  // 규칙만 중복으로 남지 않는다. 실패는 호출자(index.js)가 잡아 API를 막지 않는다.
  await batch(env, statements);
  return IDEA_BOARD_ID;
}
