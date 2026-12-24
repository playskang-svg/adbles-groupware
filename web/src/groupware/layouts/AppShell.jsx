import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';

import GroupwareBrand from '../components/GroupwareBrand.jsx';
import UserAccountMenu from '../components/profile/UserAccountMenu.jsx';
import ProfileAvatar from '../components/profile/ProfileAvatar.jsx';
import EmployeeProfileDialog from '../components/profile/EmployeeProfileDialog.jsx';
import { searchEmployees } from '../services/directoryService.js';
import { getRouteTrail, GROUPWARE_NAVIGATION } from '../config/navigation.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useLetterUnread, usePollWebmail, useTalkUnread, useWebmailUnread } from '../context/ChatLauncherContext.jsx';
import { getOnlineProfiles } from '../services/presenceService.js';
import { logPageView } from '../services/activityService.js';

function labelForRoute(pathname, search) {
  const sp = new URLSearchParams(search || '');
  if (pathname === '/' || pathname === '/dashboard') return '대시보드';
  if (pathname.startsWith('/crm')) {
    const view = sp.get('view');
    const company = sp.get('company');
    if (company) return '영업관리 · 업체 상세';
    const map = { dashboard: '영업관리 · 현황', prospects: '영업관리 · 조사대상', targets: '영업관리 · 업체관리', records: '영업관리 · 진행 기록', contracts: '영업관리 · 계약 관리', perm: '영업관리 · 권한' };
    return map[view] || '영업관리';
  }
  if (pathname.startsWith('/admin')) {
    const sec = sp.get('section');
    const map = { activity: '관리자 · 활동 로그', membership: '관리자 · 회원 승인', employee: '관리자 · 직원 프로필', organization: '관리자 · 조직 기준', widgets: '관리자 · 대시보드 위젯', usage: '관리자 · 사용량', webmail: '관리자 · 메일 계정', partners: '관리자 · 파트너 관리' };
    return map[sec] || (pathname.includes('/boards') ? '관리자 · 게시판 구성' : '관리자');
  }
  if (pathname.startsWith('/boards')) return '게시판';
  if (pathname.startsWith('/posts/new')) return '게시글 작성';
  if (pathname.startsWith('/posts/')) return '게시글 상세';
  if (pathname.startsWith('/webmail')) return '웹메일';
  if (pathname.startsWith('/talk')) return '커뮤니케이션';
  if (pathname.startsWith('/letters')) return '사내레터';
  if (pathname.startsWith('/work-orders')) return '작업지시서';
  if (pathname.startsWith('/ceo-directives')) return '대표님 지시사항';
  if (pathname.startsWith('/organization')) return '조직도';
  if (pathname.startsWith('/profile')) return '내 프로필';
  if (pathname.startsWith('/search')) return '통합 검색';
  return `페이지 이동 (${pathname})`;
}

// 왼쪽 사이드바는 없앴다. 메뉴를 세로로 길게 늘어놓는 대신 대시보드의 박스가
// 이동 경로가 된다. 어디로 갈 수 있는지는 시스템 관리자가 대시보드 구성으로 정한다.
// 그래서 이 껍데기가 항상 들고 있어야 하는 것은 두 가지뿐이다.
//   - 대시보드로 돌아가는 길(상단 왼쪽 로고)
//   - 내가 누구이고 어떤 권한인지, 그리고 나가는 문(상단 오른쪽)
// 관리자 화면으로 가는 버튼은 시스템 관리자에게만 보인다. 관리자 권한이 없는
// 사람에게 들어가지지 않는 문을 보여 줄 이유가 없다.
export default function AppShell() {
  const auth = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [signOutError, setSignOutError] = useState('');
  const isSuperAdmin = auth.activeRole === 'super_admin';
  // 상단 이메일·그룹톡 버튼의 안 읽은 수(한 번만 세서 데스크탑·모바일 버튼과 메뉴가 같이 쓴다)
  usePollWebmail();
  const webmailUnread = useWebmailUnread();
  const talkUnread = useTalkUnread();
  const letterUnread = useLetterUnread();

  // 페이지·메뉴 이동 시 활동 로그 기록(로그인 사용자만, 30초 동일 경로 중복 방지)
  useEffect(() => {
    if (!auth.user?.id) return;
    const fullPath = `${location.pathname}${location.search || ''}`;
    logPageView(fullPath, labelForRoute(location.pathname, location.search));
  }, [auth.user?.id, location.pathname, location.search]);




  return (
    <div className="gw-app-shell gw-app-shell--flat">
      <a className="gw-skip-link" href="#groupware-content">본문으로 바로가기</a>

      <div className="gw-workspace">
        <header className="gw-topbar">
          <div className="gw-topbar-title">
            <GroupwareBrand to="/" />
            {/* 그룹웨어 홈은 오른쪽 집 모양 단추가 맡는다(로고 옆 모니터 단추는 모바일에서 무엇인지 알 수 없어 뻐다, 2026-12-07). */}
          </div>
          <TopWeather />
          <TopComm where="desk" webmail={webmailUnread} talk={talkUnread} letter={letterUnread} />
          <TopPresence />
          <div className="gw-topbar-tools" aria-label="사용자와 업무 도구">
            <TopComm where="mobile" webmail={webmailUnread} talk={talkUnread} letter={letterUnread} />
            <TopSearch />
            <TopClock />
            <Link className="gw-site-home-button gw-gw-home-button" to="/dashboard" title="그룹웨어 홈" aria-label="그룹웨어 홈">
              <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 11 12 4l9 7" /><path d="M6 10v9h12v-9" /></svg>
              <span className="gw-tool-label">홈</span>
            </Link>
            <Link className="gw-site-home-button" to="/ceo-directives" title="대표님 지시사항" aria-label="대표님 지시사항">
              <span aria-hidden="true">📌</span>
              <span className="gw-tool-label">대표님 지시</span>
            </Link>
            <a className="gw-site-home-button" href="https://docs.google.com/spreadsheets/d/1cRMqT2Sq7g2cQS1ycMFaNBgboYo06e5LtIGcIFY_je8/edit" target="_blank" rel="noopener noreferrer" title="보드 작업 공유표 (새 창)" aria-label="보드 작업 공유표, 새 창">
              <span aria-hidden="true">📋</span>
              <span className="gw-tool-label">보드 작업표</span>
            </a>
            <a className="gw-site-home-button" href="https://drive.google.com/drive/folders/1_gdnK1kCz4jOveV2PYYseE0prWrPtFpo" target="_blank" rel="noopener noreferrer" title="보드 공유 드라이브 (새 창)" aria-label="보드 공유 드라이브, 새 창">
              <span aria-hidden="true">📁</span>
              <span className="gw-tool-label">보드 드라이브</span>
            </a>
            <a className="gw-site-home-button gw-site-globe-button" href="https://adbles.com/" target="_blank" rel="noopener noreferrer" title="회사 홈페이지 (새 창)" aria-label="회사 홈페이지, 새 창">
              <span className="gw-globe-icon" aria-hidden="true">🌐</span>
              <span className="gw-tool-label">홈페이지</span>
            </a>
            {isSuperAdmin && (
              <Link className="gw-admin-mode-button" to="/admin">
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3 4 6.5v5c0 4.4 3.2 8.3 8 9.5 4.8-1.2 8-5.1 8-9.5v-5L12 3Z" /><path d="m9 12 2 2 4-4" /></svg>
                <span className="gw-tool-label">관리자 모드</span>
              </Link>
            )}
            <UserAccountMenu onSignOutError={setSignOutError} />
            <MobileMenu isSuperAdmin={isSuperAdmin} webmail={webmailUnread} talk={talkUnread} letter={letterUnread} />
          </div>
        </header>
        <main className="gw-content" id="groupware-content" tabIndex="-1">
          <RouteBar />
          {signOutError && <div className="gw-notice gw-notice--warning" role="alert">{signOutError}</div>}
          <Outlet />
        </main>
      </div>
    </div>
  );
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

// WMO 날씨 코드 → 이모티콘·짧은 말. 안 맞는 코드는 구름으로 둔다.
function weatherLook(code) {
  if (code === 0) return ['☀️', '맑음'];
  if (code <= 2) return ['🌤️', '구름조금'];
  if (code === 3) return ['☁️', '흐림'];
  if (code === 45 || code === 48) return ['🌫️', '안개'];
  if (code >= 51 && code <= 67) return ['🌧️', '비'];
  if (code >= 71 && code <= 77) return ['❄️', '눈'];
  if (code >= 80 && code <= 82) return ['🌦️', '소나기'];
  if (code >= 85 && code <= 86) return ['🌨️', '눈'];
  if (code >= 95) return ['⛈️', '뇌우'];
  return ['☁️', '흐림'];
}

// 상단바 가운데의 날짜·날씨·기온. 서울 기준, 키 없는 Open-Meteo를 쓴다.
// 실패하면 날짜만 남긴다 — 날씨 때문에 상단바가 깨질 이유는 없다.
// shortcut: 서울 좌표 고정, 지점별 날씨가 필요하면 그때 설정으로 뺀다.
function TopWeather() {
  const [wx, setWx] = useState(null);
  const now = new Date();
  useEffect(() => {
    let alive = true;
    const load = () => fetch('https://api.open-meteo.com/v1/forecast?latitude=37.5665&longitude=126.978&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=Asia%2FSeoul&forecast_days=1')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('weather_failed'))))
      .then((data) => { if (alive) setWx({ temp: data.current.temperature_2m, code: data.current.weather_code, max: data.daily.temperature_2m_max[0], min: data.daily.temperature_2m_min[0] }); })
      .catch(() => {});
    load();
    const timer = window.setInterval(load, 30 * 60 * 1000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);
  const [icon, text] = wx ? weatherLook(wx.code) : [];
  return (
    <div className="gw-topweather" aria-label="오늘 날짜와 날씨">
      <span>📅 {now.getMonth() + 1}/{now.getDate()}({WEEKDAYS[now.getDay()]})</span>
      {wx && <span title={`${text} · 최저 ${Math.round(wx.min)}° / 최고 ${Math.round(wx.max)}°`}>{icon} {text} {Math.round(wx.temp)}°</span>}
      {wx && <span className="gw-topweather-range">🌡️ {Math.round(wx.min)}°/{Math.round(wx.max)}°</span>}
    </div>
  );
}

// 게시판 전체 검색. 어느 게시판에 썼는지 기억나지 않는 글을 찾는 자리라
// 화면마다 있어야 한다.
//
// 좁은 화면에서는 입력칸을 접고 돋보기만 남긴다. 누르면 펼쳐지며 커서가
// 들어간다 — 접힌 채로는 무엇을 하는 버튼인지 알 수 없으니 aria-label 을 둔다.
// 모바일 주메뉴(햄버거). 좁은 화면(760px 이하)에서는 상단 아이콘을 여기로 모은다(2026-12-07 대표 지시).
const MENU_ICONS = { dashboard: '🏠', organization: '👥', boards: '📋', admin: '🛡️', 'ceo-directives': '📌', 'board-sheet': '📋', 'board-drive': '📁', 'work-orders': '📝' };
// 이메일·그룹톡은 메뉴 맨 위 소통 칸(gw-mnav-comm)에 따로 둔다.
const MENU_ORDER = ['dashboard', 'ceo-directives', 'board-sheet', 'board-drive', 'boards', 'work-orders', 'organization'];

function MobileMenu({ isSuperAdmin, webmail = 0, talk = 0, letter = 0 }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');

  useEffect(() => { setOpen(false); }, [location.pathname, location.search]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('gw-mnav-lock');
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('gw-mnav-lock'); };
  }, [open]);

  const items = MENU_ORDER.map((key) => GROUPWARE_NAVIGATION.find((item) => item.key === key)).filter(Boolean);
  if (isSuperAdmin) items.push(GROUPWARE_NAVIGATION.find((item) => item.key === 'admin'));
  const label = (item) => (item.key === 'dashboard' ? '그룹웨어 홈' : item.key === 'admin' ? '관리자 모드' : item.label);
  const submit = (event) => { event.preventDefault(); const q = term.trim(); if (!q) return; setTerm(''); setOpen(false); navigate(`/search?q=${encodeURIComponent(q)}`); };

  return (
    <>
      <button type="button" className="gw-mnav-toggle" onClick={() => setOpen(true)} aria-label="전체 메뉴 열기" aria-expanded={open} aria-controls="gw-mnav">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        {(webmail + talk + letter) > 0 && <span className="gw-mnav-dot" aria-hidden="true" />}
      </button>
      {open && createPortal(
        <div className="gw-mnav" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
          <nav id="gw-mnav" className="gw-mnav-panel" aria-label="전체 메뉴">
            <header>
              <strong>메뉴</strong>
              <button type="button" className="gw-mnav-close" onClick={() => setOpen(false)} aria-label="메뉴 닫기">×</button>
            </header>
            <form className="gw-mnav-search" role="search" onSubmit={submit}>
              <input type="search" value={term} onChange={(event) => setTerm(event.target.value)} placeholder="게시글·직원 검색" aria-label="검색어" />
              <button type="submit" aria-label="검색">🔍</button>
            </form>
            <div className="gw-mnav-comm">
              {COMM_ITEMS.map(([to, kind, text]) => {
                const n = kind === 'mail' ? webmail : kind === 'letter' ? letter : talk;
                return (
                  <Link key={to} to={to} className={location.pathname.startsWith(to) ? 'is-active' : undefined}>
                    <CommIcon kind={kind} />{text}{n > 0 && <b>{n > 99 ? '99+' : n}</b>}
                  </Link>
                );
              })}
              <Link to="/crm" aria-label="영업관리"><CommIcon kind="crm" />영업관리</Link>
            </div>
            <ul className="gw-mnav-list">
              {items.map((item) => {
                const inner = <><span aria-hidden="true">{MENU_ICONS[item.key] || '•'}</span>{label(item)}</>;
                const isActive = location.pathname.startsWith(item.path ?? '\u0000');
                if (item.path) return <li key={item.key}><Link to={item.path} className={isActive ? 'is-active' : undefined}>{inner}</Link></li>;
                if (item.newTab) return <li key={item.key}><a href={item.href} target="_blank" rel="noopener noreferrer">{inner}<small>새 창</small></a></li>;
                return <li key={item.key}><Link to={`/view/${item.key}`}>{inner}</Link></li>;
              })}
              <li><a href="https://adbles.com/" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">🌐</span>회사 홈페이지<small>새 창</small></a></li>
            </ul>
          </nav>
        </div>,
        document.body,
      )}
    </>
  );
}

function TopSearch() {
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [people, setPeople] = useState([]);
  const [listOpen, setListOpen] = useState(false);
  const [picked, setPicked] = useState(null);
  const inputRef = useRef(null);
  const formRef = useRef(null);

  // 검색 화면을 벗어나면 입력칸을 비운다. 다른 화면 상단에 지난 검색어가
  // 남아 있으면 그 화면이 그 검색 결과인 것처럼 보인다.
  useEffect(() => {
    if (!location.pathname.startsWith('/search')) setTerm('');
  }, [location.pathname]);

  // 입력하는 동안 이름·부서·직급·직책이 맞는 직원을 보여 준다. 늦게 온 이전 응답이
  // 최신 결과를 덮지 않도록 입력이 바뀌면 이전 요청은 버린다.
  useEffect(() => {
    const query = term.trim();
    if (!query) { setPeople([]); return undefined; }
    let alive = true;
    const timer = window.setTimeout(() => {
      searchEmployees(query).then((rows) => { if (alive) setPeople(rows); }).catch(() => { if (alive) setPeople([]); });
    }, 200);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [term]);

  useEffect(() => {
    if (!listOpen) return undefined;
    const onDown = (event) => { if (formRef.current && !formRef.current.contains(event.target)) setListOpen(false); };
    const onKey = (event) => { if (event.key === 'Escape') setListOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [listOpen]);

  const submit = (event) => {
    event.preventDefault();
    const query = term.trim();
    if (!query) { inputRef.current?.focus(); return; }
    setListOpen(false);
    navigate(`/search?q=${encodeURIComponent(query)}`);
  };

  return (
    <div className="gw-topsearch-wrap" ref={formRef}>
    <form className={open ? 'gw-topsearch is-open' : 'gw-topsearch'} role="search" onSubmit={submit}>
      <button type="submit" aria-label="검색" onClick={() => { if (!open) { setOpen(true); window.setTimeout(() => inputRef.current?.focus(), 0); } }}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.6-3.6" /></svg>
      </button>
      <input
        ref={inputRef}
        type="search"
        value={term}
        placeholder="직원·게시판 검색"
        aria-label="직원과 게시판 검색"
        onChange={(event) => { setTerm(event.target.value); setListOpen(true); }}
        onFocus={() => setListOpen(true)}
        onBlur={() => { if (!term.trim()) setOpen(false); }}
      />
    </form>
    {listOpen && term.trim() && (
      <div className="gw-topsearch-results" role="listbox" aria-label="검색 결과">
        {people.map((person) => (
          <button
            type="button"
            role="option"
            key={person.id}
            className="gw-topsearch-person"
            onClick={() => { setPicked(person); setListOpen(false); }}
          >
            <ProfileAvatar profile={person} size="small" />
            <span>
              <strong>{person.display_name}</strong>
              <small>{[...new Set([person.department_name, person.position_name, person.job_title_name].filter(Boolean))].join(' · ') || '소속 미등록'}</small>
            </span>
          </button>
        ))}
        {people.length === 0 && <p className="gw-topsearch-empty">일치하는 직원이 없습니다.</p>}
        <button type="button" className="gw-topsearch-board" onClick={submit}>게시판에서 “{term.trim()}” 검색 →</button>
      </div>
    )}
    {/* 상단바의 backdrop-filter 가 fixed 기준을 바꿔 화면 전체를 덮지 못하므로 body 로 올려 그린다. */}
    {picked && createPortal(<EmployeeProfileDialog employee={picked} onClose={() => setPicked(null)} />, document.body)}
    </div>
  );
}

// 로그인한 뒤 흐른 시간을 "1:12"(시간:분)으로 적는다. 초까지 적으면 옆 시계와
// 숫자 두 벌이 함께 뛰어 어지럽다. 한 시간이 안 되면 분만 남긴다.
function elapsedLabel(fromMs, nowMs) {
  const minutes = Math.max(0, Math.floor((nowMs - fromMs) / 60000));
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}:${String(minutes % 60).padStart(2, '0')}` : `${minutes}분`;
}

// 날짜·시계와 일정 버튼. 홈 화면 위쪽에 있던 것을 상단바로 올렸다 — 매일
// 보는 값이라 홈에서만 보이면 다른 화면에서는 달력을 따로 열어야 했다.
// 좁은 화면에서는 날짜와 시계를 접고 일정 버튼만 남긴다.
function TopClock() {
  const { session } = useAuth();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
  // 로그인 시각은 세션에 실려 오므로 새로고침해도 그대로다. 화면을 연 시각을
  // 쓰면 새로고침할 때마다 0분으로 되돌아간다.
  const signedInAt = session?.user?.last_sign_in_at ? new Date(session.user.last_sign_in_at) : null;
  const signedInValid = signedInAt && !Number.isNaN(signedInAt.getTime());
  return (
    <div className="gw-topclock">
      <span className="gw-topclock-date">{now.getMonth() + 1}월 {now.getDate()}일 {WEEKDAYS[now.getDay()]}</span>
      <time className="gw-topclock-time" dateTime={now.toISOString()}>{time}</time>
      {signedInValid && (
        <span
          className="gw-topclock-session"
          title={`${String(signedInAt.getHours()).padStart(2, '0')}:${String(signedInAt.getMinutes()).padStart(2, '0')} 접속`}
        >
          <i aria-hidden="true">|</i>
          접속 {elapsedLabel(signedInAt.getTime(), now.getTime())}
        </span>
      )}
    </div>
  );
}

// 지금 어디에 있고 어떻게 빠져나가는지. 사이드바가 없어진 뒤로 이 줄이
// 없으면 두세 단계 들어간 화면에서 돌아갈 길이 주소창밖에 남지 않는다.
function RouteBar() {
  const location = useLocation();
  const navigate = useNavigate();
  const trail = getRouteTrail(location.pathname);

  // 대시보드에서는 굳이 "홈 > 대시보드"를 보여 줄 필요가 없다.
  if (trail.length <= 1) return null;

  // 새 탭이나 북마크로 바로 들어오면 돌아갈 이력이 없다. 그럴 때 navigate(-1)
  // 은 그룹웨어 바깥으로 나가 버리므로 한 단계 위 화면으로 보낸다.
  const goBack = () => {
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate(trail[trail.length - 2].path);
  };

  return (
    <nav className="gw-routebar" aria-label="현재 위치">
      <ol>
        {trail.map((step, index) => (
          <li key={step.path}>
            {index === trail.length - 1
              ? <span aria-current="page">{step.label}</span>
              : <Link to={step.path}>{step.label}</Link>}
          </li>
        ))}
      </ol>
      <div className="gw-routebar-actions">
        <button type="button" onClick={goBack}>
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>
          뒤로
        </button>
        <Link to="/dashboard">
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 11 12 4l8 7" /><path d="M6 10v9h12v-9" /></svg>
          홈으로
        </Link>
      </div>
    </nav>
  );
}


// 상단 맨 위 소통 바로가기: 이메일·그룹톡(2026-12-18 대표 지시). 글자가 있는 버튼이라 무엇인지 바로 보이고,
// 안 읽은 메일·메시지 수를 빨간 숫자로 보여 준다. 데스크탑은 날씨 옆, 좁은 화면은 오른쪽 도구 줄 맨 앞.
const COMM_ITEMS = [['/webmail', 'mail', '이메일'], ['/talk', 'talk', '커뮤니케이션'], ['/letters', 'letter', '사내레터']];

function CommIcon({ kind }) {
  if (kind === 'crm') {
    return <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="7" width="18" height="13" rx="2.5" /><path d="M8.5 7V5.5A1.5 1.5 0 0 1 10 4h4a1.5 1.5 0 0 1 1.5 1.5V7" /><path d="M3 12.5h18" /><path d="M11 12.5v1.5h2v-1.5" /></svg>;
  }
  if (kind === 'letter') {
    return <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5Z" /><path d="M4 8l8 5 8-5" /><path d="M12 13v6" /></svg>;
  }
  if (kind === 'mail') {
    return <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></svg>;
  }
  return <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12Z" /><path d="M8.5 12h.01M12 12h.01M15.5 12h.01" /></svg>;
}

function TopComm({ where, webmail = 0, talk = 0, letter = 0 }) {
  const location = useLocation();
  return (
    <nav className={`gw-topcomm gw-topcomm--labeled is-${where}`} aria-label={where === 'desk' ? '이메일·커뮤니케이션·사내레터·영업관리 바로가기' : '이메일·커뮤니케이션·사내레터 바로가기'}>
      {COMM_ITEMS.map(([to, kind, label]) => {
        const n = kind === 'mail' ? webmail : kind === 'letter' ? letter : talk;
        const what = kind === 'mail' ? '메일' : kind === 'letter' ? '레터' : '메시지';
        return (
          <Link key={to} to={to} className={location.pathname.startsWith(to) ? 'is-active' : undefined}
            title={n > 0 ? `${label} (안 읽은 ${what} ${n})` : label} aria-label={n > 0 ? `${label}, 안 읽은 ${what} ${n}` : label}>
            <CommIcon kind={kind} />
            <span className="gw-topcomm-label">{label}</span>
            {n > 0 && <b className="gw-topcomm-badge">{n > 99 ? '99+' : n}</b>}
          </Link>
        );
      })}
      {/* 휴대폰 상단은 자리가 좁어 영업관리는 메뉴와 대시보드 바로가기에만 둔다 */}
      {where === 'desk' && (
        <Link to="/crm" className="gw-topcomm-crm" title="영업관리" aria-label="영업관리">
          <CommIcon kind="crm" />
          <span className="gw-topcomm-label">영업관리</span>
        </Link>
      )}
    </nav>
  );
}


// 현재 접속자: 재경처럼 지금 접속 중인 직원을 상단에 보여 주고, 이름을 누르면 바로 그 사람과의 1:1 그룹톡 대화가 열린다.
// 이름 옆 작은 버튼(회의·대화)은 모두 1:1 대화로 연다.
// 명단은 실시간 소켓(PresenceHub)이 알려 주고, 열 때와 30초마다 다시 확인한다.
function TopPresence() {
  const navigate = useNavigate();
  const [people, setPeople] = useState([]);
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    let alive = true;
    const load = () => getOnlineProfiles().then((rows) => { if (alive) setPeople(rows); }).catch(() => {});
    load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    getOnlineProfiles().then(setPeople).catch(() => {});
    const onDown = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) { setOpen(false); } };
    const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const go = (path) => { setOpen(false); navigate(path); };

  return (
    <div className="gw-toppresence" ref={rootRef}>
      <button
        type="button" className="gw-toppresence-trigger" aria-expanded={open} aria-haspopup="true"
        title={`현재 접속자 ${people.length}명`} onClick={() => setOpen((v) => !v)}
      >
        <span className="gw-online-peek-dot" aria-hidden="true" />
        접속자 {people.length}
      </button>
      {open && (
        <div className="gw-toppresence-panel" role="menu" aria-label="현재 접속자">
          <p className="gw-toppresence-head">현재 접속자 {people.length}명</p>
          <p className="gw-toppresence-hint">이름을 누르면 1:1 대화가 열립니다.</p>
          {people.length === 0 && <p className="gw-toppresence-empty">접속 중인 직원이 없습니다.</p>}
          <ul>
            {people.map((person) => (
              <li key={person.profile_id} className={person.is_me ? 'is-me' : undefined}>
                <button
                  type="button" disabled={person.is_me} className="gw-toppresence-person"
                  title={person.is_me ? undefined : `${person.display_name}님과 1:1 회의하기`}
                  aria-label={person.is_me ? `${person.display_name} (나)` : `${person.display_name}님과 1:1 회의하기`}
                  onClick={() => go(`/talk?with=${encodeURIComponent(person.profile_id)}`)}
                >
                  <span className="gw-online-peek-dot" aria-hidden="true" />
                  <strong>{person.display_name}{person.is_me ? ' (나)' : ''}</strong>
                  {person.department_name && <small>{person.department_name}</small>}
                </button>
                {!person.is_me && (
                  <>
                    <button
                      type="button" className="gw-toppresence-action"
                      title={`${person.display_name}님과 1:1 회의하기`}
                      aria-label={`${person.display_name}님과 1:1 회의하기`}
                      onClick={() => go(`/talk?with=${encodeURIComponent(person.profile_id)}`)}
                    >회의</button>
                    <button
                      type="button" className="gw-toppresence-action"
                      title={`${person.display_name}님과 1:1 대화하기`}
                      aria-label={`${person.display_name}님과 1:1 대화하기`}
                      onClick={() => go(`/talk?with=${encodeURIComponent(person.profile_id)}`)}
                    >대화</button>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="gw-toppresence-foot">
            <button
              type="button"
              className="gw-toppresence-org"
              onClick={() => go('/organization')}
            >
              전체 조직·접속자 현황 보기 →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
