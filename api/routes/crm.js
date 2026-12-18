// 영업 CRM(노션 연동): Worker가 노션 API로 데이터를 가져와 그룹웨어 화면에 보여 준다.
// 사용자는 그룹웨어 로그인만으로 보고 입력한다(노션 로그인 화면 없음).
// 토큰은 Worker secret NOTION_TOKEN 으로만 둔다. 없으면 503으로 분명히 알린다.
import { fail } from '../lib/http.js';
import { requireMember } from '../lib/auth.js';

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

export function register(router) {
  const P = '/api/gw/crm';

  for (const [key, sourceId] of Object.entries(SOURCES)) {
    router.add('GET', `${P}/${key}`, async (ctx) => {
      await requireMember(ctx);
      const [rows, schema] = await Promise.all([queryAll(ctx.env, sourceId), schemaOf(ctx.env, sourceId)]);
      const extra = key === 'targets' ? { stages: STAGES, owners: OWNERS } : {};
      return { rows, schema, ...extra };
    });

    router.add('POST', `${P}/${key}`, async (ctx) => {
      await requireMember(ctx);
      const body = await ctx.body();
      const schema = await schemaOf(ctx.env, sourceId);
      const page = await notion(ctx.env, '/pages', {
        method: 'POST',
        body: { parent: { data_source_id: sourceId }, properties: toProps(schema, body) },
      });
      return toRow(page);
    });

    router.add('PATCH', `${P}/${key}/:id`, async (ctx) => {
      await requireMember(ctx);
      const body = await ctx.body();
      const schema = await schemaOf(ctx.env, sourceId);
      const properties = toProps(schema, body, { partial: true });
      if (!Object.keys(properties).length) fail(400, '바꿀 내용이 없습니다.', 'nothing_to_update');
      const page = await notion(ctx.env, `/pages/${encodeURIComponent(ctx.params.id)}`, {
        method: 'PATCH',
        body: { properties },
      });
      return toRow(page);
    });

    // 삭제는 노션 휴지통으로 보내는 것이라 노션에서 되돌릴 수 있다.
    router.add('DELETE', `${P}/${key}/:id`, async (ctx) => {
      await requireMember(ctx);
      await notion(ctx.env, `/pages/${encodeURIComponent(ctx.params.id)}`, {
        method: 'PATCH',
        body: { archived: true },
      });
      return { ok: true, id: ctx.params.id };
    });
  }
}

