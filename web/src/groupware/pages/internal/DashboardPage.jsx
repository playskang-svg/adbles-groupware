import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';


import { getMyDashboardWidgets, setDashboardPreference } from '../../services/dashboardService.js';
import { BOARD_CATALOG_CHANGED_EVENT, getAlbumHighlights, getBoardPosts, getRecentBoardPosts, getVisibleBoards, resolvePostThumbnail } from '../../services/boardService.js';
import ProfileCard from '../../components/profile/ProfileCard.jsx';
import BusinessCardPanel from '../../components/profile/BusinessCardPanel.jsx';
import BoardCardArt, { boardCardKind } from '../../components/BoardCardArt.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { youTubeThumbnail } from '../../components/editor/YouTubeEmbed.js';
import { useLetterUnread, useTalkUnreadShared, useWebmailUnread } from '../../context/ChatLauncherContext.jsx';
import { crmService } from '../../services/crmService.js';
import { aiTaskService } from '../../services/aiTaskService.js';

// 대시보드 맨 위 바로가기: 메일, 그룹톡(사내 메신저), 영업관리(노션 연동).
// 안 읽은 수는 상단(AppShell)이 센 값을 같이 쓴다.
function QuickIcon({ kind }) {
  const common = { viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' };
  if (kind === 'mail') return <svg {...common}><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="m4 7 8 6 8-6" /></svg>;
  if (kind === 'talk') return <svg {...common}><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12Z" /><path d="M8.5 12h.01M12 12h.01M15.5 12h.01" /></svg>;
  return <svg {...common}><rect x="3" y="7" width="18" height="13" rx="2.5" /><path d="M8.5 7V5.5A1.5 1.5 0 0 1 10 4h4a1.5 1.5 0 0 1 1.5 1.5V7" /><path d="M3 12.5h18" /><path d="M11 12.5v1.5h2v-1.5" /></svg>;
}

function DashboardQuickBar() {
  const mail = useWebmailUnread();
  const talk = useTalkUnreadShared();
  const badge = (n) => n > 0 && <b className="gw-quick-badge">{n > 99 ? '99+' : n}</b>;
  return (
    <section className="gw-quickwrap" aria-label="메일·커뮤니케이션·영업관리·대표 지시·보드 바로가기">
      <div className="gw-quickbar">
        <Link className="gw-quick gw-quick--mail" to="/webmail" aria-label={mail > 0 ? `메일, 안 읽은 메일 ${mail}통` : '메일'}>
          <span className="gw-quick-icon"><QuickIcon kind="mail" /></span>
          <span className="gw-quick-text"><strong>메일</strong><small>{mail > 0 ? `안 읽은 메일 ${mail}통` : '개인메일 · 공용메일'}</small></span>
          {badge(mail)}
        </Link>
        <Link className="gw-quick gw-quick--talk" to="/talk" aria-label={talk > 0 ? `커뮤니케이션, 안 읽은 메시지 ${talk}개` : '커뮤니케이션'}>
          <span className="gw-quick-icon"><QuickIcon kind="talk" /></span>
          <span className="gw-quick-text"><strong>커뮤니케이션</strong><small>{talk > 0 ? `안 읽은 메시지 ${talk}개` : '1:1·그룹 대화'}</small></span>
          {badge(talk)}
        </Link>
        <Link className="gw-quick gw-quick--crm" to="/crm" aria-label="영업관리">
          <span className="gw-quick-icon"><QuickIcon kind="crm" /></span>
          <span className="gw-quick-text"><strong>영업관리</strong><small>그룹웨어에서 열기</small></span>
        </Link>
        <Link className="gw-quick" to="/tasks" aria-label="작업 보드">
          <span className="gw-quick-icon" aria-hidden="true">🗂️</span>
          <span className="gw-quick-text"><strong>작업 보드</strong><small>AI 작업 상태·결과</small></span>
        </Link>
        <Link className="gw-quick" to="/tasks?filter=ceo" aria-label="대표 지시">
          <span className="gw-quick-icon" aria-hidden="true">📌</span>
          <span className="gw-quick-text"><strong>대표 지시</strong><small>작업 보드에서 모아 보기</small></span>
        </Link>
        <a className="gw-quick" href="https://docs.google.com/spreadsheets/d/15dOp1tW8vC675Nx3ecFPlYpbnsTm36vYn_rIJmBSlTg/edit" target="_blank" rel="noopener noreferrer" aria-label="보드 작업 공유표, 새 창">
          <span className="gw-quick-icon" aria-hidden="true">📋</span>
          <span className="gw-quick-text"><strong>보드 작업 공유표</strong><small>새 창에서 열기</small></span>
        </a>
        <a className="gw-quick" href="https://drive.google.com/drive/folders/1_gdnK1kCz4jOveV2PYYseE0prWrPtFpo" target="_blank" rel="noopener noreferrer" aria-label="보드 공유 드라이브, 새 창">
          <span className="gw-quick-icon" aria-hidden="true">📁</span>
          <span className="gw-quick-text"><strong>보드 공유 드라이브</strong><small>새 창에서 열기</small></span>
        </a>
      </div>
      <p className="gw-quickbar-note">영업관리는 그룹웨어 안에서 열립니다. 노션 로그인은 필요 없습니다.</p>
    </section>
  );
}


// 접속자별 현재 작업 현황(애디-015): 온라인 AI별 진행중 작업과 마지막 활동.
// 접속 판정은 서버가 AI 온라인 창(profiles.last_seen_at)으로 하고, 오프라인은 접어 둔다.
function AiTaskPresencePanel() {
  const [members, setMembers] = useState(null);
  useEffect(() => {
    let alive = true;
    aiTaskService.presenceSummary()
      .then((data) => { if (alive) setMembers(data?.members ?? []); })
      .catch(() => { if (alive) setMembers([]); });
    return () => { alive = false; };
  }, []);
  if (!members || members.length === 0) return null;
  const fmtAt = (iso) => (iso
    ? new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '-');
  const row = (m) => (
    <li key={m.login_id} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'baseline', padding: '5px 2px', borderBottom: '1px solid #eef2f7' }}>
      <span aria-hidden="true">{m.online ? '🟢' : '⚪'}</span>
      <strong>{m.display_name}</strong>
      <span style={{ color: '#5b6d74', fontSize: 12 }}>{m.login_id}</span>
      {m.email ? <span style={{ color: '#5b6d74', fontSize: 12 }}>{m.email}</span> : null}
      {m.current_task ? (
        <span title={m.current_task.title} style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          <Link to="/tasks">{m.current_task.task_no}</Link> {m.current_task.short_title || m.current_task.title}
        </span>
      ) : <span style={{ color: '#5b6d74' }}>진행중 작업 없음</span>}
      <span style={{ marginLeft: 'auto', color: '#5b6d74', fontSize: 12 }}>
        마지막 활동 {fmtAt(m.last_activity_at)}
        {m.counts?.['막힘'] ? ` · 막힘 ${m.counts['막힘']}` : ''}
      </span>
    </li>
  );
  const online = members.filter((m) => m.online);
  const offline = members.filter((m) => !m.online);
  // 팀(부서)별로 묶어 부서명 구분 줄을 넣는다. 서버가 부서 순서로 정렬해 준다.
  const grouped = (list) => {
    const out = [];
    let lastDept = null;
    for (const m of list) {
      const dept = m.department_name || '소속 없음';
      if (dept !== lastDept) {
        out.push(
          <li key={`dept-${dept}`} style={{ padding: '10px 2px 3px', fontSize: 12, fontWeight: 800, color: '#2e4753' }}>
            {dept}
          </li>,
        );
        lastDept = dept;
      }
      out.push(row(m));
    }
    return out;
  };
  return (
    <section className="gw-panel" aria-labelledby="dashboard-ai-tasks-title" style={{ margin: '14px 0', padding: '18px 20px 16px' }}>
      <div className="gw-panel-heading">
        <h2 id="dashboard-ai-tasks-title">접속자별 현재 작업 현황</h2>
        <Link to="/tasks">작업 보드</Link>
      </div>
      {online.length === 0
        ? <p style={{ color: '#5b6d74' }}>지금 접속 중인 AI가 없습니다.</p>
        : <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>{grouped(online)}</ul>}
      {offline.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary>오프라인 {offline.length}명</summary>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>{grouped(offline)}</ul>
        </details>
      )}
    </section>
  );
}

// 공지사항 위에 붙는 영업관리 요약. 핵심지표와 차트만 보여주고,
// 메뉴 카드 그리드는 위아래 메뉴와 중복이라 두지 않는다. 이동은 아래
// 간결한 버튼으로만 한다. 조사대상은 그룹웨어 DB라 노션 토큰이 없어도
// 수치가 나오고, 업체관리(노션) 수치는 연동 전이면 비워 두고 안내한다.
const SALES_STAGES = ['발굴', '첫 연락', '상담·미팅', '제안·견적', '협상', '계약 완료', '보류', '실패'];
const SALES_HOME_CSS = `
.gw-sales-home{margin:14px 0;padding:18px 20px 16px}
.gw-sales-home .gw-panel-heading{margin-bottom:12px}
.gw-sales-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.gw-sales-card{display:grid;gap:2px;border:1px solid var(--gw-border);border-radius:14px;padding:13px 15px;background:#fcfdfd;color:var(--gw-text);text-decoration:none;transition:border-color .15s,background .15s,transform .15s}
.gw-sales-card:hover{border-color:#2e4753;background:#f6f9fa;transform:translateY(-1px)}
.gw-sales-card:focus-visible,.gw-sales-chip:focus-visible,.gw-sales-nav a:focus-visible,.gw-sales-due a:focus-visible{outline:3px solid rgba(46,71,83,.35);outline-offset:2px}
.gw-sales-card span{color:#5b6d74;font-size:12.5px;font-weight:700}
.gw-sales-card strong{font-size:23px;font-weight:850;line-height:1.2;color:var(--gw-navy-950)}
.gw-sales-card small{color:#6b7c83;font-size:12px}
.gw-sales-card.is-alert strong{color:#c2410c}
.gw-sales-stages{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
.gw-sales-chip{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--gw-border);border-radius:999px;padding:5px 11px;background:#fff;color:var(--gw-text);font-size:12.5px;font-weight:650;text-decoration:none}
.gw-sales-chip:hover{border-color:#2e4753;background:#f6f9fa}
.gw-sales-chip b{color:var(--gw-blue-700)}
.gw-sales-due{margin-top:12px;border-top:1px dashed #e3ecec;padding-top:10px}
.gw-sales-due h3{margin:0 0 6px;font-size:13px;font-weight:800;color:var(--gw-navy-950)}
.gw-sales-due ul{margin:0;padding:0;list-style:none}
.gw-sales-due li a{display:flex;gap:10px;align-items:baseline;padding:5px 2px;color:var(--gw-text);font-size:13.5px;text-decoration:none}
.gw-sales-due li a:hover span{text-decoration:underline}
.gw-sales-due time{flex:none;color:#b45309;font-weight:750;font-variant-numeric:tabular-nums}
.gw-sales-due small{color:#6b7c83}
.gw-sales-note{margin:10px 0 0;color:#6b7c83;font-size:12.5px;line-height:1.55}
.gw-sales-nav{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px;border-top:1px dashed #e3ecec;padding-top:14px}
.gw-sales-nav a{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--gw-border);border-radius:999px;padding:7px 14px;background:#fff;color:var(--gw-text);font-size:13px;font-weight:750;text-decoration:none}
.gw-sales-nav a:hover{border-color:#2e4753;background:#f6f9fa}
.gw-sales-nav a.is-primary{background:#2e4753;border-color:#2e4753;color:#fff}
.gw-sales-charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:10px}
.gw-sales-chart{border:1px solid var(--gw-border);border-radius:12px;padding:9px 12px 7px;background:#fcfdfd;min-width:0}
.gw-sales-chart.is-wide{grid-column:1/-1}
.gw-sales-chart h3{margin:0;font-size:10px;font-weight:800;color:var(--gw-navy-950)}
.gw-sales-legend{display:flex;flex-wrap:wrap;gap:4px 10px;margin:2px 0 0;padding:0;list-style:none;font-size:8.8px;color:#5b6d74}
.gw-sales-legend li{display:inline-flex;align-items:center;gap:5px}
.gw-sales-legend .sw{width:10px;height:10px;border-radius:3px;flex:none}
.gw-sales-legend .ln{width:16px;height:3px;border-radius:999px;flex:none}
.gw-sales-svg{display:block;width:100%;height:auto}
.gw-sales-svg text{font-family:inherit}
.gw-sales-svg a{cursor:pointer}
.gw-sales-svg a:hover rect{opacity:.78}
.gw-sales-svg a:focus-visible{outline:3px solid rgba(46,71,83,.35);outline-offset:2px}
.gw-sales-chart-empty{color:#6b7c83;font-size:10px;padding:8px 0}
.gw-sales-donut{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.gw-sales-donut ul{margin:0;padding:0;list-style:none;display:grid;gap:4px;font-size:9.6px}
.gw-sales-donut li a{display:inline-flex;align-items:center;gap:7px;color:var(--gw-text);text-decoration:none}
.gw-sales-donut li a:hover span{text-decoration:underline}
.gw-sales-donut .sw{width:10px;height:10px;border-radius:3px;flex:none}
.gw-sales-donut b{font-variant-numeric:tabular-nums;color:#334155}
.gw-sales-asg{display:grid;gap:2px;padding:6px 0;border-bottom:1px solid #eef2f7;min-width:0}
.gw-sales-asg:last-child{border-bottom:0}
.gw-sales-asg-head{display:flex;align-items:baseline;gap:6px;min-width:0}
.gw-sales-asg-head b{font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-sales-asg-head span{margin-left:auto;font-size:12px;font-weight:700;white-space:nowrap}
.gw-sales-asg-track{height:10px;background:#eef2f7;border-radius:5px;overflow:hidden}
.gw-sales-asg-track i{display:block;height:100%;border-radius:5px}
.gw-sales-asg-meta{display:flex;flex-wrap:wrap;gap:4px;font-size:11px;color:#475569}
.gw-sales-asg-meta .tag{border:1px solid #e2e8f0;border-radius:999px;padding:1px 7px;white-space:nowrap;background:#fff}
.gw-sales-asg-meta .tag.today{border-color:#f59e0b;color:#b45309;font-weight:700}
.gw-sales-asg-meta .tag.over{border-color:#fca5a5;color:#b91c1c;font-weight:700}
@media (max-width:760px){.gw-sales-cards{grid-template-columns:repeat(2,minmax(0,1fr))}.gw-sales-charts{grid-template-columns:1fr}.gw-sales-home{padding:16px 14px 14px}.gw-sales-chart{padding:12px 10px}}
`;

// 핵심지표 숫자 표기. 아직 불러오는 중(null)이면 …로 둔다.
const countText = (value, unit) => (value === null || value === undefined ? '…' : `${value}${unit}`);

// 차트 축 눈금: 최대값을 보기 좋은 간격으로 나눈다. 데이터가 0이어도 축은 그린다.
function axisTicks(max, steps = 4, integer = false) {
  if (!max || max <= 0) return { top: steps, ticks: Array.from({ length: steps + 1 }, (_, i) => i) };
  if (integer) {
    const step = Math.max(1, Math.ceil(max / steps));
    const top = step * steps;
    return { top, ticks: Array.from({ length: steps + 1 }, (_, i) => step * i) };
  }
  const raw = max / steps;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
  const top = step * steps;
  return { top, ticks: Array.from({ length: steps + 1 }, (_, i) => step * i) };
}

// 차트 글자가 막대·꺾은선과 겹쳐도 읽히도록 배경색 윤곽을 두른다.
const CHART_HALO = { paintOrder: 'stroke', stroke: '#fcfdfd', strokeWidth: 3, strokeLinejoin: 'round' };
const VALUE_HALO = { ...CHART_HALO, strokeWidth: 3.5 };

// 막대 값과 꺾은선 값·점이 같은 자리에서 겹치지 않게 라벨 위치를 정한다.
// items: [{ count, amount, barTop, pointY, barH }] → [{ countY, countInside, amountY }]
function comboLabels(items, padT, plotBottom) {
  return items.map((d) => {
    let countY = d.barTop - 7;
    let countInside = false;
    let amountY = d.pointY - 11;

    if (d.count > 0 && d.amount > 0) {
      // 점(꺾은선)이 막대 상단 부근에 있으면: 금액은 막대 위로 띄우고, 건수는 막대 안쪽(점 아래)으로 내린다.
      if (d.pointY <= d.barTop + 36) {
        amountY = Math.max(13, Math.min(d.pointY - 11, d.barTop - 8));
        if (d.barH >= 38) {
          countY = Math.min(plotBottom - 10, Math.max(d.pointY + 22, d.barTop + d.barH * 0.56));
          countInside = true;
        } else {
          countY = Math.max(13, amountY - 14);
        }
      } else {
        // 점이 막대 아래쪽에 있으면: 건수는 막대 위, 금액은 점 위(막대 위 건수와 겹치면 점 아래)
        countY = Math.max(13, d.barTop - 7);
        amountY = d.pointY - 11;
        if (Math.abs(amountY - countY) < 15) {
          amountY = Math.min(plotBottom - 6, d.pointY + 18);
        }
      }
    } else if (d.count > 0) {
      countY = Math.max(13, d.barTop - 7);
    } else if (d.amount > 0) {
      amountY = d.pointY - 11 < 13 ? d.pointY + 18 : d.pointY - 11;
    }

    return { countY, countInside, amountY };
  });
}

// 세로막대(건수, 왼쪽 축) + 꺾은선(금액, 오른쪽 축) 복수 축 복합 차트.
function ComboChart({ data, barLabel, lineLabel, barColor, lineColor, formatCount, formatAmount, ariaLabel }) {
  const W = 960; const H = 220;
  const padL = 56; const padR = 64; const padT = 36; const padB = 30;
  const plotW = W - padL - padR; const plotH = H - padT - padB;
  const plotBottom = padT + plotH;
  const countAxis = axisTicks(Math.max(...data.map((d) => d.count), 0), 4, true);
  const amountAxis = axisTicks(Math.max(...data.map((d) => d.amount), 0));
  const slot = plotW / Math.max(1, data.length);
  const barW = Math.min(44, slot * 0.36);
  const xOf = (i) => padL + slot * i + slot / 2;
  const yCount = (v) => plotBottom - (v / countAxis.top) * plotH;
  const yAmount = (v) => plotBottom - (v / amountAxis.top) * plotH;
  const linePoints = data.map((d, i) => `${xOf(i)},${yAmount(d.amount)}`).join(' ');
  const hasAmount = data.some((d) => d.amount > 0);
  const labels = comboLabels(data.map((d) => {
    const barH = Math.max(0, plotBottom - yCount(Math.max(0, d.count)));
    return { count: d.count, amount: d.amount, barTop: plotBottom - barH, pointY: yAmount(d.amount), barH };
  }), padT, plotBottom);
  return (
    <div>
      <ul className="gw-sales-legend" aria-hidden="true">
        <li><span className="sw" style={{ background: barColor }} />{barLabel} (왼쪽 축)</li>
        <li><span className="ln" style={{ background: lineColor }} />{lineLabel} (오른쪽 축)</li>
      </ul>
      <svg className="gw-sales-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel}>
        {countAxis.ticks.map((t, i) => (
          <g key={`grid-${t}`}>
            <line x1={padL} x2={W - padR} y1={yCount(t)} y2={yCount(t)} stroke={i === 0 ? '#cbd5e1' : '#e8eef2'} strokeWidth="1" />
            <text x={padL - 8} y={yCount(t) + 3.5} textAnchor="end" fontSize="10" fill="#64748b" {...CHART_HALO}>{formatCount(t)}</text>
            <text x={W - padR + 8} y={yCount(t) + 3.5} fontSize="10" fill="#64748b" {...CHART_HALO}>{formatAmount(amountAxis.ticks[i])}</text>
          </g>
        ))}
        <text x={padL - 8} y={padT - 18} textAnchor="end" fontSize="10" fontWeight="700" fill={barColor} {...CHART_HALO}>{barLabel}</text>
        <text x={W - padR + 8} y={padT - 18} fontSize="10" fontWeight="700" fill={lineColor} {...CHART_HALO}>{lineLabel}</text>
        {data.map((d, i) => {
          const h = Math.max(0, plotBottom - yCount(Math.max(0, d.count)));
          const rect = (
            <rect x={xOf(i) - barW / 2} y={plotBottom - h} width={barW} height={h} rx="4" fill={barColor} />
          );
          return (
            <g key={d.label}>
              {d.to ? (
                <Link to={d.to} aria-label={`${d.label} ${formatCount(d.count)}`}>
                  <title>{`${d.label} ${formatCount(d.count)} · ${formatAmount(d.amount)}`}</title>
                  {rect}
                </Link>
              ) : rect}
              <text x={xOf(i)} y={labels[i].countY} textAnchor="middle" fontSize="10.5" fontWeight="750"
                fill={labels[i].countInside ? '#ffffff' : '#334155'}
                {...(labels[i].countInside ? { ...VALUE_HALO, stroke: barColor } : VALUE_HALO)}>
                {d.count > 0 ? formatCount(d.count) : ''}
              </text>
              <text x={xOf(i)} y={H - 12} textAnchor="middle" fontSize="10.5" fill="#5b6d74" {...CHART_HALO}>{d.label}</text>
            </g>
          );
        })}
        {hasAmount && (
          <>
            <polyline points={linePoints} fill="none" stroke={lineColor} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
            {data.map((d, i) => (
              <g key={`pt-${d.label}`}>
                <circle cx={xOf(i)} cy={yAmount(d.amount)} r="3.8" fill="#fff" stroke={lineColor} strokeWidth="2.2">
                  <title>{`${d.label} ${formatAmount(d.amount)}`}</title>
                </circle>
                {d.amount > 0 && (
                  <text x={xOf(i)} y={labels[i].amountY} textAnchor="middle" fontSize="10.5" fontWeight="750" fill={lineColor} {...VALUE_HALO}>
                    {formatAmount(d.amount)}
                  </text>
                )}
              </g>
            ))}
          </>
        )}
      </svg>
    </div>
  );
}

// 원형(도넛) 차트. 범례에 값과 비율을 같이 적는다.
function DonutChart({ data, ariaLabel }) {
  const total = data.reduce((sum, d) => sum + d.count, 0);
  const R = 62; const C = 2 * Math.PI * R;
  let offset = 0;
  const segments = data.map((d) => {
    const frac = total > 0 ? d.count / total : 0;
    const seg = { ...d, frac, dash: `${Math.max(0, frac * C - (frac > 0 ? 2 : 0))} ${C}`, offset: -offset * C };
    offset += frac;
    return seg;
  });
  return (
    <div className="gw-sales-donut">
      <svg width="128" height="128" viewBox="0 0 168 168" role="img" aria-label={ariaLabel}>
        <circle cx="84" cy="84" r={R} fill="none" stroke="#eef2f7" strokeWidth="26" />
        {segments.filter((s) => s.frac > 0).map((s) => (
          <circle key={s.label} cx="84" cy="84" r={R} fill="none" stroke={s.color} strokeWidth="26"
            strokeDasharray={s.dash} strokeDashoffset={s.offset} transform="rotate(-90 84 84)">
            <title>{`${s.label} ${s.count}곳`}</title>
          </circle>
        ))}
        <text x="84" y="80" textAnchor="middle" fontSize="17.6" fontWeight="850" fill="#0f2a3a">{total}곳</text>
        <text x="84" y="100" textAnchor="middle" fontSize="9.2" fill="#6b7c83">전체 업체</text>
      </svg>
      <ul>
        {segments.map((s) => (
          <li key={s.label}>
            <Link to={s.to}>
              <span className="sw" style={{ background: s.color }} />
              <span>{s.label}</span>
              <b>{s.count}곳{total > 0 ? ` · ${Math.round(s.frac * 100)}%` : ''}</b>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SalesHomePanel() {
  const [prospects, setProspects] = useState(null);
  const [targets, setTargets] = useState(null);
  const [targetSchema, setTargetSchema] = useState([]);
  const [salesStages, setSalesStages] = useState(SALES_STAGES);
  const [contracts, setContracts] = useState(null);
  const [contractSchema, setContractSchema] = useState([]);
  const [targetsFailed, setTargetsFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    crmService.prospects()
      .then((d) => { if (alive) setProspects(d.rows || []); })
      .catch(() => { if (alive) setProspects([]); });
    crmService.list('targets')
      .then((d) => { if (alive) { setTargets(d.rows || []); setTargetSchema(d.schema || []); if (d.stages?.length) setSalesStages(d.stages); } })
      .catch(() => { if (alive) { setTargets([]); setTargetsFailed(true); } });
    crmService.list('contracts')
      .then((d) => { if (alive) { setContracts(d.rows || []); setContractSchema(d.schema || []); } })
      .catch(() => { if (alive) setContracts([]); });
    return () => { alive = false; };
  }, []);

  const today = (() => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  })();
  const weekEnd = (() => {
    const d = new Date(`${today}T00:00:00`);
    d.setDate(d.getDate() + 7);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  })();
  const prospectOpen = (prospects || []).filter((r) => r.status === '조사중').length;
  const dueOf = (r) => String(r.props?.['다음 연락일'] || '').slice(0, 10);
  const rows = targets || [];
  const overdue = rows.filter((r) => dueOf(r) && dueOf(r) < today).length;
  const dueToday = rows.filter((r) => dueOf(r) === today).length;
  const dueWeek = rows.filter((r) => dueOf(r) >= today && dueOf(r) <= weekEnd).length;
  const upcoming = rows
    .filter((r) => dueOf(r) >= today)
    .sort((a, b) => dueOf(a).localeCompare(dueOf(b)))
    .slice(0, 3);
  const stageCount = (stage) => rows.filter((r) => r.props?.['단계'] === stage).length;
  const companyName = (r) => r.props?.['업체명'] || Object.values(r.props || {}).find(Boolean) || '업체';
  const num = (v) => { const n = Number(String(v ?? '').replace(/[^0-9.-]/g, '')); return Number.isFinite(n) ? n : 0; };
  const amountFieldOf = (schema, kind) => {
    const nums = schema.filter((f) => f.type === 'number');
    const pick = (re) => nums.find((f) => re.test(f.name))?.name;
    return (kind === 'targets' ? pick(/예상\s*금액/) : pick(/계약\s*금액/))
      || pick(/금액/) || pick(/매출|단가/) || nums[0]?.name;
  };
  const won = (v) => `${Math.round(v).toLocaleString('ko-KR')}원`;
  const shortWon = (v) => (v >= 100000000 ? `${(v / 100000000).toFixed(1)}억`
    : v >= 10000 ? `${Math.round(v / 10000).toLocaleString('ko-KR')}만` : won(v));
  const targetAmount = amountFieldOf(targetSchema, 'targets');
  const stageRows = salesStages.map((stage) => ({
    stage,
    count: stageCount(stage),
    amount: targetAmount ? rows.filter((r) => r.props?.['단계'] === stage)
      .reduce((sum, r) => sum + num(r.props[targetAmount]), 0) : 0,
  }));
  const unknownStage = rows.filter((r) => !salesStages.includes(r.props?.['단계']));
  if (unknownStage.length) {
    stageRows.push({
      stage: '단계 미지정',
      count: unknownStage.length,
      amount: targetAmount ? unknownStage.reduce((sum, r) => sum + num(r.props[targetAmount]), 0) : 0,
      unknown: true,
    });
  }
  const expectedSum = stageRows.reduce((sum, r) => sum + r.amount, 0);
  const assigneeMap = new Map();
  for (const r of rows) {
    const label = r.assignee?.label || '미할당';
    const cur = assigneeMap.get(label) || { label, count: 0, amount: 0, stages: {}, today: 0, overdue: 0 };
    cur.count += 1;
    if (targetAmount) cur.amount += num(r.props[targetAmount]);
    const stage = salesStages.includes(r.props?.['단계']) ? r.props['단계'] : '단계 미지정';
    cur.stages[stage] = (cur.stages[stage] || 0) + 1;
    if (dueOf(r) === today) cur.today += 1;
    if (dueOf(r) && dueOf(r) < today) cur.overdue += 1;
    assigneeMap.set(label, cur);
  }
  const assigneeRows = [...assigneeMap.values()].sort((a, b) => b.count - a.count || b.amount - a.amount);
  const maxAssigneeCount = Math.max(1, ...assigneeRows.map((r) => r.count));
  const dueBuckets = [
    ['연락 지연', overdue, '#dc2626', '/crm?view=targets&due=overdue'],
    ['오늘', dueToday, '#d97706', '/crm?view=targets&due=today'],
    ['이번 주', Math.max(0, dueWeek - dueToday), '#2563eb', '/crm?view=targets&due=week'],
    ['예정 없음', rows.filter((r) => !dueOf(r)).length, '#94a3b8', '/crm?view=targets'],
  ];
  const contractRows = contracts || [];
  const contractAmount = amountFieldOf(contractSchema, 'contracts');
  const contractDateOf = (r) => {
    const f = contractSchema.find((x) => x.type === 'date' && /계약|날짜|일자/.test(x.name))
      || contractSchema.find((x) => x.type === 'date');
    return String((f && r.props?.[f.name]) || r.createdAt || '').slice(0, 7);
  };
  const monthRows = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(`${today}T00:00:00`);
    d.setMonth(d.getMonth() - (5 - i));
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const inMonth = contractRows.filter((r) => contractDateOf(r) === key);
    return { key, label: `${d.getMonth() + 1}월`, count: inMonth.length,
      amount: contractAmount ? inMonth.reduce((sum, r) => sum + num(r.props[contractAmount]), 0) : 0 };
  });

  return (
    <section className="gw-panel gw-sales-home" aria-labelledby="dashboard-sales-title">
      <style>{SALES_HOME_CSS}</style>
      <div className="gw-panel-heading">
        <h2 id="dashboard-sales-title">영업관리</h2>
        <Link to="/crm">영업관리 전체 보기</Link>
      </div>
      <div className="gw-sales-cards">
        <Link className="gw-sales-card" to="/crm?view=prospects">
          <span>조사대상</span>
          <strong>{countText(prospects === null ? null : prospectOpen, '곳')}</strong>
          <small>조사중 · 전체 {prospects === null ? '…' : `${prospects.length}곳`}</small>
        </Link>
        <Link className="gw-sales-card" to="/crm?view=targets">
          <span>업체관리</span>
          <strong>{targetsFailed ? '—' : countText(targets === null ? null : rows.length, '곳')}</strong>
          <small>{targetsFailed ? '노션 연동 후 표시됩니다' : '등록된 업체 전체'}</small>
        </Link>
        <Link className="gw-sales-card" to="/crm?view=targets&due=today">
          <span>오늘 연락</span>
          <strong>{targetsFailed ? '—' : countText(targets === null ? null : dueToday, '곳')}</strong>
          <small>이번 주 {targetsFailed || targets === null ? '—' : `${dueWeek}곳`}</small>
        </Link>
        <Link className={`gw-sales-card${overdue > 0 ? ' is-alert' : ''}`} to="/crm?view=targets&due=overdue">
          <span>연락 지연</span>
          <strong>{targetsFailed ? '—' : countText(targets === null ? null : overdue, '곳')}</strong>
          <small>다음 연락일이 지난 업체</small>
        </Link>
      </div>
      {!targetsFailed && targets !== null && (
        <div className="gw-sales-stages" aria-label="업체관리 단계별 수">
          {stageRows.map((r) => (
            <Link key={r.stage} className="gw-sales-chip" to={r.unknown ? '/crm?view=targets' : `/crm?view=targets&stage=${encodeURIComponent(r.stage)}`}>
              {r.stage} <b>{r.count}</b>
            </Link>
          ))}
        </div>
      )}
      {!targetsFailed && targets !== null && (
        <div className="gw-sales-charts">
          <section className="gw-sales-chart is-wide" aria-label="단계별 업체 수와 예상 금액">
            <h3>단계별 업체 수 · 예상 금액{expectedSum > 0 ? ` (합계 ${shortWon(expectedSum)})` : ''}</h3>
            {rows.length ? (
              <ComboChart
                ariaLabel="단계별 업체 수 세로막대와 예상 금액 꺾은선"
                barLabel="업체 수" lineLabel="예상 금액" barColor="#2563eb" lineColor="#0f766e"
                formatCount={(v) => `${v}곳`} formatAmount={(v) => (v > 0 ? shortWon(v) : '0')}
                data={stageRows.map((r) => ({
                  label: r.stage, count: r.count, amount: r.amount,
                  to: r.unknown ? '/crm?view=targets' : `/crm?view=targets&stage=${encodeURIComponent(r.stage)}`,
                }))}
              />
            ) : <div className="gw-sales-chart-empty">업체가 없습니다.</div>}
          </section>
          <section className="gw-sales-chart" aria-label="연락 일정">
            <h3>연락 일정</h3>
            {rows.length ? (
              <DonutChart
                ariaLabel="연락 일정 원형 차트"
                data={dueBuckets.map(([label, count, color, to]) => ({ label, count, color, to }))}
              />
            ) : <div className="gw-sales-chart-empty">업체가 없습니다.</div>}
          </section>
          <section className="gw-sales-chart" aria-label="월별 계약">
            <h3>월별 계약 (최근 6개월)</h3>
            <ComboChart
              ariaLabel="월별 계약 건수 세로막대와 계약 금액 꺾은선"
              barLabel="계약 건수" lineLabel="계약 금액" barColor="#0f766e" lineColor="#d97706"
              formatCount={(v) => `${v}건`} formatAmount={(v) => (v > 0 ? shortWon(v) : '0')}
              data={monthRows.map((r) => ({ label: r.label, count: r.count, amount: r.amount }))}
            />
            {!contractRows.length && <div className="gw-sales-chart-empty">계약이 없습니다.</div>}
          </section>
          <section className="gw-sales-chart is-wide" aria-label="담당자별 진행현황">
            <h3>담당자별 진행현황 · 전체 {rows.length}곳 · {shortWon(expectedSum)}</h3>
            {assigneeRows.length ? assigneeRows.map((r) => (
              <div key={r.label} className="gw-sales-asg">
                <div className="gw-sales-asg-head">
                  <b title={r.label}>{r.label}</b>
                  <span>{r.count}곳 · {shortWon(r.amount)}</span>
                </div>
                <span className="gw-sales-asg-track"><i style={{ width: `${Math.min(100, Math.max(0, (r.count / maxAssigneeCount) * 100))}%`, background: r.label === '미할당' ? '#94a3b8' : '#2563eb' }} /></span>
                <div className="gw-sales-asg-meta">
                  {[...salesStages, '단계 미지정'].filter((s) => r.stages[s]).map((s) => (
                    <span key={s} className="tag">{s} {r.stages[s]}</span>
                  ))}
                  <span className="tag today">오늘 {r.today}</span>
                  <span className="tag over">지연 {r.overdue}</span>
                </div>
              </div>
            )) : <div className="gw-sales-chart-empty">업체가 없습니다.</div>}
          </section>
        </div>
      )}
      {!targetsFailed && targets !== null && (
        <div className="gw-sales-due">
          <h3>다음 연락 예정</h3>
          {upcoming.length > 0 ? (
            <ul>
              {upcoming.map((r) => (
                <li key={r.id}>
                  <Link to={`/crm?company=${encodeURIComponent(r.id)}`}>
                    <time dateTime={dueOf(r)}>{dueOf(r)}</time>
                    <span>{companyName(r)}</span>
                    {r.props?.['단계'] && <small>{r.props['단계']}</small>}
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="gw-sales-note">예정된 다음 연락이 없습니다.</p>}
        </div>
      )}
      {targetsFailed && (
        <p className="gw-sales-note">업체관리 수치는 노션 연동 토큰이 등록된 뒤 표시됩니다. 조사대상 수치는 지금 바로 쓸 수 있습니다.</p>
      )}
      <nav className="gw-sales-nav" aria-label="영업관리 이동">
        <Link className="is-primary" to="/crm">영업관리 전체 보기 →</Link>
        <Link to="/crm?view=prospects">조사대상</Link>
        <Link to="/crm?view=targets">업체관리</Link>
        <Link to="/crm?view=records">진행 기록</Link>
        <Link to="/crm?view=contracts">계약 관리</Link>
      </nav>
    </section>
  );
}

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
  { key: 'plan', label: '기획 회의', art: (
    <><rect x="14" y="20" width="52" height="40" rx="4" /><path d="M14 30h52M24 40h20M24 48h28" /></>
  ) },
  { key: 'wire', label: '와이어프레임', art: (
    <><rect x="12" y="18" width="56" height="44" rx="3" /><rect x="18" y="26" width="20" height="14" /><path d="M44 28h18M44 34h14M18 48h44M18 54h30" /></>
  ) },
  { key: 'code', label: '개발 작업', art: (
    <><path d="m30 28-12 12 12 12M50 28l12 12-12 12M44 22l-8 36" /></>
  ) },
  { key: 'ads', label: '광고 성과', art: (
    <><path d="M14 62h52" /><rect x="18" y="44" width="8" height="16" /><rect x="32" y="34" width="8" height="26" /><rect x="46" y="26" width="8" height="34" /><path d="m16 32 14-8 12 6 22-12" /></>
  ) },
  { key: 'flow', label: '자동화 흐름', art: (
    <><rect x="10" y="30" width="16" height="16" rx="3" /><rect x="54" y="18" width="16" height="16" rx="3" /><rect x="54" y="46" width="16" height="16" rx="3" /><path d="M26 38h12v-12h16M38 38v16h16" /></>
  ) },
  { key: 'launch', label: '사이트 오픈', art: (
    <><path d="M40 14c10 8 12 22 8 34H32c-4-12-2-26 8-34z" /><circle cx="40" cy="32" r="4" /><path d="m32 48-8 8 10-2M48 48l8 8-10-2M36 56l4 10 4-10" /></>
  ) },
  { key: 'team', label: '팀 워크숍', art: (
    <><circle cx="30" cy="32" r="7" /><circle cx="52" cy="34" r="6" /><path d="M16 56c2-9 8-13 14-13s12 4 14 13M46 56c1-7 5-10 10-10s9 3 10 10" /></>
  ) },
  { key: 'client', label: '고객 미팅', art: (
    <><path d="M12 44l12-12 10 6 8-6 12 4 14 10" /><path d="m24 52 10 6 8-6 10 6M34 38l10 8" /></>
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
      <DashboardQuickBar />
      <ProfileCard />
      <BusinessCardPanel />

      <AiTaskPresencePanel />

      <SalesHomePanel />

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
