// 화면 제목과 경로 줄이 쓰는 목록. 대시보드는 게시판을 서버에서 받아 그리므로 여기에는 게시판별 항목을 두지 않는다.
export const GROUPWARE_NAVIGATION = [
  { key: 'dashboard', label: '대시보드', path: '/dashboard' },
  { key: 'boards', label: '게시판', path: '/boards' },
  { key: 'mail', label: '이메일', path: '/webmail' },
  { key: 'talk', label: '커뮤니케이션', path: '/talk' },
  { key: 'letters', label: '사내레터', path: '/letters' },
  { key: 'work-orders', label: '작업지시서', path: '/work-orders' },
  // 애디-018: 대표님 지시사항 메뉴는 작업 보드로 통합했다(/ceo-directives 는 /tasks?filter=ceo 로 이동).
  { key: 'ai-tasks', label: '작업 보드', path: '/tasks' },
  { key: 'board-sheet', label: '보드 작업 공유표', href: 'https://docs.google.com/spreadsheets/d/1cRMqT2Sq7g2cQS1ycMFaNBgboYo06e5LtIGcIFY_je8/edit', newTab: true },
  { key: 'board-drive', label: '보드 공유 드라이브', href: 'https://drive.google.com/drive/folders/1_gdnK1kCz4jOveV2PYYseE0prWrPtFpo', newTab: true },
  { key: 'organization', label: '조직도', path: '/organization' },
  { key: 'admin', label: '관리자', path: '/admin', requiredPermission: 'admin.access' },
];


// 주소를 "홈 > 게시판 > 글쓰기" 같은 단계로 바꾼다. 경로 줄과 뒤로가기가
// 이 결과를 쓴다. 게시판 이름처럼 서버에서 와야 아는 값은 넣지 않는다.
// 화면마다 다시 불러오는 비용보다, 한 단계 덜 자세한 편이 낫다.
const TRAIL_RULES = [
  [/^\/boards\/[^/]+\/posts\/[^/]+\/edit$/, ['게시판', '/boards'], ['글 수정', null]],
  [/^\/boards\/[^/]+\/posts\/[^/]+$/, ['게시판', '/boards'], ['게시글', null]],
  [/^\/boards\/[^/]+\/write$/, ['게시판', '/boards'], ['글쓰기', null]],
  [/^\/boards\/[^/]+$/, ['게시판', '/boards'], ['게시판 보기', null]],
  [/^\/boards$/, ['게시판', null]],
  [/^\/admin\/.+/, ['관리자', '/admin'], ['설정', null]],
  [/^\/admin$/, ['관리자', null]],
  [/^\/organization$/, ['조직도', null]],
  [/^\/webmail$/, ['이메일', null]],
  [/^\/talk(\/.*)?$/, ['커뮤니케이션', null]],
  [/^\/letters$/, ['사내레터', null]],
  [/^\/work-orders$/, ['작업지시서', null]],
  [/^\/ceo-directives$/, ['작업 보드', '/tasks'], ['대표 지시', null]],
  [/^\/tasks$/, ['작업 보드', null]],
  [/^\/crm$/, ['영업관리', null]],
  [/^\/profile$/, ['내 프로필', null]],
];

export function getRouteTrail(pathname) {
  const home = { label: '홈', path: '/dashboard' };
  const rule = TRAIL_RULES.find(([pattern]) => pattern.test(pathname));
  if (!rule) return [home];
  const steps = rule.slice(1).map(([label, path]) => ({ label, path: path ?? pathname }));
  return [home, ...steps];
}

// 빠른 실행 줄. quick 숫자 순으로 세운다. 바깥 주소를 가리키는 항목도 새 탭이
// 아니라 /view/<key> 로 보내 그룹웨어 화면 안에서 열리게 한다.
export const quickLinks = () => GROUPWARE_NAVIGATION
  .filter((item) => typeof item.quick === 'number')
  .sort((a, b) => a.quick - b.quick)
  .map((item) => (item.newTab
    ? { ...item, to: null }
    : { ...item, to: item.path ?? `/view/${item.key}` }));
