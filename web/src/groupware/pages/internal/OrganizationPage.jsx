import { useEffect, useMemo, useState } from 'react';

import EmployeeProfileDialog from '../../components/profile/EmployeeProfileDialog.jsx';
import OrgStatusTable from '../../components/OrgStatusTable.jsx';
import { siteAssignmentOf } from '../../config/siteAssignments.js';
import { aiTaskService } from '../../services/aiTaskService.js';
import { getEmployeeDirectory } from '../../services/directoryService.js';
import { getOrganizationDirectory } from '../../services/organizationService.js';

// 조직도. 왼쪽 부서 트리에서 부서를 고르고, 위 검색칸으로 이름·부서·직급·직책·담당 사이트를 걸러 구성원을 본다.
// 구성원은 담당업무 / 현재 업무내용 / 비고 / 마지막활동 4열 표로 보여 주고(2026-12-24 대표님 지시),
// 이름을 누르면 직원 상세 팝업이 뜬다. 현재 업무·접속·마지막활동은 작업 보드 접속 현황에서 가져온다.
// 직원은 십수 명 규모라 전부 받아 브라우저에서 거른다.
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

export default function OrganizationPage() {
  const [people, setPeople] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(''); // '' = 전체
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState(null);
  const [presenceByLogin, setPresenceByLogin] = useState(null); // null = 아직 못 불러옴

  useEffect(() => {
    let alive = true;
    Promise.all([getEmployeeDirectory(), getOrganizationDirectory()])
      .then(([rows, org]) => { if (alive) { setPeople(rows); setDepartments(org.departments); } })
      .catch(() => { if (alive) setError('조직도를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'); });
    // 접속 현황은 표의 현재 업무내용·비고·마지막활동용이다. 실패해도 조직도는 그대로 보여 준다.
    aiTaskService.presenceSummary()
      .then((data) => {
        if (!alive) return;
        setPresenceByLogin(new Map((data?.members ?? []).map((m) => [String(m.login_id).toLowerCase(), m])));
      })
      .catch(() => { if (alive) setPresenceByLogin(new Map()); });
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
      const assign = siteAssignmentOf(p.login_id);
      return [p.display_name, p.full_name, p.department_name, p.position_name, p.job_title_name, p.role_label, p.login_id, p.manager_name,
        assign?.duty, ...(assign?.primary ?? []), ...(assign?.secondary ?? [])]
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
          <p>담당업무(팀·역할·사이트 정/부) · 현재 업무내용 · 비고 · 마지막활동을 표로 표시합니다. 이름을 누르면 상세 정보가 열립니다.</p>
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
              <input type="search" value={term} onChange={(event) => setTerm(event.target.value)} placeholder="이름·부서·직급·직책·담당 사이트로 검색" />
            </label>
            <p className="gw-org-count" role="status">
              {selected && selected !== UNASSIGNED ? `${deptById.get(selected)?.name ?? ''} · ` : ''}{visible.length}명
            </p>

            {visible.length === 0 && <p className="gw-empty-state">조건에 맞는 구성원이 없습니다.</p>}

            {visible.length > 0 && (
              <OrgStatusTable
                caption="조직도 구성원 현황"
                onPick={(member) => setPicked(member.person)}
                members={groups.flatMap((group) => group.members.map((p) => {
                  const presence = presenceByLogin?.get(String(p.login_id ?? '').toLowerCase());
                  return {
                    person: p,
                    login_id: p.login_id,
                    display_name: `${p.display_name}${p.member_type === 'ai' ? ' · AI' : ''}`,
                    email: p.company_email ?? p.email ?? '',
                    department_name: group.name,
                    role_label: [orgLine(p), p.manager_name && `상위 보고: ${p.manager_name}`].filter(Boolean).join(' · '),
                    online: presence ? presence.online : null,
                    current_task: presence ? presence.current_task : undefined,
                    counts: presence?.counts,
                    last_activity_at: presence?.last_activity_at ?? null,
                    last_seen_at: presence?.last_seen_at ?? null,
                  };
                }))}
              />
            )}
          </section>
        </div>
      )}

      {picked && <EmployeeProfileDialog employee={picked} onClose={() => setPicked(null)} />}
    </article>
  );
}
