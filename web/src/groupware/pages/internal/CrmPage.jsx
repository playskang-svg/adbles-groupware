import { useCallback, useEffect, useState } from 'react';

import { crmService } from '../../services/crmService.js';

// 영업 CRM: 그룹웨어 서버가 노션 API로 가져온 데이터를 여기서 보고 입력한다.
// 노션 로그인 화면은 나오지 않는다. 토큰이 등록되지 않았으면 서버가 그 사실을 알려 준다.
// 세 탭 모두 스키마 기반 추가·수정 폼과 삭제를 지원한다. 업체 등록의 단계/다음 연락일/영업전략은 인라인 자동저장도 된다.
const TABS = [
  ['targets', '업체 등록'],
  ['records', '진행 기록'],
  ['contracts', '계약 관리'],
];
const TAB_LABEL = Object.fromEntries(TABS);
const TARGET_COLS = ['고객사', '단계', '담당 직원', '업종', '관심 상품', '고객 담당자', '연락처', '예상 금액', '다음 연락일', '다음 할 일', '영업전략', '우선순위'];

function FieldInput({ field, value, onChange }) {
  const set = (v) => onChange(field.name, v);
  if (field.type === 'select' || field.type === 'status') {
    return (
      <select value={value || ''} onChange={(e) => set(e.target.value)}>
        <option value="">선택 안 함</option>
        {value && !field.options.includes(value) && <option value={value}>{value}</option>}
        {field.options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  if (field.type === 'checkbox') {
    return (
      <select value={value || ''} onChange={(e) => set(e.target.value)}>
        <option value="">아니오</option>
        <option value="예">예</option>
      </select>
    );
  }
  const type = field.type === 'date' ? 'date'
    : field.type === 'number' ? 'number'
    : field.type === 'email' ? 'email'
    : field.type === 'url' ? 'url'
    : field.type === 'phone_number' ? 'tel'
    : 'text';
  return (
    <input
      type={type}
      value={field.type === 'date' ? (value || '').slice(0, 10) : (value || '')}
      onChange={(e) => set(e.target.value)}
      placeholder={field.type === 'multi_select' ? '쉼표로 나눠 적으세요' : field.name}
    />
  );
}

export default function CrmPage() {
  const [tab, setTab] = useState('targets');
  const [rows, setRows] = useState(null);
  const [schema, setSchema] = useState([]);
  const [stages, setStages] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState(null); // { id: ''|행id, values: {속성: 값} } null이면 폼 닫힘
  const [savingId, setSavingId] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback((which = tab) => {
    setRows(null); setError(''); setForm(null);
    crmService.list(which)
      .then((data) => {
        setRows(data.rows || []);
        setSchema(data.schema || []);
        if (data.stages) setStages(data.stages);
      })
      .catch((problem) => {
        setRows([]);
        setSchema([]);
        setError(problem?.message || 'CRM 데이터를 불러오지 못했습니다.');
      });
  }, [tab]);

  useEffect(() => { load(tab); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const editable = schema.filter((f) => f.editable);
  const titleName = schema.find((f) => f.type === 'title')?.name;

  const openAdd = () => {
    const values = {};
    for (const f of editable) values[f.name] = '';
    if (tab === 'targets') {
      if ('단계' in values) values['단계'] = '발굴';
      if ('담당 직원' in values) values['담당 직원'] = '미배정';
    }
    setForm({ id: '', values });
  };

  const openEdit = (row) => {
    const values = {};
    for (const f of editable) values[f.name] = row.props[f.name] || '';
    setForm({ id: row.id, values });
  };

  const submitForm = async (event) => {
    event.preventDefault();
    if (titleName && !String(form.values[titleName] || '').trim()) {
      setError(`${titleName}을(를) 적으세요.`);
      return;
    }
    setBusy(true); setError('');
    try {
      if (form.id) {
        const saved = await crmService.update(tab, form.id, form.values);
        setRows((list) => (list || []).map((r) => (r.id === saved.id ? saved : r)));
        setNotice('저장했습니다.');
      } else {
        await crmService.add(tab, form.values);
        setNotice(`${TAB_LABEL[tab]}에 추가했습니다.`);
        load(tab);
      }
      setForm(null);
    } catch (problem) {
      setError(problem?.message || '저장하지 못했습니다.');
    } finally { setBusy(false); }
  };

  // 업체 등록 인라인 자동저장(단계/다음 연락일/영업전략)
  const updateInline = async (row, patch) => {
    setSavingId(row.id); setError('');
    try {
      const saved = await crmService.update('targets', row.id, patch);
      setRows((list) => (list || []).map((r) => (r.id === saved.id ? saved : r)));
      setNotice('저장했습니다.');
    } catch (problem) {
      setError(problem?.message || '저장하지 못했습니다.');
      load('targets');
    } finally { setSavingId(''); }
  };

  const remove = async (row) => {
    const name = (titleName && row.props[titleName]) || '이 항목';
    if (!window.confirm(`'${name}'을(를) 삭제할까요?\n노션 휴지통으로 이동하며, 노션에서 되돌릴 수 있습니다.`)) return;
    setSavingId(row.id); setError('');
    try {
      await crmService.remove(tab, row.id);
      setRows((list) => (list || []).filter((r) => r.id !== row.id));
      if (form?.id === row.id) setForm(null);
      setNotice('삭제했습니다.');
    } catch (problem) {
      setError(problem?.message || '삭제하지 못했습니다.');
    } finally { setSavingId(''); }
  };

  const columns = tab === 'targets'
    ? TARGET_COLS.filter((c) => !schema.length || schema.some((f) => f.name === c))
    : schema.length
      ? schema.map((f) => f.name)
      : [...new Set((rows || []).flatMap((r) => Object.keys(r.props)))].filter((c) => (rows || []).some((r) => r.props[c]));

  return (
    <div className="gw-page gw-crm-page">
      <header className="gw-page-header">
        <div>
          <h1>영업 CRM</h1>
          <p>노션 영업 CRM을 그룹웨어에서 보고 입력합니다.</p>
        </div>
        <button type="button" className="gw-primary-button" onClick={() => (form && !form.id ? setForm(null) : openAdd())}>
          {tab === 'targets' ? '업체 추가' : `${TAB_LABEL[tab]} 추가`}
        </button>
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

      {form && (
        <form className="gw-crm-add" onSubmit={submitForm}>
          {editable.map((field) => (
            <label key={field.name} className={field.type === 'rich_text' ? 'gw-crm-add-wide' : undefined}>
              {field.name}{field.type === 'title' ? ' *' : ''}
              <FieldInput
                field={field}
                value={form.values[field.name]}
                onChange={(name, value) => setForm((f) => ({ ...f, values: { ...f.values, [name]: value } }))}
              />
            </label>
          ))}
          <div className="gw-letter-actions">
            <button type="submit" className="gw-primary-button" disabled={busy}>{form.id ? '저장' : '추가'}</button>
            <button type="button" className="gw-secondary-button" onClick={() => setForm(null)}>취소</button>
          </div>
        </form>
      )}

      <div className="gw-crm-tablewrap">
        <table className="gw-crm-table">
          <thead>
            <tr>{columns.map((c) => <th key={c}>{c}</th>)}<th>관리</th></tr>
          </thead>
          <tbody>
            {rows === null && <tr><td colSpan={columns.length + 1}>불러오는 중…</td></tr>}
            {rows?.length === 0 && !error && <tr><td colSpan={columns.length + 1}>아직 등록된 내용이 없습니다.</td></tr>}
            {(rows || []).map((row) => (
              <tr key={row.id}>
                {columns.map((col) => (
                  <td key={col}>
                    {tab === 'targets' && col === '단계' ? (
                      <select
                        value={row.props[col] || ''} disabled={savingId === row.id} aria-label={`${row.props['고객사']} 단계`}
                        onChange={(e) => updateInline(row, { 단계: e.target.value })}
                      >
                        {!stages.includes(row.props[col]) && <option value={row.props[col] || ''}>{row.props[col] || '선택'}</option>}
                        {stages.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    ) : tab === 'targets' && col === '영업전략' ? (
                      <input
                        type="text" defaultValue={row.props[col] || ''} disabled={savingId === row.id}
                        aria-label={`${row.props['고객사']} 영업전략`} placeholder="영업전략"
                        onBlur={(e) => { if (e.target.value !== (row.props[col] || '')) updateInline(row, { 영업전략: e.target.value }); }}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                      />
                    ) : tab === 'targets' && col === '다음 연락일' ? (
                      <input
                        type="date" value={(row.props[col] || '').slice(0, 10)} disabled={savingId === row.id}
                        aria-label={`${row.props['고객사']} 다음 연락일`}
                        onChange={(e) => updateInline(row, { '다음 연락일': e.target.value })}
                      />
                    ) : (row.props[col] || '')}
                  </td>
                ))}
                <td>
                  <button type="button" className="gw-secondary-button" disabled={savingId === row.id} onClick={() => openEdit(row)}>수정</button>
                  {' '}
                  <button type="button" className="gw-secondary-button" disabled={savingId === row.id} onClick={() => remove(row)}>삭제</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
