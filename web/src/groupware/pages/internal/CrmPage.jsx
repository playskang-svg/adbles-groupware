import { useCallback, useEffect, useState } from 'react';

import { crmService } from '../../services/crmService.js';

// 영업 CRM: 그룹웨어 서버가 노션 API로 가져온 데이터를 여기서 보고 입력한다.
// 노션 로그인 화면은 나오지 않는다. 토큰이 등록되지 않았으면 서버가 그 사실을 알려 준다.
const TABS = [
  ['targets', '영업 타겟'],
  ['records', '진행 기록'],
  ['contracts', '계약 관리'],
];
const TARGET_COLS = ['고객사', '단계', '담당 직원', '업종', '관심 상품', '고객 담당자', '연락처', '예상 금액', '다음 연락일', '다음 할 일', '영업전략', '우선순위'];

export default function CrmPage() {
  const [tab, setTab] = useState('targets');
  const [rows, setRows] = useState(null);
  const [stages, setStages] = useState([]);
  const [owners, setOwners] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ 고객사: '', 단계: '발굴', '담당 직원': '미배정', '다음 연락일': '', 영업전략: '' });
  const [savingId, setSavingId] = useState('');

  const load = useCallback((which = tab) => {
    setRows(null); setError('');
    const request = which === 'targets' ? crmService.targets() : which === 'records' ? crmService.records() : crmService.contracts();
    request
      .then((data) => {
        setRows(data.rows || []);
        if (data.stages) setStages(data.stages);
        if (data.owners) setOwners(data.owners);
      })
      .catch((problem) => {
        setRows([]);
        setError(problem?.message || 'CRM 데이터를 불러오지 못했습니다.');
      });
  }, [tab]);

  useEffect(() => { load(tab); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = async (event) => {
    event.preventDefault();
    if (!form.고객사.trim()) { setError('고객사를 적으세요.'); return; }
    try {
      await crmService.addTarget(form);
      setAdding(false);
      setForm({ 고객사: '', 단계: '발굴', '담당 직원': '미배정', '다음 연락일': '', 영업전략: '' });
      setNotice('영업 타겟을 추가했습니다.');
      load('targets');
    } catch (problem) { setError(problem?.message || '추가하지 못했습니다.'); }
  };

  const update = async (row, patch) => {
    setSavingId(row.id); setError('');
    try {
      const saved = await crmService.updateTarget(row.id, patch);
      setRows((list) => (list || []).map((r) => (r.id === saved.id ? saved : r)));
      setNotice('저장했습니다.');
    } catch (problem) {
      setError(problem?.message || '저장하지 못했습니다.');
      load('targets');
    } finally { setSavingId(''); }
  };

  const columns = tab === 'targets'
    ? TARGET_COLS
    : [...new Set((rows || []).flatMap((r) => Object.keys(r.props)))].filter((c) => (rows || []).some((r) => r.props[c]));

  return (
    <div className="gw-page gw-crm-page">
      <header className="gw-page-header">
        <div>
          <h1>영업 CRM</h1>
          <p>노션 영업 CRM을 그룹웨어에서 보고 입력합니다.</p>
        </div>
        {tab === 'targets' && (
          <button type="button" className="gw-primary-button" onClick={() => setAdding((v) => !v)}>업체 추가</button>
        )}
      </header>

      <div className="gw-letter-tabs" role="tablist" aria-label="CRM 목록">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'is-on' : ''} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
        <button type="button" onClick={() => load(tab)}>새로고침</button>
      </div>

      {notice && <div className="gw-notice" role="status">{notice}</div>}
      {error && <div className="gw-notice gw-notice--warning" role="alert">{error}</div>}

      {adding && tab === 'targets' && (
        <form className="gw-crm-add" onSubmit={add}>
          <label>고객사
            <input type="text" value={form.고객사} onChange={(e) => setForm({ ...form, 고객사: e.target.value })} placeholder="업체 이름" />
          </label>
          <label>단계
            <select value={form.단계} onChange={(e) => setForm({ ...form, 단계: e.target.value })}>
              {stages.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label>담당 직원
            <select value={form['담당 직원']} onChange={(e) => setForm({ ...form, '담당 직원': e.target.value })}>
              {owners.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
          <label>다음 연락일
            <input type="date" value={form['다음 연락일']} onChange={(e) => setForm({ ...form, '다음 연락일': e.target.value })} />
          </label>
          <label className="gw-crm-add-wide">영업전략
            <input type="text" value={form.영업전략} onChange={(e) => setForm({ ...form, 영업전략: e.target.value })} placeholder="어떻게 접근할지 짧게" />
          </label>
          <div className="gw-letter-actions">
            <button type="submit" className="gw-primary-button">추가</button>
            <button type="button" className="gw-secondary-button" onClick={() => setAdding(false)}>취소</button>
          </div>
        </form>
      )}

      <div className="gw-crm-tablewrap">
        <table className="gw-crm-table">
          <thead>
            <tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr>
          </thead>
          <tbody>
            {rows === null && <tr><td colSpan={columns.length || 1}>불러오는 중…</td></tr>}
            {rows?.length === 0 && !error && <tr><td colSpan={columns.length || 1}>아직 등록된 내용이 없습니다.</td></tr>}
            {(rows || []).map((row) => (
              <tr key={row.id}>
                {columns.map((col) => (
                  <td key={col}>
                    {tab === 'targets' && col === '단계' ? (
                      <select
                        value={row.props[col] || ''} disabled={savingId === row.id} aria-label={`${row.props['고객사']} 단계`}
                        onChange={(e) => update(row, { 단계: e.target.value })}
                      >
                        {!stages.includes(row.props[col]) && <option value={row.props[col] || ''}>{row.props[col] || '선택'}</option>}
                        {stages.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    ) : tab === 'targets' && col === '영업전략' ? (
                      <input
                        type="text" defaultValue={row.props[col] || ''} disabled={savingId === row.id}
                        aria-label={`${row.props['고객사']} 영업전략`} placeholder="영업전략"
                        onBlur={(e) => { if (e.target.value !== (row.props[col] || '')) update(row, { 영업전략: e.target.value }); }}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                      />
                    ) : tab === 'targets' && col === '다음 연락일' ? (
                      <input
                        type="date" value={(row.props[col] || '').slice(0, 10)} disabled={savingId === row.id}
                        aria-label={`${row.props['고객사']} 다음 연락일`}
                        onChange={(e) => update(row, { '다음 연락일': e.target.value })}
                      />
                    ) : (row.props[col] || '')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
