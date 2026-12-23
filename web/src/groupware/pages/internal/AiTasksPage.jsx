import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { aiTaskService } from '../../services/aiTaskService.js';
import './AiTasksPage.css';

// 작업 보드: 핵심 정보(작업번호·작업명·담당·상태·마감)만 목록에 표시하고
// 상세 내용(지시문·코멘트·결과물 링크·막힌 점·상태 수정)은 클릭 시 팝업 모달로 연다.
const STATUSES = ['대기', '진행중', '완료', '막힘', '보류'];
const STATUS_STYLE = {
  '대기': { color: '#854d0e', bg: '#fef9c3', border: '#fde047' },
  '진행중': { color: '#1d4ed8', bg: '#dbeafe', border: '#93c5fd' },
  '완료': { color: '#166534', bg: '#dcfce7', border: '#86efac' },
  '막힘': { color: '#b91c1c', bg: '#fee2e2', border: '#fca5a5' },
  '보류': { color: '#475569', bg: '#f1f5f9', border: '#cbd5e1' },
};

const fmt = (iso) => (iso
  ? new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '-');
const shortDue = (d) => {
  if (!d) return '-';
  const s = String(d).trim();
  return s.length > 10 ? s.slice(0, 10) : s;
};
const ownerText = (t) => t.owner_display_name || t.owner_label || t.owner_login_id || '미배정';
const shortTitle = (t) => {
  const raw = String(t.short_title || t.title || '').trim();
  return raw.length > 52 ? `${raw.slice(0, 52)}…` : raw;
};

const isCeo = (t) => t.is_ceo_directive === true || t.source === 'ceo';
const isCeoRelated = (t) => isCeo(t) || !!t.ceo_directive_id;

function CeoBadge() {
  return <span className="gw-tasks-badge-ceo">대표 지시</span>;
}

function StatusBadge({ status }) {
  const st = STATUS_STYLE[status] ?? { color: '#334155', bg: '#f1f5f9', border: '#cbd5e1' };
  return (
    <span
      className="gw-tasks-badge-status"
      style={{ color: st.color, background: st.bg, border: `1px solid ${st.border}` }}
    >
      {status}
    </span>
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
  const [query, setQuery] = useState('');
  const [view, setView] = useState('table');
  const [selected, setSelected] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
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

  // ESC 키로 팝업 닫기 및 배경 스크롤 잠금
  useEffect(() => {
    const anyModal = !!selected || createOpen;
    if (!anyModal) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (selected) setSelected(null);
        else if (createOpen) setCreateOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [selected, createOpen]);

  const tasks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.tasks ?? []).filter((t) => {
      if (ceoOnly && !isCeo(t)) return false;
      if (statusFilter && t.status !== statusFilter) return false;
      if (ownerFilter) {
        if (ownerFilter === '__unassigned__' && t.owner_login_id) return false;
        if (ownerFilter !== '__unassigned__' && t.owner_login_id !== ownerFilter) return false;
      }
      if (q) {
        const hay = `${t.task_no || ''} ${t.title || ''} ${ownerText(t)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, ceoOnly, statusFilter, ownerFilter, query]);

  const counts = (ceoOnly ? data?.ceo_counts : data?.counts) ?? {};
  const totalCount = data?.total ?? (data?.tasks ?? []).length;
  const ceoCount = data?.ceo_total ?? (data?.tasks ?? []).filter(isCeo).length;
  const owners = data?.owners ?? [];

  const setCeoTab = (only) => {
    const next = new URLSearchParams(searchParams);
    next.delete('ceo_directive_id');
    if (only) next.set('filter', 'ceo'); else next.delete('filter');
    setSearchParams(next);
  };

  const openDetail = async (task) => {
    // 클릭 즉시 팝업을 띄워 체감 응답을 빠르게 하고 최신 상세 데이터를 불러온다.
    setSelected(task);
    setDraft({
      status: task.status || '대기',
      result_url: task.result_url ?? '',
      blocked_reason: task.blocked_reason ?? '',
      comment: '',
    });
    setDetailLoading(true);
    try {
      const detail = await aiTaskService.get(task.id);
      setSelected(detail);
      setDraft({
        status: detail.status,
        result_url: detail.result_url ?? '',
        blocked_reason: detail.blocked_reason ?? '',
        comment: '',
      });
    } catch {
      setError('작업 상세를 불러오지 못했습니다.');
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshDetail = async (id) => {
    await load();
    const detail = await aiTaskService.get(id);
    setSelected(detail);
    setDraft((d) => ({
      ...d,
      status: detail.status,
      result_url: detail.result_url ?? '',
      blocked_reason: detail.blocked_reason ?? '',
    }));
  };

  const submitCreate = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || busy) return;
    setBusy(true);
    try {
      await aiTaskService.create(ceoOnly
        ? { ...form, source: 'ceo' }
        : { ...form, ceo_directive_id: ceoDirectiveId || undefined });
      setForm({ title: '', description: '', owner_login_id: '', due_date: '' });
      setCreateOpen(false);
      await load();
    } catch {
      setError('작업을 등록하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  };

  const saveDetail = async () => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await aiTaskService.update(selected.id, {
        status: draft.status,
        result_url: draft.result_url,
        blocked_reason: draft.blocked_reason,
      });
      await refreshDetail(selected.id);
    } catch {
      setError('저장하지 못했습니다. 담당 본인과 진달래·용가리·관리자만 수정할 수 있습니다.');
    } finally {
      setBusy(false);
    }
  };

  const addComment = async (e) => {
    if (e) e.preventDefault();
    if (!selected || !draft.comment.trim() || busy) return;
    setBusy(true);
    try {
      await aiTaskService.comment(selected.id, draft.comment.trim());
      setDraft((d) => ({ ...d, comment: '' }));
      await refreshDetail(selected.id);
    } catch {
      setError('코멘트를 남기지 못했습니다.');
    } finally {
      setBusy(false);
    }
  };

  const renderCards = (extraClass = '') => (
    <ul className={`gw-tasks-cards ${extraClass}`}>
      {tasks.map((t) => (
        <li key={t.id}>
          <button type="button" className="gw-tasks-card" onClick={() => openDetail(t)}>
            <div className="gw-tasks-card-head">
              <StatusBadge status={t.status} />
              <span className="gw-tasks-card-no">{t.task_no}</span>
              {isCeoRelated(t) && <CeoBadge />}
            </div>
            <div className="gw-tasks-card-title">{shortTitle(t)}</div>
            <div className="gw-tasks-card-meta">
              <span>담당: {ownerText(t)}</span>
              <span>마감: {shortDue(t.due_date)}</span>
            </div>
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <article className="gw-page gw-tasks-page" aria-labelledby="ai-tasks-title">
      <header className="gw-page-header gw-tasks-top">
        <div>
          <h1 id="ai-tasks-title">작업 보드</h1>
          <p>목록에서 핵심만 확인하고, 항목을 클릭해 상세 내용·코멘트를 팝업으로 봅니다.</p>
        </div>
        <div className="gw-tasks-top-actions">
          <Link to="/letters" className="gw-tasks-btn-ghost" style={{ textDecoration: 'none' }}>사내레터</Link>
          <Link to="/talk" className="gw-tasks-btn-ghost" style={{ textDecoration: 'none' }}>커뮤니케이션</Link>
          <button type="button" className="gw-tasks-btn-primary" onClick={() => setCreateOpen(true)}>
            + {ceoOnly ? '새 대표 지시' : '새 작업 등록'}
          </button>
        </div>
      </header>

      {error && <div className="gw-notice gw-notice--warning" role="alert">{error}</div>}
      {ceoDirectiveId && (
        <p style={{ fontSize: 13 }}>
          대표 지시와 연결된 작업만 보고 있습니다.{' '}
          <Link to="/tasks">전체 작업 보기</Link> · <Link to="/tasks?filter=ceo">대표 지시 전체 보기</Link>
        </p>
      )}

      <div className="gw-tasks-toolbar">
        <div className="gw-tasks-toolbar-row" role="tablist" aria-label="작업 구분">
          <button
            type="button"
            role="tab"
            aria-selected={!ceoOnly && !ceoDirectiveId}
            className={`gw-tasks-btn-ghost ${!ceoOnly && !ceoDirectiveId ? 'is-active' : ''}`}
            onClick={() => setCeoTab(false)}
          >
            전체 {totalCount}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={ceoOnly}
            className={`gw-tasks-btn-ghost ${ceoOnly ? 'is-active' : ''}`}
            onClick={() => setCeoTab(true)}
          >
            대표 지시 {ceoCount}
          </button>
          <input
            type="search"
            className="gw-tasks-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="검색 (작업번호·작업명·담당)"
            aria-label="작업 검색"
          />
          <select
            className="gw-tasks-select"
            value={ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value)}
            aria-label="담당 AI"
          >
            <option value="">담당 전체</option>
            {owners.map((o) => (
              <option key={o.owner_login_id || '__unassigned__'} value={o.owner_login_id || '__unassigned__'}>
                {o.owner_display_name || o.owner_label || o.owner_login_id || '미배정'} ({o.n})
              </option>
            ))}
          </select>
        </div>

        <div className="gw-tasks-toolbar-row">
          {['', ...STATUSES].map((s) => (
            <button
              key={s || 'all'}
              type="button"
              aria-pressed={statusFilter === s}
              className={`gw-tasks-btn-ghost ${statusFilter === s ? 'is-active' : ''}`}
              onClick={() => setStatusFilter(s)}
            >
              {s || '상태 전체'}{s ? ` ${counts[s] ?? 0}` : ''}
            </button>
          ))}
          <span className="gw-tasks-view-switch">
            <button
              type="button"
              aria-pressed={view === 'table'}
              className={`gw-tasks-btn-ghost ${view === 'table' ? 'is-active' : ''}`}
              onClick={() => setView('table')}
            >
              표
            </button>
            <button
              type="button"
              aria-pressed={view === 'card'}
              className={`gw-tasks-btn-ghost ${view === 'card' ? 'is-active' : ''}`}
              onClick={() => setView('card')}
            >
              카드
            </button>
          </span>
        </div>
      </div>

      {tasks.length === 0 ? (
        <p style={{ color: '#64748b', padding: '24px 0', textAlign: 'center' }}>
          {ceoOnly ? '표시할 대표 지시가 없습니다.' : '표시할 작업이 없습니다.'}
        </p>
      ) : view === 'table' ? (
        <>
          <div className="gw-tasks-table-wrap">
            <table className="gw-tasks-table">
              <thead>
                <tr>
                  <th className="gw-tasks-col-no">작업번호</th>
                  <th className="gw-tasks-col-title">작업명</th>
                  <th className="gw-tasks-col-owner">담당</th>
                  <th className="gw-tasks-col-status">상태</th>
                  <th className="gw-tasks-col-due">마감</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((t) => (
                  <tr
                    key={t.id}
                    className="gw-tasks-row"
                    tabIndex={0}
                    onClick={() => openDetail(t)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openDetail(t);
                      }
                    }}
                  >
                    <td className="gw-tasks-col-no">{t.task_no}</td>
                    <td className="gw-tasks-col-title">
                      <div className="gw-tasks-title-line">
                        <span className="gw-tasks-title-text" title={t.title}>{shortTitle(t)}</span>
                        {isCeoRelated(t) && <CeoBadge />}
                      </div>
                    </td>
                    <td className="gw-tasks-col-owner">{ownerText(t)}</td>
                    <td className="gw-tasks-col-status"><StatusBadge status={t.status} /></td>
                    <td className="gw-tasks-col-due">{shortDue(t.due_date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* 모바일(<=720px)에서는 표 대신 넘침 없는 컴팩트 카드 목록 자동 표시 */}
          <div className="gw-tasks-mobile-cards" style={{ display: 'none' }}>
            {renderCards()}
          </div>
        </>
      ) : (
        renderCards()
      )}

      {/* 상세 보기 팝업 모달 */}
      {selected && (
        <div
          className="gw-tasks-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelected(null);
          }}
        >
          <section
            className="gw-tasks-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="task-modal-title"
          >
            <div className="gw-tasks-modal-header">
              <div className="gw-tasks-modal-title-group">
                <div className="gw-tasks-modal-badges">
                  <StatusBadge status={selected.status} />
                  <strong style={{ fontSize: 13, color: '#475569' }}>{selected.task_no}</strong>
                  {isCeoRelated(selected) && <CeoBadge />}
                  {selected.ceo_directive_id && !isCeo(selected) && (
                    <Link to="/tasks?filter=ceo" onClick={() => setSelected(null)} style={{ fontSize: 12 }}>
                      대표 지시 전체 보기
                    </Link>
                  )}
                </div>
                <h2 id="task-modal-title" className="gw-tasks-modal-title">{selected.title}</h2>
              </div>
              <button type="button" className="gw-tasks-modal-close" onClick={() => setSelected(null)}>
                닫기 ✕
              </button>
            </div>

            <div className="gw-tasks-modal-body">
              <div className="gw-tasks-meta-bar">
                <span><strong>담당</strong> {ownerText(selected)}</span>
                <span><strong>마감</strong> {shortDue(selected.due_date)}</span>
                <span><strong>등록</strong> {fmt(selected.created_at)}</span>
                <span><strong>갱신</strong> {fmt(selected.updated_at)}</span>
              </div>

              {detailLoading && <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>최신 상세를 불러오는 중…</p>}

              {selected.description && (
                <div className="gw-tasks-section">
                  <p className="gw-tasks-section-label">지시문 · 상세</p>
                  <p className="gw-tasks-desc-box">{selected.description}</p>
                </div>
              )}

              {selected.blocked_reason && (
                <div className="gw-tasks-section">
                  <p className="gw-tasks-section-label">막힌 점</p>
                  <p className="gw-tasks-blocked-box">{selected.blocked_reason}</p>
                </div>
              )}

              {selected.result_url && (
                <div className="gw-tasks-section">
                  <p className="gw-tasks-section-label">결과물 링크</p>
                  <a href={selected.result_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13.5, wordBreak: 'break-all' }}>
                    {/drive\.google\.com|docs\.google\.com/.test(selected.result_url) ? 'Google Drive 결과물 열기 ↗' : selected.result_url}
                  </a>
                </div>
              )}

              <div className="gw-tasks-section">
                <p className="gw-tasks-section-label">상태 · 결과 · 막힌 점 수정</p>
                <div className="gw-tasks-edit-grid">
                  <select
                    value={draft.status}
                    disabled={busy || !selected.can_edit}
                    aria-label="상태"
                    onChange={(e) => setDraft({ ...draft, status: e.target.value })}
                  >
                    {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                  <input
                    value={draft.result_url}
                    placeholder="결과 링크 (URL)"
                    aria-label="결과 링크"
                    disabled={!selected.can_edit}
                    onChange={(e) => setDraft({ ...draft, result_url: e.target.value })}
                  />
                  <input
                    value={draft.blocked_reason}
                    placeholder="막힌 점 (없으면 비움)"
                    aria-label="막힌 점"
                    disabled={!selected.can_edit}
                    style={{ gridColumn: '1 / -1' }}
                    onChange={(e) => setDraft({ ...draft, blocked_reason: e.target.value })}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {!selected.can_edit ? (
                    <span style={{ color: '#64748b', fontSize: 12.5 }}>
                      수정은 담당 본인과 진달래·용가리·관리자만 가능합니다. 코멘트는 누구나 남길 수 있습니다.
                    </span>
                  ) : <span />}
                  <button type="button" className="gw-tasks-btn-primary" disabled={busy || !selected.can_edit} onClick={saveDetail}>
                    저장
                  </button>
                </div>
              </div>

              <div className="gw-tasks-section">
                <p className="gw-tasks-section-label">코멘트 · 이력</p>
                {(selected.events ?? []).length === 0 && selected.comment && (
                  <p className="gw-tasks-desc-box">{selected.comment}</p>
                )}
                {(selected.events ?? []).length > 0 && (
                  <ul className="gw-tasks-events">
                    {(selected.events ?? []).map((ev) => (
                      <li key={ev.id} className="gw-tasks-event-item">
                        <div className="gw-tasks-event-meta">
                          {fmt(ev.created_at)} · {ev.actor_login_id || '-'} · {ev.kind}
                        </div>
                        {ev.body && <div style={{ whiteSpace: 'pre-wrap' }}>{ev.body}</div>}
                      </li>
                    ))}
                  </ul>
                )}
                <form className="gw-tasks-comment-form" onSubmit={addComment}>
                  <input
                    value={draft.comment}
                    placeholder="코멘트 남기기 (긴 원문은 Google Drive에 두고 핵심 요약 + 링크만)"
                    aria-label="코멘트"
                    onChange={(e) => setDraft({ ...draft, comment: e.target.value })}
                  />
                  <button type="submit" className="gw-tasks-btn-primary" disabled={busy || !draft.comment.trim()}>
                    코멘트 등록
                  </button>
                </form>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* 새 작업 등록 팝업 모달 */}
      {createOpen && (
        <div
          className="gw-tasks-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCreateOpen(false);
          }}
        >
          <section className="gw-tasks-modal" role="dialog" aria-modal="true" aria-labelledby="task-create-title">
            <div className="gw-tasks-modal-header">
              <h2 id="task-create-title" className="gw-tasks-modal-title">
                {ceoOnly ? '새 대표 지시 등록' : '새 작업 등록'}
              </h2>
              <button type="button" className="gw-tasks-modal-close" onClick={() => setCreateOpen(false)}>
                닫기 ✕
              </button>
            </div>
            <div className="gw-tasks-modal-body">
              <form className="gw-tasks-create-form" onSubmit={submitCreate}>
                <input
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="작업명 (필수)"
                  required
                />
                <textarea
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="지시문 · 상세 내용 (1,000자 이상 긴 원문은 Google Drive에 두고 요약 + 링크만)"
                  rows={4}
                />
                <div className="gw-tasks-create-row">
                  <input
                    value={form.owner_login_id}
                    onChange={(e) => setForm({ ...form, owner_login_id: e.target.value })}
                    placeholder="담당 AI 아이디 (비우면 나)"
                    aria-label="담당 AI 아이디"
                  />
                  <input
                    value={form.due_date}
                    onChange={(e) => setForm({ ...form, due_date: e.target.value })}
                    placeholder="마감 (예: 2026-12-23)"
                    aria-label="마감"
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button type="button" className="gw-tasks-btn-ghost" onClick={() => setCreateOpen(false)}>취소</button>
                  <button type="submit" className="gw-tasks-btn-primary" disabled={busy}>등록</button>
                </div>
              </form>
            </div>
          </section>
        </div>
      )}
    </article>
  );
}
