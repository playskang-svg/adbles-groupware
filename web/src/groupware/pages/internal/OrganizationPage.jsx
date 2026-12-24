import { useEffect, useMemo, useState } from 'react';

import EmployeeProfileDialog from '../../components/profile/EmployeeProfileDialog.jsx';
import ProfileAvatar from '../../components/profile/ProfileAvatar.jsx';
import { getEmployeeDirectory } from '../../services/directoryService.js';
import { getOrganizationDirectory } from '../../services/organizationService.js';

// 조직도. 왼쪽 부서 트리에서 부서를 고르고, 위 검색칸으로 이름·부서·직급·직책을 걸러 구성원을 본다.
// 구성원을 누르면 직원 상세 팝업이 뜬다. 직원은 십수 명 규모라 전부 받아 브라우저에서 거른다.
const UNASSIGNED = '__none__';
const CEO_TITLE = '대표이사';

// 부서 목록을 parent_id 로 묶은 트리. 부모가 없거나 비활성이면 최상위로 올린다.
function buildTree(departments) {
  const live = departments.filter((d) => d.is_active && !d.archived_at);
  const ids = new Set(live.map((d) => d.id));
  const children = new Map();
  for (const d of live) {
    const key = d.parent_id && ids.has(d.parent_id) ? d.parent_id : null;
    children.set(key, [...(children.get(key) ?? []), d]);
  }
  return { roots: children.get(null) ?? [], children };
}

function descendantIds(children, id) {
  const out = [id];
  for (const child of children.get(id) ?? []) out.push(...descendantIds(children, child.id));
  return out;
}

// 직급과 직책이 같은 말(대표이사 · 대표이사)이면 한 번만 적는다.
const orgLine = (p) => p.role_label || [...new Set([p.position_name, p.job_title_name].filter(Boolean))].join(' · ');

// 마지막활동: 상대 시간으로 먼저 보여주고 정확한 시각은 작게 덧붙인다.
function lastActivity(p) {
  if (p.is_online) return { main: '지금 접속 중', sub: '' };
  if (!p.last_seen_at) return { main: '기록 없음', sub: '' };
  const t = Date.parse(p.last_seen_at);
  if (Number.isNaN(t)) return { main: '기록 없음', sub: '' };
  const diffMin = Math.max(0, Math.floor((Date.now() - t) / 60000));
  const main = diffMin < 1 ? '방금 전'
    : diffMin < 60 ? `${diffMin}분 전`
    : diffMin < 60 * 24 ? `${Math.floor(diffMin / 60)}시간 전`
    : `${Math.floor(diffMin / (60 * 24))}일 전`;
  const d = new Date(t);
  const sub = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return { main, sub };
}

// 담당업무 셀: 팀·직책·역할 한 줄 + 정/부 사이트 목록.
function DutyCell({ p }) {
  const main = p.site_main ?? [];
  const sub = p.site_sub ?? [];
  return (
    <div className="gw-org-duty">
      <span className="gw-org-duty-role">
        {[orgLine(p).startsWith(p.department_name ?? '') ? null : p.department_name, orgLine(p), p.duty_note]
          .filter(Boolean).join(' · ') || '미등록'}
      </span>
      {main.length > 0 && <span className="gw-org-duty-sites"><b>정</b> {main.join(' · ')}</span>}
      {sub.length > 0 && <span className="gw-org-duty-sites is-sub"><b>부</b> {sub.join(' · ')}</span>}
      {main.length === 0 && sub.length === 0 && !p.duty_note && (
        <span className="gw-org-duty-sites is-sub">사이트 배정 없음</span>
      )}
    </div>
  );
}

// 현재 업무내용 셀: 작업 보드 진행중 업무(최대 3건 + 나머지 건수).
function CurrentCell({ p }) {
  const tasks = p.current_tasks ?? [];
  if (!tasks.length) return <span className="gw-org-muted">진행 중 업무 없음</span>;
  const rest = (p.current_task_count ?? tasks.length) - tasks.length;
  return (
    <ul className="gw-org-tasks">
      {tasks.map((t) => <li key={t.task_no}><small>{t.task_no}</small> {t.title}</li>)}
      {rest > 0 && <li className="gw-org-muted">외 {rest}건 진행 중</li>}
    </ul>
  );
}

// 비고 셀: 막힘 건수, 대기 건수, 오프라인 여부.
function NoteCell({ p }) {
  const notes = [];
  if (p.blocked_count > 0) notes.push(<span key="blocked" className="gw-org-note-blocked">막힘 {p.blocked_count}건</span>);
  if (p.waiting_count > 0) notes.push(<span key="waiting">대기 {p.waiting_count}건</span>);
  if (!p.is_online) notes.push(<span key="offline" className="gw-org-muted">오프라인</span>);
  if (!notes.length) return <span className="gw-org-muted">-</span>;
  return <span className="gw-org-notes">{notes}</span>;
}

export default function OrganizationPage() {
  const [people, setPeople] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(''); // '' = 전체
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState(null);

  useEffect(() => {
    let alive = true;
    Promise.all([getEmployeeDirectory(), getOrganizationDirectory()])
      .then(([rows, org]) => { if (alive) { setPeople(rows); setDepartments(org.departments); } })
      .catch(() => { if (alive) setError('조직도를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'); });
    return () => { alive = false; };
  }, []);

  const { roots, children } = useMemo(() => buildTree(departments), [departments]);
  const deptById = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);

  // 부서별 인원수(하위 부서 포함).
  const countOf = useMemo(() => {
    const own = new Map();
    for (const p of people ?? []) own.set(p.department_id ?? UNASSIGNED, (own.get(p.department_id ?? UNASSIGNED) ?? 0) + 1);
    const total = (id) => descendantIds(children, id).reduce((sum, d) => sum + (own.get(d) ?? 0), 0);
    return { own, total };
  }, [people, children]);

  const visible = useMemo(() => {
    const scope = selected && selected !== UNASSIGNED ? new Set(descendantIds(children, selected)) : null;
    const q = term.trim().toLowerCase();
    return (people ?? []).filter((p) => {
      if (selected === UNASSIGNED && p.department_id) return false;
      if (scope && !scope.has(p.department_id)) return false;
      if (!q) return true;
      return [p.display_name, p.full_name, p.department_name, p.position_name, p.job_title_name, p.role_label, p.login_id, p.manager_name,
        p.duty_note, ...(p.site_main ?? []), ...(p.site_sub ?? [])]
        .some((v) => String(v ?? '').toLowerCase().includes(q));
    });
  }, [people, selected, term, children]);

  // 대표이사는 부서와 따로 맨 위에 별도 묶음으로 둔다. 나머지는 트리 순서대로 부서마다 묶는다.
  const groups = useMemo(() => {
    const isCeo = (p) => p.position_name === CEO_TITLE || p.job_title_name === CEO_TITLE;
    const ceos = visible.filter(isCeo);
    const others = visible.filter((p) => !isCeo(p));
    const order = [];
    const walk = (list) => list.forEach((d) => { order.push(d); walk(children.get(d.id) ?? []); });
    walk(roots);
    const byDept = new Map();
    for (const p of others) byDept.set(p.department_id ?? UNASSIGNED, [...(byDept.get(p.department_id ?? UNASSIGNED) ?? []), p]);
    const out = [];
    if (ceos.length) out.push({ id: '__ceo__', name: CEO_TITLE, members: ceos });
    out.push(...order.filter((d) => byDept.has(d.id)).map((d) => ({ id: d.id, name: d.name, members: byDept.get(d.id) })));
    const known = new Set(order.map((d) => d.id));
    // 트리에 없는 부서(비활성 등)와 소속 없는 사람은 맨 아래 한 묶음으로.
    const rest = [...byDept.entries()].filter(([id]) => id === UNASSIGNED || !known.has(id)).flatMap(([, list]) => list);
    if (rest.length) out.push({ id: UNASSIGNED, name: '소속 미지정', members: rest });
    return out;
  }, [visible, roots, children]);

  const renderNode = (dept, depth = 0) => (
    <li key={dept.id}>
      <button
        type="button"
        className={`gw-org-node${selected === dept.id ? ' is-active' : ''}`}
        style={{ paddingLeft: 12 + depth * 16 }}
        aria-pressed={selected === dept.id}
        onClick={() => setSelected(selected === dept.id ? '' : dept.id)}
      >
        <span>{dept.name}</span>
        <small>{countOf.total(dept.id)}</small>
      </button>
      {(children.get(dept.id) ?? []).length > 0 && <ul>{children.get(dept.id).map((c) => renderNode(c, depth + 1))}</ul>}
    </li>
  );

  return (
    <article className="gw-page gw-org" aria-labelledby="org-title">
      <header className="gw-page-header">
        <div>
          <h1 id="org-title">조직도</h1>
          <p>담당업무(사이트 정/부 배정 포함)·현재 업무내용·비고·마지막활동을 표로 보여줍니다. 행을 누르면 상세 정보가 열립니다.</p>
        </div>
      </header>

      {error && <div className="gw-notice gw-notice--warning" role="alert">{error}</div>}
      {!error && !people && <p className="gw-empty-state" role="status">불러오는 중…</p>}

      {people && (
        <div className="gw-org-layout">
          <aside className="gw-org-tree" aria-label="부서">
            <ul>
              <li>
                <button type="button" className={`gw-org-node${selected === '' ? ' is-active' : ''}`} aria-pressed={selected === ''} onClick={() => setSelected('')}>
                  <span>전체</span><small>{people.length}</small>
                </button>
              </li>
              {roots.map((d) => renderNode(d))}
              {countOf.own.get(UNASSIGNED) > 0 && (
                <li>
                  <button type="button" className={`gw-org-node${selected === UNASSIGNED ? ' is-active' : ''}`} aria-pressed={selected === UNASSIGNED} onClick={() => setSelected(selected === UNASSIGNED ? '' : UNASSIGNED)}>
                    <span>소속 미지정</span><small>{countOf.own.get(UNASSIGNED)}</small>
                  </button>
                </li>
              )}
            </ul>
          </aside>

          <section className="gw-org-main" aria-label="구성원">
            <label className="gw-org-search">
              <span className="gw-visually-hidden">구성원 검색</span>
              <input type="search" value={term} onChange={(event) => setTerm(event.target.value)} placeholder="이름·부서·직급·직책으로 검색" />
            </label>
            <p className="gw-org-count" role="status">
              {selected && selected !== UNASSIGNED ? `${deptById.get(selected)?.name ?? ''} · ` : ''}{visible.length}명
            </p>

            {visible.length === 0 && <p className="gw-empty-state">조건에 맞는 구성원이 없습니다.</p>}

            {groups.map((group) => (
              <section className="gw-org-group" key={group.id} aria-label={group.name}>
                <h2>{group.name}<small>{group.members.length}</small></h2>
                <div className="gw-org-table-wrap">
                  <table className="gw-org-table">
                    <thead>
                      <tr>
                        <th scope="col">이름</th>
                        <th scope="col">담당업무</th>
                        <th scope="col">현재 업무내용</th>
                        <th scope="col">비고</th>
                        <th scope="col">마지막활동</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.members.map((p) => {
                        const last = lastActivity(p);
                        return (
                          <tr key={p.id} onClick={() => setPicked(p)} tabIndex={0}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPicked(p); } }}
                            aria-label={`${p.display_name} 상세 보기`}>
                            <td data-label="이름">
                              <span className="gw-org-person">
                                <ProfileAvatar profile={p} size="large" />
                                <span className="gw-org-person-text">
                                  <strong>
                                    <span className={`gw-org-dot${p.is_online ? ' is-online' : ''}`} aria-hidden="true" />
                                    {p.display_name}{p.member_type === 'ai' ? ' · AI' : ''}
                                  </strong>
                                  <small>{[p.login_id, p.is_online ? '접속 중' : '오프라인'].filter(Boolean).join(' · ')}</small>
                                  {p.manager_name && <small>상위 보고: {p.manager_name}</small>}
                                </span>
                              </span>
                            </td>
                            <td data-label="담당업무"><DutyCell p={p} /></td>
                            <td data-label="현재 업무내용"><CurrentCell p={p} /></td>
                            <td data-label="비고"><NoteCell p={p} /></td>
                            <td data-label="마지막활동">
                              <span className="gw-org-last">
                                <span>{last.main}</span>
                                {last.sub && <small>{last.sub}</small>}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}
          </section>
        </div>
      )}

      {picked && <EmployeeProfileDialog employee={picked} onClose={() => setPicked(null)} />}
    </article>
  );
}
