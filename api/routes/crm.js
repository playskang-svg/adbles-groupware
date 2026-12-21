// 영업관리(노션 연동 + 조사대상 목록): Worker가 노션 API로 데이터를 가져와 그룹웨어 화면에 보여 준다.
// 사용자는 그룹웨어 로그인만으로 보고 입력한다(노션 로그인 화면 없음).
// 토큰은 Worker secret NOTION_TOKEN 으로만 둔다. 없으면 503으로 분명히 알린다.
import { fail } from '../lib/http.js';
import { requireMember } from '../lib/auth.js';
import { all, first, run, nowIso, uuid } from '../lib/db.js';

const NOTION_VERSION = '2025-09-03';
// 노션 '애드블스 영업 CRM' 페이지 아래 데이터베이스 3개의 data source id.
const SOURCES = {
  prospects: '43c8b83c-8fff-813e-b089-000b1d3b4c9d', // 조사대상 (업체관리와 관계형 연결)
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
    if (res.status === 404) fail(503, '노션 영업관리 데이터베이스에 연동이 연결되지 않았습니다. 노션에서 통합을 영업관리 페이지에 연결해야 합니다.', 'notion_not_connected');
    fail(502, '노션에서 영업관리 데이터를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.', 'notion_error');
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
// 역할: super(수퍼어드민, 아이디 sk 고정) > admin(관리자, 최학규 hk 고정) > member(임직원) > viewer(조회만).
// 대표님 지시: 최학규(hk)는 수퍼어드민이 아닌 어드민이며, 영업관리에 대해서는 어드민도 전권을 가진다.
// 그 외 기본값은 member(임직원). 할당은 노션 스키마를 바꾸지 않고 D1 매핑으로 둔다.
const SUPER_LOGINS = ['sk'];
const ADMIN_LOGINS = ['hk'];
const isSuperLogin = (loginId) => SUPER_LOGINS.includes(loginId);
const isAdminLogin = (loginId) => ADMIN_LOGINS.includes(loginId);
const fixedRoleOf = (loginId) => (isSuperLogin(loginId) ? 'super' : (isAdminLogin(loginId) ? 'admin' : null));
const CRM_ROLES = ['admin', 'member', 'viewer'];
const ROLE_RANK = { super: 0, admin: 1, member: 2, viewer: 3 };
const loginOf = (email) => String(email || '').split('@')[0].trim().toLowerCase();
// hk(최학규)는 화면에 이름으로 표시한다.
const memberLabel = (loginId, name) => {
  if (loginId === 'hk') return 'hk (최학규)';
  return name && name !== loginId ? `${loginId} (${name})` : loginId;
};

async function ensureCrmTables(env) {
  await run(env, `CREATE TABLE IF NOT EXISTS crm_roles (
    user_id TEXT PRIMARY KEY, role TEXT NOT NULL, updated_at TEXT, updated_by TEXT)`);
  await run(env, `CREATE TABLE IF NOT EXISTS crm_assignments (
    company_id TEXT PRIMARY KEY, assignee_user_id TEXT NOT NULL, updated_at TEXT, updated_by TEXT)`);
  // 조사대상 타겟업체: 업체관리(노션)에 등록하기 전 단계 목록. 그룹웨어 D1에 둬서
  // 노션 토큰이 없어도 목록 조회·등록은 되고, 업체관리로 넘길 때만 노션에 만든다.
  await run(env, `CREATE TABLE IF NOT EXISTS sales_prospects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, region TEXT, industry TEXT, homepage TEXT,
    homepage_status TEXT, blog_status TEXT, blog_url TEXT, phone TEXT, mobile_phone TEXT,
    email TEXT, contact_name TEXT, service TEXT, suggested_products TEXT,
    reason TEXT, source TEXT, checked_date TEXT,
    status TEXT NOT NULL DEFAULT '조사중', company_id TEXT,
    created_by TEXT, created_at TEXT, updated_at TEXT, transferred_at TEXT, transferred_by TEXT)`);
  // 계약 상품별 금액: 노션 계약 DB는 상품 단일 선택+계약 금액만 있어, 상품별 행은 D1에 두고
  // 합계는 노션 '계약 금액' 숫자에 동기화한다(대시보드·월별 차트 집계는 기존 그대로).
  await run(env, `CREATE TABLE IF NOT EXISTS crm_contract_items (
    contract_id TEXT NOT NULL, idx INTEGER NOT NULL, product TEXT NOT NULL, amount INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (contract_id, idx))`);
  // 기존 표에 블로그·휴대폰·제안 상품 칸 추가(있으면 건너뜀, 기존 데이터 유지).
  const cols = await all(env, 'PRAGMA table_info(sales_prospects)');
  const have = new Set(cols.map((c) => c.name));
  for (const col of ['blog_status', 'blog_url', 'mobile_phone', 'suggested_products']) {
    if (!have.has(col)) await run(env, `ALTER TABLE sales_prospects ADD COLUMN ${col} TEXT`);
  }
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
      role: fixedRoleOf(loginId) || (CRM_ROLES.includes(stored[r.id]) ? stored[r.id] : 'member'),
    };
  });
}

async function crmContext(ctx) {
  const { user } = await requireMember(ctx);
  await ensureCrmTables(ctx.env);
  const members = await membersOf(ctx.env);
  const me = members.find((m) => m.id === user.id)
    || { id: user.id, loginId: loginOf(user.email), name: '', label: memberLabel(loginOf(user.email), ''),
         role: fixedRoleOf(loginOf(user.email)) || 'member' };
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


// ---- 계약 상품별 금액 ----
// 입력 _items: [{product, amount}] 배열. 있으면 합계를 계약 금액 필드에 넣어 노션에 저장한다.
function cleanContractItems(raw) {
  if (!Array.isArray(raw)) return null;
  const items = [];
  for (const item of raw.slice(0, 30)) {
    const product = String(item?.product || '').trim().slice(0, 100);
    const amount = Math.round(Number(String(item?.amount ?? '').replace(/,/g, '')) || 0);
    if (!product && !amount) continue;
    if (!product) fail(400, '상품별 금액의 상품명을 적으세요.', 'contract_item_product_required');
    if (!Number.isFinite(amount) || amount < 0) fail(400, '상품별 금액은 0원 이상 숫자로 적으세요.', 'contract_item_amount_invalid');
    items.push({ product, amount });
  }
  return items;
}
const contractAmountField = (schema) => schema.find((f) => f.type === 'number' && /계약\s*금액/.test(f.name))?.name
  || schema.find((f) => f.type === 'number' && /금액/.test(f.name))?.name;
async function saveContractItems(env, contractId, items) {
  await run(env, 'DELETE FROM crm_contract_items WHERE contract_id=?', contractId);
  for (let i = 0; i < items.length; i += 1) {
    await run(env, 'INSERT INTO crm_contract_items (contract_id, idx, product, amount) VALUES (?,?,?,?)',
      contractId, i, items[i].product, items[i].amount);
  }
}
async function attachContractItems(env, rows) {
  if (!rows.length) return rows;
  const itemRows = await all(env, 'SELECT contract_id, product, amount FROM crm_contract_items ORDER BY contract_id, idx');
  const byId = {};
  for (const r of itemRows) (byId[r.contract_id] ||= []).push({ product: r.product, amount: r.amount });
  return rows.map((row) => ({ ...row, items: byId[row.id] || [] }));
}

// ---- CSV·엑셀 일괄 등록(업체관리) ----
const IMPORT_COLS = ['업체명','지역','업종','홈페이지','홈페이지 상태','블로그 유/무','블로그 주소','전화','휴대폰','이메일','담당자','제안 상품','제안 서비스','근거','출처','확인일'];
const SUGGESTED_PRODUCTS = ['웹사이트 제작','그룹웨어','ERP','영업관리 시스템','AI 업무자동화','온라인·SNS 광고대행'];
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
  const blogUrl = String(row['블로그 주소'] || '').trim();
  const blogStatus = String(row['블로그 유/무'] || '').trim() || (blogUrl ? '있음' : '');
  if (blogUrl) put(find(/블로그/), blogUrl.startsWith('http') ? blogUrl : `https://${blogUrl}`, '블로그 주소');
  if (blogStatus) memo.push(`블로그: ${blogStatus}`);
  put(schema.find((f) => f.type === 'phone_number') || find(/전화|연락처/), row['전화'], '전화');
  // 휴대폰은 공개된 대표 연락처로 입력·업로드된 값만 옮긴다.
  put(find(/휴대폰|모바일/), row['휴대폰'], '휴대폰');
  put(schema.find((f) => f.type === 'email') || find(/이메일|메일/), row['이메일'], '이메일');
  if (row['담당자']) memo.push(`담당자: ${row['담당자']}`);
  if (row['제안 상품']) memo.push(`제안 상품: ${row['제안 상품']}`);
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


// ---- 조사대상 타겟업체 ----
// 업체관리 등록 전 조사 목록. 로그인한 전 직원이 보고 등록하고, 체크해서 업체관리로 넘긴다.
const PROSPECT_FIELDS = {
  '업체명': 'name', '지역': 'region', '업종': 'industry', '홈페이지': 'homepage',
  '홈페이지 상태': 'homepage_status', '블로그 유/무': 'blog_status', '블로그 주소': 'blog_url',
  '전화': 'phone', '휴대폰': 'mobile_phone', '이메일': 'email', '담당자': 'contact_name',
  '제안 상품': 'suggested_products', '제안 서비스': 'service', '근거': 'reason',
  '출처': 'source', '확인일': 'checked_date',
};
const PROSPECT_STATUSES = ['조사중', '업체관리로 넘김', '제외'];
const prospectRow = (r) => ({
  id: r.id, status: r.status, companyId: r.company_id || '',
  createdBy: r.created_by || '', createdAt: r.created_at || '',
  transferredAt: r.transferred_at || '',
  row: Object.fromEntries(Object.entries(PROSPECT_FIELDS).map(([col, key]) => [col, r[key] || ''])),
});
const cleanProspectInput = (body) => {
  const out = {};
  for (const [col, key] of Object.entries(PROSPECT_FIELDS)) {
    out[key] = String(body?.[col] ?? body?.[key] ?? '').trim().slice(0, 1000);
  }
  // '블로그' 한 열로 들어온 값도 받는다(주소면 주소+있음, 유/무면 유/무).
  const blogAlias = String(body?.['블로그'] || '').trim();
  if (blogAlias && !out.blog_status && !out.blog_url) {
    if (/^(https?:\/\/|www\.|blog\.)/i.test(blogAlias)) out.blog_url = blogAlias;
    else out.blog_status = blogAlias;
  }
  if (/^(유|있음|y|yes|o)$/i.test(out.blog_status)) out.blog_status = '있음';
  else if (/^(무|없음|n|no|x)$/i.test(out.blog_status)) out.blog_status = '없음';
  if (out.blog_url && !out.blog_status) out.blog_status = '있음';
  if (out.blog_status === '없음') out.blog_url = '';
  // 제안 상품은 정해진 선택지만 쉼표 목록으로 저장한다.
  const rawProducts = Array.isArray(body?.['제안 상품']) ? body['제안 상품'].join(',')
    : (out.suggested_products || '');
  out.suggested_products = [...new Set(rawProducts.split(/[,;/|]/).map((v) => v.trim())
    .filter((v) => SUGGESTED_PRODUCTS.includes(v)))].join(', ');
  return out;
};

// ---- 조사대상 노션 저장 ----
// 조사대상은 노션 '0. 조사대상' 데이터베이스에 저장하고, 넘길 때 업체관리와 관계형으로 연결한다.
// 기존 D1 자료는 처음 조회할 때 노션으로 자동 이전한다(중복 제외).
const prospectNotionRow = (row) => ({
  id: row.id,
  status: row.props['상태'] || '조사중',
  companyId: (row.relations?.['업체관리'] || [])[0] || '',
  createdBy: row.props['등록자ID'] || '',
  createdAt: row.created || '',
  transferredAt: row.props['넘긴일시'] || '',
  createdByLabel: row.props['등록자'] || '',
  row: Object.fromEntries(Object.keys(PROSPECT_FIELDS).map((col) => [col, row.props[col] || ''])),
});
const prospectProps = (input, extra = {}) => {
  const row = Object.fromEntries(Object.entries(PROSPECT_FIELDS).map(([col, key]) => [col, input[key] || '']));
  const props = {
    '업체명': { title: textValue(row['업체명'], 200) },
    '상태': { select: { name: extra.status || '조사중' } },
  };
  for (const col of ['지역','업종','홈페이지 상태','담당자','제안 서비스','근거','출처']) {
    props[col] = { rich_text: row[col] ? textValue(row[col], 2000) : [] };
  }
  for (const col of ['홈페이지','블로그 주소']) {
    const v = row[col]; props[col] = { url: v ? (v.startsWith('http') ? v : `https://${v}`) : null };
  }
  props['블로그 유/무'] = { select: row['블로그 유/무'] ? { name: row['블로그 유/무'] } : null };
  props['전화'] = { phone_number: row['전화'] || null };
  props['휴대폰'] = { phone_number: row['휴대폰'] || null };
  props['이메일'] = { email: row['이메일'] || null };
  props['제안 상품'] = { multi_select: row['제안 상품'] ? row['제안 상품'].split(',').map((v)=>v.trim()).filter(Boolean).map((name)=>({name})) : [] };
  props['확인일'] = { date: /^\d{4}-\d{2}-\d{2}/.test(row['확인일']) ? { start: row['확인일'].slice(0,10) } : null };
  if (extra.createdByLabel !== undefined) props['등록자'] = { rich_text: extra.createdByLabel ? textValue(extra.createdByLabel,200) : [] };
  if (extra.createdBy !== undefined) props['등록자ID'] = { rich_text: extra.createdBy ? textValue(extra.createdBy,200) : [] };
  if (extra.transferredAt !== undefined) props['넘긴일시'] = { rich_text: extra.transferredAt ? textValue(extra.transferredAt,200) : [] };
  if (extra.companyId) props['업체관리'] = { relation: [{ id: extra.companyId }] };
  return props;
};
async function listProspects(env, c) {
  let rows = (await queryAll(env, SOURCES.prospects)).map(prospectNotionRow);
  // D1 기존 자료 자동 이전
  try {
    const legacy = await all(env, 'SELECT * FROM sales_prospects ORDER BY created_at');
    const seen = new Set(rows.map((r) => dupKeyOf(r.row['업체명'], r.row['전화'])));
    for (const old of legacy) {
      const oldRow = prospectRow(old);
      const key = dupKeyOf(oldRow.row['업체명'], oldRow.row['전화']);
      if (seen.has(key)) continue;
      const input = cleanProspectInput(oldRow.row);
      const page = await notion(env, '/pages', { method: 'POST', body: {
        parent: { data_source_id: SOURCES.prospects },
        properties: prospectProps(input, { status: old.status || '조사중', createdBy: old.created_by || '',
          createdByLabel: c?.members.find((m)=>m.id===old.created_by)?.label || '',
          transferredAt: old.transferred_at || '', companyId: old.company_id || '' }),
      }});
      rows.push(prospectNotionRow(toRow(page))); seen.add(key);
    }
  } catch (e) { if (e?.status) throw e; }
  return rows.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
}
async function getProspect(env, id) {
  const page = await notion(env, `/pages/${encodeURIComponent(id)}`);
  return prospectNotionRow(toRow(page));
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

  // 권한 설정: 어드민 이상(영업관리 전권). sk(수퍼어드민)·hk(어드민) 본인은 고정이라 바꿀 수 없다.
  router.add('GET', `${P}/permissions`, async (ctx) => {
    const c = await crmContext(ctx);
    requireCrm(c, 'admin');
    return { members: c.members };
  });
  router.add('PUT', `${P}/permissions/:userId`, async (ctx) => {
    const c = await crmContext(ctx);
    requireCrm(c, 'admin');
    const body = await ctx.body();
    if (!CRM_ROLES.includes(body.role)) fail(400, '역할 값이 올바르지 않습니다.', 'invalid_role');
    const target = c.members.find((m) => m.id === ctx.params.userId);
    if (!target) fail(404, '회원을 찾을 수 없습니다.', 'member_not_found');
    if (fixedRoleOf(target.loginId)) fail(400, `${target.loginId}는 ${fixedRoleOf(target.loginId) === 'super' ? '수퍼어드민' : '어드민'}으로 고정입니다.`, 'role_fixed');
    await run(ctx.env,
      `INSERT INTO crm_roles (user_id, role, updated_at, updated_by) VALUES (?,?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET role=excluded.role, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
      target.id, body.role, nowIso(), c.user.id);
    return { ok: true, id: target.id, role: body.role };
  });

  // 담당자 할당: 어드민 이상(영업관리 전권). assigneeUserId 가 비면 해제.
  router.add('PUT', `${P}/assignments/:companyId`, async (ctx) => {
    const c = await crmContext(ctx);
    requireCrm(c, 'admin');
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


  // 조사대상 목록: 로그인한 전 직원 조회 가능.
  router.add('GET', `${P}/prospects`, async (ctx) => {
    const c = await crmContext(ctx);
    return { rows: await listProspects(ctx.env, c), statuses: PROSPECT_STATUSES };
  });

  const transferProspectItems = async (env, c, items) => {
    const [schema, existing] = await Promise.all([
      schemaOf(env, SOURCES.targets),
      queryAll(env, SOURCES.targets),
    ]);
    const titleName = schema.find((f) => f.type === 'title')?.name;
    const phoneField = schema.find((f) => f.type === 'phone_number') || schema.find((f) => /전화|연락처|휴대/.test(f.name));
    const seen = new Set(existing.map((r) => dupKeyOf(r.props[titleName], phoneField ? r.props[phoneField.name] : '')));
    const codeField = schema.find((f) => f.name === '업체코드' && f.editable);
    let maxCode = existing.reduce((m, r) => {
      const n = parseInt(String(r.props['업체코드'] || '').replace(/[^0-9]/g, ''), 10);
      return Number.isFinite(n) ? Math.max(m, n) : m;
    }, 0);
    let transferred = 0; let skipped = 0; const failed = []; const transferredIds = {};
    for (const { id, assigneeUserId } of items) {
      let prospect; try { prospect = await getProspect(env, id); } catch { prospect = null; }
      if (!prospect) { failed.push({ name: id, reason: '조사대상을 찾을 수 없습니다.' }); continue; }
      if (prospect.status === '업체관리로 넘김') { skipped += 1; continue; }
      const row = prospect.row;
      const key = dupKeyOf(row['업체명'], row['전화']);
      if (seen.has(key)) {
        skipped += 1;
        failed.push({ name: row['업체명'], reason: '이미 업체관리에 등록된 업체입니다.' });
        continue;
      }
      try {
        const code = codeField ? `A-${String(++maxCode).padStart(4, '0')}` : '';
        const page = await notion(env, '/pages', {
          method: 'POST',
          body: { parent: { data_source_id: SOURCES.targets }, properties: toProps(schema, importInput(schema, row, code)) },
        });
        const now = nowIso();
        const ownerId = assigneeUserId || c.user.id;
        await run(env,
          `INSERT INTO crm_assignments (company_id, assignee_user_id, updated_at, updated_by) VALUES (?,?,?,?)
           ON CONFLICT(company_id) DO UPDATE SET assignee_user_id=excluded.assignee_user_id,
             updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
          page.id, ownerId, now, c.user.id);
        await notion(env, `/pages/${encodeURIComponent(id)}`, { method: 'PATCH', body: { properties: {
          '상태': { select: { name: '업체관리로 넘김' } },
          '업체관리': { relation: [{ id: page.id }] },
          '넘긴일시': { rich_text: textValue(now, 200) },
        } } });
        seen.add(key);
        transferredIds[id] = page.id;
        transferred += 1;
      } catch (problem) {
        failed.push({ name: row['업체명'], reason: problem?.message || '넘기지 못했습니다.' });
      }
    }
    return { transferred, skipped, failed, transferredIds };
  };

  const resolveProspectAssignee = (c, rawAssigneeId) => {
    const assigneeId = String(rawAssigneeId || '').trim();
    if (!assigneeId) return null;
    if (!atLeast(c.role, 'admin') && assigneeId !== c.user.id) forbid();
    const target = c.members.find((m) => m.id === assigneeId);
    if (!target) fail(404, '담당자를 찾을 수 없습니다.', 'member_not_found');
    return target;
  };

  // 조사대상 등록: 전 직원 가능. 업체명+전화 중복은 건너뛴다(단건은 오류로 알림).
  // assigneeUserId 가 함께 넘어오면 등록 즉시 업체관리로 넘기고 해당 담당자를 배정한다.
  router.add('POST', `${P}/prospects`, async (ctx) => {
    const c = await crmContext(ctx);
    const body = await ctx.body();
    const input = cleanProspectInput(body);
    if (!input.name) fail(400, '업체명을 적으세요.', 'name_required');
    const assignee = resolveProspectAssignee(c, body.assigneeUserId);
    const existing = await listProspects(ctx.env, c);
    if (existing.some((r) => dupKeyOf(r.row['업체명'], r.row['전화']) === dupKeyOf(input.name, input.phone))) {
      fail(409, '이미 조사대상에 있는 업체입니다(업체명+전화 중복).', 'prospect_dup');
    }
    const created = await notion(ctx.env, '/pages', { method: 'POST', body: {
      parent: { data_source_id: SOURCES.prospects },
      properties: prospectProps(input, { createdBy: c.user.id, createdByLabel: c.me.label }),
    }});
    const id = created.id;
    if (assignee) {
      const result = await transferProspectItems(ctx.env, c, [{ id, assigneeUserId: assignee.id }]);
      const saved = await getProspect(ctx.env, id);
      return {
        ...saved,
        transferred: result.transferred > 0,
        assigneeLabel: assignee.label,
        transferError: result.failed[0]?.reason || '',
      };
    }
    return getProspect(ctx.env, id);
  });

  // 조사대상 CSV·엑셀 일괄 등록: 전 직원 가능.
  router.add('POST', `${P}/prospects/import`, async (ctx) => {
    const c = await crmContext(ctx);
    const body = await ctx.body();
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 200) : [];
    if (!rows.length) fail(400, '등록할 행이 없습니다.', 'import_empty');
    const existing = await listProspects(ctx.env, c);
    const seen = new Set(existing.map((r) => dupKeyOf(r.row['업체명'], r.row['전화'])));
    let created = 0; let skipped = 0; const failed = [];
    for (const raw of rows) {
      const input = cleanProspectInput(raw);
      if (!input.name) { failed.push({ name: '(업체명 없음)', reason: '업체명이 비어 있습니다.' }); continue; }
      const key = dupKeyOf(input.name, input.phone);
      if (seen.has(key)) { skipped += 1; continue; }
      await notion(ctx.env, '/pages', { method: 'POST', body: {
        parent: { data_source_id: SOURCES.prospects },
        properties: prospectProps(input, { createdBy: c.user.id, createdByLabel: c.me.label }),
      }});
      seen.add(key);
      created += 1;
    }
    return { created, skipped, failed };
  });

  // 체크한 조사대상을 업체관리(노션 영업 타겟)로 넘긴다: 전 직원 가능.
  // 이미 업체관리에 있는 업체(업체명+전화)는 건너뛰고, 넘긴 업체는 담당자를 넘긴 사람으로 할당한다.
  router.add('POST', `${P}/prospects/transfer`, async (ctx) => {
    const c = await crmContext(ctx);
    const body = await ctx.body();
    const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(String))].slice(0, 100);
    if (!ids.length) fail(400, '넘길 업체를 체크해 주세요.', 'transfer_empty');
    const { transferred, skipped, failed } = await transferProspectItems(
      ctx.env,
      c,
      ids.map((id) => ({ id, assigneeUserId: c.user.id })),
    );
    return { transferred, skipped, failed };
  });

  // 조사대상 수정·상태 변경(조사중/제외): 전 직원 가능. 넘긴 업체는 되돌리지 않는다.
  // assigneeUserId 가 함께 넘어오면 저장 후 즉시 업체관리로 넘기고 해당 담당자를 배정한다.
  router.add('PATCH', `${P}/prospects/:id`, async (ctx) => {
    const c = await crmContext(ctx);
    const body = await ctx.body();
    let prospect; try { prospect = await getProspect(ctx.env, ctx.params.id); } catch { prospect = null; }
    if (!prospect) fail(404, '조사대상을 찾을 수 없습니다.', 'prospect_not_found');
    const input = cleanProspectInput({ ...prospect.row, ...body });
    if (!input.name) fail(400, '업체명을 적으세요.', 'name_required');
    const assignee = resolveProspectAssignee(c, body.assigneeUserId);
    let status = prospect.status;
    if (body.status && body.status !== prospect.status) {
      if (!['조사중', '제외'].includes(body.status) || prospect.status === '업체관리로 넘김') {
        fail(400, '바꿀 수 없는 상태입니다.', 'invalid_status');
      }
      status = body.status;
    }
    await notion(ctx.env, `/pages/${encodeURIComponent(ctx.params.id)}`, { method: 'PATCH',
      body: { properties: prospectProps(input, { status }) } });
    if (assignee && prospect.status !== '업체관리로 넘김') {
      const result = await transferProspectItems(ctx.env, c, [{ id: ctx.params.id, assigneeUserId: assignee.id }]);
      const saved = await getProspect(ctx.env, ctx.params.id);
      return {
        ...saved,
        transferred: result.transferred > 0,
        assigneeLabel: assignee.label,
        transferError: result.failed[0]?.reason || '',
      };
    }
    return getProspect(ctx.env, ctx.params.id);
  });

  // 조사대상 삭제: 등록한 사람 또는 관리자 이상.
  router.add('DELETE', `${P}/prospects/:id`, async (ctx) => {
    const c = await crmContext(ctx);
    let prospect; try { prospect = await getProspect(ctx.env, ctx.params.id); } catch { prospect = null; }
    if (!prospect) fail(404, '조사대상을 찾을 수 없습니다.', 'prospect_not_found');
    if (!atLeast(c.role, 'admin') && prospect.createdBy !== c.user.id) forbid();
    await notion(ctx.env, `/pages/${encodeURIComponent(ctx.params.id)}`, { method: 'PATCH', body: { archived: true } });
    return { ok: true, id: ctx.params.id };
  });


  // CSV·엑셀 일괄 등록(업체관리 직접 등록): 로그인한 전 직원 가능. 중복(업체명+전화)은 건너뛰고 행별 결과를 돌려준다.
  router.add('POST', `${P}/targets/import`, async (ctx) => {
    const c = await crmContext(ctx);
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
        const page = await notion(ctx.env, '/pages', {
          method: 'POST',
          body: { parent: { data_source_id: SOURCES.targets }, properties: toProps(schema, importInput(schema, row, code)) },
        });
        await run(ctx.env,
          `INSERT INTO crm_assignments (company_id, assignee_user_id, updated_at, updated_by) VALUES (?,?,?,?)
           ON CONFLICT(company_id) DO NOTHING`,
          page.id, c.user.id, nowIso(), c.user.id);
        seen.add(key);
        created += 1;
      } catch (problem) {
        failed.push({ name: row['업체명'], reason: problem?.message || '등록하지 못했습니다.' });
      }
    }
    return { created, skipped, failed };
  });

  for (const [key, sourceId] of Object.entries(SOURCES).filter(([k]) => k !== 'prospects')) {
    router.add('GET', `${P}/${key}`, async (ctx) => {
      const c = await crmContext(ctx);
      const [rows, schema] = await Promise.all([queryAll(ctx.env, sourceId), schemaOf(ctx.env, sourceId)]);
      let visible = key === 'targets'
        ? rows.filter((r) => canSeeCompany(c, r.id)).map((r) => withAssignee(c, r))
        : rows.filter((r) => canSeeLinked(c, r));
      if (key === 'contracts') visible = await attachContractItems(ctx.env, visible);
      const extra = key === 'targets' ? { stages: STAGES, owners: OWNERS } : {};
      return { rows: visible, schema, ...extra };
    });

    router.add('POST', `${P}/${key}`, async (ctx) => {
      const c = await crmContext(ctx);
      // 업체 등록은 로그인한 전 직원 가능. 진행 기록·계약 추가는 임직원 이상.
      if (key !== 'targets') requireCrm(c, 'member');
      const body = await ctx.body();
      const schema = await schemaOf(ctx.env, sourceId);
      if (key !== 'targets' && !atLeast(c.role, 'admin')) {
        const ids = inputCompanyIds(schema, body);
        if (!ids.length || ids.some((id) => c.assignments[id] !== c.user.id)) forbid();
      }
      const contractItems = key === 'contracts' ? cleanContractItems(body._items) : null;
      if (contractItems?.length) {
        const amtField = contractAmountField(schema);
        if (amtField) body[amtField] = contractItems.reduce((sum, i) => sum + i.amount, 0);
      }
      const page = await notion(ctx.env, '/pages', {
        method: 'POST',
        body: { parent: { data_source_id: sourceId }, properties: toProps(schema, body) },
      });
      const row = toRow(page);
      if (contractItems) { await saveContractItems(ctx.env, row.id, contractItems); row.items = contractItems; }
      if (key === 'targets') {
        // 등록 시 지정한 담당자가 있으면 그 사람, 없으면 등록한 본인에게 할당한다.
        const assigneeId = body._assigneeUserId && c.members.some((m) => m.id === body._assigneeUserId)
          ? body._assigneeUserId : c.user.id;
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
      const contractItems = key === 'contracts' ? cleanContractItems(body._items) : null;
      if (contractItems?.length) {
        const amtField = contractAmountField(schema);
        if (amtField) body[amtField] = contractItems.reduce((sum, i) => sum + i.amount, 0);
      }
      const properties = toProps(schema, body, { partial: true });
      if (!Object.keys(properties).length && !contractItems) fail(400, '바꿀 내용이 없습니다.', 'nothing_to_update');
      const page = Object.keys(properties).length
        ? await notion(ctx.env, `/pages/${encodeURIComponent(ctx.params.id)}`, {
          method: 'PATCH',
          body: { properties },
        })
        : await notion(ctx.env, `/pages/${encodeURIComponent(ctx.params.id)}`);
      const row = toRow(page);
      if (contractItems) { await saveContractItems(ctx.env, row.id, contractItems); row.items = contractItems; }
      return key === 'targets' ? withAssignee(c, row) : row;
    });

    // 업체 삭제 포함 모든 삭제는 어드민 이상(영업관리 전권).
    // 노션 휴지통으로 보내는 것이라 노션에서 되돌릴 수 있다.
    router.add('DELETE', `${P}/${key}/:id`, async (ctx) => {
      const c = await crmContext(ctx);
      if (key === 'targets') requireCrm(c, 'admin'); else requireCrm(c, 'admin');
      await notion(ctx.env, `/pages/${encodeURIComponent(ctx.params.id)}`, {
        method: 'PATCH',
        body: { archived: true },
      });
      if (key === 'targets') await run(ctx.env, 'DELETE FROM crm_assignments WHERE company_id=?', ctx.params.id);
      if (key === 'contracts') await run(ctx.env, 'DELETE FROM crm_contract_items WHERE contract_id=?', ctx.params.id);
      return { ok: true, id: ctx.params.id };
    });
  }
}
