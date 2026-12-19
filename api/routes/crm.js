// 영업 CRM(노션 연동): Worker가 노션 API로 데이터를 가져와 그룹웨어 화면에 보여 준다.
// 사용자는 그룹웨어 로그인만으로 보고 입력한다(노션 로그인 화면 없음).
// 토큰은 Worker secret NOTION_TOKEN 으로만 둔다. 없으면 503으로 분명히 알린다.
import { fail } from '../lib/http.js';
import { requireMember } from '../lib/auth.js';
import { all, first, run, nowIso } from '../lib/db.js';

const NOTION_VERSION = '2025-09-03';
// 노션 '애드블스 영업 CRM' 페이지 아래 데이터베이스 3개의 data source id.
const SOURCES = {
  targets: '6950afbb-bca0-42eb-8d4d-41a3df16e7e8', // 업체 등록(영업 타겟)
  records: 'c2b7c996-9b2a-4e81-a584-40d1995edb0d', // 진행 기록
  contracts: '63fc6d79-fb1e-459a-873e-ef1f69415258', // 계약 관리
};
const STAGES = ['발굴', '첫 연락', '상담·미팅', '제안·견적', '협상', '계약 완료', '보류', '실패'];
const OWNERS = ['강석기', '최학규', '미배정'];
// 화면에서 편집할 수 있는 노션 속성 타입. people/formula/created_time 등은 읽기 전용이다.
const EDITABLE = new Set(['title', 'rich_text', 'number', 'date', 'select', 'status', 'multi_select', 'checkbox', 'email', 'phone_number', 'url', 'relation']);
const SOURCE_BY_ID = Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [v, k]));

async function notion(env, path, { method = 'GET', body } = {}) {
  if (!env.NOTION_TOKEN) {
    fail(503, '노션 연동 토큰(NOTION_TOKEN)이 아직 등록되지 않았습니다. 관리자에게 문의하세요.', 'notion_not_configured');
  }
  const res = await fetch(`https://api.notion.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.NOTION_TOKEN}`,
      'Notion-Version': NOTION_VERSION,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('notion api', res.status, data?.code, data?.message);
    if (res.status === 401) fail(503, '노션 연동 토큰이 올바르지 않습니다. 관리자에게 문의하세요.', 'notion_auth_failed');
    if (res.status === 404) fail(503, '노션 CRM 데이터베이스에 연동이 연결되지 않았습니다. 노션에서 통합을 CRM 페이지에 연결해야 합니다.', 'notion_not_connected');
    fail(502, '노션에서 CRM 데이터를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.', 'notion_error');
  }
  return data;
}

// 노션 속성값을 화면에 쓸 문자열로 바꾼다.
function plain(prop) {
  if (!prop) return '';
  switch (prop.type) {
    case 'title': return (prop.title || []).map((t) => t.plain_text).join('');
    case 'rich_text': return (prop.rich_text || []).map((t) => t.plain_text).join('');
    case 'select': return prop.select?.name || '';
    case 'status': return prop.status?.name || '';
    case 'multi_select': return (prop.multi_select || []).map((o) => o.name).join(', ');
    case 'number': return prop.number == null ? '' : String(prop.number);
    case 'date': return prop.date?.start || '';
    case 'phone_number': return prop.phone_number || '';
    case 'email': return prop.email || '';
    case 'url': return prop.url || '';
    case 'checkbox': return prop.checkbox ? '예' : '';
    case 'people': return (prop.people || []).map((p) => p.name).filter(Boolean).join(', ');
    case 'relation': return prop.relation?.length ? `${prop.relation.length}건` : '';
    case 'created_time': return prop.created_time || '';
    case 'last_edited_time': return prop.last_edited_time || '';
    case 'formula': return plain({ type: prop.formula?.type, [prop.formula?.type]: prop.formula?.[prop.formula?.type] });
    default: return '';
  }
}

const toRow = (page) => {
  const props = {};
  const relations = {};
  for (const [name, prop] of Object.entries(page.properties || {})) {
    props[name] = plain(prop);
    if (prop.type === 'relation') relations[name] = (prop.relation || []).map((r) => r.id);
  }
  return { id: page.id, url: page.url, props, relations, lastEdited: page.last_edited_time || '', created: page.created_time || '' };
};

async function queryAll(env, sourceId) {
  const rows = [];
  let cursor;
  do {
    const data = await notion(env, `/data_sources/${sourceId}/query`, {
      method: 'POST',
      body: { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) },
    });
    rows.push(...(data.results || []).map(toRow));
    cursor = data.has_more ? data.next_cursor : null;
  } while (cursor && rows.length < 500);
  return rows;
}

// 데이터소스 스키마를 화면 입력칸용으로 정리한다. 제목 속성을 맨 앞에 둔다.
async function schemaOf(env, sourceId) {
  const data = await notion(env, `/data_sources/${sourceId}`);
  const schema = Object.entries(data.properties || {}).map(([name, prop]) => ({
    name,
    type: prop.type,
    editable: EDITABLE.has(prop.type),
    options: (prop[prop.type]?.options || []).map((o) => o.name),
    // relation 대상: 데이터소스 id를 우리 키(targets 등)로 바꾸고, 모르면 업체 등록으로 본다.
    relationKey: prop.type === 'relation'
      ? (SOURCE_BY_ID[prop.relation?.data_source_id] || SOURCE_BY_ID[prop.relation?.database_id] || 'targets')
      : undefined,
  }));
  schema.sort((a, b) => (a.type === 'title' ? -1 : b.type === 'title' ? 1 : 0));
  return schema;
}

const textValue = (value, max) => [{ type: 'text', text: { content: String(value).trim().slice(0, max) } }];

// 화면 입력 → 노션 속성. 스키마에 있는 편집 가능 속성만 쓰고, 모르는 속성은 무시한다.
// partial(수정)에서는 입력에 없는 속성을 건드리지 않고, 빈 값은 값을 지우는 것으로 본다.
function toProps(schema, input, { partial = false } = {}) {
  const props = {};
  for (const field of schema) {
    if (!field.editable || input[field.name] === undefined) continue;
    const raw = input[field.name];
    const value = raw === null ? '' : Array.isArray(raw) ? raw.join(',') : String(raw).trim();
    switch (field.type) {
      case 'title':
        if (!value) {
          if (!partial) fail(400, `${field.name}을(를) 적으세요.`, 'title_required');
          break; // 수정 때 제목을 비우면 그대로 둔다.
        }
        props[field.name] = { title: textValue(value, 200) };
        break;
      case 'rich_text':
        props[field.name] = { rich_text: value ? textValue(value, 2000) : [] };
        break;
      case 'number': {
        if (!value) { props[field.name] = { number: null }; break; }
        const num = Number(value.replace(/,/g, ''));
        if (!Number.isFinite(num)) fail(400, `${field.name}은(는) 숫자로 적으세요.`, 'invalid_number');
        props[field.name] = { number: num };
        break;
      }
      case 'date':
        if (value && !/^\d{4}-\d{2}-\d{2}/.test(value)) fail(400, `${field.name} 날짜가 올바르지 않습니다.`, 'invalid_date');
        props[field.name] = { date: value ? { start: value.slice(0, 10) } : null };
        break;
      case 'select':
      case 'status':
        if (value && field.options.length && !field.options.includes(value)) {
          fail(400, `${field.name} 값이 올바르지 않습니다.`, 'invalid_option');
        }
        props[field.name] = { [field.type]: value ? { name: value } : null };
        break;
      case 'multi_select': {
        const names = value ? value.split(',').map((s) => s.trim()).filter(Boolean) : [];
        const unknown = names.filter((n) => field.options.length && !field.options.includes(n));
        if (unknown.length) fail(400, `${field.name} 값이 올바르지 않습니다: ${unknown.join(', ')}`, 'invalid_option');
        props[field.name] = { multi_select: names.map((name) => ({ name })) };
        break;
      }
      case 'checkbox':
        props[field.name] = { checkbox: raw === true || value === '예' || value === 'true' };
        break;
      case 'email':
      case 'phone_number':
      case 'url':
        props[field.name] = { [field.type]: value || null };
        break;
      case 'relation': {
        const ids = (Array.isArray(raw) ? raw : value.split(','))
          .map((v) => String(v).trim()).filter(Boolean);
        props[field.name] = { relation: ids.map((id) => ({ id })) };
        break;
      }
      default:
        break;
    }
  }
  if (!partial) {
    const title = schema.find((f) => f.type === 'title');
    if (title && !props[title.name]) fail(400, `${title.name}을(를) 적으세요.`, 'title_required');
  }
  return props;
}

// ---- 아이디별 권한·담당자 할당 ----
// 역할: super(수퍼어드민, 아이디 sk 고정) > admin(관리자) > member(임직원) > viewer(조회만).
// sk 외 기본값은 member(임직원). 할당은 노션 스키마를 바꾸지 않고 D1 매핑으로 둔다.
const SUPER_LOGIN = 'sk';
const CRM_ROLES = ['admin', 'member', 'viewer'];
const ROLE_RANK = { super: 0, admin: 1, member: 2, viewer: 3 };
const loginOf = (email) => String(email || '').split('@')[0].trim().toLowerCase();
// hk 는 화면에 'hk (임직원)'으로 표시한다.
const memberLabel = (loginId, name) => {
  if (loginId === 'hk') return 'hk (임직원)';
  return name && name !== loginId ? `${loginId} (${name})` : loginId;
};

async function ensureCrmTables(env) {
  await run(env, `CREATE TABLE IF NOT EXISTS crm_roles (
    user_id TEXT PRIMARY KEY, role TEXT NOT NULL, updated_at TEXT, updated_by TEXT)`);
  await run(env, `CREATE TABLE IF NOT EXISTS crm_assignments (
    company_id TEXT PRIMARY KEY, assignee_user_id TEXT NOT NULL, updated_at TEXT, updated_by TEXT)`);
}

async function membersOf(env) {
  const rows = await all(env,
    `SELECT u.id, u.email, p.name, p.full_name FROM users u JOIN profiles p ON p.id=u.id
      WHERE p.membership_status='approved' AND p.employment_status<>'resigned'
      ORDER BY u.email`);
  const roleRows = await all(env, 'SELECT user_id, role FROM crm_roles');
  const stored = Object.fromEntries(roleRows.map((r) => [r.user_id, r.role]));
  return rows.map((r) => {
    const loginId = loginOf(r.email);
    const name = r.full_name || r.name || '';
    return {
      id: r.id, loginId, name, label: memberLabel(loginId, name),
      role: loginId === SUPER_LOGIN ? 'super' : (CRM_ROLES.includes(stored[r.id]) ? stored[r.id] : 'member'),
    };
  });
}

async function crmContext(ctx) {
  const { user } = await requireMember(ctx);
  await ensureCrmTables(ctx.env);
  const members = await membersOf(ctx.env);
  const me = members.find((m) => m.id === user.id)
    || { id: user.id, loginId: loginOf(user.email), name: '', label: memberLabel(loginOf(user.email), ''),
         role: loginOf(user.email) === SUPER_LOGIN ? 'super' : 'member' };
  const assignRows = await all(ctx.env, 'SELECT company_id, assignee_user_id FROM crm_assignments');
  const assignments = Object.fromEntries(assignRows.map((r) => [r.company_id, r.assignee_user_id]));
  return { user, me, members, assignments, role: me.role };
}

const atLeast = (role, min) => ROLE_RANK[role] <= ROLE_RANK[min];
const canSeeCompany = (c, companyId) => atLeast(c.role, 'admin') || c.assignments[companyId] === c.user.id;
function forbid() { fail(403, '이 업체에 대한 권한이 없습니다.', 'crm_forbidden'); }
function requireCrm(c, min) { if (!atLeast(c.role, min)) forbid(); }

const assigneeOf = (c, companyId) => {
  const uid = c.assignments[companyId];
  if (!uid) return null;
  const m = c.members.find((x) => x.id === uid);
  return m ? { id: m.id, loginId: m.loginId, label: m.label } : { id: uid, loginId: '', label: '(알 수 없음)' };
};
const withAssignee = (c, row) => ({ ...row, assignee: assigneeOf(c, row.id) });

// 진행 기록·계약 행이 연결된 업체 id 목록.
const linkedCompanyIds = (row) => Object.values(row.relations || {}).flat();
const canSeeLinked = (c, row) => atLeast(c.role, 'admin')
  || linkedCompanyIds(row).some((id) => c.assignments[id] === c.user.id);

// 입력 본문에서 업체 relation id 를 뽑는다.
function inputCompanyIds(schema, body) {
  const ids = [];
  for (const f of schema) {
    if (f.type !== 'relation' || (f.relationKey || 'targets') !== 'targets') continue;
    const raw = body[f.name];
    if (raw === undefined) continue;
    const list = Array.isArray(raw) ? raw : String(raw).split(',');
    ids.push(...list.map((v) => String(v).trim()).filter(Boolean));
  }
  return ids;
}

async function existingRow(env, id) {
  const page = await notion(env, `/pages/${encodeURIComponent(id)}`);
  return toRow(page);
}


// ---- CSV·엑셀 일괄 등록(업체관리) ----
const IMPORT_COLS = ['업체명','지역','업종','홈페이지','홈페이지 상태','전화','이메일','담당자','제안 서비스','근거','출처','확인일'];
const normKey = (v) => String(v || '').replace(/\s+/g, '').toLowerCase();
const phoneKey = (v) => String(v || '').replace(/[^0-9]/g, '');
const dupKeyOf = (name, phone) => `${normKey(name)}|${phoneKey(phone)}`;

// 업로드 행 -> 노션 업체 속성 입력. 스키마에 있는 속성은 그 칸에, 없는 정보는 영업전략/메모 칸에 합친다.
function importInput(schema, row, code) {
  const input = {};
  const memo = [];
  const title = schema.find((f) => f.type === 'title');
  if (title) input[title.name] = row['업체명'];
  const find = (re, type) => schema.find((f) => f.editable && re.test(f.name) && (!type || f.type === type));
  const put = (field, value, label) => {
    const v = String(value || '').trim();
    if (!v) return;
    if (field) input[field.name] = v;
    else if (label) memo.push(`${label}: ${v}`);
  };
  put(find(/^지역|소재지|주소/), row['지역'], '지역');
  put(find(/^업종|업태/), row['업종'], '업종');
  const home = String(row['홈페이지'] || '').trim();
  if (home && home !== '없음') put(find(/홈페이지|웹사이트|url/i), home.startsWith('http') ? home : `https://${home}`, '홈페이지');
  else if (home) memo.push('홈페이지: 없음');
  put(schema.find((f) => f.type === 'phone_number') || find(/전화|연락처|휴대/), row['전화'], '전화');
  put(schema.find((f) => f.type === 'email') || find(/이메일|메일/), row['이메일'], '이메일');
  if (row['담당자']) memo.push(`담당자: ${row['담당자']}`);
  if (row['제안 서비스']) memo.push(`제안 서비스: ${row['제안 서비스']}`);
  if (row['홈페이지 상태']) memo.push(`홈페이지 상태: ${row['홈페이지 상태']}`);
  if (row['근거']) memo.push(`근거: ${row['근거']}`);
  if (row['출처']) memo.push(`출처: ${row['출처']}`);
  if (row['확인일']) memo.push(`확인일: ${row['확인일']}`);
  const stage = find(/^단계/);
  if (stage && (!stage.options.length || stage.options.includes('발굴'))) input[stage.name] = '발굴';
  const owner = find(/^담당 직원/);
  if (owner && (!owner.options.length || owner.options.includes('미배정'))) input[owner.name] = '미배정';
  if (code) input['업체코드'] = code;
  const memoField = schema.find((f) => f.editable && f.type === 'rich_text' && /영업전략|메모|비고|전략/.test(f.name))
    || schema.find((f) => f.editable && f.type === 'rich_text');
  if (memoField && memo.length) input[memoField.name] = memo.join('\n');
  return input;
}

export function register(router) {
  const P = '/api/gw/crm';

  // 내 권한 + (관리자 이상이면) 회원 목록. 화면 버튼 표시용이며 실제 차단은 각 API가 한다.
  router.add('GET', `${P}/me`, async (ctx) => {
    const c = await crmContext(ctx);
    return {
      me: { id: c.me.id, loginId: c.me.loginId, label: c.me.label, role: c.role },
      members: atLeast(c.role, 'admin') ? c.members : [],
    };
  });

  // 권한 설정: 수퍼어드민(sk)만. sk 본인은 고정이라 바꿀 수 없다.
  router.add('GET', `${P}/permissions`, async (ctx) => {
    const c = await crmContext(ctx);
    requireCrm(c, 'super');
    return { members: c.members };
  });
  router.add('PUT', `${P}/permissions/:userId`, async (ctx) => {
    const c = await crmContext(ctx);
    requireCrm(c, 'super');
    const body = await ctx.body();
    if (!CRM_ROLES.includes(body.role)) fail(400, '역할 값이 올바르지 않습니다.', 'invalid_role');
    const target = c.members.find((m) => m.id === ctx.params.userId);
    if (!target) fail(404, '회원을 찾을 수 없습니다.', 'member_not_found');
    if (target.loginId === SUPER_LOGIN) fail(400, 'sk는 수퍼어드민으로 고정입니다.', 'super_fixed');
    await run(ctx.env,
      `INSERT INTO crm_roles (user_id, role, updated_at, updated_by) VALUES (?,?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET role=excluded.role, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
      target.id, body.role, nowIso(), c.user.id);
    return { ok: true, id: target.id, role: body.role };
  });

  // 담당자 할당: 수퍼어드민(sk)만. assigneeUserId 가 비면 해제.
  router.add('PUT', `${P}/assignments/:companyId`, async (ctx) => {
    const c = await crmContext(ctx);
    requireCrm(c, 'super');
    const body = await ctx.body();
    const assigneeId = body.assigneeUserId ? String(body.assigneeUserId) : '';
    if (!assigneeId) {
      await run(ctx.env, 'DELETE FROM crm_assignments WHERE company_id=?', ctx.params.companyId);
      return { ok: true, companyId: ctx.params.companyId, assignee: null };
    }
    const target = c.members.find((m) => m.id === assigneeId);
    if (!target) fail(404, '회원을 찾을 수 없습니다.', 'member_not_found');
    await run(ctx.env,
      `INSERT INTO crm_assignments (company_id, assignee_user_id, updated_at, updated_by) VALUES (?,?,?,?)
       ON CONFLICT(company_id) DO UPDATE SET assignee_user_id=excluded.assignee_user_id,
         updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
      ctx.params.companyId, target.id, nowIso(), c.user.id);
    c.assignments[ctx.params.companyId] = target.id;
    return { ok: true, companyId: ctx.params.companyId, assignee: assigneeOf(c, ctx.params.companyId) };
  });


  // CSV·엑셀 일괄 등록: 수퍼어드민(sk)만. 중복(업체명+전화)은 건너뛰고 행별 결과를 돌려준다.
  router.add('POST', `${P}/targets/import`, async (ctx) => {
    const c = await crmContext(ctx);
    requireCrm(c, 'super');
    const body = await ctx.body();
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 200) : [];
    if (!rows.length) fail(400, '등록할 행이 없습니다.', 'import_empty');
    const [schema, existing] = await Promise.all([
      schemaOf(ctx.env, SOURCES.targets),
      queryAll(ctx.env, SOURCES.targets),
    ]);
    const titleName = schema.find((f) => f.type === 'title')?.name;
    const phoneField = schema.find((f) => f.type === 'phone_number') || schema.find((f) => /전화|연락처|휴대/.test(f.name));
    const seen = new Set(existing.map((r) => dupKeyOf(r.props[titleName], phoneField ? r.props[phoneField.name] : '')));
    const codeField = schema.find((f) => f.name === '업체코드' && f.editable);
    let maxCode = existing.reduce((m, r) => {
      const n = parseInt(String(r.props['업체코드'] || '').replace(/[^0-9]/g, ''), 10);
      return Number.isFinite(n) ? Math.max(m, n) : m;
    }, 0);
    let created = 0; let skipped = 0; const failed = [];
    for (const raw of rows) {
      const row = {};
      for (const col of IMPORT_COLS) row[col] = String(raw?.[col] ?? '').trim();
      if (!row['업체명']) { failed.push({ name: '(업체명 없음)', reason: '업체명이 비어 있습니다.' }); continue; }
      const key = dupKeyOf(row['업체명'], row['전화']);
      if (seen.has(key)) { skipped += 1; continue; }
      try {
        const code = codeField ? `A-${String(++maxCode).padStart(4, '0')}` : '';
        await notion(ctx.env, '/pages', {
          method: 'POST',
          body: { parent: { data_source_id: SOURCES.targets }, properties: toProps(schema, importInput(schema, row, code)) },
        });
        seen.add(key);
        created += 1;
      } catch (problem) {
        failed.push({ name: row['업체명'], reason: problem?.message || '등록하지 못했습니다.' });
      }
    }
    return { created, skipped, failed };
  });

  for (const [key, sourceId] of Object.entries(SOURCES)) {
    router.add('GET', `${P}/${key}`, async (ctx) => {
      const c = await crmContext(ctx);
      const [rows, schema] = await Promise.all([queryAll(ctx.env, sourceId), schemaOf(ctx.env, sourceId)]);
      const visible = key === 'targets'
        ? rows.filter((r) => canSeeCompany(c, r.id)).map((r) => withAssignee(c, r))
        : rows.filter((r) => canSeeLinked(c, r));
      const extra = key === 'targets' ? { stages: STAGES, owners: OWNERS } : {};
      return { rows: visible, schema, ...extra };
    });

    router.add('POST', `${P}/${key}`, async (ctx) => {
      const c = await crmContext(ctx);
      // 업체 등록은 수퍼어드민(sk)만. 진행 기록·계약 추가는 임직원 이상.
      if (key === 'targets') requireCrm(c, 'super'); else requireCrm(c, 'member');
      const body = await ctx.body();
      const schema = await schemaOf(ctx.env, sourceId);
      if (key !== 'targets' && !atLeast(c.role, 'admin')) {
        const ids = inputCompanyIds(schema, body);
        if (!ids.length || ids.some((id) => c.assignments[id] !== c.user.id)) forbid();
      }
      const page = await notion(ctx.env, '/pages', {
        method: 'POST',
        body: { parent: { data_source_id: sourceId }, properties: toProps(schema, body) },
      });
      const row = toRow(page);
      if (key === 'targets') {
        // 등록 시 지정한 담당자가 있으면 할당(없으면 미할당).
        const assigneeId = body._assigneeUserId && c.members.some((m) => m.id === body._assigneeUserId)
          ? body._assigneeUserId : '';
        if (assigneeId) {
          await run(ctx.env,
            `INSERT INTO crm_assignments (company_id, assignee_user_id, updated_at, updated_by) VALUES (?,?,?,?)
             ON CONFLICT(company_id) DO UPDATE SET assignee_user_id=excluded.assignee_user_id,
               updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
            row.id, assigneeId, nowIso(), c.user.id);
          c.assignments[row.id] = assigneeId;
        }
        return withAssignee(c, row);
      }
      return row;
    });

    router.add('PATCH', `${P}/${key}/:id`, async (ctx) => {
      const c = await crmContext(ctx);
      requireCrm(c, 'member');
      const body = await ctx.body();
      const schema = await schemaOf(ctx.env, sourceId);
      if (!atLeast(c.role, 'admin')) {
        if (key === 'targets') {
          if (c.assignments[ctx.params.id] !== c.user.id) forbid();
        } else {
          const existing = await existingRow(ctx.env, ctx.params.id);
          if (!canSeeLinked(c, existing)) forbid();
          const ids = inputCompanyIds(schema, body);
          if (ids.some((id) => c.assignments[id] !== c.user.id)) forbid();
        }
      }
      const properties = toProps(schema, body, { partial: true });
      if (!Object.keys(properties).length) fail(400, '바꿀 내용이 없습니다.', 'nothing_to_update');
      const page = await notion(ctx.env, `/pages/${encodeURIComponent(ctx.params.id)}`, {
        method: 'PATCH',
        body: { properties },
      });
      const row = toRow(page);
      return key === 'targets' ? withAssignee(c, row) : row;
    });

    // 업체 삭제는 수퍼어드민(sk)만, 진행 기록·계약 삭제는 관리자 이상.
    // 노션 휴지통으로 보내는 것이라 노션에서 되돌릴 수 있다.
    router.add('DELETE', `${P}/${key}/:id`, async (ctx) => {
      const c = await crmContext(ctx);
      if (key === 'targets') requireCrm(c, 'super'); else requireCrm(c, 'admin');
      await notion(ctx.env, `/pages/${encodeURIComponent(ctx.params.id)}`, {
        method: 'PATCH',
        body: { archived: true },
      });
      if (key === 'targets') await run(ctx.env, 'DELETE FROM crm_assignments WHERE company_id=?', ctx.params.id);
      return { ok: true, id: ctx.params.id };
    });
  }
}
