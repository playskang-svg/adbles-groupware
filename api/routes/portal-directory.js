// portal: 직원 검색(상단 검색창의 직원 자동완성 + 정보 팝업). 승인된 재직 직원이면 누구나 이름·부서·직급·직책으로 찾는다.
// 인사 정보(사번·입사일·권한·재직 상태 이력)는 내보내지 않고 연락·소개에 필요한 값만 돌려준다.
import { rpc } from '../lib/rpc.js';
import { all } from '../lib/db.js';
import { requireMember } from '../lib/auth.js';
import { PROFILE_SELECT } from '../lib/identity.js';
import { siteAssignmentOf } from '../lib/siteAssignments.js';
import { onlineUserIds } from '../do/hub-client.js';
import { ONLINE_WINDOW_MS, AI_ONLINE_WINDOW_MS } from '../do/presence-db.js';

const MAX_RESULTS = 8;
const MAX_QUERY_CHARS = 40;

const toPerson = (r) => ({
  id: r.id,
  display_name: r.preferred_name || r.full_name || r.name,
  full_name: r.full_name || r.name,
  department_id: r.department_id,
  department_name: r.department_name,
  position_name: r.position_name,
  job_title_name: r.job_title_name,
  company_email: r.company_email,
  mobile_phone: r.mobile_phone,
  office_phone: r.office_phone,
  extension_number: r.extension_number,
  work_location: r.work_location,
  login_id: r.login_id ?? null,
  member_type: r.member_type ?? 'human',
  role_label: r.role_label ?? null,
  org_sort: r.org_sort ?? 999,
  manager_id: r.manager_id ?? null,
  manager_name: r.manager_name ?? null,
  introduction: r.introduction,
  profile_photo_path: r.profile_photo_path,
});

// 조직도 표(담당업무/현재 업무내용/비고/마지막활동)용 보강값.
// 담당업무는 사이트 정/부 배정표, 현재 업무내용·막힘/대기 건수는 작업 보드(ai_tasks),
// 마지막활동·접속 여부는 profiles.last_seen_at + 실시간 허브 접속자 기준이다.
async function enrichForOrgTable(env, rows) {
  const live = new Set(await onlineUserIds(env).catch(() => []));
  const now = Date.now();
  const byOwner = new Map();
  try {
    const tasks = await all(env,
      `SELECT owner_login_id, status, task_no, title, updated_at FROM ai_tasks
        WHERE status IN ('진행중','막힘','대기') ORDER BY updated_at DESC`);
    for (const t of tasks) {
      const key = String(t.owner_login_id ?? '').trim().toLowerCase();
      if (!key) continue;
      const entry = byOwner.get(key) ?? { doing: [], blocked: 0, waiting: 0 };
      if (t.status === '진행중') entry.doing.push({ task_no: t.task_no, title: t.title });
      else if (t.status === '막힘') entry.blocked += 1;
      else entry.waiting += 1;
      byOwner.set(key, entry);
    }
  } catch { /* 작업 보드 테이블이 없으면 업무내용만 비우고 조직도는 그대로 보여준다 */ }
  return rows.map((r) => {
    const person = toPerson(r);
    const loginId = String(r.login_id ?? '').trim().toLowerCase();
    const assign = siteAssignmentOf(loginId);
    const work = byOwner.get(loginId) ?? { doing: [], blocked: 0, waiting: 0 };
    const windowMs = r.member_type === 'ai' ? AI_ONLINE_WINDOW_MS : ONLINE_WINDOW_MS;
    const lastSeen = live.has(r.id) ? new Date(now).toISOString() : (r.last_seen_at ?? null);
    return {
      ...person,
      duty_note: assign?.duty ?? null,
      site_main: assign?.main ?? [],
      site_sub: assign?.sub ?? [],
      current_tasks: work.doing.slice(0, 3),
      current_task_count: work.doing.length,
      blocked_count: work.blocked,
      waiting_count: work.waiting,
      last_seen_at: lastSeen,
      is_online: live.has(r.id) || (!!lastSeen && Date.parse(lastSeen) > now - windowMs),
    };
  });
}

export function registerDirectory() {
  // 조직도 화면용 전체 직원(승인된 재직자). 부서·직급 순서대로 준다.
  rpc('get_employee_directory', async (ctx) => {
    await requireMember(ctx);
    const rows = await all(ctx.env,
      `SELECT p.*, d.name AS department_name, pos.name AS position_name, jt.name AS job_title_name,
              COALESCE(NULLIF(mp.preferred_name,''),NULLIF(mp.full_name,''),mp.name) AS manager_name
         FROM profiles p
         LEFT JOIN departments d ON d.id=p.department_id
         LEFT JOIN positions pos ON pos.id=p.position_id
         LEFT JOIN job_titles jt ON jt.id=p.job_title_id
         LEFT JOIN profiles mp ON mp.id=p.manager_id
        WHERE p.membership_status='approved' AND p.employment_status<>'resigned'
        ORDER BY COALESCE(p.org_sort,999), d.sort_order, d.name, pos.sort_order, p.full_name`);
    return enrichForOrgTable(ctx.env, rows);
  });

  rpc('search_employee_directory', async (ctx, p) => {
    await requireMember(ctx);
    const text = String(p?.p_query ?? '').trim().slice(0, MAX_QUERY_CHARS);
    if (!text) return [];
    const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await all(ctx.env,
      `${PROFILE_SELECT}
        WHERE p.membership_status='approved' AND p.employment_status<>'resigned'
          AND (p.full_name LIKE ?1 ESCAPE '\\' OR p.preferred_name LIKE ?1 ESCAPE '\\'
               OR d.name LIKE ?1 ESCAPE '\\' OR pos.name LIKE ?1 ESCAPE '\\' OR jt.name LIKE ?1 ESCAPE '\\' OR p.role_label LIKE ?1 ESCAPE '\\' OR p.login_id LIKE ?1 ESCAPE '\\')
        ORDER BY (p.full_name LIKE ?2 ESCAPE '\\' OR p.preferred_name LIKE ?2 ESCAPE '\\') DESC, p.full_name
        LIMIT ?3`, like, `${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, MAX_RESULTS);
    return rows.map(toPerson);
  });
}
