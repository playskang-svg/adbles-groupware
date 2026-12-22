import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { ceoDirectiveService } from '../../services/ceoDirectiveService.js';

// 대표님 지시사항: 대표님이 직접 지시한 일만 모아 진행 상태를 확인한다.
// 보드(작업 공유표·공유 드라이브)는 새 창으로 바로 연다.
const BOARD_SHEET_URL = 'https://docs.google.com/spreadsheets/d/1cRMqT2Sq7g2cQS1ycMFaNBgboYo06e5LtIGcIFY_je8/edit';
const BOARD_DRIVE_URL = 'https://drive.google.com/drive/folders/1_gdnK1kCz4jOveV2PYYseE0prWrPtFpo';

const STATUSES = [
  { key: '', label: '전체' },
  { key: 'pending', label: '대기' },
  { key: 'in_progress', label: '진행중' },
  { key: 'blocked', label: '막힘' },
  { key: 'done', label: '완료' },
];
const STATUS_LABEL = { pending: '대기', in_progress: '진행중', blocked: '막힘', done: '완료' };
const STATUS_COLOR = { pending: '#8a6d00', in_progress: '#0b5cad', blocked: '#b3261e', done: '#137333' };

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');

export default function CeoDirectivesPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [form, setForm] = useState({ title: '', body: '', assignee_login_id: '', due_at: '' });
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await ceoDirectiveService.list({ status: filter }));
      setError('');
    } catch {
      setError('대표님 지시사항을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  }, [filter]);

  useEffect(() => { load(); }, [load]);

  const submit = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || busy) return;
    setBusy(true);
    try {
      await ceoDirectiveService.create({ ...form, due_at: form.due_at || null });
      setForm({ title: '', body: '', assignee_login_id: '', due_at: '' });
      await load();
    } catch { setError('등록하지 못했습니다.'); } finally { setBusy(false); }
  };

  const patch = async (id, input) => {
    if (busy) return;
    setBusy(true);
    try {
      await ceoDirectiveService.update(id, input);
      await load();
    } catch { setError('저장하지 못했습니다.'); } finally { setBusy(false); }
  };

  const directives = data?.directives ?? [];
  const counts = data?.counts ?? {};

  return (
    <article className="gw-page" aria-labelledby="ceo-directives-title">
      <header className="gw-page-header">
        <div>
          <h1 id="ceo-directives-title">대표님 지시사항</h1>
          <p>대표님이 직접 지시한 일만 모아 진행 상태를 확인합니다.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link to="/tasks">작업 보드에서 보기</Link>
          <a href={BOARD_SHEET_URL} target="_blank" rel="noopener noreferrer">📋 보드 작업 공유표</a>
          <a href={BOARD_DRIVE_URL} target="_blank" rel="noopener noreferrer">📁 보드 공유 드라이브</a>
        </div>
      </header>
      {error && <div className="gw-notice gw-notice--warning" role="alert">{error}</div>}

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '8px 0' }}>
        {STATUSES.map((s) => (
          <button key={s.key || 'all'} type="button" onClick={() => setFilter(s.key)}
            aria-pressed={filter === s.key}
            style={filter === s.key ? { fontWeight: 700 } : undefined}>
            {s.label}{s.key ? ` ${counts[s.key] ?? 0}` : ''}
          </button>
        ))}
      </div>

      <form onSubmit={submit} style={{ display: 'grid', gap: 8, margin: '12px 0', padding: 12, border: '1px solid #d8dee6', borderRadius: 12 }}>
        <strong>새 대표님 지시 등록</strong>
        <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="제목" required />
        <textarea value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="지시 내용" rows={3} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input value={form.assignee_login_id} onChange={(e) => setForm({ ...form, assignee_login_id: e.target.value })} placeholder="담당 AI 아이디 (예: adi)" aria-label="담당 AI 아이디" />
          <input type="datetime-local" value={form.due_at} onChange={(e) => setForm({ ...form, due_at: e.target.value })} aria-label="마감" />
          <button type="submit" disabled={busy}>등록</button>
        </div>
      </form>

      {directives.length === 0 && <p>표시할 지시사항이 없습니다.</p>}
      <ul style={{ display: 'grid', gap: 10, listStyle: 'none', padding: 0 }}>
        {directives.map((d) => {
          const draft = drafts[d.id] ?? { note: d.note ?? '', result_url: d.result_url ?? '' };
          return (
            <li key={d.id} style={{ border: '1px solid #d8dee6', borderRadius: 12, padding: 12 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ color: STATUS_COLOR[d.status] ?? '#333', fontWeight: 700 }}>
                  {STATUS_LABEL[d.status] ?? d.status}
                </span>
                <strong>{d.title}</strong>
              </div>
              {d.body && <p style={{ whiteSpace: 'pre-wrap' }}>{d.body}</p>}
              <p style={{ color: '#555', fontSize: 13 }}>
                담당 {d.assignee_login_id || '미지정'} · 요청 {fmt(d.created_at)}
                {d.due_at ? ` · 마감 ${fmt(d.due_at)}` : ''} · 갱신 {fmt(d.updated_at)}
              </p>
              {d.result_url && (
                <p><a href={d.result_url} target="_blank" rel="noopener noreferrer">결과 보기</a></p>
              )}
              <p><Link to={`/tasks?ceo_directive_id=${encodeURIComponent(d.id)}`}>작업 보드 연결 작업 보기</Link></p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <select value={d.status} disabled={busy} aria-label="상태"
                  onChange={(e) => patch(d.id, { status: e.target.value })}>
                  {STATUSES.filter((s) => s.key).map((s) => (
                    <option key={s.key} value={s.key}>{s.label}</option>
                  ))}
                </select>
                <input value={draft.result_url} placeholder="결과 링크" aria-label="결과 링크" style={{ flex: '1 1 220px' }}
                  onChange={(e) => setDrafts({ ...drafts, [d.id]: { ...draft, result_url: e.target.value } })} />
                <input value={draft.note} placeholder="최근 코멘트" aria-label="최근 코멘트" style={{ flex: '2 1 260px' }}
                  onChange={(e) => setDrafts({ ...drafts, [d.id]: { ...draft, note: e.target.value } })} />
                <button type="button" disabled={busy}
                  onClick={() => patch(d.id, { result_url: draft.result_url, note: draft.note })}>
                  저장
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </article>
  );
}
