// 애드블스 파트너 프로그램 공통 규칙: 상품 목록, 등급·커미션율, 수익 확정(settle), 원천징수, web.adbles.com 주문 상태 확인.
// 포털(portal.js)과 그룹웨어 관리(routes/partnerAdmin.js)가 같이 쓴다.
import { all, first, run, nowIso, uuid } from '../lib/db.js';

export const CODE_RE = /^ad[a-z0-9]{5}$/;
export const REF_DAYS = 30;
// 주문 원본(web.adbles.com 이 대신 보여 주는 결제 시스템). 결제 상태는 /api/order/<token> 으로 확인한다.
export const ORDER_ORIGIN = 'https://m.bizhelp.kr';

// 파트너가 링크를 받는 상품. 링크는 partner.adbles.com/r/<코드>/<key> → url?ref=<코드>
export const PRODUCTS = [
  { key: 'homepage', name: '검색형 홈페이지 제작', desc: '업종별 템플릿으로 만드는 홈페이지. 결제까지 온라인으로 끝나요.', url: 'https://web.adbles.com/', online: true },
  { key: 'landing', name: '랜딩페이지 제작', desc: '광고·이벤트용 한 장짜리 페이지. 온라인 결제 상품이에요.', url: 'https://web.adbles.com/order?plan=landing', online: true },
  { key: 'groupware', name: '붙박이형 그룹웨어', desc: '회사 홈페이지 안에 맞춤으로 만드는 그룹웨어. 상담 뒤 계약해요.', url: 'https://adbles.com/solutions/homepage/groupware' },
  { key: 'ads', name: '온라인·SNS 광고대행', desc: '검색·SNS 광고 운영 대행. 상담 뒤 계약해요.', url: 'https://adbles.com/solutions/ads' },
  { key: 'automation', name: '업무 자동화·AI 챗봇', desc: '반복 업무 자동화와 상담 챗봇 구축. 상담 뒤 계약해요.', url: 'https://auto.adbles.com/' },
  { key: 'home', name: '애드블스 소개(전체)', desc: '어떤 서비스가 맞을지 모를 때 보내는 회사 홈페이지.', url: 'https://adbles.com/' },
];
export const productOf = (key) => PRODUCTS.find((p) => p.key === key) || null;

export const STAGES = [
  ['ordered', '주문 접수'],
  ['paid', '결제 완료'],
  ['prd', 'PRD 접수'],
  ['building', '제작·진행 중'],
  ['done', '완료'],
];
export const STAGE_LABEL = { ...Object.fromEntries(STAGES), canceled: '취소' };
export const COMMISSION_LABEL = { hold: '확정 대기', confirmed: '확정(출금 가능)', requested: '출금 신청 중', paid: '지급 완료', canceled: '취소' };
export const PAYOUT_LABEL = { requested: '신청 접수', paid: '지급 완료', rejected: '반려' };
const LIVE_STAGES = ['paid', 'prd', 'building', 'done'];
// 확정은 PRD(제작 요청서)가 접수된 뒤부터 가능하다(결제일 + hold_days 가 지나고, 그때까지 취소가 없어야 함).
export const CONFIRM_STAGES = ['prd', 'building', 'done'];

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
    hold_days: Math.max(0, Number(s.hold_days ?? 30) || 0),
    min_payout: Math.max(0, Number(s.min_payout ?? 10000) || 0),
    tax_rate: Math.max(0, Number(s.tax_rate ?? 3.3) || 0),
    presets,
    last_settle: s.last_settle || '',
  };
}
export const setSetting = (env, key, value) => run(env, 'INSERT INTO partner_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));

export const getGrades = (env) => all(env, 'SELECT level, name, rate, description FROM partner_grades ORDER BY level');
export function rateOf(partner, grades) {
  if (partner.rate_override != null && partner.rate_override !== '') return Number(partner.rate_override);
  return Number(grades.find((g) => g.level === partner.grade)?.rate ?? grades[0]?.rate ?? 0);
}
export const gradeName = (level, grades) => grades.find((g) => g.level === level)?.name || `${level}단계`;

/* ---------- 원천징수(사업소득): 소득세(10원 미만 버림, 1,000원 미만이면 0) + 지방소득세 그 10% ---------- */
export function taxOf(gross, rate) {
  if (!rate) return { tax: 0, net: gross };
  const incomeRate = Math.round((rate / 1.1) * 10000) / 10000; // 3.3 → 3 (소득세), 나머지는 지방소득세
  let inc = Math.floor((gross * incomeRate) / 100 / 10) * 10;
  if (inc < 1000) inc = 0;
  const loc = Math.floor((inc * 0.1) / 10) * 10;
  return { tax: inc + loc, net: gross - inc - loc };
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
// 계좌이체 주문은 결제 대기 화면에 입금액이 보여서 금액을 바로 읽는다. 카드 주문은 관리자가 금액을 넣는다.
async function readPendingAmount(token) {
  try {
    const r = await fetch(`${ORDER_ORIGIN}/order/${token}`, { headers: { 'user-agent': 'adbles-partner' } });
    const t = await r.text();
    const m = t.match(/입금액<\/span><b[^>]*>([\d,]+)원/);
    return m ? Number(m[1].replace(/,/g, '')) : null;
  } catch { return null; }
}

const PLAN_NAMES = { pro: '홈페이지 제작', landing: '랜딩페이지 제작', gw: '맞춤 그룹웨어', sian_dom: '시안 + 내 도메인 연결', sian_pro: '시안 고급 수정·제작' };
const planProduct = (plan) => (plan === 'landing' ? 'landing' : plan === 'gw' ? 'groupware' : 'homepage');

export async function recordWebOrder(env, b) {
  const code = String(b.code || '').toLowerCase();
  const token = String(b.token || '');
  if (!CODE_RE.test(code) || !/^[0-9a-f-]{36}$/.test(token)) return { ok: false, reason: 'bad' };
  const p = await first(env, "SELECT id, email, phone FROM partners WHERE code = ? AND status = 'active'", code);
  if (!p) return { ok: false, reason: 'no_partner' };
  const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
  const phone = String(b.phone || '').replace(/\D/g, '');
  const self = (email && email === p.email) || (phone && phone === String(p.phone || '').replace(/\D/g, '')) ? 1 : 0;
  const amount = b.method === 'bank' ? await readPendingAmount(token) : null;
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
    let status = '';
    try {
      const r = await fetch(`${ORDER_ORIGIN}/api/order/${o.ext_token}`, { headers: { 'user-agent': 'adbles-partner' } });
      if (r.status === 404) status = 'missing';
      else status = String((await r.json())?.status || '');
    } catch { status = ''; }
    const now = nowIso();
    if (status === 'paid' && o.stage === 'ordered') {
      await run(env, "UPDATE partner_orders SET stage = 'paid', paid_at = ?, checked_at = ?, updated_at = ? WHERE id = ?", now, now, now, o.id);
    } else if (['canceled', 'refunded', 'refund'].includes(status)) {
      await run(env, "UPDATE partner_orders SET stage = 'canceled', canceled_at = ?, checked_at = ?, updated_at = ? WHERE id = ?", now, now, now, o.id);
    } else {
      await run(env, 'UPDATE partner_orders SET checked_at = ? WHERE id = ?', now, o.id);
    }
  }
}

/* ---------- 수익 정리: 커미션 만들기 → 취소 반영 → 기간 지나면 확정 ---------- */
export async function settle(env, { force = false } = {}) {
  const s = await getSettings(env);
  const now = nowIso();
  if (!force && s.last_settle && Date.now() - Date.parse(s.last_settle) < 90e3) return;
  await setSetting(env, 'last_settle', now);
  await syncWebOrders(env).catch((e) => console.error('partner sync', e?.message));

  const grades = await getGrades(env);
  const ready = await all(env,
    `SELECT o.id, o.partner_id, o.amount, o.paid_at, o.ordered_at, p.grade, p.rate_override
       FROM partner_orders o JOIN partners p ON p.id = o.partner_id
       LEFT JOIN partner_commissions c ON c.order_id = o.id
      WHERE c.id IS NULL AND o.self_flag = 0 AND o.amount > 0 AND o.stage IN (${LIVE_STAGES.map(() => '?').join(',')})`, ...LIVE_STAGES);
  for (const o of ready) {
    const rate = rateOf(o, grades);
    await run(env,
      `INSERT OR IGNORE INTO partner_commissions (id, order_id, partner_id, base, rate, amount, status, hold_until, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'hold', ?, ?, ?)`,
      uuid(), o.id, o.partner_id, o.amount, rate, Math.floor((o.amount * rate) / 100), addDays(o.paid_at || o.ordered_at || now, s.hold_days), now, now);
  }
  await run(env,
    `UPDATE partner_commissions SET status = 'canceled', updated_at = ?
      WHERE status IN ('hold', 'confirmed') AND order_id IN (SELECT id FROM partner_orders WHERE stage = 'canceled' OR self_flag = 1)`, now);
  await run(env,
    `UPDATE partner_commissions SET status = 'confirmed', confirmed_at = ?, updated_at = ?
      WHERE status = 'hold' AND hold_until <= ? AND order_id IN (SELECT id FROM partner_orders WHERE self_flag = 0 AND stage IN (${CONFIRM_STAGES.map(() => '?').join(',')}))`, now, now, now, ...CONFIRM_STAGES);
}

/* ---------- 파트너 한 명의 수익 요약 ---------- */
export async function summaryOf(env, partnerId) {
  const rows = await all(env, 'SELECT status, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS sum FROM partner_commissions WHERE partner_id = ? GROUP BY status', partnerId);
  const by = Object.fromEntries(rows.map((r) => [r.status, r]));
  const v = (k) => Number(by[k]?.sum || 0);
  return { hold: v('hold'), confirmed: v('confirmed'), requested: v('requested'), paid: v('paid'), canceled: v('canceled') };
}
