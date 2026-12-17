import { useCallback, useEffect, useMemo, useState } from 'react';

import { partnerAdminService as api } from '../../services/partnerAdminService.js';

// 파트너 관리(최고관리자 sk 전용): 파트너 등급·개별 커미션율·추천인·세금 유형, 주문 진행 단계·금액·갱신 여부, 수익(커미션) 직접 변경, 출금 지급·반려, 등급표·설정.
// 2026-12-17 개정: L1~L3 자동 승급 + 예외 등급(첫 결제 40% · 갱신 15%), 추천인 보상(1단계, 회사 몫 2%), 결제 후 7일 확정, 최소 출금 3만 원.
// 파트너 화면: https://partner.adbles.com  서버: api/routes/partnerAdmin.js, api/partner/*
const PORTAL = 'https://partner.adbles.com';
const won = (n) => (Number(n) || 0).toLocaleString('ko-KR');
const ymd = (iso) => (iso ? new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 10) : '');
const STAGES = [['lead', '상담 접수'], ['ordered', '주문 접수'], ['paid', '결제 완료'], ['prd', 'PRD 접수'], ['building', '제작·진행 중'], ['done', '완료'], ['canceled', '취소']];
const STAGE_LABEL = Object.fromEntries(STAGES);
const C_LABEL = { hold: '확정 대기', confirmed: '확정', requested: '출금 신청 중', paid: '지급 완료', canceled: '취소' };
const KIND_LABEL = { direct: '내 주문', referral: '추천 보상', clawback: '환불 차감' };
const P_LABEL = { requested: '신청 접수', paid: '지급 완료', rejected: '반려' };
const STATUS_LABEL = { active: '활동', paused: '일시 정지', closed: '종료' };
const TAX_SHORT = { individual: '개인 3.3%', business: '사업자(세금계산서)', exempt: '면세사업자(계산서)' };
const TYPE_LABEL = { sub: '구독형', build: '구축형', diag: 'AI 진단', maint: '유지보수' };
const TABS = [['partners', '파트너'], ['orders', '주문'], ['commissions', '수익'], ['payouts', '출금'], ['settings', '등급·설정']];
const gradeLabel = (g) => (g.kind === 'auto' ? `L${g.level} ${g.name}` : g.kind === 'legacy' ? `${g.name}(예전)` : g.name);
const SOURCE_LABEL = { web: 'web 자동', lead: '상담 신청', manual: '직접 등록' };

function useSaver(onDone) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn) => {
    setBusy(true); setError('');
    try { await fn(); onDone?.(); } catch (problem) { setError(problem?.message || '저장하지 못했습니다.'); } finally { setBusy(false); }
  };
  return { busy, error, run };
}

function partnerState(p) {
  return {
    grade: p.grade, custom_first_rate: p.custom_first_rate ?? p.rate_override ?? '', custom_renewal_rate: p.custom_renewal_rate ?? '',
    parent_code: p.parent_code || '', tax_type: p.tax_type || 'individual', biz_no: p.biz_no || '', biz_name: p.biz_name || '',
    is_staff: !!p.is_staff, status: p.status, memo: p.memo || '',
  };
}

function PartnerRow({ p, grades, onSaved }) {
  const init = useMemo(() => partnerState(p), [p]);
  const [v, setV] = useState(init);
  const { busy, error, run } = useSaver(onSaved);
  const dirty = Object.keys(init).some((k) => String(v[k]) !== String(init[k]));
  const choices = grades.filter((g) => g.kind !== 'legacy' || g.level === p.grade);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  return (
    <tr>
      <td><b>{p.name}</b>{p.is_staff ? <span className="gw-pt-tag">직원</span> : null}<div className="gw-pt-sub">{p.email}<br />{p.phone} · {p.channel || '-'}</div></td>
      <td><code>{p.code}</code><div className="gw-pt-sub">클릭 30일 {won(p.clicks30)} · 추천한 파트너 {p.kids || 0}명</div>
        <input className="gw-pt-num" value={v.parent_code} onChange={set('parent_code')} placeholder="추천인 코드" title="이 파트너를 추천한 파트너의 영업코드(비우면 없음)" /></td>
      <td>
        <select value={v.grade} onChange={(e) => setV({ ...v, grade: Number(e.target.value) })}>
          {choices.map((g) => <option key={g.level} value={g.level}>{gradeLabel(g)}</option>)}
        </select>
        <div className="gw-pt-sub">{p.rate_text}</div>
      </td>
      <td><input className="gw-pt-num" type="number" min="0" max="100" step="0.5" placeholder="첫 결제" title="개별 첫 결제율(비우면 등급율)" value={v.custom_first_rate} onChange={set('custom_first_rate')} />
        <input className="gw-pt-num" type="number" min="0" max="100" step="0.5" placeholder="갱신" title="개별 갱신·유지보수율(비우면 등급율)" value={v.custom_renewal_rate} onChange={set('custom_renewal_rate')} /></td>
      <td><select value={v.tax_type} onChange={set('tax_type')}>{Object.entries(TAX_SHORT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {v.tax_type !== 'individual' && <><input className="gw-pt-num" value={v.biz_no} onChange={set('biz_no')} placeholder="사업자번호" /><input className="gw-pt-num" value={v.biz_name} onChange={set('biz_name')} placeholder="상호" /></>}</td>
      <td><label className="gw-pt-check"><input type="checkbox" checked={v.is_staff} onChange={(e) => setV({ ...v, is_staff: e.target.checked })} />직원</label>
        <select value={v.status} onChange={set('status')}>{Object.entries(STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
      <td className="gw-pt-money">대기 {won(p.sums.hold)}<br />확정 {won(p.sums.confirmed)}<br />신청 {won(p.sums.requested)}<br />지급 {won(p.sums.paid)}</td>
      <td><input className="gw-pt-memo" value={v.memo} onChange={set('memo')} placeholder="메모" />
        <div className="gw-pt-sub">가입 {ymd(p.created_at)} · 계좌 {p.has_bank ? `${p.bank_name || ''} ****${p.bank_last4 || ''}` : '미등록'}</div></td>
      <td><button type="button" className="gw-primary-button gw-pt-btn" disabled={!dirty || busy} onClick={() => run(() => api.savePartner(p.id, v))}>{busy ? '저장 중' : '저장'}</button>{error && <div className="gw-wm-error">{error}</div>}</td>
    </tr>
  );
}

function OrderRow({ o, partner, commission, products, onSaved }) {
  const init = { amount: o.amount ?? '', stage: o.stage, paid_at: ymd(o.paid_at), self_flag: !!o.self_flag, is_renewal: !!o.is_renewal, product: o.product || '', memo: o.memo || '' };
  const [v, setV] = useState(init);
  const { busy, error, run } = useSaver(onSaved);
  const dirty = Object.keys(init).some((k) => String(v[k]) !== String(init[k]));
  const type = products.find((x) => x.key === v.product)?.type;
  return (
    <tr className={o.stage === 'canceled' ? 'is-muted' : ''}>
      <td>{ymd(o.ordered_at)}<div className="gw-pt-sub">{SOURCE_LABEL[o.source] || o.source}{o.source === 'web' ? ` · ${o.pay_method === 'card' ? '카드' : '계좌'}` : ''}</div></td>
      <td><b>{partner?.name || '?'}</b><div className="gw-pt-sub"><code>{o.code}</code></div></td>
      <td><b>{o.product_name || '-'}</b><div className="gw-pt-sub">{o.customer_name || '-'}{o.customer_email ? ` · ${o.customer_email}` : ''}{o.customer_phone4 ? ` · ***${o.customer_phone4}` : ''}</div>
        <select value={v.product} onChange={(e) => setV({ ...v, product: e.target.value })}>{!v.product && <option value="">상품 선택</option>}{products.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</select>
        {type ? <div className="gw-pt-sub">{TYPE_LABEL[type]}</div> : null}</td>
      <td><input className="gw-pt-num" type="number" min="0" step="100" placeholder={o.stage === 'lead' ? '계약 금액' : '결제 금액'} value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} /></td>
      <td><select value={v.stage} onChange={(e) => setV({ ...v, stage: e.target.value })}>{STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
      <td><input type="date" value={v.paid_at} onChange={(e) => setV({ ...v, paid_at: e.target.value })} /></td>
      <td><label className="gw-pt-check"><input type="checkbox" checked={v.is_renewal} onChange={(e) => setV({ ...v, is_renewal: e.target.checked })} />갱신</label>
        <label className="gw-pt-check"><input type="checkbox" checked={v.self_flag} onChange={(e) => setV({ ...v, self_flag: e.target.checked })} />본인 주문</label></td>
      <td>{commission ? <><b>{won(commission.amount)}</b> ({commission.rate}%)<div className="gw-pt-sub">{C_LABEL[commission.status]}{commission.status === 'hold' ? ` · ${ymd(commission.hold_until)} 확정` : ''}</div></> : <span className="gw-pt-sub">{o.self_flag ? '본인 주문 제외' : o.stage === 'lead' ? '계약되면 금액·결제 완료 입력' : !o.amount ? '금액 입력 필요' : o.stage === 'ordered' ? '결제 전' : '-'}</span>}</td>
      <td><input className="gw-pt-memo" value={v.memo} onChange={(e) => setV({ ...v, memo: e.target.value })} placeholder="메모" /></td>
      <td><button type="button" className="gw-primary-button gw-pt-btn" disabled={!dirty || busy} onClick={() => run(() => api.saveOrder(o.id, v))}>{busy ? '저장 중' : '저장'}</button>{error && <div className="gw-wm-error">{error}</div>}</td>
    </tr>
  );
}

function NewOrderForm({ partners, products, onSaved }) {
  const empty = { code: '', product: 'groupware', product_name: '', customer_name: '', amount: '', stage: 'paid', is_renewal: false, ordered_at: ymd(new Date().toISOString()), paid_at: ymd(new Date().toISOString()), memo: '' };
  const [v, setV] = useState(empty);
  const { busy, error, run } = useSaver(() => { setV(empty); onSaved(); });
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  return (
    <form className="gw-pt-new" onSubmit={(e) => { e.preventDefault(); run(() => api.createOrder(v)); }}>
      <strong>주문 직접 등록</strong><span className="gw-pt-sub">상담 뒤 계약한 상품(ERP·그룹웨어, AI 시범·본 구축, 광고대행), 매달 유지보수비, 2년 차 갱신 결제, 자동 기록이 빠진 주문</span>
      <div className="gw-pt-grid">
        <label className="gw-field"><span>파트너</span><select value={v.code} onChange={set('code')} required><option value="">선택</option>{partners.filter((p) => p.status !== 'closed').map((p) => <option key={p.id} value={p.code}>{p.name} ({p.code})</option>)}</select></label>
        <label className="gw-field"><span>상품</span><select value={v.product} onChange={set('product')}>{products.map((p) => <option key={p.key} value={p.key}>{p.name} · {TYPE_LABEL[p.type] || ''}</option>)}</select></label>
        <label className="gw-field"><span>상품명(자세히, 선택)</span><input value={v.product_name} onChange={set('product_name')} placeholder="예: 그룹웨어 구축 1차" /></label>
        <label className="gw-field"><span>고객</span><input value={v.customer_name} onChange={set('customer_name')} placeholder="회사·고객 이름" /></label>
        <label className="gw-field"><span>결제 금액(원)</span><input type="number" min="0" step="100" value={v.amount} onChange={set('amount')} required={v.stage !== 'lead'} /></label>
        <label className="gw-field"><span>단계</span><select value={v.stage} onChange={set('stage')}>{STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="gw-field"><span>주문일</span><input type="date" value={v.ordered_at} onChange={set('ordered_at')} /></label>
        <label className="gw-field"><span>결제일(확정 기준)</span><input type="date" value={v.paid_at} onChange={set('paid_at')} /></label>
        <label className="gw-field"><span>메모</span><input value={v.memo} onChange={set('memo')} /></label>
        <label className="gw-pt-check"><input type="checkbox" checked={v.is_renewal} onChange={(e) => setV({ ...v, is_renewal: e.target.checked })} />2년 차 이후 갱신 결제(갱신율 적용)</label>
      </div>
      <button type="submit" className="gw-primary-button" disabled={busy || !v.code}>{busy ? '등록 중…' : '주문 등록'}</button>
      {error && <p className="gw-wm-error">{error}</p>}
    </form>
  );
}

function CommissionRow({ c, partner, order, source, onSaved }) {
  const [v, setV] = useState({ base: c.base, rate: c.rate, amount: c.amount, status: c.status, hold_until: ymd(c.hold_until), memo: c.memo || '' });
  const { busy, error, run } = useSaver(onSaved);
  const dirty = Number(v.base) !== c.base || Number(v.rate) !== c.rate || Number(v.amount) !== c.amount || v.status !== c.status || v.hold_until !== ymd(c.hold_until) || v.memo !== (c.memo || '');
  const recalc = (patch) => { const n = { ...v, ...patch }; n.amount = Math.floor((Number(n.base) || 0) * (Number(n.rate) || 0) / 100) * (c.kind === 'clawback' ? -1 : 1); setV(n); };
  const locked = c.status === 'requested';
  return (
    <tr className={c.status === 'canceled' ? 'is-muted' : ''}>
      <td>{ymd(c.created_at)}<div className="gw-pt-sub">{KIND_LABEL[c.kind] || '내 주문'}</div></td>
      <td><b>{partner?.name || '?'}</b><div className="gw-pt-sub"><code>{partner?.code}</code></div></td>
      <td>{order?.product_name || '-'}<div className="gw-pt-sub">{order?.customer_name || ''} · {STAGE_LABEL[order?.stage] || ''}{c.kind === 'referral' && source ? ` · 하위 ${source.name}(${source.code})` : ''}</div></td>
      <td><input className="gw-pt-num" type="number" value={v.base} onChange={(e) => recalc({ base: e.target.value })} /></td>
      <td><input className="gw-pt-num gw-pt-rate" type="number" step="0.5" value={v.rate} onChange={(e) => recalc({ rate: e.target.value })} /></td>
      <td><input className="gw-pt-num" type="number" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} /></td>
      <td><select value={v.status} disabled={locked} onChange={(e) => setV({ ...v, status: e.target.value })}>{Object.entries(C_LABEL).filter(([k]) => k !== 'requested' || locked).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
      <td><input type="date" value={v.hold_until} onChange={(e) => setV({ ...v, hold_until: e.target.value })} /></td>
      <td><input className="gw-pt-memo" value={v.memo} onChange={(e) => setV({ ...v, memo: e.target.value })} placeholder="메모" /></td>
      <td><button type="button" className="gw-primary-button gw-pt-btn" disabled={!dirty || busy} onClick={() => run(() => api.saveCommission(c.id, v))}>{busy ? '저장 중' : '저장'}</button>{error && <div className="gw-wm-error">{error}</div>}</td>
    </tr>
  );
}

function PayoutRow({ x, partner, onSaved }) {
  const [bank, setBank] = useState(null);
  const { busy, error, run } = useSaver(onSaved);
  const biz = x.tax_type && x.tax_type !== 'individual';
  const reveal = async () => { try { setBank(await api.bank(x.partner_id)); } catch (problem) { setBank({ error: problem?.message || '계좌를 불러오지 못했습니다.' }); } };
  const reject = () => { const memo = window.prompt('반려 사유를 적어 주세요. 파트너에게 메일로 알립니다.'); if (memo) run(() => api.processPayout(x.id, 'reject', memo)); };
  const pay = () => { if (window.confirm(`${partner?.name || ''}님 계좌로 ${won(x.net)}원을 이체하셨나요?${biz ? ' (세금계산서·계산서를 받았는지도 확인해 주세요.)' : ''} 지급 완료로 바꾸고 파트너에게 알립니다.`)) run(() => api.processPayout(x.id, 'paid', '')); };
  return (
    <tr>
      <td>{ymd(x.requested_at)}</td>
      <td><b>{partner?.name || '?'}</b><div className="gw-pt-sub">{partner?.email}{biz ? <><br />{TAX_SHORT[x.tax_type]} · {partner?.biz_name || ''} {partner?.biz_no || ''}</> : null}</div></td>
      <td className="gw-pt-money">신청 {won(x.gross)}<br />{biz ? (x.tax_type === 'exempt' ? '계산서 받기' : '세금계산서 받기') : `세금 ${won(x.tax)}`}<br /><b>입금 {won(x.net)}</b></td>
      <td>{x.bank_snapshot}{x.status === 'requested' && (bank ? <div className="gw-pt-bank">{bank.error || `${bank.bank_name} ${bank.account} (${bank.bank_holder})`}</div> : <div><button type="button" className="gw-secondary-button gw-pt-btn" onClick={reveal}>계좌번호 보기</button></div>)}</td>
      <td>{P_LABEL[x.status]}{x.processed_at ? <div className="gw-pt-sub">{ymd(x.processed_at)}</div> : null}{x.memo ? <div className="gw-pt-sub">{x.memo}</div> : null}</td>
      <td>{x.status === 'requested' && <div className="gw-pt-actions"><button type="button" className="gw-primary-button gw-pt-btn" disabled={busy} onClick={pay}>지급 완료</button><button type="button" className="gw-secondary-button is-danger gw-pt-btn" disabled={busy} onClick={reject}>반려</button></div>}{error && <div className="gw-wm-error">{error}</div>}</td>
    </tr>
  );
}

function SettingsTab({ data, onSaved }) {
  const [grades, setGrades] = useState(() => data.grades.map((g) => ({ ...g, description: g.description || '' })));
  const [s, setS] = useState(() => ({
    hold_days: data.settings.hold_days, min_payout: data.settings.min_payout, tax_rate: data.settings.tax_rate,
    referral_rate: data.settings.referral_rate, require_prd: !!data.settings.require_prd,
    presets: Object.entries(data.settings.presets || {}).map(([k, lv]) => `${k}=${lv}`).join('\n'),
  }));
  const [showLegacy, setShowLegacy] = useState(false);
  const g = useSaver(onSaved);
  const st = useSaver(onSaved);
  const setG = (level, k) => (e) => setGrades(grades.map((row) => (row.level === level ? { ...row, [k]: e.target.value } : row)));
  const presetsObj = () => Object.fromEntries(s.presets.split(/\n+/).map((l) => l.split('=').map((t) => t.trim())).filter(([k, lv]) => k && lv));
  const shown = grades.filter((row) => showLegacy || row.kind !== 'legacy');
  const num = (row, k, step = '0.5') => <input className="gw-pt-num gw-pt-rate" type="number" min="0" max="100" step={step} value={row[k] ?? ''} onChange={setG(row.level, k)} />;
  return (
    <div className="gw-pt-settings">
      <div>
        <h3>등급표</h3>
        <p className="gw-pt-sub">L1~L3은 확정된 실적(누적 결제 금액 또는 건수)이 기준을 넘으면 자동으로 올라갑니다. 예외 등급은 파트너 탭에서 직접 지정합니다(첫 결제율은 구독형 칸, 2년 차 갱신율은 갱신 칸). 바꾼 커미션율은 앞으로 생기는 수익부터 적용됩니다(이미 잡힌 수익은 '수익' 탭에서 직접 고칩니다).</p>
        <div className="gw-table-wrap"><table className="gw-table"><thead><tr><th>등급</th><th>이름</th><th>구독형 %</th><th>구축형 %</th><th>AI 진단 %</th><th>유지보수 %</th><th>갱신 %</th><th>승급 기준 금액(원)</th><th>또는 건수</th><th>설명(파트너에게 보임)</th></tr></thead><tbody>
          {shown.map((row) => (
            <tr key={row.level} className={row.kind === 'legacy' ? 'is-muted' : ''}>
              <td>{row.kind === 'auto' ? `L${row.level}` : row.kind === 'exec' ? '예외' : `${row.level}(예전)`}</td>
              <td><input value={row.name} onChange={setG(row.level, 'name')} /></td>
              <td>{num(row, 'rate_sub')}</td><td>{num(row, 'rate_build')}</td><td>{num(row, 'rate_diag')}</td><td>{num(row, 'rate_maint')}</td><td>{num(row, 'rate_renewal')}</td>
              <td>{row.kind === 'auto' ? <input className="gw-pt-num" type="number" min="0" step="10000" value={row.min_sales ?? 0} onChange={setG(row.level, 'min_sales')} /> : '-'}</td>
              <td>{row.kind === 'auto' ? <input className="gw-pt-num gw-pt-rate" type="number" min="0" step="1" value={row.min_count ?? 0} onChange={setG(row.level, 'min_count')} /> : '-'}</td>
              <td><input className="gw-pt-wide" value={row.description} onChange={setG(row.level, 'description')} /></td>
            </tr>
          ))}
        </tbody></table></div>
        <label className="gw-pt-check"><input type="checkbox" checked={showLegacy} onChange={(e) => setShowLegacy(e.target.checked)} />예전 등급(4·5단계, 새로 주지 않음)도 보기</label>
        <button type="button" className="gw-primary-button" disabled={g.busy} onClick={() => g.run(() => api.saveGrades(grades))}>{g.busy ? '저장 중…' : '등급표 저장'}</button>
        {g.error && <p className="gw-wm-error">{g.error}</p>}
      </div>
      <div>
        <h3>운영 설정</h3>
        <div className="gw-pt-grid">
          <label className="gw-field"><span>확정까지 기다리는 날(결제일 기준, 환불 기간)</span><input type="number" min="0" max="365" value={s.hold_days} onChange={(e) => setS({ ...s, hold_days: e.target.value })} /></label>
          <label className="gw-field"><span>최소 출금액(원)</span><input type="number" min="0" step="1000" value={s.min_payout} onChange={(e) => setS({ ...s, min_payout: e.target.value })} /></label>
          <label className="gw-field"><span>개인 원천징수율(%)</span><input type="number" min="0" max="30" step="0.1" value={s.tax_rate} onChange={(e) => setS({ ...s, tax_rate: e.target.value })} /></label>
          <label className="gw-field"><span>추천 보상률(%, 0~3, 회사 몫에서 별도)</span><input type="number" min="0" max="3" step="0.5" value={s.referral_rate} onChange={(e) => setS({ ...s, referral_rate: e.target.value })} /></label>
        </div>
        <label className="gw-pt-check"><input type="checkbox" checked={s.require_prd} onChange={(e) => setS({ ...s, require_prd: e.target.checked })} />PRD 접수 뒤에만 확정(끄면 결제 후 기다리는 날만 지나면 확정)</label>
        <label className="gw-field"><span>가입하면 바로 줄 등급 (한 줄에 하나: 이메일=등급 번호, 예외 등급은 9)</span><textarea rows={3} value={s.presets} onChange={(e) => setS({ ...s, presets: e.target.value })} placeholder="hk@adbles.com=9" /></label>
        <button type="button" className="gw-primary-button" disabled={st.busy} onClick={() => st.run(() => api.saveSettings({ hold_days: s.hold_days, min_payout: s.min_payout, tax_rate: s.tax_rate, referral_rate: s.referral_rate, require_prd: s.require_prd, presets: presetsObj() }))}>{st.busy ? '저장 중…' : '설정 저장'}</button>
        {st.error && <p className="gw-wm-error">{st.error}</p>}
      </div>
    </div>
  );
}

export default function PartnerAdminPanel() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('partners');
  const [q, setQ] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [ver, setVer] = useState(0);

  const load = useCallback(() => {
    setError('');
    api.overview().then((d) => { setData(d); setVer((n) => n + 1); }).catch((problem) => setError(problem?.status === 403 ? '파트너 관리는 최고관리자(sk@adbles.com) 계정으로 로그인했을 때만 볼 수 있습니다.' : (problem?.message || '불러오지 못했습니다.')));
  }, []);
  useEffect(() => { load(); }, [load]);

  const byId = useMemo(() => Object.fromEntries((data?.partners || []).map((p) => [p.id, p])), [data]);
  const orderById = useMemo(() => Object.fromEntries((data?.orders || []).map((o) => [o.id, o])), [data]);
  const commByOrder = useMemo(() => Object.fromEntries((data?.commissions || []).filter((c) => !c.kind || c.kind === 'direct').map((c) => [c.order_id, c])), [data]);
  const match = (text) => !q || String(text).toLowerCase().includes(q.toLowerCase());

  const totals = useMemo(() => {
    const t = { hold: 0, confirmed: 0, requested: 0, paid: 0 };
    (data?.commissions || []).forEach((c) => { if (t[c.status] != null) t[c.status] += Number(c.amount || 0); });
    return t;
  }, [data]);
  const waitingPayouts = (data?.payouts || []).filter((x) => x.status === 'requested').length;
  const needAmount = (data?.orders || []).filter((o) => !['canceled', 'ordered', 'lead'].includes(o.stage) && !o.amount).length;
  const leads = (data?.orders || []).filter((o) => o.stage === 'lead').length;
  const needPrd = data?.settings?.require_prd ? (data?.orders || []).filter((o) => o.stage === 'paid' && commByOrder[o.id]?.status === 'hold' && Date.parse(commByOrder[o.id].hold_until) <= Date.now()).length : 0;

  const sync = async () => { setSyncing(true); try { await api.sync(); load(); } catch (problem) { setError(problem?.message || '다시 확인하지 못했습니다.'); } finally { setSyncing(false); } };

  return (
    <section className="gw-admin-section gw-pt" aria-labelledby="partner-admin-title">
      <div className="gw-admin-section-heading">
        <div><span className="gw-eyebrow">PARTNERS</span><h2 id="partner-admin-title">파트너 관리</h2>
          <p>파트너 등급·커미션·추천인, 주문 진행, 수익(커미션)과 출금을 관리합니다. 파트너 화면: <a href={PORTAL} target="_blank" rel="noopener">partner.adbles.com ↗</a></p></div>
        <div className="gw-pt-head-actions"><button type="button" className="gw-secondary-button" onClick={sync} disabled={syncing}>{syncing ? '확인 중…' : '주문 상태 다시 확인'}</button></div>
      </div>
      {error && <p className="gw-notice gw-notice--warning" role="alert">{error}</p>}
      {!data ? (!error && <p className="gw-pt-sub">불러오는 중…</p>) : (
        <>
          <div className="gw-pt-stats">
            <div><span>파트너</span><b>{data.partners.length}명</b></div>
            <div><span>확정 대기</span><b>{won(totals.hold)}원</b></div>
            <div><span>확정(출금 가능)</span><b>{won(totals.confirmed)}원</b></div>
            <div className={waitingPayouts ? 'is-attention' : ''}><span>출금 처리 대기</span><b>{waitingPayouts}건 · {won(totals.requested)}원</b></div>
            <div><span>누적 지급</span><b>{won(totals.paid)}원</b></div>
          </div>
          {leads > 0 && <p className="gw-notice">파트너 링크로 들어온 상담 신청 {leads}건이 '상담 접수' 단계에 있습니다. 계약되면 주문 탭에서 금액을 넣고 단계를 '결제 완료'로 바꾸면 커미션이 잡힙니다.</p>}
          {needPrd > 0 && <p className="gw-notice gw-notice--warning">확정일이 지났지만 아직 '결제 완료' 단계인 주문 {needPrd}건이 있습니다. PRD가 접수됐다면 주문 탭에서 단계를 'PRD 접수' 이상으로 바꿔야 수익이 확정됩니다.</p>}
          {needAmount > 0 && <p className="gw-notice gw-notice--warning">결제 금액이 비어 있는 주문 {needAmount}건이 있습니다(카드 결제는 금액이 자동으로 안 들어올 수 있습니다). 주문 탭에서 금액을 넣으면 커미션이 잡힙니다.</p>}
          <div className="gw-pt-tabs" role="tablist">
            {TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'is-active' : ''} onClick={() => setTab(k)}>{l}{k === 'payouts' && waitingPayouts ? <i>{waitingPayouts}</i> : null}</button>)}
            {tab !== 'settings' && <input className="gw-pt-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름·이메일·코드 검색" />}
          </div>

          {tab === 'partners' && (
            <div className="gw-table-wrap"><table className="gw-table gw-pt-table"><thead><tr><th>파트너</th><th>영업코드 · 추천인</th><th>등급</th><th>개별율 %<br />첫 결제/갱신</th><th>세금</th><th>직원·상태</th><th>수익(원)</th><th>메모</th><th /></tr></thead><tbody>
              {data.partners.filter((p) => match(`${p.name} ${p.email} ${p.code} ${p.phone}`)).map((p) => <PartnerRow key={`${p.id}:${ver}`} p={p} grades={data.grades} onSaved={load} />)}
              {!data.partners.length && <tr><td colSpan={9} className="gw-pt-sub">아직 가입한 파트너가 없습니다. {PORTAL}/join 에서 가입할 수 있습니다.</td></tr>}
            </tbody></table></div>
          )}

          {tab === 'orders' && (
            <>
              <NewOrderForm partners={data.partners} products={data.products} onSaved={load} />
              <div className="gw-table-wrap"><table className="gw-table gw-pt-table"><thead><tr><th>주문일</th><th>파트너</th><th>상품 · 고객</th><th>결제 금액</th><th>단계</th><th>결제일</th><th>구분</th><th>커미션</th><th>메모</th><th /></tr></thead><tbody>
                {data.orders.filter((o) => match(`${byId[o.partner_id]?.name || ''} ${o.code} ${o.customer_name || ''} ${o.product_name || ''}`)).map((o) => <OrderRow key={`${o.id}:${ver}`} o={o} partner={byId[o.partner_id]} commission={commByOrder[o.id]} products={data.products} onSaved={load} />)}
                {!data.orders.length && <tr><td colSpan={10} className="gw-pt-sub">아직 파트너 주문이 없습니다.</td></tr>}
              </tbody></table></div>
            </>
          )}

          {tab === 'commissions' && (
            <div className="gw-table-wrap"><table className="gw-table gw-pt-table"><thead><tr><th>생성일</th><th>파트너</th><th>주문</th><th>기준 금액</th><th>율 %</th><th>커미션</th><th>상태</th><th>확정일</th><th>메모</th><th /></tr></thead><tbody>
              {data.commissions.filter((c) => match(`${byId[c.partner_id]?.name || ''} ${byId[c.partner_id]?.code || ''} ${orderById[c.src_order_id || c.order_id]?.customer_name || ''}`)).map((c) => {
                const order = orderById[c.src_order_id || c.order_id];
                return <CommissionRow key={`${c.id}:${ver}`} c={c} partner={byId[c.partner_id]} order={order} source={order ? byId[order.partner_id] : null} onSaved={load} />;
              })}
              {!data.commissions.length && <tr><td colSpan={10} className="gw-pt-sub">아직 잡힌 수익이 없습니다. 결제 금액이 있는 주문이 결제 완료 이후 단계가 되면 생깁니다.</td></tr>}
            </tbody></table></div>
          )}

          {tab === 'payouts' && (
            <div className="gw-table-wrap"><table className="gw-table gw-pt-table"><thead><tr><th>신청일</th><th>파트너</th><th>금액(원)</th><th>계좌</th><th>상태</th><th /></tr></thead><tbody>
              {data.payouts.filter((x) => match(`${byId[x.partner_id]?.name || ''} ${byId[x.partner_id]?.email || ''}`)).map((x) => <PayoutRow key={`${x.id}:${ver}`} x={x} partner={byId[x.partner_id]} onSaved={load} />)}
              {!data.payouts.length && <tr><td colSpan={6} className="gw-pt-sub">출금 신청이 없습니다.</td></tr>}
            </tbody></table></div>
          )}

          {tab === 'settings' && <SettingsTab key={ver} data={data} onSaved={load} />}
        </>
      )}
    </section>
  );
}
