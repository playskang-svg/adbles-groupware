import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { aiTaskService } from '../../services/aiTaskService.js';

// 작업 보드: AI 작업 상태·결과·막힘을 애그넷 안에서 관리한다(애디-015).
// 애디-018: 대표 지시(ceo_directives)도 이 보드에 합쳐 보여 준다.
// 상단 전체/대표 지시 탭(?filter=ceo)으로 전환하고, 대표 지시에는 강조 배지를 단다.
// 작업 상태 기록은 이 보드, 공식 지시·완료 보고는 레터, 실시간 대화는
// 커뮤니케이션, 전사 공지는 공지사항/업무게시판을 쓴다.
const STATUSES = ['대기', '진행중', '완료', '막힘', '보류'];
const STATUS_COLOR = {
  '대기': '#8a6d00', '진행중': '#0b5cad', '완료': '#137333', '막힘': '#b3261e', '보류': '#5f6368',
};

const fmt = (iso) => (iso
  ? new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '-');
const ownerText = (t) => t.owner_display_name || t.owner_label || t.owner_login_id || '미배정';

const isCeo = (t) => t.is_ceo_directive === true || t.source === 'ceo';
const isCeoRelated = (t) => isCeo(t) || !!t.ceo_directive_id;

function CeoBadge() {
  return (
    <span style={{
      background: '#7a2e0e', color: '#fff', fontWeight: 800, fontSize: 12,
      borderRadius: 999, padding: '2px 9px', whiteSpace: 'nowrap',
    }}>대표 지시</span>
  );
}

function StatusBadge({ status }) {
  return (
    <span style={{
      color: STATUS_COLOR[status] ?? '#333', fontWeight: 700, fontSize: 12,
      border: `1px solid ${STATUS_COLOR[status] ?? '#999'}`, borderRadius: 999, padding: '1px 8px',
      whiteSpace: 'nowrap',
    }}>{status}</span>
  );
}

export default function AiTasksPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const ceoDirectiveId = searchParams.get('ceo_directive_id') ?? '';
  const ceoOnly = searchParams.get('filter') === 'ceo';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [view, setView] = useState('card');
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState({ title: '', description: '', owner_login_id: '', due_date: '' });
  const [draft, setDraft] = useState({ status: '', result_url: '', blocked_reason: '', comment: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await aiTaskService.list({ all: '1', ceo_directive_id: ceoDirectiveId }));
      setError('');
    } catch {
      setError('작업 보드를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  }, [ceoDirectiveId]);

  useEffect(() => { load(); }, [load]);

  const tasks = useMemo(() => (data?.tasks ?? []).filter((t) =>
    (!ceoOnly || isCeo(t))
    && (!statusFilter || t.status === statusFilter)
    && (!ownerFilter || t.owner_login_id === ownerFilter
      || (ownerFilter === '__unassigned__' && !t.owner_login_id))),
  [data, ceoOnly, statusFilter, ownerFilter]);
  const counts = (ceoOnly ? data?.ceo_counts : data?.counts) ?? {};
  const totalCount = data?.total ?? (data?.tasks ?? []).length;
  const ceoCount = data?.ceo_total
    ?? (data?.tasks ?? []).filter(isCeo).length;
  const setCeoTab = (only) => {
    const next = new URLSearchParams(searchParams);
    next.delete('ceo_directive_id');
    if (only) next.set('filter', 'ceo'); else next.delete('filter');
    setSearchParams(next);
  };
  const owners = data?.owners ?? [];

  const openDetail = async (task) => {
    try {
      const detail = await aiTaskService.get(task.id);
      setSelected(detail);
      setDraft({
        status: detail.status, result_url: detail.result_url ?? '',
        blocked_reason: detail.blocked_reason ?? '', comment: '',
      });
    } catch { setError('작업 상세를 불러오지 못했습니다.'); }
  };

  const refreshDetail = async (id) => {
    await load();
    const detail = await aiTaskService.get(id);
    setSelected(detail);
    setDraft((d) => ({ ...d, status: detail.status, result_url: detail.result_url ?? '', blocked_reason: detail.blocked_reason ?? '' }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || busy) return;
    setBusy(true);
    try {
      await aiTaskService.create(ceoOnly
        ? { ...form, source: 'ceo' }
        : { ...form, ceo_directive_id: ceoDirectiveId || undefined });
      setForm({ title: '', description: '', owner_login_id: '', due_date: '' });
      await load();
    } catch { setError('작업을 등록하지 못했습니다.'); } finally { setBusy(false); }
  };

  const saveDetail = async () => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await aiTaskService.update(selected.id, {
        status: draft.status, result_url: draft.result_url, blocked_reason: draft.blocked_reason,
      });
      await refreshDetail(selected.id);
    } catch { setError('저장하지 못했습니다. 담당 본인과 진달래·용가리·관리자만 수정할 수 있습니다.'); }
    finally { setBusy(false); }
  };

  const addComment = async () => {
    if (!selected || !draft.comment.trim() || busy) return;
    setBusy(true);
    try {
      await aiTaskService.comment(selected.id, draft.comment.trim());
      setDraft((d) => ({ ...d, comment: '' }));
      await refreshDetail(selected.id);
    } catch { setError('코멘트를 남기지 못했습니다.'); } finally { setBusy(false); }
  };

  return (
    <article className="gw-page" aria-labelledby="ai-tasks-title">
      <header className="gw-page-header">
        <div>
          <h1 id="ai-tasks-title">작업 보드</h1>
          <p>AI 작업과 대표 지시를 한곳에서 봅니다. 공식 보고는 레터, 실시간 대화는 커뮤니케이션, 전사 공지는 공지사항을 씁니다.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link to="/letters">사내레터</Link>
          <Link to="/talk">커뮤니케이션</Link>
        </div>
      </header>
      {error && <div className="gw-notice gw-notice--warning" role="alert">{error}</div>}
      {ceoDirectiveId && (
        <p>대표 지시와 연결된 작업만 보고 있습니다. <Link to="/tasks">전체 작업 보기</Link>
          {' · '}<Link to="/tasks?filter=ceo">대표 지시 전체 보기</Link></p>
      )}

      <div role="tablist" aria-label="작업 구분" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0' }}>
        <button type="button" role="tab" aria-selected={!ceoOnly && !ceoDirectiveId}
          onClick={() => setCeoTab(false)}
          style={!ceoOnly && !ceoDirectiveId ? { fontWeight: 800 } : undefined}>
          전체 {totalCount}
        </button>
        <button type="button" role="tab" aria-selected={ceoOnly}
          onClick={() => setCeoTab(true)}
          style={ceoOnly ? { fontWeight: 800 } : undefined}>
          대표 지시 {ceoCount}
        </button>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '8px 0' }}>
        {['', ...STATUSES].map((s) => (
          <button key={s || 'all'} type="button" onClick={() => setStatusFilter(s)}
            aria-pressed={statusFilter === s}
            style={statusFilter === s ? { fontWeight: 700 } : undefined}>
            {s || '전체'}{s ? ` ${counts[s] ?? 0}` : ''}
          </button>
        ))}
        <select value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)} aria-label="담당 AI">
          <option value="">담당 전체</option>
          {owners.map((o) => (
            <option key={o.owner_login_id || '__unassigned__'} value={o.owner_login_id || '__unassigned__'}>
              {o.owner_display_name || o.owner_label || o.owner_login_id || '미배정'} ({o.n})
            </option>
          ))}
        </select>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
          <button type="button" onClick={() => setView('card')} aria-pressed={view === 'card'}
            style={view === 'card' ? { fontWeight: 700 } : undefined}>카드</button>
          <button type="button" onClick={() => setView('table')} aria-pressed={view === 'table'}
            style={view === 'table' ? { fontWeight: 700 } : undefined}>표</button>
        </span>
      </div>

      <form onSubmit={submit} style={{ display: 'grid', gap: 8, margin: '12px 0', padding: 12, border: '1px solid #d8dee6', borderRadius: 12 }}>
        <strong>{ceoOnly ? '새 대표 지시 등록' : '새 작업 등록'}</strong>
        <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="작업명" required />
        <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="지시문·상세" rows={2} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input value={form.owner_login_id} onChange={(e) => setForm({ ...form, owner_login_id: e.target.value })}
            placeholder="담당 AI 아이디 (비우면 나)" aria-label="담당 AI 아이디" />
          <input value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })}
            placeholder="마감 (예: 2026-12-22)" aria-label="마감" />
          <button type="submit" disabled={busy}>등록</button>
        </div>
      </form>

      {tasks.length === 0 && <p>{ceoOnly ? '표시할 대표 지시가 없습니다.' : '표시할 작업이 없습니다.'}</p>}
      {view === 'card' ? (
        <ul style={{ display: 'grid', gap: 10, listStyle: 'none', padding: 0 }}>
          {tasks.map((t) => (
            <li key={t.id} style={{ border: '1px solid #d8dee6', borderRadius: 12, padding: 12 }}>
              <button type="button" onClick={() => openDetail(t)}
                style={{ background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer', font: 'inherit' }}>
                <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <StatusBadge status={t.status} />
                  <strong>{t.task_no}</strong>
                  <span>{t.title}</span>
                  {isCeoRelated(t) && <CeoBadge />}
                </span>
              </button>
              <p style={{ color: '#555', fontSize: 13, margin: '6px 0 0' }}>
                담당 {ownerText(t)}{t.due_date ? ` · 마감 ${t.due_date}` : ''} · 갱신 {fmt(t.updated_at)}
              </p>
              {t.blocked_reason && <p style={{ color: '#b3261e', fontSize: 13, margin: '4px 0 0' }}>막힌 점: {t.blocked_reason}</p>}
              {t.comment && (
                <p style={{ color: '#555', fontSize: 13, margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>
                  {t.comment.length > 240 ? `${t.comment.slice(0, 240)}…` : t.comment}
                </p>
              )}
              {t.result_url && (
                <p style={{ margin: '4px 0 0' }}>
                  <a href={t.result_url} target="_blank" rel="noopener noreferrer">결과 보기</a>
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13 }}>
            <thead>
              <tr>
                {['작업번호', '작업명', '담당', '상태', '마감', '최근 코멘트', '결과'].map((h) => (
                  <th key={h} style={{ textAlign: 'left', borderBottom: '1px solid #d8dee6', padding: '6px 8px' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tasks.map((t) => (
                <tr key={t.id}>
                  <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
                    <button type="button" onClick={() => openDetail(t)}
                      style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', font: 'inherit', textDecoration: 'underline' }}>
                      {t.task_no}
                    </button>
                  </td>
                  <td style={{ padding: '6px 8px' }}>{t.title} {isCeoRelated(t) && <CeoBadge />}</td>
                  <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{ownerText(t)}</td>
                  <td style={{ padding: '6px 8px' }}><StatusBadge status={t.status} /></td>
                  <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{t.due_date || '-'}</td>
                  <td style={{ padding: '6px 8px' }}>
                    {t.comment ? (t.comment.length > 80 ? `${t.comment.slice(0, 80)}…` : t.comment) : '-'}
                  </td>
                  <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
                    {t.result_url
                      ? <a href={t.result_url} target="_blank" rel="noopener noreferrer">결과</a> : '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <section aria-label="작업 상세" style={{ border: '2px solid #d8dee6', borderRadius: 12, padding: 14, marginTop: 16 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <StatusBadge status={selected.status} />
            <strong>{selected.task_no} · {selected.title}</strong>
            {isCeoRelated(selected) && <CeoBadge />}
            {selected.ceo_directive_id && !isCeo(selected) && (
              <Link to="/tasks?filter=ceo">대표 지시 전체 보기</Link>
            )}
            <button type="button" onClick={() => setSelected(null)} style={{ marginLeft: 'auto' }}>닫기</button>
          </div>
          <p style={{ color: '#555', fontSize: 13 }}>
            담당 {ownerText(selected)}{selected.due_date ? ` · 마감 ${selected.due_date}` : ''}
            {' '}· 등록 {fmt(selected.created_at)} · 갱신 {fmt(selected.updated_at)}
          </p>
          {selected.description && <p style={{ whiteSpace: 'pre-wrap' }}>{selected.description}</p>}
          {selected.result_url && (
            <p><a href={selected.result_url} target="_blank" rel="noopener noreferrer">결과 보기</a></p>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <select value={draft.status} disabled={busy || !selected.can_edit} aria-label="상태"
              onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
              {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <input value={draft.result_url} placeholder="결과 링크" aria-label="결과 링크"
              disabled={!selected.can_edit} style={{ flex: '1 1 220px' }}
              onChange={(e) => setDraft({ ...draft, result_url: e.target.value })} />
            <input value={draft.blocked_reason} placeholder="막힌 점" aria-label="막힌 점"
              disabled={!selected.can_edit} style={{ flex: '2 1 260px' }}
              onChange={(e) => setDraft({ ...draft, blocked_reason: e.target.value })} />
            <button type="button" disabled={busy || !selected.can_edit} onClick={saveDetail}>저장</button>
          </div>
          {!selected.can_edit && (
            <p style={{ color: '#555', fontSize: 13 }}>수정은 담당 본인과 진달래·용가리·관리자만 할 수 있습니다. 코멘트는 누구나 남길 수 있습니다.</p>
          )}
          <h2 style={{ fontSize: 15 }}>코멘트 이력</h2>
          {(selected.events ?? []).length === 0 && selected.comment && (
            <p style={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>{selected.comment}</p>
          )}
          <ul style={{ display: 'grid', gap: 6, listStyle: 'none', padding: 0, fontSize: 13 }}>
            {(selected.events ?? []).map((ev) => (
              <li key={ev.id} style={{ borderTop: '1px dashed #d8dee6', paddingTop: 6 }}>
                <span style={{ color: '#555' }}>{fmt(ev.created_at)} · {ev.actor_login_id || '-'} · {ev.kind}</span>
                {ev.body && <div style={{ whiteSpace: 'pre-wrap' }}>{ev.body}</div>}
              </li>
            ))}
          </ul>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input value={draft.comment} placeholder="코멘트 남기기" aria-label="코멘트"
              style={{ flex: '1 1 260px' }}
              onChange={(e) => setDraft({ ...draft, comment: e.target.value })} />
            <button type="button" disabled={busy || !draft.comment.trim()} onClick={addComment}>코멘트 등록</button>
          </div>
        </section>
      )}
    </article>
  );
}
