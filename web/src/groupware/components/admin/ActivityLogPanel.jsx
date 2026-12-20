import { useCallback, useEffect, useState } from 'react';
import { listActivityLogs } from '../../services/activityService.js';

function formatKst(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const k = new Date(d.getTime() + 9 * 3600_000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${k.getUTCFullYear()}-${pad(k.getUTCMonth() + 1)}-${pad(k.getUTCDate())} ${pad(k.getUTCHours())}:${pad(k.getUTCMinutes())}:${pad(k.getUTCSeconds())}`;
}

export default function ActivityLogPanel({ selfOnly = false } = {}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [userId, setUserId] = useState('');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const res = await listActivityLogs({
        scope: selfOnly ? 'self' : '',
        userId: selfOnly ? '' : userId,
        kind,
        q: q.trim(),
        limit: selfOnly ? 80 : 150,
      });
      setData(res);
    } catch (e) {
      setError(e?.message || '활동 로그를 불러오지 못했습니다.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [selfOnly, userId, kind, q]);

  useEffect(() => { load(); }, [load]);

  // 패널을 열어 둔 동안의 내 활동(활동 로그 진입 기록 포함)도 바로 보이게 주기적으로 다시 불러온다.
  // 진입 직후 기록이 조회보다 늦게 저장되는 경우를 위해 2초 뒤 한 번 더 불러온다.
  useEffect(() => {
    const first = setTimeout(() => load(true), 2000);
    const timer = setInterval(() => load(true), 10000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [load]);

  const summary = data?.summary || { todayTotal: 0, todayActions: 0, todayPageViews: 0, todayActiveUsers: 0 };
  const rows = data?.rows || [];
  const members = data?.members || [];
  const canViewAll = !selfOnly && Boolean(data?.canViewAll);

  return (
    <section className="gw-admin-section" aria-labelledby="admin-activity-log-title" style={selfOnly ? { marginTop: 22 } : undefined}>
      <div className="gw-admin-section-heading">
        <div>
          <h2 id="admin-activity-log-title">{selfOnly ? '내 활동 기록' : '사용자 활동 로그 (페이지 이동 · 업무 행동)'}</h2>
          <p>
            {selfOnly
              ? '내가 그룹웨어에서 이동한 페이지와 저장·등록·수정·발송 등 업무 행동 기록입니다.'
              : '단순 로그인·창 켜두기는 제외하고, 실제 페이지 이동과 저장·등록·수정·발송 등 전 직원 업무 행동만 시간순으로 기록합니다.'}
          </p>
        </div>
        <button className="gw-secondary-button" type="button" onClick={() => load()} disabled={loading}>
          {loading ? '불러오는 중…' : '새로고침'}
        </button>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
        {canViewAll && <span className="gw-count-badge">오늘 활동 직원 {summary.todayActiveUsers}명</span>}
        <span className="gw-count-badge">오늘 전체 {summary.todayTotal}건</span>
        <span className="gw-count-badge">업무 행동 {summary.todayActions}건</span>
        <span className="gw-count-badge">페이지 이동 {summary.todayPageViews}건</span>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
        {canViewAll && (
          <select value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="직원 필터"
            style={{ minHeight: 38, padding: '0 10px', borderRadius: 8, border: '1px solid var(--gw-border, #d7dee8)' }}>
            <option value="">전체 직원</option>
            {members.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        )}
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="활동 구분 필터"
          style={{ minHeight: 38, padding: '0 10px', borderRadius: 8, border: '1px solid var(--gw-border, #d7dee8)' }}>
          <option value="">구분 전체</option>
          <option value="action">업무 행동</option>
          <option value="page_view">페이지 이동</option>
        </select>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="활동 내용·경로·업체명 검색"
          aria-label="활동 로그 검색"
          style={{ flex: '1 1 220px', minHeight: 38, padding: '0 12px', borderRadius: 8, border: '1px solid var(--gw-border, #d7dee8)' }}
        />
      </div>

      {error && <p className="gw-notice gw-notice--warning" role="alert">{error}</p>}

      {!loading && rows.length === 0 && (
        <p className="gw-crm-small">조건에 맞는 활동 기록이 없습니다. 페이지를 이동하거나 업무를 저장하면 바로 쌓입니다.</p>
      )}

      {rows.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '2px solid var(--gw-border, #e2e8f0)', textAlign: 'left', color: 'var(--gw-muted, #64748b)' }}>
                <th style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>시각 (KST)</th>
                {canViewAll && <th style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>직원</th>}
                <th style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>구분</th>
                <th style={{ padding: '8px 10px' }}>활동 내용</th>
                <th style={{ padding: '8px 10px' }}>상세 / 경로</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} style={{ borderBottom: '1px solid var(--gw-border, #eef2f6)' }}>
                  <td style={{ padding: '8px 10px', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: 'var(--gw-muted, #64748b)' }}>
                    {formatKst(r.createdAt)}
                  </td>
                  {canViewAll && <td style={{ padding: '8px 10px', whiteSpace: 'nowrap', fontWeight: 600 }}>{r.userLabel}</td>}
                  <td style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>
                    <span style={{
                      display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11.5, fontWeight: 700,
                      background: r.kind === 'action' ? '#dbeafe' : '#f1f5f9',
                      color: r.kind === 'action' ? '#1d4ed8' : '#475569',
                    }}>
                      {r.kind === 'action' ? '업무 행동' : '페이지 이동'}
                    </span>
                  </td>
                  <td style={{ padding: '8px 10px', fontWeight: 600 }}>{r.actionLabel}</td>
                  <td style={{ padding: '8px 10px', color: 'var(--gw-muted, #64748b)', wordBreak: 'break-all' }}>
                    {r.detail ? `${r.detail}` : r.path}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
