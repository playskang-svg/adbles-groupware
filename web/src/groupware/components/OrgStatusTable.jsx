import { Link } from 'react-router-dom';

import { siteAssignmentOf } from '../config/siteAssignments.js';

// 조직/접속자 현황 표 (2026-12-24 대표님 지시).
// 필수 4열: 담당업무 / 현재 업무내용 / 비고 / 마지막활동.
// 이름·계정·접속 상태 같은 식별 정보는 담당업무 열 안에 함께 표시한다.
// 현재 업무내용·막힘 건수·마지막활동은 작업 보드 접속 현황(presence-summary)의
// 실제 값만 쓴다. 값이 없으면 비워 두지 않고 "없음/-"으로 적어 지어내지 않는다.
//
// members 항목: { login_id, display_name, email, department_name, role_label,
//   online(true/false/null=미확인), current_task{task_no,title}|null,
//   counts{진행중,막힘,대기,보류}, last_activity_at, last_seen_at }
// onPick(member) 가 있으면 이름을 눌러 상세(직원 팝업)를 열 수 있다.
const ORG_STATUS_CSS = `
.gw-org-status-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch}
.gw-org-status{width:100%;min-width:760px;border-collapse:collapse;font-size:13.5px;line-height:1.5;color:var(--gw-text,#1f2d33)}
.gw-org-status th,.gw-org-status td{border-bottom:1px solid #e6edf2;padding:9px 10px;vertical-align:top;text-align:left;word-break:keep-all}
.gw-org-status thead th{font-size:12.5px;font-weight:800;color:#2e4753;background:#f3f7f8;white-space:nowrap}
.gw-org-status th:nth-child(1){width:40%}
.gw-org-status th:nth-child(2){width:36%}
.gw-org-status th:nth-child(3){width:12%}
.gw-org-status th:nth-child(4){width:12%}
.gw-org-status .gw-org-status-dept td{padding:12px 10px 4px;border-bottom:0;font-size:12.5px;font-weight:800;color:#2e4753}
.gw-org-status-name{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px}
.gw-org-status-name strong{font-size:14px}
.gw-org-status-name button{border:0;background:none;padding:0;font:inherit;font-weight:800;color:inherit;cursor:pointer;text-align:left}
.gw-org-status-name button:hover{text-decoration:underline}
.gw-org-status-sub{display:block;color:#5b6d74;font-size:12.5px}
.gw-org-status-sites{display:block;font-size:12.5px;overflow-wrap:anywhere}
.gw-org-status-sites b{color:#2e4753}
.gw-org-status-state{font-size:12px;font-weight:750;white-space:nowrap}
.gw-org-status-state.is-on{color:#15803d}
.gw-org-status-state.is-off{color:#8a9aa1}
.gw-org-status-note{color:#b45309;font-weight:700;white-space:nowrap}
.gw-org-status-muted{color:#5b6d74}
.gw-org-status time{white-space:nowrap;font-variant-numeric:tabular-nums}
@media (max-width:760px){.gw-org-status{min-width:680px;font-size:13px}.gw-org-status th,.gw-org-status td{padding:8px}}
`;

const fmtAt = (iso) => (iso && !Number.isNaN(Date.parse(iso))
  ? new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '-');

function DutyCell({ member, onPick }) {
  const assign = siteAssignmentOf(member.login_id);
  // role_label이 부서명으로 시작하면(예: 개발본부 팀장) 부서와 겹쳐 한 번만 적는다.
  const dept = member.department_name ?? '';
  const role = dept && member.role_label?.startsWith(dept)
    ? member.role_label.slice(dept.length).replace(/^\s*·\s*/, '').trim()
    : member.role_label;
  const state = member.online === true
    ? <span className="gw-org-status-state is-on">🟢 접속 중</span>
    : member.online === false
      ? <span className="gw-org-status-state is-off">⚪ 오프라인</span>
      : <span className="gw-org-status-state is-off">접속 상태 미확인</span>;
  const name = onPick
    ? <button type="button" onClick={() => onPick(member)}>{member.display_name}</button>
    : <strong>{member.display_name}</strong>;
  return (
    <>
      <span className="gw-org-status-name">
        {name}
        {member.login_id ? <span className="gw-org-status-muted">{member.login_id}</span> : null}
        {state}
      </span>
      <span className="gw-org-status-sub">
        {[member.department_name, role].filter(Boolean).join(' · ') || '소속·역할 미등록'}
      </span>
      {member.email ? <span className="gw-org-status-sub">{member.email}</span> : null}
      {assign?.duty ? <span className="gw-org-status-sites"><b>담당</b> {assign.duty}</span> : null}
      {assign?.primary?.length ? (
        <span className="gw-org-status-sites"><b>정</b> {assign.primary.join(' · ')}</span>
      ) : null}
      {assign?.secondary?.length ? (
        <span className="gw-org-status-sites"><b>부</b> {assign.secondary.join(' · ')}</span>
      ) : null}
      {!assign ? <span className="gw-org-status-sub">사이트 배정 없음</span> : null}
    </>
  );
}

function CurrentCell({ member }) {
  const doing = member.counts?.['진행중'] ?? (member.current_task ? 1 : 0);
  if (member.current_task === undefined) return <span className="gw-org-status-muted">업무 현황 미확인</span>;
  if (!member.current_task) return <span className="gw-org-status-muted">진행중 작업 없음</span>;
  return (
    <>
      <Link to="/tasks">{member.current_task.task_no}</Link>{' '}
      <span title={member.current_task.title}>{member.current_task.title}</span>
      {doing > 1 ? <span className="gw-org-status-sub">진행중 {doing}건 중 최근 작업</span> : null}
    </>
  );
}

function NoteCell({ member }) {
  const notes = [];
  if (member.counts?.['막힘']) notes.push(`막힘 ${member.counts['막힘']}건`);
  if (member.counts?.['대기']) notes.push(`대기 ${member.counts['대기']}건`);
  if (member.counts?.['보류']) notes.push(`보류 ${member.counts['보류']}건`);
  if (member.online === false) notes.push('오프라인');
  if (!notes.length) return <span className="gw-org-status-muted">-</span>;
  return <span className={member.counts?.['막힘'] ? 'gw-org-status-note' : undefined}>{notes.join(' · ')}</span>;
}

export default function OrgStatusTable({ members, onPick = null, caption = '조직·접속자 현황' }) {
  const rows = [];
  let lastDept = null;
  for (const member of members ?? []) {
    const dept = member.department_name || '소속 없음';
    if (dept !== lastDept) {
      rows.push(
        <tr className="gw-org-status-dept" key={`dept-${dept}-${rows.length}`}>
          <td colSpan={4}>{dept}</td>
        </tr>,
      );
      lastDept = dept;
    }
    const lastAt = member.last_activity_at ?? member.last_seen_at ?? null;
    rows.push(
      <tr key={member.login_id || member.display_name}>
        <td><DutyCell member={member} onPick={onPick} /></td>
        <td><CurrentCell member={member} /></td>
        <td><NoteCell member={member} /></td>
        <td>{lastAt ? <time dateTime={lastAt} title={lastAt}>{fmtAt(lastAt)}</time> : '-'}</td>
      </tr>,
    );
  }
  return (
    <div className="gw-org-status-wrap">
      <style>{ORG_STATUS_CSS}</style>
      <table className="gw-org-status">
        <caption className="gw-visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">담당업무</th>
            <th scope="col">현재 업무내용</th>
            <th scope="col">비고</th>
            <th scope="col">마지막활동</th>
          </tr>
        </thead>
        <tbody>{rows}</tbody>
      </table>
    </div>
  );
}
