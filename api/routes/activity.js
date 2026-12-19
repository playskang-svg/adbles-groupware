// 사용자 활동 기준 접속·업무 로그 (페이지 이동 + API 쓰기 행동 전체).
// 단순 하트비트/창 켜두기는 기록하지 않고 실제 페이지 이동과 업무 조작만 D1에 저장한다.
import { all, first, run, uuid, nowIso } from '../lib/db.js';
import { getEffectiveRole, requireUser } from '../lib/auth.js';

let tableReady = false;
async function ensureActivityTable(env) {
  if (tableReady) return;
  await run(env, `CREATE TABLE IF NOT EXISTS user_activity_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    action_label TEXT NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`);
  await run(env, `CREATE INDEX IF NOT EXISTS idx_user_activity_created ON user_activity_logs(created_at DESC)`);
  await run(env, `CREATE INDEX IF NOT EXISTS idx_user_activity_user ON user_activity_logs(user_id, created_at DESC)`);
  tableReady = true;
}

const SKIP_API_PATTERNS = [
  /^\/api\/gw\/activity\b/,
  /^\/api\/gw\/realtime\b/,
  /^\/api\/gw\/rpc\/(?:touch_presence|ping|get_online_profiles|heartbeat)/,
  /^\/api\/gw\/auth\/(?:refresh|me)/,
];

function labelForApi(method, pathname, body) {
  const m = method.toUpperCase();
  if (pathname.startsWith('/api/gw/crm/prospects/transfer')) return '조사대상 업체관리 넘기기';
  if (pathname.startsWith('/api/gw/crm/prospects/import')) return '조사대상 CSV·엑셀 업로드';
  if (/^\/api\/gw\/crm\/prospects\/[^/]+$/.test(pathname)) {
    if (m === 'DELETE') return '조사대상 삭제';
    if (body?.assigneeUserId) return '조사대상 담당자 배정 → 업체관리 이동';
    if (body?.status === '제외') return '조사대상 제외 처리';
    return '조사대상 작업·수정';
  }
  if (pathname === '/api/gw/crm/prospects' && m === 'POST') {
    return body?.assigneeUserId ? '조사대상 등록 → 업체관리 이동' : '조사대상 등록';
  }
  if (pathname.startsWith('/api/gw/crm/targets/import')) return '업체관리 CSV·엑셀 업로드';
  if (pathname.startsWith('/api/gw/crm/targets')) {
    return m === 'POST' ? '업체관리 등록' : m === 'DELETE' ? '업체관리 삭제' : '업체관리 수정';
  }
  if (pathname.startsWith('/api/gw/crm/records')) {
    return m === 'POST' ? '영업 진행 기록 등록' : m === 'DELETE' ? '영업 진행 기록 삭제' : '영업 진행 기록 수정';
  }
  if (pathname.startsWith('/api/gw/crm/contracts')) {
    return m === 'POST' ? '계약 등록' : m === 'DELETE' ? '계약 삭제' : '계약 수정';
  }
  if (pathname.startsWith('/api/gw/crm/assignments')) return '업체 담당자 할당';
  if (pathname.startsWith('/api/gw/crm/permissions')) return '영업관리 권한 변경';
  if (pathname.startsWith('/api/gw/boards')) {
    if (pathname.includes('/comments')) return m === 'DELETE' ? '게시글 댓글 삭제' : '게시글 댓글 작성';
    if (pathname.includes('/posts')) return m === 'POST' ? '게시글 작성' : m === 'DELETE' ? '게시글 삭제' : '게시글 수정';
    return '게시판 관리 변경';
  }
  if (pathname.startsWith('/api/gw/webmail')) {
    if (pathname.includes('/send')) return '웹메일 발송';
    if (pathname.includes('/delete') || m === 'DELETE') return '웹메일 삭제';
    return '웹메일 작업';
  }
  if (pathname.startsWith('/api/gw/letters')) return m === 'POST' ? '사내레터 작성·발송' : '사내레터 작업';
  if (pathname.startsWith('/api/gw/chat')) return m === 'POST' ? '그룹톡 메시지 전송' : '그룹톡 작업';
  if (pathname.startsWith('/api/gw/partner-admin')) return '파트너 관리 작업';
  if (pathname.startsWith('/api/gw/identity')) return '직원·조직 정보 변경';
  if (pathname.startsWith('/api/gw/auth/login')) return '로그인';
  if (pathname.startsWith('/api/gw/auth/logout')) return '로그아웃';
  if (pathname.startsWith('/api/gw/rpc/')) {
    const fn = pathname.slice('/api/gw/rpc/'.length);
    const map = {
      save_board_post: '게시글 저장',
      delete_board_post: '게시글 삭제',
      create_board_comment: '댓글 작성',
      approve_membership: '회원 승인',
      reject_membership: '회원 반려',
      update_profile: '프로필 수정',
      punch_attendance: '출퇴근 기록',
    };
    return map[fn] || `업무 실행 (${fn})`;
  }
  return `업무 처리 (${m} ${pathname.replace(/^\/api\/gw/, '')})`;
}

function safeDetail(body, pathname) {
  if (!body || typeof body !== 'object') return '';
  const candidates = [
    body['업체명'],
    body.name,
    body.title,
    body.subject,
    body.companyName,
    body.label,
    Array.isArray(body.ids) ? `${body.ids.length}건` : '',
    Array.isArray(body.rows) ? `${body.rows.length}행` : '',
    body.status ? `상태: ${body.status}` : '',
    body.role ? `역할: ${body.role}` : '',
  ].map((v) => String(v || '').trim()).filter(Boolean);
  if (candidates.length) return candidates.slice(0, 2).join(' · ').slice(0, 180);
  return pathname.replace(/^\/api\/gw/, '').slice(0, 140);
}

// API 쓰기 요청(POST/PUT/PATCH/DELETE) 성공 시 자동으로 활동 로그를 남긴다.
export async function recordApiActivity(ctx, parsedBody) {
  try {
    const method = ctx.request.method.toUpperCase();
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return;
    const pathname = ctx.url.pathname;
    if (SKIP_API_PATTERNS.some((re) => re.test(pathname))) return;
    const user = await ctx.user();
    if (!user?.id) return;
    await ensureActivityTable(ctx.env);
    const ip = ctx.request.headers.get('cf-connecting-ip') || ctx.request.headers.get('x-forwarded-for') || '';
    const ua = ctx.request.headers.get('user-agent') || '';
    const label = labelForApi(method, pathname, parsedBody);
    const detail = safeDetail(parsedBody, pathname);
    await run(ctx.env,
      `INSERT INTO user_activity_logs (id, user_id, kind, action_label, method, path, detail, ip, user_agent, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      uuid(), user.id, 'action', label, method, pathname.slice(0, 220), detail,
      ip.slice(0, 64), ua.slice(0, 240), nowIso());
  } catch (e) {
    console.error('activity log error:', e?.message || e);
  }
}

export function register(router) {
  // 페이지/메뉴 이동 기록: 로그인한 본인 활동 저장 (같은 경로 30초 이내 중복 기록 방지)
  router.add('POST', '/api/gw/activity/view', async (ctx) => {
    const user = await requireUser(ctx);
    const body = await ctx.body();
    const path = String(body.path || '').trim().slice(0, 220);
    const label = String(body.label || '').trim().slice(0, 120) || '페이지 이동';
    if (!path || path === '/login') return { ok: true, skipped: true };
    await ensureActivityTable(ctx.env);
    const last = await first(ctx.env,
      `SELECT path, created_at FROM user_activity_logs WHERE user_id=? AND kind='page_view' ORDER BY created_at DESC LIMIT 1`,
      user.id);
    if (last && last.path === path && Date.now() - Date.parse(last.created_at) < 30_000) {
      return { ok: true, skipped: true };
    }
    const ip = ctx.request.headers.get('cf-connecting-ip') || ctx.request.headers.get('x-forwarded-for') || '';
    const ua = ctx.request.headers.get('user-agent') || '';
    await run(ctx.env,
      `INSERT INTO user_activity_logs (id, user_id, kind, action_label, method, path, detail, ip, user_agent, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      uuid(), user.id, 'page_view', label, 'VIEW', path, '',
      ip.slice(0, 64), ua.slice(0, 240), nowIso());
    return { ok: true };
  });

  // 활동 로그 조회: 본인 활동은 로그인한 누구나 조회 가능, 수퍼어드민(super_admin)은 전 직원 조회 가능.
  router.add('GET', '/api/gw/activity', async (ctx) => {
    const user = await requireUser(ctx);
    const role = await getEffectiveRole(ctx.env, user.id);
    const isSuper = role === 'super_admin';
    const selfOnly = !isSuper || ctx.query.scope === 'self';
    await ensureActivityTable(ctx.env);

    const requestedUserId = String(ctx.query.userId || '').trim();
    const effectiveUserId = selfOnly ? user.id : requestedUserId;
    const kind = String(ctx.query.kind || '').trim(); // '' | 'page_view' | 'action'
    const q = String(ctx.query.q || '').trim().toLowerCase();
    const limit = Math.min(300, Math.max(20, parseInt(ctx.query.limit || '120', 10) || 120));

    const where = [];
    const params = [];
    if (effectiveUserId) { where.push('l.user_id = ?'); params.push(effectiveUserId); }
    if (kind === 'page_view' || kind === 'action') { where.push('l.kind = ?'); params.push(kind); }
    if (q) {
      where.push('(LOWER(l.action_label) LIKE ? OR LOWER(l.path) LIKE ? OR LOWER(l.detail) LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const rows = await all(ctx.env,
      `SELECT l.id, l.user_id, l.kind, l.action_label, l.method, l.path, l.detail, l.ip, l.created_at,
              p.full_name, u.email
         FROM user_activity_logs l
         LEFT JOIN profiles p ON p.id = l.user_id
         LEFT JOIN users u ON u.id = l.user_id
         ${whereSql}
         ORDER BY l.created_at DESC
         LIMIT ?`,
      ...params, limit);

    // KST 오늘 00:00 기준 요약
    const kstNow = new Date(Date.now() + 9 * 3600_000);
    const kstTodayStartUtc = new Date(Date.UTC(kstNow.getUTCFullYear(), kstNow.getUTCMonth(), kstNow.getUTCDate()) - 9 * 3600_000).toISOString();
    const todayRows = selfOnly
      ? await all(ctx.env, `SELECT user_id, kind FROM user_activity_logs WHERE created_at >= ? AND user_id = ?`, kstTodayStartUtc, user.id)
      : await all(ctx.env, `SELECT user_id, kind FROM user_activity_logs WHERE created_at >= ?`, kstTodayStartUtc);
    const members = selfOnly
      ? []
      : await all(ctx.env,
          `SELECT u.id, u.email, p.full_name FROM users u JOIN profiles p ON p.id = u.id
            WHERE p.membership_status = 'approved' ORDER BY p.full_name, u.email`);

    return {
      canViewAll: isSuper && !selfOnly,
      rows: rows.map((r) => {
        const loginId = String(r.email || '').split('@')[0];
        return {
          id: r.id,
          userId: r.user_id,
          userLabel: r.full_name ? `${r.full_name} (${loginId})` : (loginId || r.user_id),
          kind: r.kind,
          actionLabel: r.action_label,
          method: r.method,
          path: r.path,
          detail: r.detail,
          ip: r.ip,
          createdAt: r.created_at,
        };
      }),
      members: members.map((m) => {
        const loginId = String(m.email || '').split('@')[0];
        return { id: m.id, label: m.full_name ? `${m.full_name} (${loginId})` : loginId };
      }),
      summary: {
        todayTotal: todayRows.length,
        todayActions: todayRows.filter((r) => r.kind === 'action').length,
        todayPageViews: todayRows.filter((r) => r.kind === 'page_view').length,
        todayActiveUsers: new Set(todayRows.map((r) => r.user_id)).size,
      },
    };
  });
}
