import { useCallback, useEffect, useMemo, useState } from 'react';

import { crmService } from '../../services/crmService.js';

// 영업 CRM: 그룹웨어 서버가 노션 API로 가져온 데이터를 여기서 보고 입력한다.
// 세 탭(업체 등록·진행 기록·계약 관리)을 한 번에 불러와 현황·업체 상세·연결 표시를 만든다.
const TABS = [
  ['targets', '업체 등록'],
  ['records', '진행 기록'],
  ['contracts', '계약 관리'],
];
const TAB_LABEL = Object.fromEntries(TABS);
const TARGET_COLS = ['고객사', '단계', '담당 직원', '업종', '관심 상품', '고객 담당자', '연락처', '예상 금액', '다음 연락일', '다음 할 일', '영업전략', '우선순위'];
const STAGE_FALLBACK = ['발굴', '첫 연락', '상담·미팅', '제안·견적', '협상', '계약 완료', '보류', '실패'];

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const addDays = (base, days) => {
  const d = new Date(`${base}T00:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const num = (v) => {
  const n = Number(String(v || '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const won = (n) => `${Math.round(n).toLocaleString('ko-KR')}원`;
const norm = (v) => String(v || '').replace(/\s+/g, '').toLowerCase();

function FieldInput({ field, value, onChange, relationOptions, autoFocus }) {
  const set = (v) => onChange(field.name, v);
  if (field.type === 'relation') {
    const selected = Array.isArray(value) ? value : value ? [value] : [];
    return (
      <select
        autoFocus={autoFocus}
        multiple
        size={Math.min(6, Math.max(3, (relationOptions || []).length))}
        value={selected}
        onChange={(e) => set([...e.target.selectedOptions].map((o) => o.value))}
        aria-label={`${field.name} 연결 업체 선택`}
      >
        {(relationOptions || []).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    );
  }
  if (field.type === 'select' || field.type === 'status') {
    return (
      <select autoFocus={autoFocus} value={value || ''} onChange={(e) => set(e.target.value)}>
        <option value="">선택 안 함</option>
        {value && !field.options.includes(value) && <option value={value}>{value}</option>}
        {field.options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  if (field.type === 'checkbox') {
    return (
      <select autoFocus={autoFocus} value={value || ''} onChange={(e) => set(e.target.value)}>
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
      autoFocus={autoFocus}
      className={autoFocus ? 'gw-crm-cell-edit' : undefined}
      type={type}
      value={field.type === 'date' ? (value || '').slice(0, 10) : (value || '')}
      onChange={(e) => set(e.target.value)}
      placeholder={field.type === 'multi_select' ? '쉼표로 나눠 적으세요' : field.name}
    />
  );
}

const CRM_CSS = `
.gw-crm-dash{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:10px 0}
.gw-crm-card{border:1px solid #d9dee6;border-radius:10px;padding:10px 12px;background:#fff;text-align:left;cursor:pointer;font:inherit}
.gw-crm-card b{display:block;font-size:20px;margin-top:2px}
.gw-crm-card span{color:#5b6575;font-size:12px}
.gw-crm-card.is-on{border-color:#2563eb;box-shadow:0 0 0 1px #2563eb inset}
.gw-crm-stages{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}
.gw-crm-chip{border:1px solid #d9dee6;background:#fff;border-radius:999px;padding:4px 10px;cursor:pointer;font:inherit;font-size:13px}
.gw-crm-chip.is-on{background:#2563eb;color:#fff;border-color:#2563eb}
.gw-crm-tools{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 10px}
.gw-crm-tools input[type=search]{min-width:200px;flex:1}
.gw-crm-tools input,.gw-crm-tools select{padding:7px 9px;border:1px solid #c9d1dd;border-radius:8px;font:inherit}
.gw-crm-tablewrap{overflow-x:auto}
.gw-crm-table th.gw-crm-check,.gw-crm-table td.gw-crm-check{position:sticky;left:0;background:#fff;z-index:2;text-align:center;width:38px;box-shadow:2px 0 4px rgba(0,0,0,.06)}
.gw-crm-table tbody tr{cursor:pointer}
.gw-crm-table tbody tr.is-selected td{background:#e8f0fe}
.gw-crm-table tbody tr.is-selected td.gw-crm-check{background:#e8f0fe}
.gw-crm-actions{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 10px;padding:8px 10px;border:1px solid #d9dee6;border-radius:10px;background:#fbfcfe}
.gw-crm-actions .gw-crm-selected{color:#374151;font-size:13px;margin-right:4px}
.gw-crm-actions button:disabled{opacity:.45;cursor:not-allowed}
.gw-crm-table td.gw-crm-editable{cursor:text}
.gw-crm-table td.gw-crm-editable:hover{box-shadow:inset 0 0 0 1px #b9c6da}
.gw-crm-cell-edit{width:100%;min-width:110px;padding:5px 7px;border:1px solid #2563eb;border-radius:6px;font:inherit;background:#fff}
.gw-crm-newrow td{color:#2563eb;cursor:pointer;font-weight:600;background:#fbfcfe}
.gw-crm-newrow:hover td{background:#e8f0fe}
.gw-crm-detail{border:1px solid #d9dee6;border-radius:12px;padding:14px;margin:0 0 12px;background:#fbfcfe}
.gw-crm-detail h2{margin:0 0 8px;font-size:18px}
.gw-crm-detail-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:6px 14px;margin-bottom:10px}
.gw-crm-detail-grid div span{color:#5b6575;font-size:12px;display:block}
.gw-crm-detail ul{margin:4px 0 10px;padding-left:18px}
.gw-crm-overdue{color:#c2410c;font-weight:600}
@media (max-width:640px){.gw-crm-tools input[type=search]{min-width:140px}.gw-crm-card b{font-size:17px}}
`;

export default function CrmPage() {
  const [tab, setTab] = useState('targets');
  const [data, setData] = useState(null); // { targets:{rows,schema,stages}, records:{...}, contracts:{...} }
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState(null); // { key, id, values, quick? }
  const [savingId, setSavingId] = useState('');
  const [busy, setBusy] = useState(false);
  const [detailId, setDetailId] = useState('');
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [dueFilter, setDueFilter] = useState(''); // '' | overdue | today | week
  const [sort, setSort] = useState('due'); // due | recent | name
  const [selectedId, setSelectedId] = useState('');
  const [editing, setEditing] = useState(null); // { rowId, col, value }
  const [addingRow, setAddingRow] = useState(false);
  const [newTitle, setNewTitle] = useState('');

  const load = useCallback(() => {
    setError('');
    Promise.all(TABS.map(([key]) => crmService.list(key).then((d) => [key, d])))
      .then((entries) => setData(Object.fromEntries(entries)))
      .catch((problem) => {
        setData({ targets: { rows: [], schema: [] }, records: { rows: [], schema: [] }, contracts: { rows: [], schema: [] } });
        setError(problem?.message || 'CRM 데이터를 불러오지 못했습니다.');
      });
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setSelectedId(''); setEditing(null); setAddingRow(false); setNewTitle(''); }, [tab]);

  const rowsOf = (key) => data?.[key]?.rows || [];
  const schemaOf = (key) => data?.[key]?.schema || [];
  const titleNameOf = (key) => schemaOf(key).find((f) => f.type === 'title')?.name;
  const companyName = (row) => row.props[titleNameOf('targets')] || row.props['고객사'] || '(이름 없음)';
  const companyById = useMemo(
    () => Object.fromEntries(rowsOf('targets').map((r) => [r.id, r])),
    [data], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const relationOptions = (field) => rowsOf(field.relationKey || 'targets').map((r) => ({
    id: r.id,
    label: r.props[titleNameOf(field.relationKey || 'targets')] || '(이름 없음)',
  }));
  const relationLabel = (row, col) => (row.relations?.[col] || [])
    .map((id) => (companyById[id] ? companyName(companyById[id]) : '연결됨'))
    .join(', ');

  const stages = data?.targets?.stages?.length ? data.targets.stages : STAGE_FALLBACK;
  const owners = useMemo(
    () => [...new Set(rowsOf('targets').map((r) => r.props['담당 직원']).filter(Boolean))],
    [data], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // 현황
  const today = todayStr();
  const weekEnd = addDays(today, 7);
  const targets = rowsOf('targets');
  const dueOf = (r) => (r.props['다음 연락일'] || '').slice(0, 10);
  const overdue = targets.filter((r) => dueOf(r) && dueOf(r) < today);
  const dueToday = targets.filter((r) => dueOf(r) === today);
  const dueWeek = targets.filter((r) => dueOf(r) && dueOf(r) >= today && dueOf(r) <= weekEnd);
  const amountField = (key) => schemaOf(key).find((f) => f.type === 'number' && /금액|매출|단가/.test(f.name))?.name
    || schemaOf(key).find((f) => f.type === 'number')?.name;
  const expectedSum = amountField('targets') ? targets.reduce((s, r) => s + num(r.props[amountField('targets')]), 0) : 0;
  const contractSum = amountField('contracts') ? rowsOf('contracts').reduce((s, r) => s + num(r.props[amountField('contracts')]), 0) : 0;

  const editableOf = (key) => schemaOf(key).filter((f) => f.editable);

  const openForm = (key, row, preset = {}, quick = false) => {
    const values = {};
    for (const f of editableOf(key)) {
      values[f.name] = f.type === 'relation'
        ? [...(row?.relations?.[f.name] || [])]
        : (row?.props[f.name] || '');
    }
    Object.assign(values, preset);
    if (!row && key === 'targets') {
      if ('단계' in values && !values['단계']) values['단계'] = '발굴';
      if ('담당 직원' in values && !values['담당 직원']) values['담당 직원'] = '미배정';
    }
    if (!row && key === 'records') {
      for (const f of editableOf(key)) {
        if (f.type === 'date' && !values[f.name]) values[f.name] = today;
      }
    }
    setForm({ key, id: row?.id || '', values, quick });
    setError('');
  };

  const relationPreset = (key, companyId) => {
    const preset = {};
    for (const f of editableOf(key)) {
      if (f.type === 'relation' && (f.relationKey || 'targets') === 'targets') preset[f.name] = [companyId];
    }
    return preset;
  };

  const submitForm = async (event) => {
    event.preventDefault();
    const { key } = form;
    const titleName = titleNameOf(key);
    if (titleName && !String(form.values[titleName] || '').trim()) {
      setError(`${titleName}을(를) 적으세요.`);
      return;
    }
    if (key === 'targets' && !form.id && titleName) {
      const dup = targets.find((r) => norm(companyName(r)) === norm(form.values[titleName]));
      if (dup && !window.confirm(`'${companyName(dup)}' 업체가 이미 등록돼 있습니다. 그래도 새로 등록할까요?`)) return;
    }
    setBusy(true); setError('');
    try {
      if (form.id) {
        await crmService.update(key, form.id, form.values);
        setNotice('저장했습니다.');
      } else {
        await crmService.add(key, form.values);
        setNotice(form.quick ? '진행 기록을 추가했습니다.' : `${TAB_LABEL[key]}에 추가했습니다.`);
      }
      setForm(null);
      load();
    } catch (problem) {
      setError(problem?.message || '저장하지 못했습니다.');
    } finally { setBusy(false); }
  };

  const updateInline = async (row, patch) => {
    setSavingId(row.id); setError('');
    try {
      const saved = await crmService.update(tab, row.id, patch);
      setData((d) => ({
        ...d,
        [tab]: { ...d[tab], rows: d[tab].rows.map((r) => (r.id === saved.id ? { ...r, ...saved } : r)) },
      }));
      setNotice('저장했습니다.');
    } catch (problem) {
      setError(problem?.message || '저장하지 못했습니다.');
      load();
    } finally { setSavingId(''); }
  };

  const remove = async (key, row) => {
    const name = row.props[titleNameOf(key)] || '이 항목';
    if (!window.confirm(`'${name}'을(를) 삭제할까요?\n노션 휴지통으로 이동하며, 노션에서 되돌릴 수 있습니다.`)) return;
    setSavingId(row.id); setError('');
    try {
      await crmService.remove(key, row.id);
      if (detailId === row.id) setDetailId('');
      if (selectedId === row.id) setSelectedId('');
      if (form?.id === row.id) setForm(null);
      setNotice('삭제했습니다.');
      load();
    } catch (problem) {
      setError(problem?.message || '삭제하지 못했습니다.');
    } finally { setSavingId(''); }
  };

  const startEdit = (row, col) => {
    const field = schemaOf(tab).find((f) => f.name === col);
    if (!field?.editable) return;
    setSelectedId(row.id);
    setEditing({
      rowId: row.id,
      col,
      value: field.type === 'relation' ? [...(row.relations?.[col] || [])] : (row.props[col] || ''),
    });
  };

  const commitEdit = async (row) => {
    if (!editing || editing.rowId !== row.id) return;
    const { col, value } = editing;
    const field = schemaOf(tab).find((f) => f.name === col);
    const original = field?.type === 'relation' ? [...(row.relations?.[col] || [])] : (row.props[col] || '');
    setEditing(null);
    if (JSON.stringify(value) === JSON.stringify(original)) return;
    if (field?.type === 'title' && !String(value || '').trim()) {
      setError(`${col}은(는) 비울 수 없습니다.`);
      return;
    }
    await updateInline(row, { [col]: value });
  };

  const createFromNewRow = async () => {
    const titleName = titleNameOf(tab);
    const title = newTitle.trim();
    setAddingRow(false);
    setNewTitle('');
    if (!title || !titleName) return;
    if (tab === 'targets') {
      const dup = targets.find((r) => norm(companyName(r)) === norm(title));
      if (dup && !window.confirm(`'${companyName(dup)}' 업체가 이미 등록돼 있습니다. 그래도 새로 등록할까요?`)) return;
    }
    setBusy(true); setError('');
    try {
      const values = { [titleName]: title };
      if (tab === 'targets') {
        if (schemaOf(tab).some((f) => f.name === '단계')) values['단계'] = '발굴';
        if (schemaOf(tab).some((f) => f.name === '담당 직원')) values['담당 직원'] = '미배정';
      }
      if (tab === 'records') {
        for (const f of editableOf(tab)) if (f.type === 'date') values[f.name] = today;
      }
      const created = await crmService.add(tab, values);
      setNotice(`${TAB_LABEL[tab]}에 추가했습니다. 셀을 눌러 바로 입력하세요.`);
      if (created?.id) setSelectedId(created.id);
      load();
    } catch (problem) {
      setError(problem?.message || '추가하지 못했습니다.');
    } finally { setBusy(false); }
  };

  const columns = tab === 'targets'
    ? TARGET_COLS.filter((c) => !schemaOf(tab).length || schemaOf(tab).some((f) => f.name === c))
    : schemaOf(tab).length
      ? schemaOf(tab).map((f) => f.name)
      : [...new Set(rowsOf(tab).flatMap((r) => Object.keys(r.props)))];

  const filtered = useMemo(() => {
    let list = [...rowsOf(tab)];
    const q = norm(search);
    if (q) {
      list = list.filter((r) => norm(Object.values(r.props).join(' ')
        + schemaOf(tab).filter((f) => f.type === 'relation').map((f) => relationLabel(r, f.name)).join(' ')).includes(q));
    }
    if (tab === 'targets') {
      if (stageFilter) list = list.filter((r) => r.props['단계'] === stageFilter);
      if (ownerFilter) list = list.filter((r) => r.props['담당 직원'] === ownerFilter);
      if (dueFilter === 'overdue') list = list.filter((r) => dueOf(r) && dueOf(r) < today);
      if (dueFilter === 'today') list = list.filter((r) => dueOf(r) === today);
      if (dueFilter === 'week') list = list.filter((r) => dueOf(r) && dueOf(r) >= today && dueOf(r) <= weekEnd);
    }
    const titleName = titleNameOf(tab);
    list.sort((a, b) => {
      if (sort === 'name') return String(a.props[titleName] || '').localeCompare(String(b.props[titleName] || ''), 'ko');
      if (sort === 'recent') return String(b.lastEdited || '').localeCompare(String(a.lastEdited || ''));
      const da = dueOf(a) || '9999-12-31';
      const db = dueOf(b) || '9999-12-31';
      return da.localeCompare(db);
    });
    return list;
  }, [data, tab, search, stageFilter, ownerFilter, dueFilter, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedRow = filtered.find((r) => r.id === selectedId) || null;
  useEffect(() => {
    if (selectedId && data && !filtered.some((r) => r.id === selectedId)) setSelectedId('');
  }, [filtered, selectedId, data]);

  const exportCsv = () => {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const cell = (row, col) => {
      const field = schemaOf(tab).find((f) => f.name === col);
      return field?.type === 'relation' ? relationLabel(row, col) : (row.props[col] || '');
    };
    const lines = [columns.map(esc).join(','), ...filtered.map((r) => columns.map((c) => esc(cell(r, c))).join(','))];
    const blob = new Blob([`﻿${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `crm-${tab}-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const detail = detailId ? companyById[detailId] : null;
  const related = (key, companyId) => rowsOf(key).filter((r) =>
    Object.values(r.relations || {}).some((ids) => ids.includes(companyId)));
  const rowTitle = (key, row) => row.props[titleNameOf(key)] || '(제목 없음)';

  const renderCell = (row, col) => {
    const field = schemaOf(tab).find((f) => f.name === col);
    if (editing && editing.rowId === row.id && editing.col === col && field?.editable) {
      return (
        <span
          onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) commitEdit(row); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && field.type !== 'relation') { e.preventDefault(); commitEdit(row); }
            if (e.key === 'Escape') setEditing(null);
          }}
        >
          <span className="gw-crm-cell-edit-wrap">
            <FieldInput
              field={field}
              value={editing.value}
              autoFocus
              relationOptions={field.type === 'relation' ? relationOptions(field) : undefined}
              onChange={(name, value) => {
                setEditing((ed) => (ed ? { ...ed, value } : ed));
                if (field.type === 'select' || field.type === 'status' || field.type === 'checkbox' || field.type === 'date') {
                  // 선택형은 고르는 즉시 저장
                  setTimeout(() => {
                    setEditing(null);
                    updateInline(row, { [col]: value });
                  }, 0);
                }
              }}
            />
          </span>
        </span>
      );
    }
    if (field?.type === 'relation') return relationLabel(row, col);
    const value = row.props[col] || '';
    if (!value) return field?.editable ? <span style={{ color: '#9aa5b5' }}>—</span> : '';
    if (tab === 'targets' && col === '다음 연락일' && dueOf(row) && dueOf(row) < today) {
      return <span className="gw-crm-overdue">{value.slice(0, 10)}</span>;
    }
    if (field?.type === 'phone_number' || /연락처|전화|휴대/.test(col)) {
      const tel = value.replace(/[^0-9+]/g, '');
      if (tel.length >= 7) return <a href={`tel:${tel}`} onClick={(e) => e.stopPropagation()}>{value}</a>;
    }
    if (field?.type === 'email' || /이메일|메일/.test(col)) {
      if (value.includes('@')) return <a href={`mailto:${value}`} onClick={(e) => e.stopPropagation()}>{value}</a>;
    }
    if (field?.type === 'number' && /금액/.test(col)) return won(num(value));
    if (field?.type === 'date') return value.slice(0, 10);
    return value;
  };

  const dashCard = (label, value, onClick, active) => (
    <button type="button" className={`gw-crm-card${active ? ' is-on' : ''}`} onClick={onClick}>
      <span>{label}</span><b>{value}</b>
    </button>
  );
  const goTargets = (due) => { setTab('targets'); setDueFilter(due); };

  return (
    <div className="gw-page gw-crm-page">
      <style>{CRM_CSS}</style>
      <header className="gw-page-header">
        <div>
          <h1>영업 CRM</h1>
          <p>업체·진행 기록·계약을 그룹웨어에서 관리합니다.</p>
        </div>
      </header>

      {data && (
        <>
          <div className="gw-crm-dash">
            {dashCard('전체 업체', `${targets.length}곳`, () => { goTargets(''); setStageFilter(''); }, tab === 'targets' && !dueFilter && !stageFilter)}
            {dashCard('연락 지연', `${overdue.length}곳`, () => goTargets(dueFilter === 'overdue' ? '' : 'overdue'), dueFilter === 'overdue')}
            {dashCard('오늘 연락', `${dueToday.length}곳`, () => goTargets(dueFilter === 'today' ? '' : 'today'), dueFilter === 'today')}
            {dashCard('이번 주 연락', `${dueWeek.length}곳`, () => goTargets(dueFilter === 'week' ? '' : 'week'), dueFilter === 'week')}
            {dashCard('예상 금액 합계', won(expectedSum), () => goTargets(''), false)}
            {dashCard('계약', `${rowsOf('contracts').length}건 · ${won(contractSum)}`, () => setTab('contracts'), tab === 'contracts')}
          </div>
          <div className="gw-crm-stages">
            {stages.map((s) => {
              const count = targets.filter((r) => r.props['단계'] === s).length;
              return (
                <button
                  key={s} type="button"
                  className={`gw-crm-chip${stageFilter === s ? ' is-on' : ''}`}
                  onClick={() => { setTab('targets'); setStageFilter(stageFilter === s ? '' : s); }}
                >
                  {s} {count}
                </button>
              );
            })}
          </div>
        </>
      )}

      <div className="gw-letter-tabs" role="tablist" aria-label="CRM 목록">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'is-on' : ''} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
        <button type="button" onClick={load}>새로고침</button>
      </div>

      <div className="gw-crm-tools">
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="업체명·담당자·연락처 검색" aria-label="검색" />
        {tab === 'targets' && (
          <>
            <select value={stageFilter} onChange={(e) => setStageFilter(e.target.value)} aria-label="단계 필터">
              <option value="">단계 전체</option>
              {stages.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)} aria-label="담당 직원 필터">
              <option value="">담당 전체</option>
              {owners.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </>
        )}
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="정렬">
          <option value="due">다음 연락일 순</option>
          <option value="recent">최근 수정 순</option>
          <option value="name">이름 순</option>
        </select>
        <button type="button" className="gw-secondary-button" onClick={exportCsv}>CSV 내보내기</button>
        <span>{filtered.length}건</span>
      </div>

      <div className="gw-crm-actions" role="toolbar" aria-label="선택 항목 작업">
        <span className="gw-crm-selected">
          {selectedRow ? `선택: ${rowTitle(tab, selectedRow)}` : '행을 선택하세요'}
        </span>
        <button type="button" className="gw-primary-button" onClick={() => openForm(tab)}>
          {tab === 'targets' ? '업체 추가' : tab === 'records' ? '진행 기록 추가' : '계약 추가'}
        </button>
        {tab === 'targets' && (
          <>
            <button type="button" className="gw-secondary-button" disabled={!selectedRow} onClick={() => selectedRow && setDetailId(detailId === selectedRow.id ? '' : selectedRow.id)}>상세</button>
            <button type="button" className="gw-secondary-button" disabled={!selectedRow} onClick={() => selectedRow && openForm('records', null, relationPreset('records', selectedRow.id), true)}>기록</button>
          </>
        )}
        <button type="button" className="gw-secondary-button" disabled={!selectedRow || savingId === selectedRow?.id} onClick={() => selectedRow && openForm(tab, selectedRow)}>수정</button>
        <button type="button" className="gw-secondary-button" disabled={!selectedRow || savingId === selectedRow?.id} onClick={() => selectedRow && remove(tab, selectedRow)}>삭제</button>
      </div>

      {notice && <div className="gw-notice" role="status">{notice}</div>}
      {error && <div className="gw-notice gw-notice--warning" role="alert">{error}</div>}

      {detail && (
        <section className="gw-crm-detail" aria-label="업체 상세">
          <h2>{companyName(detail)}</h2>
          <div className="gw-crm-detail-grid">
            {schemaOf('targets').filter((f) => detail.props[f.name]).map((f) => (
              <div key={f.name}><span>{f.name}</span>{detail.props[f.name]}</div>
            ))}
          </div>
          <strong>진행 기록 {related('records', detail.id).length}건</strong>
          <ul>
            {related('records', detail.id).map((r) => (
              <li key={r.id}>{rowTitle('records', r)}{r.props['날짜'] ? ` (${String(r.props['날짜']).slice(0, 10)})` : ''}</li>
            ))}
            {!related('records', detail.id).length && <li>아직 없습니다.</li>}
          </ul>
          <strong>계약 {related('contracts', detail.id).length}건</strong>
          <ul>
            {related('contracts', detail.id).map((r) => (
              <li key={r.id}>{rowTitle('contracts', r)}{amountField('contracts') && r.props[amountField('contracts')] ? ` · ${won(num(r.props[amountField('contracts')]))}` : ''}</li>
            ))}
            {!related('contracts', detail.id).length && <li>아직 없습니다.</li>}
          </ul>
          <div className="gw-letter-actions">
            <button type="button" className="gw-primary-button" onClick={() => openForm('records', null, relationPreset('records', detail.id), true)}>진행 기록 추가</button>
            <button type="button" className="gw-secondary-button" onClick={() => openForm('contracts', null, relationPreset('contracts', detail.id))}>계약 추가</button>
            <button type="button" className="gw-secondary-button" onClick={() => openForm('targets', detail)}>업체 수정</button>
            <button type="button" className="gw-secondary-button" onClick={() => setDetailId('')}>닫기</button>
          </div>
        </section>
      )}

      {form && (
        <form className="gw-crm-add" onSubmit={submitForm}>
          <strong>{form.quick ? '빠른 진행 기록' : `${TAB_LABEL[form.key]} ${form.id ? '수정' : '추가'}`}</strong>
          {editableOf(form.key).map((field) => (
            <label key={field.name} className={field.type === 'rich_text' ? 'gw-crm-add-wide' : undefined}>
              {field.name}{field.type === 'title' ? ' *' : ''}{field.type === 'relation' ? ' (연결 업체, Ctrl+클릭으로 여러 개)' : ''}
              <FieldInput
                field={field}
                value={form.values[field.name]}
                relationOptions={field.type === 'relation' ? relationOptions(field) : undefined}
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
            <tr><th className="gw-crm-check" aria-label="선택"></th>{columns.map((c) => <th key={c}>{c}</th>)}</tr>
          </thead>
          <tbody>
            {!data && <tr><td colSpan={columns.length + 1}>불러오는 중…</td></tr>}
            {data && filtered.length === 0 && <tr><td colSpan={columns.length + 1}>조건에 맞는 내용이 없습니다.</td></tr>}
            {filtered.map((row) => (
              <tr
                key={row.id}
                className={selectedId === row.id ? 'is-selected' : undefined}
                aria-selected={selectedId === row.id}
                onClick={(e) => {
                  if (e.target.closest('input, select, a, button, textarea')) return;
                  setSelectedId(selectedId === row.id ? '' : row.id);
                }}
                onDoubleClick={(e) => {
                  if (e.target.closest('input, select, a, button, textarea')) return;
                  setSelectedId(row.id);
                  if (tab === 'targets') setDetailId(row.id);
                  else openForm(tab, row);
                }}
              >
                <td className="gw-crm-check">
                  <input
                    type="checkbox"
                    checked={selectedId === row.id}
                    aria-label={`${rowTitle(tab, row)} 선택`}
                    onChange={() => setSelectedId(selectedId === row.id ? '' : row.id)}
                  />
                </td>
                {columns.map((col) => {
                  const field = schemaOf(tab).find((f) => f.name === col);
                  return (
                    <td
                      key={col}
                      className={field?.editable ? 'gw-crm-editable' : undefined}
                      title={field?.editable ? '눌러서 바로 편집' : undefined}
                      onClick={(e) => {
                        if (!field?.editable) return;
                        if (e.target.closest('a')) return;
                        if (editing?.rowId === row.id && editing?.col === col) return;
                        e.stopPropagation();
                        startEdit(row, col);
                      }}
                    >
                      {renderCell(row, col)}
                    </td>
                  );
                })}
              </tr>
            ))}
            {data && (
              addingRow ? (
                <tr className="gw-crm-newrow">
                  <td className="gw-crm-check"></td>
                  <td colSpan={columns.length}>
                    <input
                      autoFocus
                      className="gw-crm-cell-edit"
                      value={newTitle}
                      disabled={busy}
                      placeholder={`${titleNameOf(tab) || '제목'} 입력 후 Enter`}
                      aria-label="새 항목 제목"
                      onChange={(e) => setNewTitle(e.target.value)}
                      onBlur={createFromNewRow}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); createFromNewRow(); }
                        if (e.key === 'Escape') { setAddingRow(false); setNewTitle(''); }
                      }}
                    />
                  </td>
                </tr>
              ) : (
                <tr className="gw-crm-newrow" onClick={() => setAddingRow(true)}>
                  <td className="gw-crm-check">+</td>
                  <td colSpan={columns.length}>
                    {tab === 'targets' ? '+ 새 업체' : tab === 'records' ? '+ 새 기록' : '+ 새 계약'}
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
