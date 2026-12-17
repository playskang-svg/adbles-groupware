import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';


import { getMyDashboardWidgets, setDashboardPreference } from '../../services/dashboardService.js';
import { BOARD_CATALOG_CHANGED_EVENT, getAlbumHighlights, getBoardPosts, getRecentBoardPosts, getVisibleBoards, resolvePostThumbnail } from '../../services/boardService.js';
import ProfileCard from '../../components/profile/ProfileCard.jsx';
import BoardCardArt, { boardCardKind } from '../../components/BoardCardArt.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { youTubeThumbnail } from '../../components/editor/YouTubeEmbed.js';

// 홈 화면에 내보내지 않는 위젯.
//   앞의 셋 — 홈 화면 위쪽이 직접 그린다. 위젯으로 또 그리면 같은 목록이 한
//              화면에 두 번 나온다.
//   뒤의 셋 — 아직 만들지 않은 기능이라 제목만 나오고 안이 비어 있었다.
// 위젯 자체를 지우지는 않는다. 관리자 설정에는 그대로 남아 있어, 홈 구성을
// 바꾸거나 기능을 만들면 이 목록에서 빼기만 하면 된다.
const NOT_ON_HOME = new Set([
  'notices', 'recent_posts', 'mail_link',
  'approval_status', 'today_schedule', 'week_schedule',
]);
const NOTICE_SLUG = 'company-notice';
const ALBUM_SLUG = 'photo-album';
const GALLERY_TILES = 8;

// 앨범이 아직 비어 있을 때 자리에 세워 둘 그림. 사진을 한 장도 올리지 않은
// 채로 빈 상자만 두면 이 기능이 있는 줄도 모르고 지나친다.
//
// 파일이 아니라 그려서 만든다. 올려 둔 사진이 아니므로 저장 공간을 쓰지
// 않고, 화면 크기가 어떻든 흐려지지 않는다. 앨범에 사진이 한 장이라도
// 올라오면 이 자리는 그 사진들로 바뀐다.
const SAMPLE_TILES_RAW = [
  { key: 'box', label: '프로젝트 회의', from: '#2450f5', to: '#5b8bff', art: (
    <><rect x="18" y="26" width="44" height="32" rx="3" /><path d="M18 36h44M40 26v32" /></>
  ) },
  { key: 'truck', label: '외근·미팅', from: '#0f766e', to: '#2dd4bf', art: (
    <><rect x="10" y="30" width="34" height="22" rx="3" /><path d="M44 38h11l7 8v6H44z" /><circle cx="24" cy="56" r="4" /><circle cx="54" cy="56" r="4" /></>
  ) },
  { key: 'warehouse', label: '사무실', from: '#b45309', to: '#fbbf24', art: (
    <><path d="M12 34 40 20l28 14v26H12z" /><rect x="30" y="42" width="20" height="18" /></>
  ) },
  { key: 'pallet', label: '업무 자료', from: '#6b21a8', to: '#c084fc', art: (
    <><rect x="16" y="24" width="20" height="18" rx="2" /><rect x="44" y="24" width="20" height="18" rx="2" /><path d="M12 50h56M20 50v8M60 50v8" /></>
  ) },
  { key: 'route', label: '캠페인 일정', from: '#be123c', to: '#fb7185', art: (
    <><path d="M16 56c10-2 12-16 24-18s14 8 24 4" /><circle cx="16" cy="56" r="4" /><circle cx="64" cy="42" r="4" /></>
  ) },
  { key: 'scan', label: '작업 화면', from: '#155e75', to: '#38bdf8', art: (
    <><path d="M16 26h-4v-4M64 26h4v-4M16 54h-4v4M64 54h4v4" /><path d="M24 32v16M32 32v16M40 32v16M50 32v16M58 32v16" /></>
  ) },
  { key: 'team', label: '팀 워크숍', from: '#1e3a8a', to: '#60a5fa', art: (
    <><circle cx="30" cy="32" r="7" /><circle cx="52" cy="34" r="6" /><path d="M16 56c2-9 8-13 14-13s12 4 14 13M46 56c1-7 5-10 10-10s9 3 10 10" /></>
  ) },
  { key: 'award', label: '사내 행사', from: '#a16207', to: '#facc15', art: (
    <><circle cx="40" cy="32" r="12" /><path d="m32 42-4 18 12-6 12 6-4-18" /></>
  ) },
];

const SAMPLE_TILES = SAMPLE_TILES_RAW.map((t, i) => ({ ...t, from: ['#1e3a8a','#0f766e','#155e75','#334155','#0e7490','#1d4ed8','#115e59','#0369a1'][i], to: ['#3b82f6','#2dd4bf','#22d3ee','#64748b','#67e8f9','#60a5fa','#5eead4','#38bdf8'][i] }));

function SampleTile({ tile }) {
  const id = `gw-sample-${tile.key}`;
  return (
    <svg viewBox="0 0 80 80" role="img" aria-label={`${tile.label} 샘플 그림`} preserveAspectRatio="xMidYMid slice">
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor={tile.from} /><stop offset="1" stopColor={tile.to} />
      </linearGradient></defs>
      <rect width="80" height="80" fill={`url(#${id})`} />
      <g fill="none" stroke="#fff" strokeOpacity=".85" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">{tile.art}</g>
    </svg>
  );
}

// 앨범 타일 하나. 사진 글과 영상 글이 같은 모양을 쓰되, 영상에는 재생 표시를
// 얹어 누르기 전에 무엇인지 알 수 있게 한다.
function GalleryCard({ item }) {
  const inner = (
    <>
      <span className="gw-gallery-shot">
        {item.thumbnail
          ? <img src={item.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" />
          : <SampleTile tile={item.tile} />}
        {item.isVideo && (
          <span className="gw-gallery-play" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20"><path d="M9 7.5v9l7.5-4.5z" fill="currentColor" /></svg>
          </span>
        )}
      </span>
      <strong>{item.label}{item.isVideo && <span className="gw-visually-hidden"> (영상)</span>}</strong>
      {(item.caption || item.author) && (
        <span className="gw-gallery-caption">
          {item.caption && <time>{item.caption}</time>}
          {item.author && <span className="gw-gallery-author">{item.author}</span>}
        </span>
      )}
    </>
  );
  return item.to
    ? <Link to={item.to} title={item.label}>{inner}</Link>
    : <span className="gw-gallery-figure" title={item.label}>{inner}</span>;
}

// 사내앨범을 가로로 넘겨 보는 띠.
//
// 저절로 흐르게 해 봤지만 손으로 넘기는 편이 낫다. 흐르는 것은 누르려는
// 순간에도 움직여서 엉뚱한 글이 열리고, 보고 싶은 자리로 되돌아갈 수도 없다.
// 양옆 삼각형으로 넘기고, 손가락으로 쓸어도 된다.
function GalleryStrip({ items, isSample }) {
  const trackRef = useRef(null);
  // 양 끝에 닿으면 그쪽 단추를 죽인다. 눌러도 안 움직이는 단추가 살아 있으면
  // 고장 난 것으로 보인다.
  const [edge, setEdge] = useState({ start: true, end: true });

  const measure = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setEdge({
      start: el.scrollLeft <= 2,
      end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2,
    });
  }, []);

  // 타일이 늘거나 창 크기가 바뀌면 다시 잰다.
  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [items, measure]);

  // 한 번에 보이는 만큼씩 넘긴다. 한 장씩이면 답답하고, 화면 폭마다 보이는
  // 장수가 달라 고정값을 쓸 수 없다. 60px 은 넘긴 뒤에도 직전 것이 살짝
  // 남아 이어진다는 느낌을 주려고 뺀 값이다.
  const nudge = (direction) => {
    const el = trackRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * Math.max(el.clientWidth - 60, 160), behavior: 'smooth' });
  };

  return (
    <div className="gw-gallery-strip">
      <button
        type="button" className="gw-gallery-nav gw-gallery-nav--prev"
        aria-label="이전 사진 보기" disabled={edge.start} onClick={() => nudge(-1)}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M16 4.5v15L6 12z" fill="currentColor" /></svg>
      </button>

      <ul className="gw-gallery-track" ref={trackRef} onScroll={measure}>
        {items.map((item) => <li key={item.key}><GalleryCard item={item} /></li>)}
      </ul>

      <button
        type="button" className="gw-gallery-nav gw-gallery-nav--next"
        aria-label="다음 사진 보기" disabled={edge.end} onClick={() => nudge(1)}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M8 4.5v15l10-7.5z" fill="currentColor" /></svg>
      </button>

      {isSample && <p className="gw-gallery-note">아직 올라온 사진이 없어 예시 그림을 두었습니다. 사내앨범에 사진이나 유튜브 영상을 올리면 이 자리가 바뀝니다.</p>}
    </div>
  );
}

// 홈 화면 목록에 붙는 날짜. 연도까지 자리를 채워 적어 길이가 늘 같다 —
// 줄마다 길이가 다르면 오른쪽 끝이 들쭉날쭉해 보인다.
const shortDate = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
};

// 다섯 줄짜리 글 목록. 공지사항과 최신 게시글이 같은 모양을 쓴다.
// 공지사항·최신 게시글 두 줄은 같은 길이로 나란히 선다.
const FEED_ROWS = 3;

function PostLines({ title, posts, to, emptyText, showBoard = false }) {
  return (
    <section className="gw-feed" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <Link to={to}>
          더보기
          <svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12h14" /><polyline points="13 6 19 12 13 18" /></svg>
        </Link>
      </header>
      {posts.length === 0
        ? <p className="gw-feed-empty">{emptyText}</p>
        : <ul>
          {posts.map((post) => (
            <li key={post.id}>
              <Link to={`/boards/${post.board_slug}/posts/${post.id}`}>
                {showBoard && <em>{post.board_name}</em>}
                <span>{post.title}</span>
                {post.comment_count > 0 && <b>{post.comment_count}</b>}
              </Link>
              <time dateTime={post.created_at}>{shortDate(post.created_at)}</time>
            </li>
          ))}
        </ul>}
    </section>
  );
}

export default function DashboardPage() {
  const auth = useAuth();
  const [widgets, setWidgets] = useState([]);
  const [boards, setBoards] = useState([]);
  const [notices, setNotices] = useState([]);
  const [recent, setRecent] = useState([]);
  const [album, setAlbum] = useState([]);
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    // 위젯 외에는 없어도 화면이 서야 하므로 각각 따로 받는다. 공지 게시판이
    // 없거나 권한이 없으면 그 줄만 비고 나머지는 그대로 나온다.
    const [widgetResult, boardResult, noticeResult, recentResult, albumResult, albumBoardResult] = await Promise.allSettled([
      getMyDashboardWidgets(), getVisibleBoards(),
      getBoardPosts(NOTICE_SLUG, { page: 1 }), getRecentBoardPosts(30),
      getAlbumHighlights(ALBUM_SLUG, GALLERY_TILES),
      // 앨범 하이라이트는 최신순이라 고정 여부가 없다. 고정글을 맨 앞에
      // 세우려면 게시판 목록(is_pinned 포함)을 따로 받아 합쳐야 한다.
      getBoardPosts(ALBUM_SLUG, { page: 1 }),
    ]);
    if (widgetResult.status === 'fulfilled') setWidgets(widgetResult.value);
    else setError('대시보드 구성을 불러오지 못했습니다.');
    if (boardResult.status === 'fulfilled') setBoards(boardResult.value);
    if (noticeResult.status === 'fulfilled') {
      // 게시판 목록은 상단 고정글이 먼저 오지만, 대시보드 공지사항은
      // 최근 게시글이 최상단에 오도록 게시일 최신순으로 다시 정렬한다.
      const latestNotices = [...(noticeResult.value.items ?? [])]
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      setNotices(latestNotices.slice(0, FEED_ROWS).map((item) => ({ ...item, board_slug: NOTICE_SLUG })));
    }
    if (recentResult.status === 'fulfilled') {
      // '최신 게시글에서 빼기'(show_in_recent=false) 게시판과 사내앨범 글은
      // 최신 게시글에 올리지 않는다. 서버 RPC가 설정을 반영하지 못하는
      // 경우에도 화면에서 제외되도록 게시판 설정으로 한 번 더 거른다.
      const hiddenSlugs = new Set([ALBUM_SLUG]);
      if (boardResult.status === 'fulfilled') {
        for (const board of boardResult.value ?? []) {
          if (board.settings?.show_in_recent === false) hiddenSlugs.add(board.slug);
        }
      }
      setRecent((recentResult.value ?? [])
        .filter((post) => !hiddenSlugs.has(post.board_slug) && !post.exclude_from_recent)
        .slice(0, FEED_ROWS));
    }
    // 앨범은 대표 이미지 주소를 한 장씩 따로 받아야 해서 뒤에서 채운다.
    // 권한이 없거나 게시판이 없으면 빈 배열로 두고 샘플 그림이 대신 선다.
    if (albumResult.status === 'fulfilled') {
      // 상단 고정글을 맨 좌측에 먼저 세우고, 나머지는 최신순 그대로 둔다.
      // 고정글 정보는 게시판 목록에서 가져오고, 하이라이트에 같은 글이
      // 있으면 그쪽 데이터(유튜브 번호 등)를 우선 쓴다.
      const highlights = albumResult.value ?? [];
      const highlightById = new Map(highlights.map((item) => [item.id, item]));
      const pinnedItems = (albumBoardResult.status === 'fulfilled' ? albumBoardResult.value.items ?? [] : [])
        .filter((item) => item.is_pinned)
        .map((item) => ({ ...item, ...(highlightById.get(item.id) ?? {}), is_pinned: true }));
      const pinnedIds = new Set(pinnedItems.map((item) => item.id));
      const orderedAlbum = [
        ...pinnedItems,
        ...highlights.filter((item) => !pinnedIds.has(item.id)),
      ].slice(0, GALLERY_TILES);
      // 사진 글은 본문에서 그림 한 장을(대표 → 올린 그림 → 주소로 넣은 그림),
      // 영상 글은 유튜브 미리보기를 건다.
      const shots = await Promise.allSettled(orderedAlbum.map(async (item) => ({
        key: item.id,
        label: item.title,
        caption: shortDate(item.created_at),
        author: item.author_name || '',
        to: `/boards/${ALBUM_SLUG}/posts/${item.id}`,
        isVideo: Boolean(item.youtube_id),
        thumbnail: (await resolvePostThumbnail(item)) || youTubeThumbnail(item.youtube_id),
      })));
      // 걸 그림을 못 찾은 글은 띠에서 뺀다. 빈 칸이 지나가면 고장으로 보인다.
      setAlbum(shots
        .filter((shot) => shot.status === 'fulfilled' && shot.value.thumbnail)
        .map((shot) => shot.value));
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, [auth.activeRole]);

  // 관리자가 게시판을 만들거나 지우면 박스도 따라 바뀌어야 한다.
  useEffect(() => {
    const reload = () => getVisibleBoards().then(setBoards).catch(() => {});
    window.addEventListener(BOARD_CATALOG_CHANGED_EVENT, reload);
    return () => window.removeEventListener(BOARD_CATALOG_CHANGED_EVENT, reload);
  }, []);

  const restore = async (widget) => {
    await setDashboardPreference(widget.id, { customOrder: widget.display_order, isHidden: false });
    setWidgets((current) => current.map((item) => item.id === widget.id ? { ...item, is_hidden: false } : item));
  };

  const toggleCollapse = (widgetId) => setCollapsed((current) => {
    const next = new Set(current);
    if (next.has(widgetId)) next.delete(widgetId);
    else next.add(widgetId);
    return next;
  });

  const shownWidgets = widgets.filter((widget) => !widget.is_hidden && !NOT_ON_HOME.has(widget.widget_type));
  const restorableWidgets = widgets.filter((widget) => widget.is_hidden && !NOT_ON_HOME.has(widget.widget_type));

  return (
    <article className="gw-page gw-dashboard-page" aria-label="대시보드">
      <ProfileCard />

      <div className="gw-panel gw-panel--feeds">
        <PostLines title="공지사항" posts={notices} to={`/boards/${NOTICE_SLUG}`} emptyText="등록된 공지가 없습니다." />
        <PostLines title="최신 게시글" posts={recent} to="/boards" emptyText="등록된 글이 없습니다." showBoard />
      </div>

      {/* 게시판으로 가는 길을 한 덩어리로 묶는다. 낱개로 흩어 두면 화면이
          버튼밭처럼 보이고 무엇이 한 묶음인지 알기 어렵다. */}
      {!loading && boards.length > 0 && (
        <section className="gw-panel gw-launch-panel" aria-labelledby="dashboard-boards-title">
          <div className="gw-panel-heading">
            <h2 id="dashboard-boards-title">게시판</h2>
            <Link to="/boards">전체 보기</Link>
          </div>
          <div className="gw-launch-grid">
            {boards.map((board) => (
              <Link className={`gw-launch-card gw-card-kind--${boardCardKind(board)}`} key={board.id} to={`/boards/${board.slug}`}>
                <span className="gw-card-title"><BoardCardArt kind={boardCardKind(board)} /><strong>{board.name}</strong></span>
                {board.description && <span>{board.description}</span>}
              </Link>
            ))}
          </div>
        </section>
      )}

      {error && <div className="gw-notice gw-notice--warning" role="alert">{error}</div>}
      {shownWidgets.length > 0 && (
        <div className="gw-dashboard-grid">
          {shownWidgets.map((widget) => {
            const isCollapsed = collapsed.has(widget.id);
            return (
              <section className={`gw-dashboard-widget gw-dashboard-widget--${widget.size}`} key={widget.id}>
                <div className="gw-dashboard-widget-heading">
                  <h2>{widget.title}</h2>
                  {widget.route && (widget.route.startsWith('http')
                    ? <a className="gw-inline-link" href={widget.route} target="_blank" rel="noopener noreferrer">이동하기 <span aria-hidden="true">↗</span></a>
                    : <Link className="gw-inline-link" to={widget.route}>이동하기</Link>)}
                  <button type="button" className="gw-widget-collapse" aria-expanded={!isCollapsed} onClick={() => toggleCollapse(widget.id)}>
                    {isCollapsed ? '펼치기' : '접기'}
                  </button>
                </div>
                {!isCollapsed && (
                  <>
                    {widget.description && <p>{widget.description}</p>}
                    {Array.isArray(widget.configuration?.items) && widget.configuration.items.length > 0 && <ul className="gw-widget-posts">{widget.configuration.items.map((item) => <li key={item.id}><Link to={`/boards/${item.board_slug}/posts/${item.id}`}><strong>{item.title}</strong><span>{item.board_name}</span></Link></li>)}</ul>}
                  </>
                )}
              </section>
            );
          })}
        </div>
      )}
      {/* 사내앨범. 홈 맨 아래에 가로로 한 줄 둔다. 사진은 훑어보는 것이라
          세로로 쌓아 자리를 먹기보다 옆으로 미는 편이 맞다. */}
      <section className="gw-panel gw-gallery-panel" aria-labelledby="dashboard-gallery-title">
        <div className="gw-panel-heading">
          <h2 id="dashboard-gallery-title">사내앨범</h2>
          <Link to={`/boards/${ALBUM_SLUG}`}>전체 보기</Link>
        </div>
        <GalleryStrip
          items={album.length > 0 ? album : SAMPLE_TILES.map((tile) => ({ key: tile.key, label: tile.label, tile }))}
          isSample={album.length === 0}
        />
      </section>

      {!loading && restorableWidgets.length > 0 && <section className="gw-hidden-widgets" aria-labelledby="hidden-widgets-title"><h2 id="hidden-widgets-title">숨긴 위젯</h2>{restorableWidgets.map((widget) => <button type="button" key={widget.id} onClick={() => restore(widget)}>{widget.title} 복원</button>)}</section>}
    </article>
  );
}
