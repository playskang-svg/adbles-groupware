// 영업 CRM(노션 연동): Worker가 노션 API로 데이터를 가져와 그룹웨어 화면에 보여 준다.
// 사용자는 그룹웨어 로그인만으로 보고 입력한다(노션 로그인 화면 없음).
// 토큰은 Worker secret NOTION_TOKEN 으로만 둔다. 없으면 503으로 분명히 알린다.
import { fail } from '../lib/http.js';
import { requireMember } from '../lib/auth.js';

const NOTION_VERSION = '2025-09-03';
// 노션 '애드블스 영업 CRM' 페이지 아래 데이터베이스 3개의 data source id.
const SOURCES = {
  targets: '6950afbb-bca0-42eb-8d4d-41a3df16e7e8', // 영업 타겟
  records: 'c2b7c996-9b2a-4e81-a584-40d1995edb0d', // 진행 기록
  contracts: '63fc6d79-fb1e-459a-873e-ef1f69415258', // 계약 관리
};
const STAGES = ['발굴', '첫 연락', '상담·미팅', '제안·견적', '협상', '계약 완료', '보류', '실패'];
const OWNERS = ['강석기', '최학규', '미배정'];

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
  for (const [name, prop] of Object.entries(page.properties || {})) props[name] = plain(prop);
  return { id: page.id, url: page.url, props };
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

const richText = (text) => ({ rich_text: text ? [{ type: 'text', text: { content: String(text).slice(0, 2000) } }] : [] });

// 화면 입력 → 노션 속성. 아는 속성만 쓰고, 빈 값은 건드리지 않는다(수정 때).
function targetProps(input, { partial = false } = {}) {
  const props = {};
  const has = (k) => input[k] !== undefined && input[k] !== null && String(input[k]).trim() !== '';
  if (!partial || has('고객사')) props['고객사'] = { title: [{ type: 'text', text: { content: String(input['고객사'] || '').trim().slice(0, 200) } }] };
  if (has('단계')) {
    if (!STAGES.includes(input['단계'])) fail(400, '단계 값이 올바르지 않습니다.', 'invalid_stage');
    props['단계'] = { select: { name: input['단계'] } };
  }
  if (has('담당 직원')) {
    if (!OWNERS.includes(input['담당 직원'])) fail(400, '담당 직원 값이 올바르지 않습니다.', 'invalid_owner');
    props['담당 직원'] = { select: { name: input['담당 직원'] } };
  }
  if (input['다음 연락일'] !== undefined) {
    props['다음 연락일'] = { date: input['다음 연락일'] ? { start: String(input['다음 연락일']).slice(0, 10) } : null };
  }
  for (const key of ['영업전략', '다음 할 일', '메모']) {
    if (input[key] !== undefined) props[key] = richText(input[key]);
  }
  return props;
}

export function register(router) {
  const P = '/api/gw/crm';

  router.add('GET', `${P}/targets`, async (ctx) => {
    await requireMember(ctx);
    return { rows: await queryAll(ctx.env, SOURCES.targets), stages: STAGES, owners: OWNERS };
  });

  router.add('POST', `${P}/targets`, async (ctx) => {
    await requireMember(ctx);
    const body = await ctx.body();
    if (!String(body['고객사'] || '').trim()) fail(400, '고객사를 적으세요.', 'company_required');
    const page = await notion(ctx.env, '/pages', {
      method: 'POST',
      body: { parent: { data_source_id: SOURCES.targets }, properties: targetProps(body) },
    });
    return toRow(page);
  });

  router.add('PATCH', `${P}/targets/:id`, async (ctx) => {
    await requireMember(ctx);
    const body = await ctx.body();
    const properties = targetProps(body, { partial: true });
    if (!Object.keys(properties).length) fail(400, '바꿀 내용이 없습니다.', 'nothing_to_update');
    const page = await notion(ctx.env, `/pages/${encodeURIComponent(ctx.params.id)}`, {
      method: 'PATCH',
      body: { properties },
    });
    return toRow(page);
  });

  router.add('GET', `${P}/records`, async (ctx) => {
    await requireMember(ctx);
    return { rows: await queryAll(ctx.env, SOURCES.records) };
  });

  router.add('GET', `${P}/contracts`, async (ctx) => {
    await requireMember(ctx);
    return { rows: await queryAll(ctx.env, SOURCES.contracts) };
  });
}
