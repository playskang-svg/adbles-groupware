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
