// 그룹웨어 관리자 > 파트너 관리 API. 최고관리자(sk)만 쓴다.
//  GET  /api/gw/partner-admin/overview            설정·등급·파트너·주문·커미션·출금 한 번에
//  POST /api/gw/partner-admin/settings            확정 대기일·최소 출금액·원천징수율·가입 시 등급(presets)
//  POST /api/gw/partner-admin/grades              등급 이름·커미션율
//  POST /api/gw/partner-admin/partners/:id        등급·개별율·직원 여부·상태·메모
//  GET  /api/gw/partner-admin/partners/:id/bank   계좌번호 원문(출금 처리할 때만)
//  POST /api/gw/partner-admin/orders              주문 직접 등록(상담형 상품 등)
//  POST /api/gw/partner-admin/orders/:id          금액·단계·결제일·본인주문 표시·메모
//  POST /api/gw/partner-admin/commissions/:id     커미션 금액·율·상태·확정일 직접 변경
//  POST /api/gw/partner-admin/payouts/:id         지급 완료 / 반려
//  POST /api/gw/partner-admin/sync                주문 상태 다시 확인 + 수익 정리
import { all, first, run, nowIso, uuid } from '../lib/db.js';
import { fail } from '../lib/http.js';
import { requireRole, audit } from '../lib/auth.js';
import { openPassword } from '../lib/webmailCrypto.js';
import { sendSystemMail } from '../lib/systemMail.js';
import { getSettings, setSetting, getGrades, rateOf, settle, PRODUCTS, productOf, STAGES, won, addDays } from '../partner/core.js';

const STAGE_KEYS = [...STAGES.map(([k]) => k), 'canceled'];
const C_STATUS = ['hold', 'confirmed', 'requested', 'paid', 'canceled'];
const num = (v, d = null) => (v === '' || v == null || Number.isNaN(Number(v)) ? d : Number(v));
const isoOrNull = (v) => { if (!v) return null; const t = Date.parse(String(v).length === 10 ? `${v}T00:00:00+09:00` : v); return Number.isFinite(t) ? new Date(t).toISOString() : null; };

async function guard(ctx) {
  const { user } = await requireRole(ctx, 'super_admin');
  return user;
}

export function register(router) {
  router.add('GET', '/api/gw/partner-admin/overview', async (ctx) => {
    await guard(ctx);
    const env = ctx.env;
    await settle(env).catch((e) => console.error('settle', e?.message));
    const [settings, grades, partners, orders, commissions, payouts, clicks] = await Promise.all([
      getSettings(env), getGrades(env),
      all(env, `SELECT id, code, email, name, phone, channel, channel_url, grade, rate_override, is_staff, status, bank_name, bank_holder, bank_last4,
                       CASE WHEN bank_account_enc IS NULL THEN 0 ELSE 1 END AS has_bank, marketing_agree, memo, created_at, last_login_at
                  FROM partners ORDER BY created_at DESC`),
      all(env, 'SELECT * FROM partner_orders ORDER BY ordered_at DESC LIMIT 500'),
      all(env, 'SELECT * FROM partner_commissions ORDER BY created_at DESC LIMIT 1000'),
      all(env, 'SELECT * FROM partner_payouts ORDER BY requested_at DESC LIMIT 300'),
      all(env, "SELECT code, SUM(n) AS n FROM partner_clicks WHERE day >= date('now', '-30 days') GROUP BY code"),
    ]);
    const clickBy = Object.fromEntries(clicks.map((c) => [c.code, Number(c.n || 0)]));
    const sumBy = {};
    for (const c of commissions) {
      const s = (sumBy[c.partner_id] ||= { hold: 0, confirmed: 0, requested: 0, paid: 0, canceled: 0 });
      s[c.status] = (s[c.status] || 0) + Number(c.amount || 0);
    }
    return {
      settings: { hold_days: settings.hold_days, min_payout: settings.min_payout, tax_rate: settings.tax_rate, presets: settings.presets },
      grades,
      products: PRODUCTS.map(({ key, name }) => ({ key, name })),
      partners: partners.map((p) => ({ ...p, rate: rateOf(p, grades), clicks30: clickBy[p.code] || 0, sums: sumBy[p.id] || { hold: 0, confirmed: 0, requested: 0, paid: 0, canceled: 0 } })),
      orders, commissions, payouts,
    };
  });

  router.add('POST', '/api/gw/partner-admin/sync', async (ctx) => {
    await guard(ctx);
    await settle(ctx.env, { force: true });
    return { ok: true };
  });

  router.add('POST', '/api/gw/partner-admin/settings', async (ctx) => {
    const user = await guard(ctx);
    const b = await ctx.body();
    const before = await getSettings(ctx.env);
    const hold = num(b.hold_days); const min = num(b.min_payout); const tax = num(b.tax_rate);
    if (hold == null || hold < 0 || hold > 365) fail(400, '확정 대기일은 0~365일로 정해 주세요.', 'bad_hold');
    if (min == null || min < 0) fail(400, '최소 출금액을 확인해 주세요.', 'bad_min');
    if (tax == null || tax < 0 || tax > 30) fail(400, '원천징수율을 확인해 주세요.', 'bad_tax');
    let presets = b.presets;
    if (typeof presets === 'string') { try { presets = JSON.parse(presets || '{}'); } catch { fail(400, '가입 시 등급 목록 형식이 맞지 않습니다.', 'bad_presets'); } }
    const clean = {};
    for (const [k, v] of Object.entries(presets || {})) { const lv = Number(v); if (/@/.test(k) && lv >= 1 && lv <= 5) clean[k.trim().toLowerCase()] = lv; }
    await setSetting(ctx.env, 'hold_days', hold);
    await setSetting(ctx.env, 'min_payout', Math.round(min));
    await setSetting(ctx.env, 'tax_rate', tax);
    await setSetting(ctx.env, 'presets', JSON.stringify(clean));
    await audit(ctx.env, user.id, 'partner.settings', 'partner_settings', null, before, { hold_days: hold, min_payout: min, tax_rate: tax, presets: clean });
    return { ok: true };
  });

  router.add('POST', '/api/gw/partner-admin/grades', async (ctx) => {
    const user = await guard(ctx);
    const b = await ctx.body();
    const list = Array.isArray(b.grades) ? b.grades : [];
    if (list.length !== 5) fail(400, '등급 5개를 모두 보내 주세요.', 'bad_grades');
    const before = await getGrades(ctx.env);
    for (const g of list) {
      const level = Number(g.level); const rate = num(g.rate);
      const name = String(g.name || '').trim().slice(0, 20);
      if (!(level >= 1 && level <= 5) || !name || rate == null || rate < 0 || rate > 100) fail(400, '등급 이름과 커미션율(0~100%)을 확인해 주세요.', 'bad_grade');
      await run(ctx.env, 'INSERT INTO partner_grades (level, name, rate, description) VALUES (?, ?, ?, ?) ON CONFLICT(level) DO UPDATE SET name = excluded.name, rate = excluded.rate, description = excluded.description',
        level, name, rate, String(g.description || '').trim().slice(0, 80) || null);
    }
    await audit(ctx.env, user.id, 'partner.grades', 'partner_grades', null, before, list);
    return { ok: true };
  });

  router.add('POST', '/api/gw/partner-admin/partners/:id', async (ctx) => {
    const user = await guard(ctx);
    const b = await ctx.body();
    const p = await first(ctx.env, 'SELECT id, grade, rate_override, is_staff, status, memo, name FROM partners WHERE id = ?', ctx.params.id);
    if (!p) fail(404, '파트너를 찾지 못했습니다.', 'not_found');
    const grade = num(b.grade, p.grade);
    if (!(grade >= 1 && grade <= 5)) fail(400, '등급을 확인해 주세요.', 'bad_grade');
    const override = b.rate_override === '' || b.rate_override == null ? null : num(b.rate_override);
    if (override != null && (override < 0 || override > 100)) fail(400, '개별 커미션율은 0~100% 입니다.', 'bad_rate');
    const status = ['active', 'paused', 'closed'].includes(b.status) ? b.status : p.status;
    const after = { grade, rate_override: override, is_staff: b.is_staff ? 1 : 0, status, memo: String(b.memo ?? p.memo ?? '').slice(0, 500) || null };
    await run(ctx.env, 'UPDATE partners SET grade = ?, rate_override = ?, is_staff = ?, status = ?, memo = ?, updated_at = ? WHERE id = ?',
      after.grade, after.rate_override, after.is_staff, after.status, after.memo, nowIso(), p.id);
    if (status === 'closed') await run(ctx.env, 'DELETE FROM partner_sessions WHERE partner_id = ?', p.id);
    await audit(ctx.env, user.id, 'partner.update', 'partner', p.id, p, after);
    return { ok: true };
  });

  router.add('GET', '/api/gw/partner-admin/partners/:id/bank', async (ctx) => {
    const user = await guard(ctx);
    const p = await first(ctx.env, 'SELECT id, bank_name, bank_holder, bank_account_enc FROM partners WHERE id = ?', ctx.params.id);
    if (!p?.bank_account_enc) fail(404, '등록된 계좌가 없습니다.', 'no_bank');
    const account = await openPassword(ctx.env, `partner:${p.id}`, p.bank_account_enc);
    await audit(ctx.env, user.id, 'partner.bank_view', 'partner', p.id, null, null);
    return { bank_name: p.bank_name, bank_holder: p.bank_holder, account };
  });

  router.add('POST', '/api/gw/partner-admin/orders', async (ctx) => {
    const user = await guard(ctx);
    const b = await ctx.body();
    const code = String(b.code || '').trim().toLowerCase();
    const p = await first(ctx.env, 'SELECT id, code FROM partners WHERE code = ? OR id = ?', code, String(b.partner_id || ''));
    if (!p) fail(400, '영업코드에 맞는 파트너가 없습니다.', 'no_partner');
    const product = productOf(b.product);
    const amount = num(b.amount);
    const stage = STAGE_KEYS.includes(b.stage) ? b.stage : 'paid';
    const now = nowIso();
    const ordered = isoOrNull(b.ordered_at) || now;
    const paid = ['ordered', 'canceled'].includes(stage) ? null : (isoOrNull(b.paid_at) || ordered);
    const id = uuid();
    await run(ctx.env,
      `INSERT INTO partner_orders (id, partner_id, code, source, product, product_name, customer_name, amount, stage, ordered_at, paid_at, memo, updated_at)
       VALUES (?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, p.id, p.code, product?.key || null, String(b.product_name || product?.name || '').slice(0, 60) || null,
      String(b.customer_name || '').slice(0, 40) || null, amount != null && amount > 0 ? Math.round(amount) : null, stage, ordered, paid,
      String(b.memo || '').slice(0, 500) || null, now);
    await audit(ctx.env, user.id, 'partner.order_create', 'partner_order', id, null, b);
    await settle(ctx.env, { force: true });
    return { ok: true, id };
  });

  router.add('POST', '/api/gw/partner-admin/orders/:id', async (ctx) => {
    const user = await guard(ctx);
    const b = await ctx.body();
    const o = await first(ctx.env, 'SELECT * FROM partner_orders WHERE id = ?', ctx.params.id);
    if (!o) fail(404, '주문을 찾지 못했습니다.', 'not_found');
    const stage = STAGE_KEYS.includes(b.stage) ? b.stage : o.stage;
    const amount = b.amount === '' ? null : num(b.amount, o.amount);
    const now = nowIso();
    let paidAt = 'paid_at' in b ? isoOrNull(b.paid_at) : o.paid_at;
    if (!paidAt && !['ordered', 'canceled'].includes(stage)) paidAt = now;
    const after = {
      stage, amount: amount != null && amount > 0 ? Math.round(amount) : null, paid_at: paidAt,
      canceled_at: stage === 'canceled' ? (o.canceled_at || now) : null,
      self_flag: 'self_flag' in b ? (b.self_flag ? 1 : 0) : o.self_flag,
      product_name: 'product_name' in b ? String(b.product_name || '').slice(0, 60) || null : o.product_name,
      customer_name: 'customer_name' in b ? String(b.customer_name || '').slice(0, 40) || null : o.customer_name,
      memo: 'memo' in b ? String(b.memo || '').slice(0, 500) || null : o.memo,
    };
    await run(ctx.env, `UPDATE partner_orders SET stage = ?, amount = ?, paid_at = ?, canceled_at = ?, self_flag = ?, product_name = ?, customer_name = ?, memo = ?, updated_at = ? WHERE id = ?`,
      after.stage, after.amount, after.paid_at, after.canceled_at, after.self_flag, after.product_name, after.customer_name, after.memo, now, o.id);
    // 아직 확정 대기인 커미션은 금액·결제일 변경을 따라간다(확정·신청·지급된 건은 커미션 화면에서 직접 고친다).
    const c = await first(ctx.env, 'SELECT * FROM partner_commissions WHERE order_id = ?', o.id);
    if (c && c.status === 'hold' && after.amount) {
      const s = await getSettings(ctx.env);
      await run(ctx.env, 'UPDATE partner_commissions SET base = ?, amount = ?, hold_until = ?, updated_at = ? WHERE id = ?',
        after.amount, Math.floor((after.amount * c.rate) / 100), addDays(after.paid_at || o.ordered_at, s.hold_days), now, c.id);
    }
    if (c && c.status === 'canceled' && stage !== 'canceled') await run(ctx.env, "UPDATE partner_commissions SET status = 'hold', updated_at = ? WHERE id = ?", now, c.id);
    await audit(ctx.env, user.id, 'partner.order_update', 'partner_order', o.id, o, after);
    await settle(ctx.env, { force: true });
    return { ok: true };
  });

  router.add('POST', '/api/gw/partner-admin/commissions/:id', async (ctx) => {
    const user = await guard(ctx);
    const b = await ctx.body();
    const c = await first(ctx.env, 'SELECT * FROM partner_commissions WHERE id = ?', ctx.params.id);
    if (!c) fail(404, '커미션을 찾지 못했습니다.', 'not_found');
    const status = C_STATUS.includes(b.status) ? b.status : c.status;
    if (status !== c.status && (c.status === 'requested' || status === 'requested')) fail(400, '출금 신청 중인 커미션은 출금 화면에서 지급·반려로 처리해 주세요.', 'in_payout');
    const rate = num(b.rate, c.rate);
    const base = num(b.base, c.base);
    const amount = 'amount' in b && b.amount !== '' ? Math.round(num(b.amount, c.amount)) : Math.floor((base * rate) / 100);
    const holdUntil = isoOrNull(b.hold_until) || c.hold_until;
    const now = nowIso();
    const after = { status, rate, base, amount, hold_until: holdUntil, memo: 'memo' in b ? String(b.memo || '').slice(0, 500) || null : c.memo };
    await run(ctx.env, 'UPDATE partner_commissions SET status = ?, rate = ?, base = ?, amount = ?, hold_until = ?, confirmed_at = ?, memo = ?, updated_at = ? WHERE id = ?',
      after.status, after.rate, after.base, after.amount, after.hold_until, status === 'confirmed' ? (c.confirmed_at || now) : c.confirmed_at, after.memo, now, c.id);
    await audit(ctx.env, user.id, 'partner.commission_update', 'partner_commission', c.id, c, after);
    return { ok: true };
  });

  router.add('POST', '/api/gw/partner-admin/payouts/:id', async (ctx) => {
    const user = await guard(ctx);
    const b = await ctx.body();
    const x = await first(ctx.env, 'SELECT * FROM partner_payouts WHERE id = ?', ctx.params.id);
    if (!x) fail(404, '출금 신청을 찾지 못했습니다.', 'not_found');
    if (x.status !== 'requested') fail(400, '이미 처리된 출금 신청입니다.', 'done');
    const now = nowIso();
    const memo = String(b.memo || '').slice(0, 300) || null;
    if (b.action === 'paid') {
      await ctx.env.DB.batch([
        ctx.env.DB.prepare("UPDATE partner_payouts SET status = 'paid', processed_at = ?, memo = ? WHERE id = ?").bind(now, memo, x.id),
        ctx.env.DB.prepare("UPDATE partner_commissions SET status = 'paid', updated_at = ? WHERE payout_id = ? AND status = 'requested'").bind(now, x.id),
      ]);
    } else if (b.action === 'reject') {
      if (!memo) fail(400, '반려 사유를 적어 주세요.', 'need_memo');
      await ctx.env.DB.batch([
        ctx.env.DB.prepare("UPDATE partner_payouts SET status = 'rejected', processed_at = ?, memo = ? WHERE id = ?").bind(now, memo, x.id),
        ctx.env.DB.prepare("UPDATE partner_commissions SET status = 'confirmed', payout_id = NULL, updated_at = ? WHERE payout_id = ? AND status = 'requested'").bind(now, x.id),
      ]);
    } else fail(400, '처리 방법을 골라 주세요.', 'bad_action');
    await audit(ctx.env, user.id, `partner.payout_${b.action}`, 'partner_payout', x.id, x, { memo });
    const p = await first(ctx.env, 'SELECT name, email FROM partners WHERE id = ?', x.partner_id);
    if (p) {
      const paid = b.action === 'paid';
      sendSystemMail(ctx.env, {
        to: p.email, subject: `[애드블스 파트너] 출금 ${paid ? '지급 완료' : '반려'} 안내`, title: `${p.name}님, 출금 신청이 ${paid ? '지급됐어요' : '반려됐어요'}`,
        lines: paid ? [`입금액 ${won(x.net)}원 (신청 ${won(x.gross)}원 − 원천징수 ${won(x.tax)}원)`, `계좌: ${x.bank_snapshot || ''}`, ...(memo ? [`메모: ${memo}`] : [])]
          : [`사유: ${memo}`, '수익은 다시 출금 가능 상태로 돌아갔어요. 내용을 확인한 뒤 다시 신청해 주세요.'],
        button: { label: '대시보드 열기', url: 'https://partner.adbles.com/dashboard' },
      }).catch(() => {});
    }
    return { ok: true };
  });
}
