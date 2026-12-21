// 애드블스 파트너 프로그램 공통 규칙: 상품 목록, 등급·커미션율, 수익 확정(settle), 원천징수, web.adbles.com 주문 상태 확인.
// 포털(portal.js)과 그룹웨어 관리(routes/partnerAdmin.js)가 같이 쓴다.
// 2026-12-17 개정: 기본 3단계(L1 스타터 · L2 파트너 · L3 마스터) + 상품 유형별 요율 + 자동 승급, 예외 등급(첫 결제 40% · 갱신 15%),
// 추천인 보상(1단계 위 한 명만, 회사 몫에서 2%), 쿠키 90일, 7일 뒤 확정, 최소 출금 30,000원, 개인 3.3% 원천징수 / 사업자 세금계산서.
import { all, first, run, nowIso, uuid } from '../lib/db.js';

export const CODE_RE = /^ad[a-z0-9]{5}$/;
export const REF_DAYS = 90;
// 주문 원본(web.adbles.com 이 대신 보여 주는 결제 시스템). 결제 상태는 /api/order/<token> 으로 확인한다.
export const ORDER_ORIGIN = 'https://m.bizhelp.kr';

// 상품 유형: sub(구독형 웹사이트) / build(구축형: ERP·그룹웨어, AI 시범·본 구축, 광고대행) / diag(AI 진단) / maint(유지보수, 관리자 등록 전용)
export const TYPE_LABEL = { sub: '구독형', build: '구축형', diag: 'AI 진단', maint: '유지보수' };

// 파트너가 링크를 받는 상품. 링크는 partner.adbles.com/r/<코드>/<key> → url?ref=<코드>
// 정가 상품(웹사이트 기본형·프리미엄, AI 진단)은 /order 바로 결제, 맞춤형 상품(ERP·그룹웨어, AI 시범·본 구축)은 web.adbles.com 상담 신청서(영업코드가 함께 저장됨).
// 2026-12-21 확정 가격표(부가세 별도, 연간 결제 15% 할인)와 같게 쓴다. 결제 금액은 web.adbles.com(m.bizhelp) 주문이 정한다.
export const PRODUCTS = [
  { key: 'homepage', type: 'sub', name: '웹사이트 제작(전체 안내)', desc: '개발비 0원. 기본형 월 29,900원(연간 결제 연 304,980원), 프리미엄 월 79,000원(연 805,800원). 결제까지 온라인으로 끝나요.', url: 'https://web.adbles.com/', online: true },
  { key: 'landing', type: 'sub', name: '웹사이트 기본형', desc: '원페이지·문의 폼·기본 검색 등록. 월 29,900원, 연간 결제 시 연 304,980원(15% 할인) 온라인 결제.', url: 'https://web.adbles.com/order?plan=pro', online: true },
  { key: 'premium', type: 'sub', name: '웹사이트 프리미엄', desc: '5~10페이지·게시판·SEO 관리·맞춤 도메인. 월 79,000원, 연간 결제 시 연 805,800원(15% 할인) 온라인 결제.', url: 'https://web.adbles.com/order?plan=premium', online: true },
  { key: 'groupware', type: 'build', name: '맞춤형 ERP·그룹웨어', desc: '초기 2,900,000원부터 + 유지보수 월 100,000원(연간 결제 연 1,020,000원). 상담 신청서로 접수되고 계약하면 실적이 돼요.', url: 'https://web.adbles.com/?plan=gw#contact' },
  { key: 'ads', type: 'build', name: '온라인·SNS 광고대행', desc: '광고 운영 월 300,000원부터(광고비 별도, 연간 결제 연 3,060,000원부터), SNS 운영 월 490,000원부터(연 4,998,000원부터). 상담 뒤 계약해요.', url: 'https://adbles.com/solutions/ads' },
  { key: 'ai_diag', type: 'diag', name: 'AI 업무자동화 진단', desc: '반복 업무 진단·자동화 흐름도·구축 견적. 199,000원 온라인 결제(본 구축 시 차감).', url: 'https://web.adbles.com/order?plan=ai_diag', online: true },
  { key: 'automation', type: 'build', name: 'AI 업무자동화 시범·본 구축', desc: '시범(PoC) 490,000원부터, 본 구축 2,900,000원부터. 상담 신청서로 접수되고 계약하면 실적이 돼요.', url: 'https://web.adbles.com/?plan=ai_poc#contact' },
  { key: 'home', type: 'sub', name: '애드블스 소개(전체)', desc: '어떤 서비스가 맞을지 모를 때 보내는 회사 홈페이지.', url: 'https://adbles.com/' },
  { key: 'maint', type: 'maint', name: 'ERP·그룹웨어 유지보수', desc: '구축 뒤 월 유지보수비(관리자가 등록). L3 마스터는 12개월분까지 10%.', url: 'https://web.adbles.com/', hidden: true },
];
export const productOf = (key) => PRODUCTS.find((p) => p.key === key) || null;
export const LINK_PRODUCTS = PRODUCTS.filter((p) => !p.hidden);
export const typeOf = (key) => productOf(key)?.type || 'sub';

export const STAGES = [
  ['lead', '상담 접수'],
  ['ordered', '주문 접수'],
  ['paid', '결제 완료'],
  ['prd', 'PRD 접수'],
  ['building', '제작·진행 중'],
  ['done', '완료'],
];
export const STAGE_LABEL = { ...Object.fromEntries(STAGES), canceled: '취소' };
export const COMMISSION_LABEL = { hold: '확정 대기', confirmed: '확정(출금 가능)', requested: '출금 신청 중', paid: '지급 완료', canceled: '취소' };
export const KIND_LABEL = { direct: '내 주문', referral: '추천 보상', clawback: '환불 차감' };
export const PAYOUT_LABEL = { requested: '신청 접수', paid: '지급 완료', rejected: '반려' };
const LIVE_STAGES = ['paid', 'prd', 'building', 'done'];
// require_prd 설정을 켜면(1) 예전처럼 PRD 접수 뒤에만 확정한다. 기본은 결제 후 7일(환불 기간)이 지나면 확정.
export const CONFIRM_STAGES = ['prd', 'building', 'done'];

// 세금: 개인(프리랜서)은 사업소득 3.3% 원천징수, 사업자는 원천징수 없이 세금계산서, 면세사업자는 계산서(실제 용역명: 영업대행 수수료)
export const TAX_TYPES = {
  individual: '개인(프리랜서) · 3.3% 원천징수',
  business: '사업자(과세) · 세금계산서 발행',
  exempt: '사업자(면세) · 계산서 발행',
};
export const SERVICE_NAME = '영업대행 수수료';

export const won = (n) => (Number(n) || 0).toLocaleString('ko-KR');
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const maskName = (s) => { const t = String(s || '').trim(); if (!t) return '고객'; return t.length <= 1 ? `${t}*` : t.length === 2 ? `${t[0]}*` : `${t[0]}${'*'.repeat(t.length - 2)}${t.at(-1)}`; };
export const addDays = (iso, days) => new Date(new Date(iso || Date.now()).getTime() + Number(days) * 864e5).toISOString();
export const ymd = (iso) => { if (!iso) return ''; const d = new Date(new Date(iso).getTime() + 9 * 3600e3); return d.toISOString().slice(0, 10); };

/* ---------- 설정·등급 ---------- */
export async function getSettings(env) {
  const rows = await all(env, 'SELECT key, value FROM partner_settings');
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  let presets = {};
  try { presets = JSON.parse(s.presets || '{}') || {}; } catch { presets = {}; }
  return {
    hold_days: Math.max(0, Number(s.hold_days ?? 7) || 0),
    min_payout: Math.max(0, Number(s.min_payout ?? 30000) || 0),
    tax_rate: Math.max(0, Number(s.tax_rate ?? 3.3) || 0),
    referral_rate: Math.min(3, Math.max(0, Number(s.referral_rate ?? 2) || 0)),
    require_prd: s.require_prd === '1',
    presets,
    last_settle: s.last_settle || '',
  };
}
export const setSetting = (env, key, value) => run(env, 'INSERT INTO partner_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));

// kind: auto(L1~L3, 자동 승급) / exec(예외 등급) / legacy(예전 4·5단계, 새로 주지 않음)
export const getGrades = (env) => all(env, 'SELECT level, name, rate, description, rate_sub, rate_build, rate_diag, rate_maint, rate_renewal, min_sales, min_count, kind FROM partner_grades ORDER BY level');
export const activeGrades = (grades) => grades.filter((g) => g.kind !== 'legacy');
const gradeOf = (partner, grades) => grades.find((g) => g.level === Number(partner.grade)) || grades.find((g) => g.kind === 'auto') || grades[0] || {};
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

// 결제 1건의 커미션율. type: sub/build/diag/maint, renewal: 2년 차 이후 갱신 결제
export function rateFor(partner, grades, type = 'sub', renewal = false) {
  const g = gradeOf(partner, grades);
  if (renewal) return num(partner.custom_renewal_rate) ?? Number(g.rate_renewal ?? 0);
  if (type === 'maint') return num(partner.custom_renewal_rate) ?? Number(g.rate_maint ?? 0);
  const custom = num(partner.custom_first_rate) ?? num(partner.rate_override);
  if (custom != null) return custom;
  return Number(g[`rate_${type}`] ?? g.rate ?? 0);
}
// 예전 화면 호환: 대표 요율(구독형 첫 결제)
export const rateOf = (partner, grades) => rateFor(partner, grades, 'sub', false);
// 화면 표시용 요율 요약
export function rateSummary(partner, grades) {
  const g = gradeOf(partner, grades);
  const f = (t) => rateFor(partner, grades, t, false);
  const ren = rateFor(partner, grades, 'sub', true);
  if (g.kind === 'exec' || num(partner.custom_first_rate) != null || num(partner.rate_override) != null) {
    return `첫 결제 ${f('sub')}%${f('build') !== f('sub') ? `(구축형 ${f('build')}%)` : ''} · 갱신 ${ren}%`;
  }
  const m = rateFor(partner, grades, 'maint', false);
  return `구독형 ${f('sub')}% · 구축형 ${f('build')}%${m ? `(+유지보수 ${m}%)` : ''} · AI 진단 ${f('diag')}%${ren ? ` · 갱신 ${ren}%` : ''}`;
}
export const gradeName = (level, grades) => {
  const g = grades.find((x) => x.level === Number(level));
  if (!g) return `${level}단계`;
  return g.kind === 'auto' ? `L${g.level} ${g.name}` : g.name;
};

/* ---------- 원천징수(사업소득): 소득세(10원 미만 버림, 1,000원 미만이면 0) + 지방소득세 그 10% ---------- */
export function taxOf(gross, rate) {
  if (!rate) return { tax: 0, net: gross };
  const incomeRate = Math.round((rate / 1.1) * 10000) / 10000; // 3.3 → 3 (소득세), 나머지는 지방소득세
  let inc = Math.floor((gross * incomeRate) / 100 / 10) * 10;
  if (inc < 1000) inc = 0;
  const loc = Math.floor((inc * 0.1) / 10) * 10;
  return { tax: inc + loc, net: gross - inc - loc };
}
// 파트너 세금 유형에 맞춘 지급액. 사업자는 원천징수 없이 전액 지급하고 세금계산서(면세는 계산서)를 받는다
export const taxTypeOf = (p) => (TAX_TYPES[p?.tax_type] ? p.tax_type : 'individual');
export function payoutTax(partner, gross, s) {
  return taxTypeOf(partner) === 'individual' ? taxOf(gross, s.tax_rate) : { tax: 0, net: gross };
}

/* ---------- 코드 ---------- */
const ALPHA = 'abcdefghjkmnpqrstuvwxyz23456789';
export async function newCode(env) {
  for (let i = 0; i < 8; i++) {
    const code = 'ad' + [...crypto.getRandomValues(new Uint8Array(5))].map((b) => ALPHA[b % ALPHA.length]).join('');
    if (!(await first(env, 'SELECT 1 FROM partners WHERE code = ?', code))) return code;
  }
  throw new Error('코드를 만들지 못했습니다.');
}

/* ---------- web.adbles.com 주문 기록(웹 프록시가 알려 준다) ---------- */
// 주문 금액(실결제 금액)은 원본 /api/order/<token> 의 amount 를 읽는다(2026-12-17~, 카드·계좌 공통).
// 예전 원본에는 amount 가 없어 계좌이체 주문만 결제 대기 화면의 입금액을 읽었다(아래 readPendingAmount, 예비용).
// 로컬 시험에서는 --var ORDER_ORIGIN:http://127.0.0.1:8790 처럼 원본을 바꿀 수 있다(운영은 기본값)
const originOf = (env) => env?.ORDER_ORIGIN || ORDER_ORIGIN;
async function readOrderJson(env, token) {
  try {
    const r = await fetch(`${originOf(env)}/api/order/${token}`, { headers: { 'user-agent': 'adbles-partner' } });
    if (r.status === 404) return { status: 'missing' };
    return await r.json();
  } catch { return null; }
}
const amountOf = (j) => (j && Number(j.amount) > 0 ? Math.round(Number(j.amount)) : null);
async function readPendingAmount(env, token) {
  try {
    const r = await fetch(`${originOf(env)}/order/${token}`, { headers: { 'user-agent': 'adbles-partner' } });
    const t = await r.text();
    const m = t.match(/입금액<\/span><b[^>]*>([\d,]+)원/);
    return m ? Number(m[1].replace(/,/g, '')) : null;
  } catch { return null; }
}

const PLAN_NAMES = { pro: '웹사이트 기본형', premium: '웹사이트 프리미엄', landing: '랜딩페이지', gw: '맞춤형 ERP·그룹웨어', ai_diag: 'AI 업무자동화 진단', ai_poc: 'AI 업무자동화 시범(PoC)', sian_dom: '시안 + 내 도메인 연결', sian_pro: '시안 고급 수정·제작' };
const PLAN_PRODUCT = { landing: 'landing', pro: 'landing', premium: 'premium', gw: 'groupware', ai_diag: 'ai_diag', ai_poc: 'automation' };
const planProduct = (plan) => PLAN_PRODUCT[plan] || 'homepage';

export async function recordWebOrder(env, b) {
  const code = String(b.code || '').toLowerCase();
  const token = String(b.token || '');
  if (!CODE_RE.test(code) || !/^[0-9a-f-]{36}$/.test(token)) return { ok: false, reason: 'bad' };
  const p = await first(env, "SELECT id, email, phone FROM partners WHERE code = ? AND status = 'active'", code);
  if (!p) return { ok: false, reason: 'no_partner' };
  const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
  const phone = String(b.phone || '').replace(/\D/g, '');
  const self = (email && email === p.email) || (phone && phone === String(p.phone || '').replace(/\D/g, '')) ? 1 : 0;
  const amount = amountOf(await readOrderJson(env, token)) ?? (b.method === 'bank' ? await readPendingAmount(env, token) : null);
  const now = nowIso();
  await run(env,
    `INSERT OR IGNORE INTO partner_orders (id, partner_id, code, source, ext_token, product, product_name, customer_name, customer_email, customer_phone4, pay_method, amount, stage, ordered_at, self_flag, updated_at)
     VALUES (?, ?, ?, 'web', ?, ?, ?, ?, ?, ?, ?, ?, 'ordered', ?, ?, ?)`,
    uuid(), p.id, code, token, planProduct(b.plan), PLAN_NAMES[b.plan] || '홈페이지 제작',
    String(b.name || '').slice(0, 40), email, phone.slice(-4), b.method === 'card' ? 'card' : 'bank', amount, now, self, now);
  return { ok: true };
}

async function syncWebOrders(env) {
  const since = addDays(nowIso(), -120);
  const rows = await all(env,
    `SELECT id, ext_token, stage, amount FROM partner_orders
      WHERE source = 'web' AND ext_token IS NOT NULL AND stage <> 'canceled' AND stage <> 'done' AND ordered_at > ?
      ORDER BY COALESCE(checked_at, '') LIMIT 12`, since);
  for (const o of rows) {
    const j = await readOrderJson(env, o.ext_token);
    const status = String(j?.status || '');
    const now = nowIso();
    // 금액이 비어 있으면(카드 주문 등) 원본 주문의 실결제 금액으로 채운다. 관리자가 넣은 금액은 덮지 않는다
    const amt = amountOf(j);
    if (amt && o.amount == null) await run(env, 'UPDATE partner_orders SET amount = ?, updated_at = ? WHERE id = ? AND amount IS NULL', amt, now, o.id);
    if (status === 'paid' && o.stage === 'ordered') {
      await run(env, "UPDATE partner_orders SET stage = 'paid', paid_at = ?, checked_at = ?, updated_at = ? WHERE id = ?", now, now, now, o.id);
    } else if (['canceled', 'refunded', 'refund'].includes(status)) {
      await run(env, "UPDATE partner_orders SET stage = 'canceled', canceled_at = ?, checked_at = ?, updated_at = ? WHERE id = ?", now, now, now, o.id);
    } else {
      await run(env, 'UPDATE partner_orders SET checked_at = ? WHERE id = ?', now, o.id);
    }
  }
}

/* ---------- web.adbles.com 상담 신청(맞춤형 상품) 기록: 프록시가 접수 번호와 영업코드를 알려 준다 ---------- */
// 금액은 계약 뒤 관리자가 넣는다(단계 '상담 접수' → 결제 완료로 바꾸면 커미션이 생긴다).
export function productFromText(text) {
  const t = String(text || '');
  const s = (t.match(/\[상품\]\s*([^\n]+)/) || [])[1] || t;
  if (/ERP|그룹웨어/i.test(s)) return 'groupware';
  if (/AI\s*시범|본\s*구축|PoC/i.test(s)) return 'automation';
  if (/진단/.test(s)) return 'ai_diag';
  if (/상담봇|자동화/.test(s)) return 'automation';
  if (/프리미엄|쇼핑몰|다페이지/.test(s)) return 'premium';
  if (/기본형/.test(s)) return 'landing';
  return 'homepage';
}
export async function recordWebLead(env, b) {
  const code = String(b.code || '').toLowerCase();
  const leadId = Number(b.lead_id);
  if (!CODE_RE.test(code) || !Number.isInteger(leadId) || leadId <= 0) return { ok: false, reason: 'bad' };
  const p = await first(env, "SELECT id, email, phone, name FROM partners WHERE code = ? AND status = 'active'", code);
  if (!p) return { ok: false, reason: 'no_partner' };
  const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
  const phone = String(b.phone || '').replace(/\D/g, '');
  const self = (email && email === p.email) || (phone && phone === String(p.phone || '').replace(/\D/g, '')) ? 1 : 0;
  const product = productFromText(b.message);
  const now = nowIso();
  const r = await run(env,
    `INSERT OR IGNORE INTO partner_orders (id, partner_id, code, source, ext_token, product, product_name, customer_name, customer_email, customer_phone4, amount, stage, ordered_at, self_flag, memo, updated_at)
     VALUES (?, ?, ?, 'lead', ?, ?, ?, ?, ?, ?, NULL, 'lead', ?, ?, ?, ?)`,
    uuid(), p.id, code, `lead-${leadId}`, product, `${productOf(product)?.name || '상담'} (상담 신청)`,
    String(b.name || '').slice(0, 40), email, phone.slice(-4), now, self, `web.adbles.com 상담 신청 접수 번호 ${leadId}`, now);
  return { ok: true, created: !!r?.meta?.changes, product, partner: { name: p.name, code } };
}

/* ---------- 자동 승급: 확정된 내 주문 누적 금액·건수로 L1 → L2 → L3 (내려가지는 않는다, 예외·예전 등급은 그대로) ---------- */
async function autoPromote(env, grades) {
  const auto = grades.filter((g) => g.kind === 'auto').sort((a, b) => a.level - b.level);
  if (auto.length < 2) return;
  const levels = auto.map((g) => g.level);
  const rows = await all(env,
    `SELECT p.id, p.grade, COALESCE(SUM(c.base), 0) AS sales, COUNT(c.id) AS n
       FROM partners p JOIN partner_commissions c ON c.partner_id = p.id AND c.kind = 'direct' AND c.status IN ('confirmed', 'requested', 'paid')
      WHERE p.status = 'active' AND p.grade IN (${levels.map(() => '?').join(',')})
      GROUP BY p.id`, ...levels);
  for (const r of rows) {
    let target = Number(r.grade);
    for (const g of auto) {
      const bySales = Number(g.min_sales) > 0 && Number(r.sales) >= Number(g.min_sales);
      const byCount = Number(g.min_count) > 0 && Number(r.n) >= Number(g.min_count);
      if (g.level > target && (bySales || byCount)) target = g.level;
    }
    if (target > Number(r.grade)) await run(env, 'UPDATE partners SET grade = ?, grade_at = ?, updated_at = ? WHERE id = ? AND grade = ?', target, nowIso(), nowIso(), r.id, r.grade);
  }
}

/* ---------- 수익 정리: 승급 → 커미션 만들기(내 주문·추천 보상) → 취소·환불 반영 → 기간 지나면 확정 ---------- */
export async function settle(env, { force = false } = {}) {
  const s = await getSettings(env);
  const now = nowIso();
  if (!force && s.last_settle && Date.now() - Date.parse(s.last_settle) < 90e3) return;
  await setSetting(env, 'last_settle', now);
  await syncWebOrders(env).catch((e) => console.error('partner sync', e?.message));

  const grades = await getGrades(env);
  await autoPromote(env, grades).catch((e) => console.error('partner promote', e?.message));

  // 1) 내 주문 커미션: 실결제 금액 × (결제 시점 등급의 상품 유형별 요율, 갱신이면 갱신 요율)
  const ready = await all(env,
    `SELECT o.id, o.partner_id, o.product, o.is_renewal, o.amount, o.paid_at, o.ordered_at, p.grade, p.rate_override, p.custom_first_rate, p.custom_renewal_rate
       FROM partner_orders o JOIN partners p ON p.id = o.partner_id
       LEFT JOIN partner_commissions c ON c.order_id = o.id
      WHERE c.id IS NULL AND o.self_flag = 0 AND o.amount > 0 AND o.stage IN (${LIVE_STAGES.map(() => '?').join(',')})`, ...LIVE_STAGES);
  for (const o of ready) {
    const type = typeOf(o.product);
    const rate = rateFor(o, grades, type, !!o.is_renewal);
    await run(env,
      `INSERT OR IGNORE INTO partner_commissions (id, order_id, partner_id, base, rate, amount, status, hold_until, kind, src_order_id, memo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'hold', ?, 'direct', ?, ?, ?, ?)`,
      uuid(), o.id, o.partner_id, o.amount, rate, Math.floor((o.amount * rate) / 100), addDays(o.paid_at || o.ordered_at || now, s.hold_days), o.id,
      `${TYPE_LABEL[type] || ''}${o.is_renewal ? ' · 갱신' : ''}`, now, now);
  }

  // 2) 추천 보상: 주문한 파트너를 추천한 파트너(바로 위 한 명)에게만, 회사 몫에서 따로(하위 파트너 커미션은 그대로). 그 위로는 적립하지 않는다
  if (s.referral_rate > 0) {
    const refs = await all(env,
      `SELECT c.order_id, c.base, c.hold_until, p.parent_id, p.code AS child_code
         FROM partner_commissions c
         JOIN partner_orders o ON o.id = c.order_id
         JOIN partners p ON p.id = o.partner_id
         JOIN partners up ON up.id = p.parent_id AND up.status = 'active'
         LEFT JOIN partner_commissions r ON r.order_id = c.order_id || ':ref'
        WHERE c.kind = 'direct' AND c.status IN ('hold', 'confirmed') AND c.base > 0 AND r.id IS NULL AND p.parent_id <> p.id`);
    for (const x of refs) {
      await run(env,
        `INSERT OR IGNORE INTO partner_commissions (id, order_id, partner_id, base, rate, amount, status, hold_until, kind, src_order_id, memo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'hold', ?, 'referral', ?, ?, ?, ?)`,
        uuid(), `${x.order_id}:ref`, x.parent_id, x.base, s.referral_rate, Math.floor((x.base * s.referral_rate) / 100), x.hold_until, x.order_id,
        `추천 보상(내가 추천한 파트너 ${x.child_code})`, now, now);
    }
  }

  // 3) 취소·환불·본인 주문: 확정 전이면 커미션 취소
  await run(env,
    `UPDATE partner_commissions SET status = 'canceled', updated_at = ?
      WHERE status IN ('hold', 'confirmed') AND kind <> 'clawback'
        AND COALESCE(src_order_id, order_id) IN (SELECT id FROM partner_orders WHERE stage = 'canceled' OR self_flag = 1)`, now);
  // 4) 이미 지급한 뒤 환불된 주문: 다음 출금에서 빼도록 같은 금액만큼 마이너스 항목을 만든다
  const claws = await all(env,
    `SELECT c.* FROM partner_commissions c
       LEFT JOIN partner_commissions x ON x.order_id = c.order_id || ':claw'
      WHERE c.status = 'paid' AND c.kind IN ('direct', 'referral') AND c.amount > 0 AND x.id IS NULL
        AND COALESCE(c.src_order_id, c.order_id) IN (SELECT id FROM partner_orders WHERE stage = 'canceled')`);
  for (const c of claws) {
    await run(env,
      `INSERT OR IGNORE INTO partner_commissions (id, order_id, partner_id, base, rate, amount, status, hold_until, confirmed_at, kind, src_order_id, memo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, 'clawback', ?, ?, ?, ?)`,
      uuid(), `${c.order_id}:claw`, c.partner_id, c.base, c.rate, -Math.abs(Number(c.amount)), now, now, c.src_order_id || c.order_id, '결제 취소·환불로 지급분 차감', now, now);
  }
  // 5) 확정: 결제일 + hold_days(기본 7일, 환불 기간)가 지나고 취소가 없으면
  const stages = s.require_prd ? CONFIRM_STAGES : LIVE_STAGES;
  await run(env,
    `UPDATE partner_commissions SET status = 'confirmed', confirmed_at = ?, updated_at = ?
      WHERE status = 'hold' AND hold_until <= ?
        AND COALESCE(src_order_id, order_id) IN (SELECT id FROM partner_orders WHERE self_flag = 0 AND stage IN (${stages.map(() => '?').join(',')}))`, now, now, now, ...stages);
}

/* ---------- 파트너 한 명의 수익 요약 ---------- */
export async function summaryOf(env, partnerId) {
  const rows = await all(env, 'SELECT status, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS sum FROM partner_commissions WHERE partner_id = ? GROUP BY status', partnerId);
  const by = Object.fromEntries(rows.map((r) => [r.status, r]));
  const v = (k) => Number(by[k]?.sum || 0);
  return { hold: v('hold'), confirmed: v('confirmed'), requested: v('requested'), paid: v('paid'), canceled: v('canceled') };
}
