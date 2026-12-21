import { useCallback, useEffect, useState } from 'react';

import { workOrderService } from '../../services/workOrderService.js';

// 작업지시서: 등록된 지시를 보고, 상태(작업 전/작업 중/완료)와 댓글로 건별 진행을 확인한다.
const STATUSES = [
  { key: '', label: '전체' },
  { key: 'pending', label: '작업 전' },
  { key: 'in_progress', label: '작업 중' },
  { key: 'done', label: '완료' },
];
const STATUS_LABEL = { pending: '작업 전', in_progress: '작업 중', done: '완료' };
const STATUS_COLOR = { pending: '#8a6d00', in_progress: '#0b5cad', done: '#137333' };

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');

export default function WorkOrdersPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [mine, setMine] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState({ title: '', body: '', assignee_login_id: '', due_at: '' });
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await workOrderService.list({ status: filter, assignee: mine ? 'me' : '' });
      setData(res);
      setError('');
    } catch {
      setError('작업지시서를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  }, [filter, mine]);

  useEffect(() => { load(); }, [load]);

  const openDetail = async (id) => {
    setSelectedId(id);
    setDetail(null);
    try { setDetail(await workOrderService.detail(id)); } catch { setError('상세를 불러오지 못했습니다.'); }
  };

  const refreshDetail = async () => {
    if (selectedId) setDetail(await workOrderService.detail(selectedId));
    await load();
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || busy) return;
    setBusy(true);
    try {
      const created = await workOrderService.create({ ...form, due_at: form.due_at || null });
      setForm({ title: '', body: '', assignee_login_id: '', due_at: '' });
      await load();
      await openDetail(created.id);
    } catch { setError('등록하지 못했습니다.'); } finally { setBusy(false); }
  };

  const changeStatus = async (status) => {
    if (!detail || busy) return;
    setBusy(true);
    try {
      await workOrderService.update(detail.id, { status });
      await refreshDetail();
    } catch { setError('상태를 바꾸지 못했습니다.'); } finally { setBusy(false); }
  };

  const changeAssignee = async (loginId) => {
    if (!detail || busy) return;
    setBusy(true);
    try {
      await workOrderService.update(detail.id, { assignee_login_id: loginId });
      await refreshDetail();
    } catch { setError('담당자를 바꾸지 못했습니다.'); } finally { setBusy(false); }
  };

  const submitComment = async (e) => {
    e.preventDefault();
    if (!detail || !comment.trim() || busy) return;
    setBusy(true);
    try {
      await workOrderService.comment(detail.id, comment.trim());
      setComment('');
      await refreshDetail();
    } catch { setError('댓글을 남기지 못했습니다.'); } finally { setBusy(false); }
  };

  const orders = data?.work_orders ?? [];
  const members = data?.members ?? [];
  const counts = data?.counts ?? {};

  return (
    <article className="gw-page" aria-labelledby="work-orders-title">
      <header className="gw-page-header">
        <div>
          <h1 id="work-orders-title">작업지시서</h1>
          <p>등록된 지시를 보고 작업합니다. 상태와 댓글로 건별 진행을 확인하세요.</p>
        </div>
      </header>
      {error && <div className="gw-notice gw-notice--warning" role="alert">{error}</div>}

      <form onSubmit={submit} style={{ display: 'grid', gap: 8, margin: '12px 0', padding: 12, border: '1px solid #d8dee6', borderRadius: 12 }}>
        <strong>새 작업지시서 등록</strong>
        <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="제목" required />
        <textarea value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="작업 내용" rows={4} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select value={form.assignee_login_id} onChange={(e) => setForm({ ...form, assignee_login_id: e.target.value })} aria-label="담당자">
            <option value="">담당자 미지정</option>
            {members.map((m) => <option key={m.id} value={m.login_id}>{m.display_name} ({m.login_id})</option>)}
          </select>
          <input type="datetime-local" value={form.due_at} onChange={(e) => setForm({ ...form, due_at: e.target.value })} aria-label="마감" />
          <button type="submit" disabled={busy}>등록</button>
        </div>
      </form>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '8px 0' }}>
        {STATUSES.map((s) => (
          <button key={s.key} type="button" onClick={() => setFilter(s.key)} aria-pressed={filter === s.key}
            style={{ fontWeight: filter === s.key ? 700 : 400 }}>
            {s.label}{s.key ? ` ${counts[s.key] ?? 0}` : ''}
          </button>
        ))}
        <label><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> 내 담당만</label>
        <button type="button" onClick={load}>새로고침</button>
      </div>

      {!data && !error && <p className="gw-empty-state" role="status">불러오는 중…</p>}
      {data && orders.length === 0 && <p className="gw-empty-state">등록된 작업지시서가 없습니다.</p>}

      <div style={{ display: 'grid', gap: 8 }}>
        {orders.map((o) => (
          <button key={o.id} type="button" onClick={() => openDetail(o.id)}
            style={{ textAlign: 'left', padding: 12, border: `1px solid ${selectedId === o.id ? '#0b5cad' : '#d8dee6'}`, borderRadius: 12, background: 'transparent', cursor: 'pointer' }}>
            <span style={{ color: STATUS_COLOR[o.status], fontWeight: 700 }}>[{STATUS_LABEL[o.status]}]</span>{' '}
            <strong>{o.title}</strong>
            <div style={{ fontSize: 13, opacity: 0.8, marginTop: 4 }}>
              담당 {o.assignee_name || '미지정'} · 등록 {o.creator_name || o.creator_login_id} · {fmt(o.created_at)}
              {o.due_at ? ` · 마감 ${fmt(o.due_at)}` : ''} · 댓글 {o.comment_count}
            </div>
          </button>
        ))}
      </div>

      {selectedId && (
        <section style={{ marginTop: 16, padding: 12, border: '1px solid #d8dee6', borderRadius: 12 }} aria-label="작업지시서 상세">
          {!detail && <p role="status">상세 불러오는 중…</p>}
          {detail && (
            <>
              <h2 style={{ margin: '0 0 4px' }}>
                <span style={{ color: STATUS_COLOR[detail.status] }}>[{STATUS_LABEL[detail.status]}]</span> {detail.title}
              </h2>
              <p style={{ fontSize: 13, opacity: 0.8 }}>
                담당 {detail.assignee_name || '미지정'} · 등록 {detail.creator_name || detail.creator_login_id} · {fmt(detail.created_at)}
                {detail.started_at ? ` · 시작 ${fmt(detail.started_at)}` : ''}
                {detail.completed_at ? ` · 완료 ${fmt(detail.completed_at)}` : ''}
                {detail.due_at ? ` · 마감 ${fmt(detail.due_at)}` : ''}
              </p>
              <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>{detail.body || '(내용 없음)'}</pre>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0' }}>
                {STATUSES.slice(1).map((s) => (
                  <button key={s.key} type="button" disabled={busy || detail.status === s.key} onClick={() => changeStatus(s.key)}>
                    {s.label}로 변경
                  </button>
                ))}
                <select value={detail.assignee_login_id ?? ''} onChange={(e) => changeAssignee(e.target.value)} aria-label="담당자 변경">
                  <option value="">담당자 미지정</option>
                  {members.map((m) => <option key={m.id} value={m.login_id}>{m.display_name} ({m.login_id})</option>)}
                </select>
              </div>
              <h3>댓글·진행 기록</h3>
              <div style={{ display: 'grid', gap: 6 }}>
                {(detail.comments ?? []).map((c) => (
                  <div key={c.id} style={{ fontSize: 14, opacity: c.kind === 'status' ? 0.75 : 1 }}>
                    <strong>{c.author_name || c.author_login_id}</strong> <span style={{ opacity: 0.7 }}>{fmt(c.created_at)}</span>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{c.body}</div>
                  </div>
                ))}
                {(detail.comments ?? []).length === 0 && <p>아직 기록이 없습니다.</p>}
              </div>
              <form onSubmit={submitComment} style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="댓글 남기기" style={{ flex: 1 }} />
                <button type="submit" disabled={busy}>등록</button>
              </form>
            </>
          )}
        </section>
      )}
    </article>
  );
}
