// AI팀 명부·조직 시딩. 배포 워크플로가 D1 마이그레이션을 적용하지 않으므로
// 코드가 멱등하게(여러 번 실행해도 같은 결과) 조직·계정을 맞춘다.
// 비밀번호·토큰 평문은 어디에도 적지 않는다. AI 계정은 API 토큰으로만 로그인한다.
import { all, batch, first, nowIso, run, stmt, uuid } from './db.js';

export const AI_ROSTER = [
  // login_id, 이름, 이메일, 부서코드, 역할표시, 상위 login_id, 구분, 권한역할, 순서
  ['kangseokgi','강석기','kangseokgi@adbles.com','executive','CEO · 개발본부 전무이사(겸직)',null,'human','super_admin',1,['sk@adbles.com']],
  ['choihakgyu','최학규','choihakgyu@adbles.com','executive','상무이사 · 관리자','kangseokgi','human','admin',2,['hk@adbles.com']],
  ['psaksg','용가리','psaksg@gmail.com','ai-ops','AI운영 총괄','choihakgyu','ai','team_lead',3,[]],
  ['jindallae','진달래','jindallae@adbles.com','ai-ops','대표님 비서 · 전달/기록','psaksg','ai','employee',4,[]],
  ['play','플레이','play@adbles.com','marketing-team','AI 직원 · 마케팅','psaksg','ai','employee',5,[]],
  ['adi','애디','adi@adbles.com','dev-hq','AI 직원 · 개발','psaksg','ai','employee',6,[]],
  ['site','사이트','site@adbles.com','dev-hq','AI 직원 · 사이트','psaksg','ai','employee',7,[]],
  ['warp','워프','warp@adbles.com','dev-hq','AI 직원 · 자동화','psaksg','ai','employee',8,[]],
  ['claude','제휴','claude@adbles.com','ai-ops','제휴 업무 전담','psaksg','ai','employee',9,[]],
  ['jaegyeong','재경이','jaegyeong@adbles.com','ai-ops','AI 직원 · 재경 업무','psaksg','ai','employee',10,[]],
  ['newnei','뉴네이','newnei@adbles.com','marketing-team','AI 직원 · 마케팅','psaksg','ai','employee',11,[]],
  ['mimatching','마케팅','mimatching@gmail.com','ai-ops','콘텐츠 개발 및 마케팅·유입 전담','psaksg','ai','employee',12,[]],
  ['sgk','수익','sgk@gmail.com','ai-ops','수익화 전담','psaksg','ai','employee',13,[]],
  ['gue','구에','ai-gue@adbles.com','ai-ops','구글에이전트 · 구글 생태계 연동·분석·지원','psaksg','ai','employee',14,[]],
  ['nepi','네피','naverpsa1226@gmail.com','marketing-team','AI 직원 · 네이버 작업','psaksg','ai','employee',15,[]],
  ['antiko','안티코','antiko@adbles.com','dev-hq','AI 직원 · 개발(Antigravity)','psaksg','ai','employee',16,[]],
].map(([login_id,name,email,dept,role_label,manager_login_id,member_type,role,org_sort,alt_emails]) =>
  ({ login_id,name,email,dept,role_label,manager_login_id,member_type,role,org_sort,alt_emails }));

const DEPARTMENTS = [
  ['executive','경영진',0],['dev-hq','개발본부',1],['ai-ops','AI운영팀',2],['marketing-team','마케팅팀',3],
];
const FIXED_ID = (n) => `00000000-0000-4000-8000-0000000a${String(n).padStart(4,'0')}`;

let ensured = null;
export function ensureAiTeam(env) {
  if (!ensured) ensured = doEnsure(env).catch((e) => { ensured = null; throw e; });
  return ensured;
}

// 명부·조직이 바뀌면 이 값을 올린다. 값이 같으면 시딩을 건너뛴다.
// (예전에는 새 isolate마다 명부 전원을 전부 다시 맞추느라 D1 질의 100여 개가
//  순차로 돌아 로그인 응답이 10초 넘게 걸렸다 — 2026-12-21 로그인 멈춤 원인)
const SEED_VERSION = '2026-12-22-v5-16-antiko';

async function addColumnIfMissing(env, table, column, ddl) {
  const cols = await all(env, `PRAGMA table_info(${table})`);
  if (!cols.some((c) => c.name === column)) await run(env, `ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}

async function doEnsure(env) {
  await run(env, 'CREATE TABLE IF NOT EXISTS ai_team_meta (key TEXT PRIMARY KEY, value TEXT)');
  const marker = await first(env, "SELECT value FROM ai_team_meta WHERE key='seed_version'");
  if (marker?.value === SEED_VERSION) return null;
  if (!marker) {
    // 표시가 생기기 전에 이미 시딩된 운영 DB는 명부 인원만 확인하고 표시를 남긴다.
    try {
      const c = await first(env, 'SELECT COUNT(*) AS c FROM profiles WHERE login_id IS NOT NULL');
      if ((c?.c ?? 0) >= AI_ROSTER.length) {
        await run(env, "INSERT OR IGNORE INTO ai_team_meta (key,value) VALUES ('seed_version',?)", SEED_VERSION);
        return null;
      }
    } catch { /* login_id 열이 아직 없으면 아래 전체 시딩으로 간다 */ }
  }
  await run(env, `CREATE TABLE IF NOT EXISTS api_tokens (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT 'AI API 토큰', token_hash TEXT NOT NULL UNIQUE,
    created_by TEXT, created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT, expires_at TEXT)`);
  await run(env, 'CREATE INDEX IF NOT EXISTS api_tokens_user_idx ON api_tokens(user_id, revoked_at)');
  for (const [col, ddl] of [
    ['member_type',"member_type TEXT NOT NULL DEFAULT 'human'"],
    ['login_id','login_id TEXT'],['manager_id','manager_id TEXT'],
    ['role_label','role_label TEXT'],['org_sort','org_sort INTEGER NOT NULL DEFAULT 999'],
  ]) await addColumnIfMissing(env, 'profiles', col, ddl);
  await run(env, 'CREATE UNIQUE INDEX IF NOT EXISTS profiles_login_id_unique ON profiles(lower(login_id)) WHERE login_id IS NOT NULL');

  const deptIds = {};
  for (const [i,[code,name,sort]] of DEPARTMENTS.entries()) {
    const existing = await first(env, 'SELECT id FROM departments WHERE code=?', code);
    deptIds[code] = existing?.id || FIXED_ID(100+i);
    if (!existing) await run(env, 'INSERT INTO departments (id,code,name,sort_order,is_active) VALUES (?,?,?,?,1)', deptIds[code], code, name, sort);
    else await run(env, 'UPDATE departments SET name=?, sort_order=?, is_active=1, archived_at=NULL WHERE id=?', name, sort, deptIds[code]);
  }
  // 직급·직책 (조직도 표시용)
  const orgItems = [
    ['positions','ceo-title','대표이사',5],['positions','ai-staff','AI 직원',60],
    ['job_titles','ceo-title','대표이사',5],['job_titles','ai-lead','AI 총괄',25],['job_titles','ai-staff','AI 직원',60],
  ];
  const itemIds = {};
  for (const [i,[table,code,name,sort]] of orgItems.entries()) {
    const existing = await first(env, `SELECT id FROM ${table} WHERE code=?`, code);
    itemIds[`${table}:${code}`] = existing?.id || FIXED_ID(200+i);
    if (!existing) await run(env, `INSERT INTO ${table} (id,code,name,sort_order,is_active) VALUES (?,?,?,?,1)`, itemIds[`${table}:${code}`], code, name, sort);
  }
  const posOf = (m) => m.login_id==='kangseokgi' ? itemIds['positions:ceo-title']
    : m.login_id==='choihakgyu' ? null : itemIds['positions:ai-staff'];
  const jtOf = (m) => m.login_id==='kangseokgi' ? itemIds['job_titles:ceo-title']
    : m.login_id==='psaksg' ? itemIds['job_titles:ai-lead']
    : m.member_type==='ai' ? itemIds['job_titles:ai-staff'] : null;

  const now = nowIso();
  const ids = {};
  for (const m of AI_ROSTER) {
    const emails = [m.email, ...m.alt_emails];
    let user = await first(env,
      `SELECT u.id FROM users u LEFT JOIN profiles p ON p.id=u.id
        WHERE lower(u.email) IN (${emails.map(()=>'?').join(',')}) OR lower(p.login_id)=?
        ORDER BY CASE WHEN lower(u.email) IN (${m.alt_emails.map(()=>'?').join(',') || "''"}) THEN 0 ELSE 1 END LIMIT 1`,
      ...emails, m.login_id, ...m.alt_emails);
    if (!user) {
      const id = FIXED_ID(300 + m.org_sort);
      await run(env, 'INSERT OR IGNORE INTO users (id,email,password_hash,created_at,updated_at) VALUES (?,?,?,?,?)',
        id, m.email, '!ai-token-only', now, now);
      user = await first(env, 'SELECT id FROM users WHERE lower(email)=?', m.email);
    }
    ids[m.login_id] = user.id;
    const profile = await first(env, 'SELECT id FROM profiles WHERE id=?', user.id);
    if (!profile) {
      await run(env,
        `INSERT INTO profiles (id,name,full_name,email,company_email,membership_status,employment_status,
           department_id,position_id,job_title_id,employee_number,hire_date,member_type,login_id,role_label,org_sort,
           approved_at,created_at,updated_at)
         VALUES (?,?,?,?,?,'approved','active',?,?,?,?,?,?,?,?,?,?,?,?)`,
        user.id, m.name, m.name, m.email, m.email, deptIds[m.dept], posOf(m), jtOf(m),
        m.member_type==='ai' ? `AI-${String(m.org_sort).padStart(3,'0')}` : null,
        '2026-12-21', m.member_type, m.login_id, m.role_label, m.org_sort, now, now, now);
    } else {
      // 기존 사람 계정(sk/hk)은 비밀번호·연락처를 건드리지 않고 조직 정보만 맞춘다.
      await run(env,
        `UPDATE profiles SET name=?, full_name=?, company_email=COALESCE(company_email,?),
           membership_status='approved', employment_status='active', department_id=?,
           position_id=COALESCE(?,position_id), job_title_id=COALESCE(?,job_title_id),
           member_type=?, login_id=?, role_label=?, org_sort=?, updated_at=? WHERE id=?`,
        m.name, m.name, m.email, deptIds[m.dept], posOf(m), jtOf(m),
        m.member_type, m.login_id, m.role_label, m.org_sort, now, user.id);
    }
  }
  // 상위 보고자 + 역할 (최학규 관리자 유지, 강석기 최고 관리자)
  const writes = [];
  for (const m of AI_ROSTER) {
    writes.push(stmt(env, 'UPDATE profiles SET manager_id=? WHERE id=?',
      m.manager_login_id ? ids[m.manager_login_id] : null, ids[m.login_id]));
    for (const code of [...new Set(['employee', m.role])]) {
      writes.push(stmt(env,
        `INSERT INTO user_role_assignments (user_id,role_code,assigned_by,is_active,assigned_at,updated_at)
         VALUES (?,?,NULL,1,?,?) ON CONFLICT(user_id,role_code)
         DO UPDATE SET is_active=1, revoked_at=NULL, updated_at=excluded.updated_at`,
        ids[m.login_id], code, now, now));
    }
  }
  await batch(env, writes);
  // 표시명 변경(총괄 AI→용가리)이 preferred_name에 가려지지 않게 비운다.
  try { await run(env, "UPDATE profiles SET preferred_name=NULL WHERE lower(login_id)='psaksg'"); } catch { /* 열이 없으면 무시 */ }
  // 안티코 1회용 토큰: 평문은 공유존 수령 파일로만 전달하고 여기에는 해시만 둔다.
  await run(env,
    `INSERT OR IGNORE INTO api_tokens (id,user_id,name,token_hash,created_by,created_at)
     VALUES (?,?,?,?,?,?)`,
    '00000000-0000-4000-8000-0000000a0316', ids['antiko'], '안티코 1회용 토큰',
    '832943c65e446bc4e6dcdd9a120b9333ce54a7184dbd288fae96eac439420056', ids['adi'], now);
  await run(env,
    "INSERT INTO ai_team_meta (key,value) VALUES ('seed_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    SEED_VERSION);
  return ids;
}

export async function aiOrgDirectory(env) {
  await ensureAiTeam(env);
  return all(env,
    `SELECT p.id, p.login_id, p.member_type, p.role_label, p.org_sort,
            COALESCE(NULLIF(p.preferred_name,''),NULLIF(p.full_name,''),p.name) AS display_name,
            p.company_email, d.name AS department_name, pos.name AS position_name, jt.name AS job_title_name,
            p.manager_id,
            COALESCE(NULLIF(mp.preferred_name,''),NULLIF(mp.full_name,''),mp.name) AS manager_name,
            mp.login_id AS manager_login_id
       FROM profiles p
       LEFT JOIN departments d ON d.id=p.department_id
       LEFT JOIN positions pos ON pos.id=p.position_id
       LEFT JOIN job_titles jt ON jt.id=p.job_title_id
       LEFT JOIN profiles mp ON mp.id=p.manager_id
      WHERE p.membership_status='approved' AND p.employment_status<>'resigned' AND p.login_id IS NOT NULL
      ORDER BY p.org_sort, p.full_name`);
}
