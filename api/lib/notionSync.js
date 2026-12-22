// 그룹웨어 데이터를 노션 관계형 테이블로 동기화한다(게시판·게시글·직원).
// 원본 권한·첨부·댓글은 그룹웨어 DB가 맡고, 노션에는 조회·연결용 사본을 남긴다.
// 토큰이 없으면 조용히 건너뛴다(그룹웨어 동작을 막지 않음).
export const NOTION_SOURCES = {
  prospects: '43c8b83c-8fff-813e-b089-000b1d3b4c9d',
  employees: '43c8b83c-8fff-817e-8668-000be07f7644',
  boards: '43c8b83c-8fff-815b-b209-000b5ab3166b',
  posts: '43c8b83c-8fff-8178-b4ad-000be7abde98',
  files: '43c8b83c-8fff-81af-8a90-000b5b1dd975',
};
const text = (v, max=2000) => v ? [{ type:'text', text:{ content:String(v).slice(0,max) } }] : [];
async function notion(env, path, body) {
  if (!env.NOTION_TOKEN) return null;
  const res = await fetch(`https://api.notion.com/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${env.NOTION_TOKEN}`, 'Notion-Version':'2025-09-03', 'Content-Type':'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) { console.error('notion sync', res.status); return null; }
  return res.json().catch(()=>null);
}
async function findByTitle(env, sourceId, titleProp, title) {
  const data = await notion(env, `/data_sources/${sourceId}/query`, {
    page_size: 5, filter: { property: titleProp, title: { equals: title } },
  });
  return data?.results?.[0]?.id || null;
}
async function upsert(env, sourceId, titleProp, title, properties) {
  if (!env.NOTION_TOKEN || !title) return null;
  const existing = await findByTitle(env, sourceId, titleProp, title);
  if (existing) {
    const res = await fetch(`https://api.notion.com/v1/pages/${existing}`, {
      method:'PATCH',
      headers:{ Authorization:`Bearer ${env.NOTION_TOKEN}`, 'Notion-Version':'2025-09-03', 'Content-Type':'application/json' },
      body: JSON.stringify({ properties }),
    });
    return res.ok ? existing : null;
  }
  const page = await notion(env, '/pages', { parent:{ data_source_id: sourceId }, properties });
  return page?.id || null;
}
// 게시글 저장 시 게시판·작성자·게시글을 관계형으로 연결해 노션에 남긴다.
export async function syncBoardPostToNotion(env, { boardName, boardType, authorName, authorEmail, title, body, pinned, createdAt }) {
  try {
    if (!env.NOTION_TOKEN) return;
    const kind = boardType === 'notice' ? '공지' : boardType === 'files' ? '자료실' : '일반';
    const boardId = await upsert(env, NOTION_SOURCES.boards, '게시판명', boardName, {
      '게시판명': { title: text(boardName,200) }, '구분': { select:{ name: kind } },
    });
    const empId = authorName ? await upsert(env, NOTION_SOURCES.employees, '이름', authorName, {
      '이름': { title: text(authorName,200) },
      ...(authorEmail ? { '이메일': { email: authorEmail }, '로그인ID': { rich_text: text(authorEmail.split('@')[0],100) } } : {}),
      '상태': { select:{ name:'재직' } },
    }) : null;
    await upsert(env, NOTION_SOURCES.posts, '제목', title, {
      '제목': { title: text(title,200) },
      ...(boardId ? { '게시판': { relation:[{id:boardId}] } } : {}),
      ...(empId ? { '작성자': { relation:[{id:empId}] } } : {}),
      '본문': { rich_text: text(body,2000) },
      '고정': { checkbox: !!pinned },
      '작성일시': { rich_text: text(createdAt,100) },
    });
  } catch (e) { console.error('notion board sync', e?.message || e); }
}

// ---- 작업 보드(ai_tasks) 단방향 동기화 (애디-015) ----
// 원본은 애그넷 D1 ai_tasks 다. 노션은 조회·보고용 사본이며 역동기화하지 않는다.
// 전용 노션 「작업 보드」 DB(data source)가 아직 확정되지 않아 기본값은 비활성(null)이다.
// DB를 만들면 Worker 환경변수 NOTION_TASKS_DATA_SOURCE_ID 에 data source id 를 넣거나
// 아래 NOTION_SOURCES.tasks 에 확정 id 를 적는다. NOTION_TOKEN 이 없거나 DB id 가
// 없으면 조용히 건너뛰고 애그넷 응답을 막지 않는다.
// 필요한 노션 속성: 작업번호(title) · 작업명(rich_text) · 담당(rich_text) ·
// 상태(select: 대기/진행중/완료/막힘/보류) · 마감(date) · 결과물 링크(url) ·
// 막힌 점(rich_text) · 지시문(rich_text) · 코멘트(rich_text) ·
// 최종 수정 시각(rich_text) · 애그넷 ID(rich_text)
NOTION_SOURCES.tasks = null;

const notionDate = (v) => {
  const m = String(v ?? '').match(/\d{4}-\d{2}-\d{2}/);
  return m ? { start: m[0] } : null;
};

function aiTaskNotionProperties(task) {
  const due = notionDate(task.due_date);
  const resultUrl = /^https?:\/\//.test(String(task.result_url ?? '').trim())
    ? String(task.result_url).trim() : null;
  return {
    '작업번호': { title: text(task.task_no, 200) },
    '작업명': { rich_text: text(task.title, 2000) },
    '담당': { rich_text: text(task.owner_label || task.owner_login_id, 200) },
    ...(task.status ? { '상태': { select: { name: String(task.status).slice(0, 100) } } } : {}),
    ...(due ? { '마감': { date: due } } : {}),
    ...(resultUrl ? { '결과물 링크': { url: resultUrl } } : {}),
    '막힌 점': { rich_text: text(task.blocked_reason, 2000) },
    '지시문': { rich_text: text(task.description, 2000) },
    '코멘트': { rich_text: text(task.comment, 2000) },
    '최종 수정 시각': { rich_text: text(task.updated_at, 100) },
    '애그넷 ID': { rich_text: text(task.id, 100) },
  };
}

// 작업 1건을 노션에 upsert 하고 페이지 id 를 돌려준다. 비활성/실패면 null.
// notion_page_id 가 있으면 그 페이지를 PATCH 해 중복 생성을 막고,
// 페이지가 사라졌으면(404 등) 작업번호 제목으로 다시 찾아 upsert 한다.
export async function syncAiTaskToNotion(env, task) {
  try {
    const sourceId = env.NOTION_TASKS_DATA_SOURCE_ID || NOTION_SOURCES.tasks;
    if (!env.NOTION_TOKEN || !sourceId || !task?.task_no) return null;
    const properties = aiTaskNotionProperties(task);
    if (task.notion_page_id) {
      const res = await fetch(`https://api.notion.com/v1/pages/${task.notion_page_id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${env.NOTION_TOKEN}`, 'Notion-Version': '2025-09-03', 'Content-Type': 'application/json' },
        body: JSON.stringify({ properties }),
      });
      if (res.ok) return task.notion_page_id;
      console.error('notion ai task patch', res.status);
    }
    return await upsert(env, sourceId, '작업번호', task.task_no, properties);
  } catch (e) {
    console.error('notion ai task sync', e?.message || e);
    return null;
  }
}
