import { useCallback, useEffect, useMemo, useState } from 'react';

import { crmService } from '../../services/crmService.js';

// 영업 CRM(노션 연동): 업체 카드 리스트 -> 업체 페이지 구조. 모바일 우선.
const TABS = [
  ['targets', '업체'],
  ['records', '진행 기록'],
  ['contracts', '계약 관리'],
];
const TAB_LABEL = { targets: '업체', records: '진행 기록', contracts: '계약 관리' };
const STAGE_FALLBACK = ['발굴', '첫 연락', '상담·미팅', '제안·견적', '협상', '계약 완료', '보류', '실패'];
const ROLE_LABEL = { super: '수퍼어드민', admin: '관리자', member: '임직원', viewer: '조회만' };
const STAGE_COLORS = {
  '발굴': '#64748b', '첫 연락': '#0284c7', '상담·미팅': '#7c3aed', '제안·견적': '#d97706',
  '협상': '#db2777', '계약 완료': '#16a34a', '보류': '#a16207', '실패': '#b91c1c',
};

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
const oneLine = (v) => String(v || '').replace(/\s+/g, ' ').trim();

function FieldInput({ field, value, onChange, relationOptions }) {
  const set = (v) => onChange(field.name, v);
  if (field.type === 'relation') {
    const selected = Array.isArray(value) ? (value[0] || '') : (value || '');
    return (
      <select value={selected} onChange={(e) => set(e.target.value ? [e.target.value] : [])} aria-label={`${field.name} 연결 업체`}>
        <option value="">연결 안 함</option>
        {(relationOptions || []).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    );
  }
  if (field.type === 'select' || field.type === 'status') {
    return (
      <select value={value || ''} onChange={(e) => set(e.target.value)}>
        <option value="">선택 안 함</option>
        {value && !(field.options || []).includes(value) && <option value={value}>{value}</option>}
        {(field.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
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
  if (field.type === 'rich_text' || field.type === 'title') {
    return (
      <textarea
        rows={field.type === 'title' ? 1 : 3}
        value={value || ''}
        onChange={(e) => set(e.target.value)}
        placeholder={field.name}
      />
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

const CRM_CSS = `
.gw-crm-page,.gw-crm-page *{box-sizing:border-box}
.gw-crm-page{max-width:1100px;margin:0 auto;padding:0 4px 40px}
.gw-crm-dash{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:10px 0}
.gw-crm-stat{border:1px solid #d9dee6;border-radius:14px;padding:12px;background:#fff;text-align:left;cursor:pointer;font:inherit;min-height:72px}
.gw-crm-stat b{display:block;font-size:20px;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-stat span{color:#5b6575;font-size:12px}
.gw-crm-stat.is-on{border-color:#2563eb;box-shadow:0 0 0 1px #2563eb inset}
.gw-crm-stat.is-alert b{color:#c2410c}
.gw-crm-stages{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}
.gw-crm-chip{border:1px solid #d9dee6;background:#fff;border-radius:999px;padding:7px 12px;cursor:pointer;font:inherit;font-size:13px;min-height:36px}
.gw-crm-chip i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px}
.gw-crm-chip.is-on{background:#2563eb;color:#fff;border-color:#2563eb}
.gw-crm-tools{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 12px}
.gw-crm-tools input[type=search]{flex:1 1 180px;min-width:0}
.gw-crm-tools input,.gw-crm-tools select{padding:11px;border:1px solid #c9d1dd;border-radius:10px;font:inherit;min-height:44px;background:#fff}
.gw-crm-new{width:100%;padding:15px;border:0;border-radius:14px;background:#2563eb;color:#fff;font:inherit;font-size:16px;font-weight:700;cursor:pointer;margin:0 0 14px;min-height:52px}
.gw-crm-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px}
.gw-crm-company{display:block;width:100%;text-align:left;border:1px solid #d9dee6;border-radius:16px;background:#fff;padding:14px;cursor:pointer;font:inherit;box-shadow:0 1px 3px rgba(15,23,42,.05)}
.gw-crm-company:active{background:#f3f7ff}
.gw-crm-company-top{display:flex;align-items:center;gap:8px;min-width:0}
.gw-crm-code{color:#64748b;font-size:12px;font-weight:700;white-space:nowrap}
.gw-crm-name{font-size:17px;font-weight:800;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-badge{color:#fff;border-radius:999px;padding:3px 9px;font-size:12px;font-weight:700;white-space:nowrap}
.gw-crm-line{color:#475569;font-size:13px;margin-top:7px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-line b{color:#1e293b}
.gw-crm-due-over{color:#c2410c;font-weight:800}
.gw-crm-due-today{color:#b45309;font-weight:800}
.gw-crm-card-foot{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:10px}
.gw-crm-amount{font-weight:800;white-space:nowrap}
.gw-crm-call{display:inline-flex;align-items:center;min-height:40px;padding:8px 14px;border-radius:999px;background:#dcfce7;color:#166534;font-weight:800;text-decoration:none}
.gw-crm-empty{border:1px dashed #c9d1dd;border-radius:14px;padding:28px;text-align:center;color:#64748b}
.gw-crm-back{min-height:44px;padding:10px 14px;border:1px solid #c9d1dd;border-radius:10px;background:#fff;font:inherit;cursor:pointer;margin:8px 0}
.gw-crm-panel{border:1px solid #d9dee6;border-radius:16px;background:#fff;padding:16px;margin:0 0 12px}
.gw-crm-panel h2{margin:0;font-size:22px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-panel h3{margin:0 0 10px;font-size:16px}
.gw-crm-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin:12px 0}
.gw-crm-summary div{background:#f8fafc;border-radius:12px;padding:10px}
.gw-crm-summary span{display:block;color:#64748b;font-size:12px}
.gw-crm-summary b{display:block;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-progress{height:10px;background:#e2e8f0;border-radius:999px;overflow:hidden;margin:8px 0 4px}
.gw-crm-progress i{display:block;height:100%;background:#2563eb;border-radius:999px}
.gw-crm-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}
.gw-crm-form label{display:block;font-size:13px;color:#475569;font-weight:700}
.gw-crm-form input,.gw-crm-form select,.gw-crm-form textarea{display:block;width:100%;margin-top:5px;padding:12px;border:1px solid #c9d1dd;border-radius:10px;font:inherit;min-height:48px;background:#fff;color:#111827}
.gw-crm-form .wide{grid-column:1/-1}
.gw-crm-btns{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.gw-crm-btns button,.gw-crm-btns a{min-height:48px;padding:12px 18px;border-radius:12px;font:inherit;font-weight:800;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
.gw-crm-danger{border:1px solid #fecaca;background:#fff1f2;color:#b91c1c}
.gw-crm-timeline{display:grid;gap:8px}
.gw-crm-item{border:1px solid #e2e8f0;border-radius:12px;padding:12px;background:#fbfcfe;text-align:left;width:100%;font:inherit}
.gw-crm-item-title{font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-item-sub{color:#64748b;font-size:13px;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gw-crm-item-btns{display:flex;gap:6px;margin-top:10px}
.gw-crm-item-btns button{min-height:40px;padding:8px 14px;border:1px solid #c9d1dd;border-radius:9px;background:#fff;font:inherit;cursor:pointer}
.gw-crm-small{font-size:12px;color:#64748b}
@media (max-width:640px){
  .gw-crm-dash{grid-template-columns:1fr 1fr}
  .gw-crm-cards{grid-template-columns:1fr}
  .gw-crm-tools select{flex:1 1 30%}
  .gw-crm-form{grid-template-columns:1fr}
  .gw-crm-stat b{font-size:17px}
}
`;

export default function CrmPage() {
  const [tab, setTab] = useState('targets');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState(null); // {key,id,values,quick}
  const [busy, setBusy] = useState(false);
  const [detailId, setDetailId] = useState('');
  const [detailValues, setDetailValues] = useState(null);
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [dueFilter, setDueFilter] = useState('');
  const [sort, setSort] = useState('due');
  const [perm, setPerm] = useState(null); // {me:{loginId,label,role}, members:[...]}
  const [showPerm, setShowPerm] = useState(false);
  const myRole = perm?.me?.role || 'member';
  const isSuper = myRole === 'super';
  const isAdmin = myRole === 'super' || myRole === 'admin';
  const canEdit = myRole !== 'viewer';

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
  useEffect(() => { crmService.me().then(setPerm).catch(() => setPerm(null)); }, []);

  // 업체 페이지를 브라우저 히스토리에 쌓아 뒤로가기=목록, 앞으로가기=업체 페이지 복원이 되게 한다.
  const crmUrl = (id) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('company', id);
    else url.searchParams.delete('company');
    return url;
  };
  const openDetail = (id) => {
    if (!id || id === detailId) return;
    window.history.pushState({ gwCrmDetailId: id, gwCrmPushed: true }, '', crmUrl(id));
    setDetailId(id);
    window.scrollTo({ top: 0 });
  };
  const closeDetail = () => {
    window.history.replaceState({ gwCrmDetailId: '', gwCrmPushed: false }, '', crmUrl(''));
    setDetailId('');
  };
  const backToList = () => {
    setForm(null);
    if (window.history.state?.gwCrmDetailId && window.history.state?.gwCrmPushed) window.history.back();
    else closeDetail();
  };
  useEffect(() => {
    const initialId = new URLSearchParams(window.location.search).get('company') || '';
    window.history.replaceState(
      { gwCrmDetailId: initialId, gwCrmPushed: false },
      '',
      crmUrl(initialId),
    );
    if (initialId) setDetailId(initialId);
    const onPopState = (event) => {
      const id = event.state?.gwCrmDetailId
        ?? new URLSearchParams(window.location.search).get('company')
        ?? '';
      setForm(null);
      setDetailId(id || '');
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const rowsOf = (key) => data?.[key]?.rows || [];
  const schemaOf = (key) => data?.[key]?.schema || [];
  const titleNameOf = (key) => schemaOf(key).find((f) => f.type === 'title')?.name;
  const companyName = (row) => row?.props[titleNameOf('targets')] || row?.props['고객사'] || '(이름 없음)';
  const rowTitle = (key, row) => row?.props[titleNameOf(key)] || '(제목 없음)';
  const companyById = useMemo(
    () => Object.fromEntries(rowsOf('targets').map((r) => [r.id, r])),
    [data], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const codeField = schemaOf('targets').find((f) => f.name === '업체코드');
  const companyCode = (row) => {
    if (!row) return '';
    const saved = codeField ? oneLine(row.props['업체코드']) : '';
    if (saved) return saved;
    return `A-${String(row.id || '').replace(/-/g, '').slice(-6).toUpperCase()}`;
  };
  const nextCode = () => {
    if (!codeField) return '';
    const max = rowsOf('targets').reduce((m, r) => {
      const n = parseInt(String(r.props['업체코드'] || '').replace(/[^0-9]/g, ''), 10);
      return Number.isFinite(n) ? Math.max(m, n) : m;
    }, 0);
    return `A-${String(max + 1).padStart(4, '0')}`;
  };
  const relationOptions = (field) => rowsOf(field.relationKey || 'targets').map((r) => ({
    id: r.id,
    label: `${companyCode(r)} ${companyName(r)}`,
  }));
  const related = (key, companyId) => rowsOf(key).filter((r) =>
    Object.values(r.relations || {}).some((ids) => ids.includes(companyId)));
  const relatedCompany = (row) => {
    const ids = Object.values(row.relations || {}).flat();
    return ids.map((id) => companyById[id]).find(Boolean) || null;
  };
  const editableOf = (key) => schemaOf(key).filter((f) => f.editable);
  const amountField = (key) => schemaOf(key).find((f) => f.type === 'number' && /금액|매출|단가/.test(f.name))?.name
    || schemaOf(key).find((f) => f.type === 'number')?.name;
  const phoneOf = (row) => {
    const f = schemaOf('targets').find((x) => x.type === 'phone_number' || /연락처|전화|휴대/.test(x.name));
    const v = f ? oneLine(row.props[f.name]) : '';
    return v.replace(/[^0-9+]/g, '').length >= 7 ? v : '';
  };
  const emailOf = (row) => {
    const f = schemaOf('targets').find((x) => x.type === 'email' || /이메일|메일/.test(x.name));
    const v = f ? oneLine(row.props[f.name]) : '';
    return v.includes('@') ? v : '';
  };

  const stages = data?.targets?.stages?.length ? data.targets.stages : STAGE_FALLBACK;
  const owners = useMemo(
    () => [...new Set(rowsOf('targets').map((r) => r.props['담당 직원']).filter(Boolean))],
    [data], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const today = todayStr();
  const weekEnd = addDays(today, 7);
  const targets = rowsOf('targets');
  const dueOf = (r) => (r.props['다음 연락일'] || '').slice(0, 10);
  const overdue = targets.filter((r) => dueOf(r) && dueOf(r) < today);
  const dueToday = targets.filter((r) => dueOf(r) === today);
  const dueWeek = targets.filter((r) => dueOf(r) && dueOf(r) >= today && dueOf(r) <= weekEnd);
  const expectedSum = amountField('targets') ? targets.reduce((s, r) => s + num(r.props[amountField('targets')]), 0) : 0;
  const contractSum = amountField('contracts') ? rowsOf('contracts').reduce((s, r) => s + num(r.props[amountField('contracts')]), 0) : 0;
  const doneCount = targets.filter((r) => r.props['단계'] === '계약 완료').length;
  const doneRate = targets.length ? Math.round((doneCount / targets.length) * 100) : 0;

  const relationPreset = (key, companyId) => {
    const preset = {};
    for (const f of editableOf(key)) {
      if (f.type === 'relation' && (f.relationKey || 'targets') === 'targets') preset[f.name] = [companyId];
    }
    return preset;
  };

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
      if (codeField && !values['업체코드']) values['업체코드'] = nextCode();
    }
    if (!row && key === 'records') {
      for (const f of editableOf(key)) if (f.type === 'date' && !values[f.name]) values[f.name] = today;
    }
    setForm({ key, id: row?.id || '', values, quick });
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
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
        const created = await crmService.add(key, form.values);
        setNotice(form.quick ? '진행 기록을 추가했습니다.' : `${TAB_LABEL[key]}을(를) 추가했습니다.`);
        if (key === 'targets' && created?.id) openDetail(created.id);
      }
      setForm(null);
      load();
    } catch (problem) {
      setError(problem?.message || '저장하지 못했습니다.');
    } finally { setBusy(false); }
  };

  const remove = async (key, row) => {
    const name = rowTitle(key, row);
    if (!window.confirm(`'${name}'을(를) 삭제할까요?\n노션 휴지통으로 이동하며, 노션에서 되돌릴 수 있습니다.`)) return;
    setBusy(true); setError('');
    try {
      await crmService.remove(key, row.id);
      if (detailId === row.id) closeDetail();
      if (form?.id === row.id) setForm(null);
      setNotice('삭제했습니다.');
      load();
    } catch (problem) {
      setError(problem?.message || '삭제하지 못했습니다.');
    } finally { setBusy(false); }
  };

  const detail = detailId ? companyById[detailId] : null;
  useEffect(() => {
    if (!detail) { setDetailValues(null); return; }
    const values = {};
    for (const f of editableOf('targets')) {
      values[f.name] = f.type === 'relation' ? [...(detail.relations?.[f.name] || [])] : (detail.props[f.name] || '');
    }
    setDetailValues(values);
  }, [detailId, data]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveDetail = async (event) => {
    event.preventDefault();
    if (!detail || !detailValues) return;
    const titleName = titleNameOf('targets');
    if (titleName && !String(detailValues[titleName] || '').trim()) {
      setError(`${titleName}은(는) 비울 수 없습니다.`);
      return;
    }
    setBusy(true); setError('');
    try {
      await crmService.update('targets', detail.id, detailValues);
      setNotice('업체 정보를 저장했습니다.');
      load();
    } catch (problem) {
      setError(problem?.message || '저장하지 못했습니다.');
    } finally { setBusy(false); }
  };

  const filtered = useMemo(() => {
    let list = [...rowsOf(tab)];
    const q = norm(search);
    if (q) {
      list = list.filter((r) => {
        const company = tab === 'targets' ? r : relatedCompany(r);
        const hay = Object.values(r.props).join(' ') + ` ${r.assignee?.label || ''} ${r.assignee?.loginId || ''}`
          + (company ? ` ${companyName(company)} ${companyCode(company)}` : '');
        return norm(hay).includes(q);
      });
    }
    if (tab === 'targets') {
      if (stageFilter) list = list.filter((r) => r.props['단계'] === stageFilter);
      if (ownerFilter) list = list.filter((r) => r.props['담당 직원'] === ownerFilter);
      if (dueFilter === 'overdue') list = list.filter((r) => dueOf(r) && dueOf(r) < today);
      if (dueFilter === 'today') list = list.filter((r) => dueOf(r) === today);
      if (dueFilter === 'week') list = list.filter((r) => dueOf(r) && dueOf(r) >= today && dueOf(r) <= weekEnd);
    }
    const titleName = titleNameOf(tab);
    const amt = amountField(tab);
    list.sort((a, b) => {
      if (sort === 'name') return String(a.props[titleName] || '').localeCompare(String(b.props[titleName] || ''), 'ko');
      if (sort === 'recent') return String(b.lastEdited || '').localeCompare(String(a.lastEdited || ''));
      if (sort === 'amount') return num(b.props[amt]) - num(a.props[amt]);
      const da = dueOf(a) || a.props['날짜']?.slice(0, 10) || '9999-12-31';
      const db = dueOf(b) || b.props['날짜']?.slice(0, 10) || '9999-12-31';
      return da.localeCompare(db);
    });
    return list;
  }, [data, tab, search, stageFilter, ownerFilter, dueFilter, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportCsv = () => {
    const cols = schemaOf(tab).map((f) => f.name);
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const cell = (row, col) => {
      const field = schemaOf(tab).find((f) => f.name === col);
      if (field?.type === 'relation') {
        const c = relatedCompany(row);
        return c ? companyName(c) : '';
      }
      return row.props[col] || '';
    };
    const head = tab === 'targets' && !cols.includes('업체코드') ? ['업체코드', ...cols] : cols;
    const lines = [head.map(esc).join(','), ...filtered.map((r) => head.map((c) => esc(c === '업체코드' ? companyCode(r) : cell(r, c))).join(','))];
    const blob = new Blob([`﻿${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `crm-${tab}-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const stageBadge = (stage) => stage ? (
    <span className="gw-crm-badge" style={{ background: STAGE_COLORS[stage] || '#475569' }}>{stage}</span>
  ) : null;

  const recentRecord = (companyId) => related('records', companyId)
    .sort((a, b) => String(b.props['날짜'] || b.lastEdited || '').localeCompare(String(a.props['날짜'] || a.lastEdited || '')))[0];

  const renderCompanyCard = (row) => {
    const due = dueOf(row);
    const phone = phoneOf(row);
    const rec = recentRecord(row.id);
    const amt = amountField('targets');
    return (
      <div
        key={row.id}
        className="gw-crm-company"
        role="button"
        tabIndex={0}
        aria-label={`${companyName(row)} 업체 페이지 열기`}
        onClick={() => openDetail(row.id)}
        onKeyDown={(e) => { if (e.key === 'Enter') openDetail(row.id); }}
      >
        <div className="gw-crm-company-top">
          <span className="gw-crm-code">{companyCode(row)}</span>
          <span className="gw-crm-name">{companyName(row)}</span>
          {stageBadge(row.props['단계'])}
        </div>
        <div className="gw-crm-line">
          {`담당 ${row.assignee?.label || '미할당'}`}
          {[row.props['업종'], row.props['관심 상품']].filter(Boolean).length
            ? ` · ${[row.props['업종'], row.props['관심 상품']].filter(Boolean).join(' · ')}` : ''}
        </div>
        <div className="gw-crm-line">
          다음 연락{' '}
          {due
            ? <b className={due < today ? 'gw-crm-due-over' : due === today ? 'gw-crm-due-today' : undefined}>{due}{due < today ? ' (지연)' : due === today ? ' (오늘)' : ''}</b>
            : '미정'}
          {row.props['다음 할 일'] ? ` · ${oneLine(row.props['다음 할 일'])}` : ''}
        </div>
        <div className="gw-crm-line">{rec ? `최근 기록: ${oneLine(rowTitle('records', rec))}` : '진행 기록 없음'}</div>
        <div className="gw-crm-card-foot">
          <span className="gw-crm-amount">{amt && row.props[amt] ? won(num(row.props[amt])) : ''}</span>
          {phone && (
            <a className="gw-crm-call" href={`tel:${phone.replace(/[^0-9+]/g, '')}`} onClick={(e) => e.stopPropagation()}>
              전화
            </a>
          )}
        </div>
      </div>
    );
  };

  const renderItemCard = (key, row) => {
    const company = relatedCompany(row);
    const amt = amountField(key);
    const sub = schemaOf(key)
      .filter((f) => f.type !== 'title' && f.type !== 'relation' && row.props[f.name])
      .slice(0, 3)
      .map((f) => `${f.name} ${f.type === 'date' ? String(row.props[f.name]).slice(0, 10) : oneLine(row.props[f.name])}`)
      .join(' · ');
    return (
      <div key={row.id} className="gw-crm-item">
        <div className="gw-crm-item-title">{rowTitle(key, row)}</div>
        <div className="gw-crm-item-sub">
          {company ? `${companyCode(company)} ${companyName(company)}` : '연결 업체 없음'}
          {amt && row.props[amt] ? ` · ${won(num(row.props[amt]))}` : ''}
        </div>
        {sub && <div className="gw-crm-item-sub">{sub}</div>}
        <div className="gw-crm-item-btns">
          {company && <button type="button" onClick={() => openDetail(company.id)}>업체 보기</button>}
          {canEdit && <button type="button" onClick={() => openForm(key, row)}>수정</button>}
          {isAdmin && <button type="button" onClick={() => remove(key, row)}>삭제</button>}
        </div>
      </div>
    );
  };

  const formPanel = form && (
    <section className="gw-crm-panel" aria-label={`${TAB_LABEL[form.key]} ${form.id ? '수정' : '추가'}`}>
      <h3>{form.quick ? '빠른 진행 기록' : `${TAB_LABEL[form.key]} ${form.id ? '수정' : '추가'}`}</h3>
      <form onSubmit={submitForm}>
        <div className="gw-crm-form">
          {editableOf(form.key).map((field) => (
            <label key={field.name} className={field.type === 'rich_text' ? 'wide' : undefined}>
              {field.name}{field.type === 'title' ? ' *' : ''}{field.type === 'relation' ? ' (연결 업체)' : ''}
              <FieldInput
                field={field}
                value={form.values[field.name]}
                relationOptions={field.type === 'relation' ? relationOptions(field) : undefined}
                onChange={(name, value) => setForm((f) => ({ ...f, values: { ...f.values, [name]: value } }))}
              />
            </label>
          ))}
        </div>
        <div className="gw-crm-btns">
          <button type="submit" className="gw-primary-button" disabled={busy}>{form.id ? '저장' : '추가'}</button>
          <button type="button" className="gw-secondary-button" onClick={() => setForm(null)}>취소</button>
        </div>
      </form>
    </section>
  );

  const renderDetail = () => {
    if (!detail) return null;
    const records = related('records', detail.id)
      .sort((a, b) => String(b.props['날짜'] || b.lastEdited || '').localeCompare(String(a.props['날짜'] || a.lastEdited || '')));
    const contracts = related('contracts', detail.id);
    const contractAmt = amountField('contracts');
    const contractTotal = contractAmt ? contracts.reduce((s, r) => s + num(r.props[contractAmt]), 0) : 0;
    const flowStages = stages.filter((s) => s !== '보류' && s !== '실패');
    const stageIdx = flowStages.indexOf(detail.props['단계']);
    const progress = stageIdx >= 0 ? Math.round(((stageIdx + 1) / flowStages.length) * 100) : 0;
    const phone = phoneOf(detail);
    const email = emailOf(detail);
    return (
      <>
        <button type="button" className="gw-crm-back" onClick={backToList}>← 업체 목록</button>
        <section className="gw-crm-panel" aria-label="업체 페이지">
          <div className="gw-crm-company-top">
            <span className="gw-crm-code">{companyCode(detail)}</span>
            <h2 style={{ flex: 1, minWidth: 0 }}>{companyName(detail)}</h2>
            {stageBadge(detail.props['단계'])}
          </div>
          <div className="gw-crm-progress" aria-label={`진행 ${progress}%`}><i style={{ width: `${progress}%` }} /></div>
          <div className="gw-crm-small">{detail.props['단계'] || '단계 미정'} · 진행 {progress}%</div>
          <div className="gw-crm-summary">
            <div><span>진행 기록</span><b>{records.length}건</b></div>
            <div><span>계약</span><b>{contracts.length}건{contractTotal ? ` · ${won(contractTotal)}` : ''}</b></div>
            <div><span>다음 연락일</span><b className={dueOf(detail) && dueOf(detail) < today ? 'gw-crm-due-over' : undefined}>{dueOf(detail) || '미정'}</b></div>
            <div><span>담당</span><b>{detail.assignee?.label || '미할당'}</b></div>
          </div>
          <div className="gw-crm-btns">
            {phone && <a className="gw-crm-call" href={`tel:${phone.replace(/[^0-9+]/g, '')}`}>전화 {phone}</a>}
            {email && <a className="gw-secondary-button" href={`mailto:${email}`}>메일</a>}
            {canEdit && <button type="button" className="gw-primary-button" onClick={() => openForm('records', null, relationPreset('records', detail.id), true)}>진행 기록 추가</button>}
            {canEdit && <button type="button" className="gw-secondary-button" onClick={() => openForm('contracts', null, relationPreset('contracts', detail.id))}>계약 추가</button>}
          </div>
        </section>

        {isSuper && (
          <section className="gw-crm-panel" aria-label="담당자 할당">
            <h3>담당자 할당</h3>
            <div className="gw-crm-form">
              <label>담당 아이디
                <select
                  value={detail.assignee?.id || ''}
                  disabled={busy}
                  onChange={async (e) => {
                    setBusy(true); setError('');
                    try {
                      await crmService.setAssignee(detail.id, e.target.value || null);
                      setNotice(e.target.value ? '담당자를 할당했습니다.' : '담당자 할당을 해제했습니다.');
                      load();
                    } catch (problem) { setError(problem?.message || '할당하지 못했습니다.'); }
                    finally { setBusy(false); }
                  }}
                >
                  <option value="">미할당</option>
                  {(perm?.members || []).map((m) => (
                    <option key={m.id} value={m.id}>{m.label} · {ROLE_LABEL[m.role] || m.role}</option>
                  ))}
                </select>
              </label>
            </div>
            <p className="gw-crm-small">할당된 임직원은 자기 업체만 보고 편집할 수 있습니다.</p>
          </section>
        )}

        {formPanel}

        <section className="gw-crm-panel" aria-label="업체 기본정보">
          <h3>기본정보</h3>
          {detailValues && (
            <form onSubmit={saveDetail}>
              <fieldset disabled={!canEdit} style={{ border: 0, margin: 0, padding: 0 }}>
              <div className="gw-crm-form">
                {editableOf('targets').map((field) => (
                  <label key={field.name} className={field.type === 'rich_text' ? 'wide' : undefined}>
                    {field.name}{field.type === 'title' ? ' *' : ''}
                    <FieldInput
                      field={field}
                      value={detailValues[field.name]}
                      relationOptions={field.type === 'relation' ? relationOptions(field) : undefined}
                      onChange={(name, value) => setDetailValues((v) => ({ ...v, [name]: value }))}
                    />
                  </label>
                ))}
              </div>
              </fieldset>
              <div className="gw-crm-btns">
                {canEdit && <button type="submit" className="gw-primary-button" disabled={busy}>저장</button>}
                {isSuper && <button type="button" className="gw-crm-danger" disabled={busy} onClick={() => remove('targets', detail)}>업체 삭제</button>}
              </div>
            </form>
          )}
        </section>

        <section className="gw-crm-panel" aria-label="진행 기록">
          <h3>진행 기록 {records.length}건</h3>
          <div className="gw-crm-timeline">
            {records.map((r) => renderItemCard('records', r))}
            {!records.length && <div className="gw-crm-empty">아직 진행 기록이 없습니다.</div>}
          </div>
        </section>

        <section className="gw-crm-panel" aria-label="계약">
          <h3>계약 {contracts.length}건{contractTotal ? ` · ${won(contractTotal)}` : ''}</h3>
          <div className="gw-crm-timeline">
            {contracts.map((r) => renderItemCard('contracts', r))}
            {!contracts.length && <div className="gw-crm-empty">아직 계약이 없습니다.</div>}
          </div>
        </section>
      </>
    );
  };

  const stat = (label, value, onClick, active, alert) => (
    <button type="button" className={`gw-crm-stat${active ? ' is-on' : ''}${alert ? ' is-alert' : ''}`} onClick={onClick}>
      <span>{label}</span><b>{value}</b>
    </button>
  );
  const goTargets = (due) => { setTab('targets'); closeDetail(); setDueFilter(due); };

  return (
    <div className="gw-page gw-crm-page">
      <style>{CRM_CSS}</style>
      <header className="gw-page-header">
        <div>
          <h1>영업 CRM</h1>
          <p>업체 카드를 눌러 업체 페이지에서 관리합니다. 데이터는 노션과 연동됩니다.
            {perm?.me && <> · {perm.me.label} ({ROLE_LABEL[myRole]})</>}</p>
          {isSuper && (
            <button type="button" className="gw-secondary-button" onClick={() => setShowPerm((v) => !v)}>권한 설정</button>
          )}
        </div>
      </header>

      {isSuper && showPerm && (
        <section className="gw-crm-panel" aria-label="권한 설정">
          <h3>권한 설정</h3>
          <div className="gw-crm-timeline">
            {(perm?.members || []).map((m) => (
              <div key={m.id} className="gw-crm-item">
                <div className="gw-crm-item-title">{m.label}</div>
                <div className="gw-crm-item-sub">{m.loginId} · {ROLE_LABEL[m.role] || m.role}</div>
                {m.role === 'super' ? (
                  <p className="gw-crm-small">수퍼어드민으로 고정입니다.</p>
                ) : (
                  <div className="gw-crm-form" style={{ marginTop: 8 }}>
                    <label>역할
                      <select
                        value={m.role}
                        disabled={busy}
                        onChange={async (e) => {
                          setBusy(true); setError('');
                          try {
                            await crmService.setRole(m.id, e.target.value);
                            setNotice(`${m.label} 역할을 ${ROLE_LABEL[e.target.value]}(으)로 바꿨습니다.`);
                            setPerm(await crmService.me());
                          } catch (problem) { setError(problem?.message || '역할을 바꾸지 못했습니다.'); }
                          finally { setBusy(false); }
                        }}
                      >
                        <option value="admin">관리자</option>
                        <option value="member">임직원</option>
                        <option value="viewer">조회만</option>
                      </select>
                    </label>
                  </div>
                )}
              </div>
            ))}
          </div>
          <p className="gw-crm-small">기본값은 임직원입니다. 임직원은 자기에게 할당된 업체만 보고 편집합니다. 미할당 업체는 관리자 이상만 봅니다.</p>
        </section>
      )}

      {notice && <div className="gw-notice" role="status">{notice}</div>}
      {error && <div className="gw-notice gw-notice--warning" role="alert">{error}</div>}

      {detail ? renderDetail() : (
        <>
          {data && (
            <>
              <div className="gw-crm-dash">
                {stat('전체 업체', `${targets.length}곳`, () => { goTargets(''); setStageFilter(''); }, tab === 'targets' && !dueFilter && !stageFilter)}
                {stat('연락 지연', `${overdue.length}곳`, () => goTargets(dueFilter === 'overdue' ? '' : 'overdue'), dueFilter === 'overdue', overdue.length > 0)}
                {stat('오늘 연락', `${dueToday.length}곳`, () => goTargets(dueFilter === 'today' ? '' : 'today'), dueFilter === 'today')}
                {stat('이번 주 연락', `${dueWeek.length}곳`, () => goTargets(dueFilter === 'week' ? '' : 'week'), dueFilter === 'week')}
                {stat('예상 금액 합계', won(expectedSum), () => { goTargets(''); setSort('amount'); }, false)}
                {stat('계약', `${rowsOf('contracts').length}건 · ${won(contractSum)}`, () => setTab('contracts'), tab === 'contracts')}
                {stat('계약 완료율', `${doneRate}% (${doneCount}곳)`, () => { goTargets(''); setStageFilter('계약 완료'); }, stageFilter === '계약 완료')}
              </div>
              <div className="gw-crm-stages" aria-label="단계별 업체 수">
                {stages.map((s) => {
                  const count = targets.filter((r) => r.props['단계'] === s).length;
                  return (
                    <button
                      key={s} type="button"
                      className={`gw-crm-chip${stageFilter === s ? ' is-on' : ''}`}
                      onClick={() => { setTab('targets'); setStageFilter(stageFilter === s ? '' : s); }}
                    >
                      <i style={{ background: STAGE_COLORS[s] || '#475569' }} />{s} {count}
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

          {(tab === 'targets' ? isSuper : canEdit) && (
            <button
              type="button"
              className="gw-crm-new"
              onClick={() => openForm(tab)}
            >
              {tab === 'targets' ? '+ 새 업체' : tab === 'records' ? '+ 새 진행 기록' : '+ 새 계약'}
            </button>
          )}

          {formPanel}

          <div className="gw-crm-tools">
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="업체코드·업체명·담당자·연락처 검색" aria-label="검색" />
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
              <option value="amount">금액 순</option>
            </select>
            <button type="button" className="gw-secondary-button" onClick={exportCsv}>CSV</button>
            <span className="gw-crm-small">{filtered.length}건</span>
          </div>

          {!data && <div className="gw-crm-empty">불러오는 중…</div>}
          {data && filtered.length === 0 && <div className="gw-crm-empty">조건에 맞는 내용이 없습니다.</div>}
          {tab === 'targets' ? (
            <div className="gw-crm-cards">{filtered.map(renderCompanyCard)}</div>
          ) : (
            <div className="gw-crm-cards">{filtered.map((r) => renderItemCard(tab, r))}</div>
          )}
        </>
      )}
    </div>
  );
}
