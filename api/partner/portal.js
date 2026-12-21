// 애드블스 파트너 포털: partner.adbles.com (다른 주소에서는 /partner 아래). 서버에서 HTML 을 만들어 내준다.
//  /            소개(등급·수익 확정 흐름)          /join /login /forgot /reset   가입·로그인·비밀번호 찾기
//  /dashboard   내 등급·링크·주문 진행·수익·출금      /terms                       파트너 약관
//  /product/<상품>  상품 상세·영업자료(QR·소개 문구)   /p/<상품>  고객용 원페이지 랜딩(상담·결제 연결)
//  /r/<코드>/<상품>  링크 클릭 기록 → .adbles.com 쿠키(adb_ref, 30일) → 상품 페이지
//  /api/*       가입·로그인·계정·출금 신청 + /api/hook/order(web.adbles.com 이 알려 주는 주문)
import { all, first, run, nowIso, uuid } from '../lib/db.js';
import { hashPassword, verifyPassword, sha256Hex } from '../lib/auth.js';
import { sealPassword } from '../lib/webmailCrypto.js';
import { sendSystemMail } from '../lib/systemMail.js';
import qrcode from './qrcode.js'; // QR 생성(MIT, Kazuhiko Arase)
import {
  CODE_RE, REF_DAYS, LINK_PRODUCTS, productOf, STAGES, STAGE_LABEL, COMMISSION_LABEL, PAYOUT_LABEL, KIND_LABEL, TYPE_LABEL, TAX_TYPES, SERVICE_NAME,
  won, esc, maskName, ymd, getSettings, getGrades, activeGrades, rateFor, rateSummary, gradeName, payoutTax, taxTypeOf, newCode,
  recordWebOrder, recordWebLead, settle, summaryOf,
} from './core.js';

const ADMIN_MAIL = 'sk@adbles.com';
const SESSION_DAYS = 30;
const CHANNELS = ['블로그', '인스타그램·SNS', '유튜브', '카페·커뮤니티', '지인 소개·오프라인 영업', '기타'];
const BANKS = ['KB국민', '신한', '우리', '하나', 'NH농협', 'IBK기업', '카카오뱅크', '토스뱅크', '케이뱅크', 'SC제일', '부산', '대구', '광주', '전북', '경남', '제주', '수협', '새마을금고', '신협', '우체국', '기타'];

const enc = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const clip = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const cookieOf = (request, name) => ((request.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(name + '=')) || '').slice(name.length + 1);
const jsonRes = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const go = (location, cookie) => new Response(null, { status: 303, headers: { location, 'cache-control': 'no-store', ...(cookie ? { 'set-cookie': cookie } : {}) } });

// 같은 IP 의 가입·로그인 연타를 막는다(인스턴스 안에서만 세는 간단한 한도).
const hits = new Map();
function limited(key, max, ms) {
  const now = Date.now();
  if (hits.size > 5000) hits.clear();
  const list = (hits.get(key) || []).filter((t) => t > now - ms);
  list.push(now);
  hits.set(key, list);
  return list.length > max;
}
const ipOf = (request) => request.headers.get('cf-connecting-ip') || 'local';

/* ---------- 세션 ---------- */
async function currentPartner(env, request) {
  const token = cookieOf(request, 'adp');
  if (!token) return null;
  const row = await first(env,
    `SELECT p.* FROM partner_sessions s JOIN partners p ON p.id = s.partner_id WHERE s.token_hash = ? AND s.expires_at > ?`,
    await sha256Hex(token), nowIso());
  return row && row.status !== 'closed' ? row : null;
}
async function startSession(env, partnerId, base) {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await run(env, 'INSERT INTO partner_sessions (token_hash, partner_id, expires_at, created_at) VALUES (?, ?, ?, ?)', await sha256Hex(token), partnerId, expires, nowIso());
  await run(env, 'UPDATE partners SET last_login_at = ? WHERE id = ?', nowIso(), partnerId);
  return `adp=${token}; Path=${base || '/'}; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
const refCookie = (host, code) => `adb_ref=${code}; Path=/; Secure; SameSite=Lax; Max-Age=${REF_DAYS * 86400}${/(^|\.)adbles\.com$/.test(host) ? '; Domain=adbles.com' : ''}`;

/* ---------- 화면 틀 ---------- */
const CSS = `
:root{--ink:#14232b;--sub:#5b6f78;--line:#dfe8ea;--navy:#0b1d27;--teal:#13868a;--mint:#3fd0c9;--orange:#ff8a3d;--bg:#f5f8f8}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0;font-family:Pretendard,"Pretendard Variable","Noto Sans KR",system-ui,-apple-system,"Malgun Gothic",sans-serif;color:var(--ink);background:var(--bg);line-height:1.6;word-break:keep-all}
a{color:var(--teal)}.wrap{max-width:1040px;margin:0 auto;padding:0 18px}
.top{background:var(--navy);color:#fff;position:sticky;top:0;z-index:5}.top .wrap{display:flex;align-items:center;gap:12px;min-height:60px}
.logo{display:flex;align-items:center;gap:9px;color:#fff;text-decoration:none;font-weight:800;font-size:17px;white-space:nowrap}.logo img{width:32px;height:32px;border-radius:8px}.logo>span{letter-spacing:.14em}.logo small{display:block;font-weight:600;font-size:11px;color:#ffffff;letter-spacing:.08em}
.top nav{margin-left:auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end}.top nav a{color:#dff3f2;text-decoration:none;font-size:14px;font-weight:700;padding:7px 10px;border-radius:8px;white-space:nowrap}.top nav a.cta{background:var(--orange);color:#fff}.top nav a.home{border:1px solid #2b4a57}
.hero{background:linear-gradient(160deg,#0b1d27,#10303d 60%,#0f4c53);color:#fff;padding:54px 0 46px}.hero h1{font-size:clamp(26px,5vw,40px);line-height:1.3;margin:0 0 14px}.hero h1 em{font-style:normal;color:var(--mint)}.hero p{color:#cfe3e6;font-size:16.5px;max-width:640px;margin:0 0 22px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:46px;padding:0 20px;border-radius:12px;border:0;background:var(--teal);color:#fff;font-weight:800;font-size:15px;text-decoration:none;cursor:pointer}.btn.orange{background:var(--orange)}.btn.ghost{background:transparent;border:1.5px solid #9fd8d4;color:#e8fbfa}.btn.line{background:#fff;color:var(--teal);border:1.5px solid var(--teal)}.btn:disabled{opacity:.5;cursor:not-allowed}.btn.sm{min-height:34px;padding:0 12px;font-size:13px;border-radius:9px}
.row{display:flex;flex-wrap:wrap;gap:10px}
section.blk{padding:38px 0}section.blk h2{font-size:22px;margin:0 0 6px}section.blk>.wrap>p.lead{color:var(--sub);margin:0 0 18px}
.steps{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;counter-reset:s;padding:0;margin:0;list-style:none}.steps li{background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px}.steps li::before{counter-increment:s;content:counter(s);display:inline-grid;place-items:center;width:28px;height:28px;border-radius:50%;background:var(--navy);color:var(--mint);font-weight:800;margin-bottom:8px}.steps b{display:block;margin-bottom:4px}.steps span{color:var(--sub);font-size:14px}
.card{background:#fff;border:1px solid var(--line);border-radius:16px;padding:18px;margin-bottom:14px}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{padding:10px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{color:var(--sub);font-weight:700;font-size:13px;background:#f8fbfb}
.tbl{overflow-x:auto;-webkit-overflow-scrolling:touch}.tbl table{min-width:560px}
.grade-now{background:#e9f8f6}.pill{display:inline-block;padding:2px 9px;border-radius:999px;font-size:12.5px;font-weight:800;background:#eef3f4;color:#3d5560;white-space:nowrap}.pill.t{background:#dff5f2;color:#0d6b6e}.pill.o{background:#fff0e5;color:#c25a12}.pill.g{background:#e9f7e7;color:#2f7a26}.pill.r{background:#fdecec;color:#b42318}
.form{max-width:460px;margin:34px auto}.form h1{font-size:24px;margin:0 0 6px}.form p.lead{color:var(--sub);margin:0 0 18px}
label.f{display:block;margin:0 0 12px;font-weight:700;font-size:14px}label.f input,label.f select{display:block;width:100%;margin-top:6px;min-height:46px;padding:10px 12px;border:1.5px solid #cfdcdf;border-radius:11px;font:inherit;font-size:16px;background:#fff;color:var(--ink)}label.f input:focus,label.f select:focus{outline:2px solid var(--mint);border-color:var(--teal)}label.f small{display:block;font-weight:500;color:var(--sub);font-size:12.5px;margin-top:4px}
label.c{display:flex;gap:8px;align-items:flex-start;font-size:14px;margin:0 0 10px}label.c input{width:18px;height:18px;margin-top:3px;flex:none}
.msg{min-height:22px;font-size:14px;font-weight:700;margin:10px 0 0}.msg.err{color:#b42318}.msg.ok{color:#0d6b6e}
.agree-box{font-size:12.5px;color:var(--sub);background:#f3f7f7;border-radius:10px;padding:10px 12px;margin:-4px 0 12px}
.dash-head{display:flex;flex-wrap:wrap;align-items:center;gap:10px;justify-content:space-between;margin:26px 0 14px}.dash-head h1{font-size:22px;margin:0}
.badge-grade{display:inline-flex;gap:6px;align-items:center;background:var(--navy);color:#fff;border-radius:999px;padding:6px 14px;font-weight:800;font-size:14px}.badge-grade b{color:var(--mint)}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px}.stat{background:#fff;border:1px solid var(--line);border-radius:14px;padding:14px}.stat span{display:block;color:var(--sub);font-size:13px;font-weight:700}.stat b{display:block;font-size:21px;margin-top:2px}.stat.main{background:#0f3f47;border-color:#0f3f47;color:#fff}.stat.main span{color:#9fd8d4}
.links li{display:grid;grid-template-columns:1fr auto;gap:6px 10px;align-items:center;padding:12px 0;border-bottom:1px solid var(--line)}.links ul{list-style:none;margin:0;padding:0}.links strong{font-size:15px}.links small{grid-column:1/-1;color:var(--sub)}.links code{grid-column:1/-1;font-size:12.5px;background:#f3f7f7;border-radius:8px;padding:6px 8px;word-break:break-all;color:#25424a}
.prog{display:flex;gap:3px;min-width:200px}.prog i{flex:1;height:6px;border-radius:4px;background:#e1e9eb}.prog i.on{background:var(--teal)}.prog-l{font-size:12.5px;color:var(--sub);margin-top:4px;white-space:nowrap}
.note{font-size:13px;color:var(--sub)}.muted{color:var(--sub)}
details.card summary{cursor:pointer;font-weight:800}
.pcards{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.pcard{display:block;background:#fff;border:1px solid var(--line);border-radius:16px;overflow:hidden;text-decoration:none;color:var(--ink)}.pcard:hover{border-color:var(--teal)}.pcard .art{height:152px;display:flex;align-items:flex-end;padding:14px;color:#fff;position:relative;overflow:hidden}.pcard .art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center top}.pcard .art::after{content:'';position:absolute;inset:0;background:linear-gradient(180deg,rgba(5,20,28,0) 38%,rgba(5,20,28,.78) 100%)}.pcard .art b{position:relative;z-index:1;font-size:19px;line-height:1.35;max-width:92%;text-shadow:0 1px 6px rgba(0,0,0,.45)}.pcard .in{padding:14px 16px 16px}.pcard .price{font-weight:800;color:var(--teal);margin:6px 0 4px}.pcard p{margin:0;color:var(--sub);font-size:14px}.pcard .go{margin-top:10px;font-weight:800;color:var(--orange);font-size:14px}
.qrbox{display:flex;gap:18px;flex-wrap:wrap;align-items:flex-start}.qrbox .qr{background:#fff;border:1px solid var(--line);border-radius:14px;padding:12px;line-height:0}.qrbox .qr svg{width:196px;height:196px}
textarea.copy{width:100%;min-height:96px;border:1.5px solid #cfdcdf;border-radius:11px;padding:10px 12px;font:inherit;font-size:14px;background:#f8fbfb;color:var(--ink)}
footer.ft{margin-top:40px;padding:26px 0 40px;border-top:1px solid var(--line);font-size:12.5px;color:var(--sub)}
@media(max-width:900px){.pcards{grid-template-columns:1fr 1fr}}@media(max-width:760px){.pcards{grid-template-columns:1fr}.steps{grid-template-columns:1fr 1fr}.stats{grid-template-columns:1fr 1fr}.top nav a.hide-m{display:none}.hero{padding:40px 0 34px}.top .wrap{flex-wrap:wrap;padding-top:8px;padding-bottom:8px;row-gap:4px}.logo{font-size:15px}.logo small{display:none}.top nav a{font-size:13px;padding:6px 8px}}
`;

const FORM_JS = String.raw`document.querySelectorAll('form[data-api]').forEach(function(f){f.addEventListener('submit',async function(e){e.preventDefault();var b=f.querySelector('button[type=submit]'),m=f.querySelector('.msg');var d=Object.fromEntries(new FormData(f));f.querySelectorAll('input[type=checkbox]').forEach(function(c){d[c.name]=c.checked});if(f.dataset.confirm&&!confirm(f.dataset.confirm))return;if(m){m.textContent='';m.className='msg'}if(b)b.disabled=true;try{var r=await fetch(f.dataset.api,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(d)});var j=await r.json().catch(function(){return{}});if(!r.ok)throw new Error(j.error||'잠시 뒤 다시 시도해 주세요.');if(j.message&&m){m.textContent=j.message;m.className='msg ok'}if(j.next)location.href=j.next;else if(!j.message)location.reload()}catch(x){if(m){m.textContent=x.message;m.className='msg err'}}finally{if(b)b.disabled=false}})});document.querySelectorAll('[data-copy]').forEach(function(b){b.addEventListener('click',async function(){try{await navigator.clipboard.writeText(b.dataset.copy);var t=b.textContent;b.textContent='복사됨';setTimeout(function(){b.textContent=t},1400)}catch(x){prompt('아래 주소를 복사하세요',b.dataset.copy)}})});`;

function shell(base, title, body, { partner = null, index = false, desc = '', headers = {} } = {}) {
  const nav = `<a href="https://adbles.com/" class="home">애드블스 홈페이지</a>` + (partner
    ? `<a href="${base}/dashboard">내 대시보드</a><a href="${base}/logout">로그아웃</a>`
    : `<a href="${base}/login">로그인</a><a href="${base}/join" class="cta">파트너 가입</a>`);
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | 애드블스 파트너</title>${desc ? `<meta name="description" content="${esc(desc)}">` : ''}
${index ? '' : '<meta name="robots" content="noindex">'}<link rel="icon" href="data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%20126%20126%22%3E%3Crect%20width%3D%22126%22%20height%3D%22126%22%20rx%3D%2224%22%20fill%3D%22%23122a44%22/%3E%3Cg%20transform%3D%22translate%2812.7%206%29%22%20fill%3D%22%23ffffff%22%3E%3Cpath%20d%3D%22M46%2022H54.4L25.6%2092H16.8Z%22/%3E%3Cpath%20d%3D%22M45.6%2022H54L83.75%2092H73.6Z%22/%3E%3Cpath%20d%3D%22M33%2064H66V72H33Z%22/%3E%3Cpath%20d%3D%22M45.6%2022H77V30H45.6Z%22/%3E%3Cpath%20d%3D%22M77%2022A33%2035%200%200%201%2077%2092V84A25%2027%200%200%200%2077%2030Z%22/%3E%3Cpath%20d%3D%22M74%2084H77.2V92H74Z%22/%3E%3C/g%3E%3C/svg%3E" type="image/svg+xml"><style>${CSS}</style></head><body>
<header class="top"><div class="wrap"><a class="logo" href="${base || '/'}"><svg viewBox="13.4 7 100 100" width="34" height="34" aria-hidden="true"><g fill="#ffffff"><path d="M46 22H54.4L25.6 92H16.8Z"/><path d="M45.6 22H54L83.75 92H73.6Z"/><path d="M33 64H66V72H33Z"/><path d="M45.6 22H77V30H45.6Z"/><path d="M77 22A33 35 0 0 1 77 92V84A25 27 0 0 0 77 30Z"/><path d="M74 84H77.2V92H74Z"/></g></svg><span>ADBLES<small>애드블스 파트너</small></span></a><nav>${nav}</nav></div></header>
${body}
<footer class="ft"><div class="wrap">애드블스 · 대표 박서희 · 사업자등록번호 479-93-02093 · 문의 <a href="mailto:contact@adbles.com">contact@adbles.com</a> · <a href="${base}/terms">파트너 약관</a> · <a href="https://adbles.com/">adbles.com</a></div></footer>
<script>${FORM_JS}</script></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY', ...(index ? {} : { 'x-robots-tag': 'noindex' }), ...headers } });
}

// 등급표: L1~L3(자동 승급) + 예외 등급. 예전 4·5단계(legacy)는 보이지 않는다
function gradeTable(grades, current) {
  const list = activeGrades(grades);
  const cond = (g) => (g.kind === 'exec' ? '회사가 지정(지정 영업 파트너·본부장)' : Number(g.min_sales) > 0 || Number(g.min_count) > 0 ? `확정 누적 ${won(g.min_sales)}원 또는 ${Number(g.min_count)}건` : '가입하면 바로');
  return `<div class="tbl"><table><thead><tr><th>등급</th><th>구독형<br><small>웹사이트 기본형·프리미엄</small></th><th>구축형<br><small>ERP·그룹웨어, AI 시범·본 구축</small></th><th>AI 진단</th><th>조건</th></tr></thead><tbody>${list.map((g) => {
    const now = g.level === Number(current) ? ' <span class="pill t">내 등급</span>' : '';
    if (g.kind === 'exec') return `<tr${now ? ' class="grade-now"' : ''}><td><b>${esc(g.name)}</b>${now}</td><td colspan="3"><b>1년 차(첫 결제) ${Number(g.rate_sub)}%</b> → 2년 차(갱신)부터 ${Number(g.rate_renewal)}%</td><td class="muted">${cond(g)}</td></tr>`;
    return `<tr${now ? ' class="grade-now"' : ''}><td><b>L${g.level} ${esc(g.name)}</b>${now}</td><td><b>${Number(g.rate_sub)}%</b></td><td><b>${Number(g.rate_build)}%</b>${Number(g.rate_maint) ? `<div class="note">+유지보수 12개월 ${Number(g.rate_maint)}%</div>` : ''}</td><td><b>${Number(g.rate_diag)}%</b></td><td class="muted">${cond(g)}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}


/* ---------- 상품 카드·상세·랜딩 ---------- */
const PRODUCT_INFO = {
  homepage: { img: 'https://adbles.com/article-thumbnails/solution-homepage.webp', price: '개발비 0원 · 기본형 월 29,900원(연 304,980원) / 프리미엄 월 79,000원(연 805,800원)', grad: ['#0b3b4f', '#13868a'], points: ['개발비 0원으로 시작하는 구독형 웹사이트', '기본형·프리미엄 중 사업 규모에 맞게 선택', '결제까지 온라인으로 진행'], intro: '홈페이지, 개발비 0원으로 시작할 수 있어요. 기본형 월 29,900원, 프리미엄 월 79,000원이고 연간 결제 시 15% 할인(기본형 연 304,980원, 프리미엄 연 805,800원)돼요. 결제까지 온라인으로 끝납니다. 자세한 내용은 링크에서 확인해 주세요.' },
  landing: { img: 'https://adbles.com/template-strip/clinic-landing.webp', price: '월 29,900원 · 연간 결제 연 304,980원(15% 할인) 온라인 결제', grad: ['#0f4c53', '#3fd0c9'], points: ['원페이지 구성에 문의 폼 포함', '기본 검색 등록까지 포함', '온라인 결제로 바로 신청'], intro: '원페이지 홈페이지에 문의 폼과 기본 검색 등록까지, 월 29,900원(연간 결제 시 연 304,980원, 15% 할인)으로 시작할 수 있어요. 온라인 결제로 바로 신청할 수 있습니다.' },
  premium: { img: 'https://adbles.com/template-strip/pro-multi.webp', price: '월 79,000원 · 연간 결제 연 805,800원(15% 할인) 온라인 결제', grad: ['#123a5c', '#2f7fc4'], points: ['5~10페이지 구성과 게시판', 'SEO 관리와 맞춤 도메인', '온라인 결제로 바로 신청'], intro: '5~10페이지 홈페이지에 게시판, SEO 관리, 맞춤 도메인까지 월 79,000원(연간 결제 시 연 805,800원, 15% 할인)이에요. 온라인 결제로 바로 신청할 수 있습니다.' },
  groupware: { img: 'https://adbles.com/recipe-shots/g-02-done.webp', price: '초기 2,900,000원부터 + 유지보수 월 100,000원(연 1,020,000원)', grad: ['#2b2a5e', '#6a5acd'], points: ['업무에 맞춘 ERP·그룹웨어 구축', '상담 신청서 접수 후 계약 시 진행', '구축 뒤 유지보수 월 100,000원(연간 결제 연 1,020,000원)'], intro: '우리 회사 업무에 맞춘 ERP·그룹웨어를 초기 2,900,000원부터 구축할 수 있어요. 유지보수는 월 100,000원(연간 결제 시 연 1,020,000원)입니다. 상담 신청을 남기시면 확인 후 계약 절차를 안내드립니다.' },
  ads: { img: 'https://adbles.com/article-thumbnails/solution-ads.webp', price: '광고 운영 월 300,000원부터(광고비 별도) · SNS 운영 월 490,000원부터', grad: ['#7a3b12', '#ff8a3d'], points: ['검색·SNS 광고 운영 대행', '사업에 맞는 채널과 예산 상담', '상담 후 계약해 진행'], intro: '검색·SNS 광고 운영을 대신 맡길 수 있어요. 광고 운영은 월 300,000원부터(광고비 별도, 연간 결제 시 연 3,060,000원부터), SNS 운영은 월 490,000원부터(연 4,998,000원부터)입니다. 채널과 예산은 상담 후 정하고, 계약 뒤 운영을 시작합니다.' },
  ai_diag: { img: 'https://adbles.com/article-thumbnails/ai-workflow.webp', price: '199,000원 온라인 결제 (본 구축 시 차감)', grad: ['#0b4f3a', '#2fbf8f'], points: ['반복 업무 진단과 자동화 흐름도', '구축 견적까지 제시', '본 구축 시 진단비 차감'], intro: '반복 업무를 진단하고 자동화 흐름도와 구축 견적까지 받아 볼 수 있어요. 진단비는 199,000원이고 본 구축 시 차감됩니다.' },
  automation: { img: 'https://adbles.com/article-thumbnails/solution-automation.webp', price: '시범(PoC) 490,000원부터 · 본 구축 2,900,000원부터', grad: ['#4a1f5c', '#a05cd6'], points: ['시범(PoC)으로 먼저 검증', '본 구축은 시범 결과 확인 후 진행', '상담 신청서 접수 후 계약 시 진행'], intro: 'AI 업무자동화를 시범(PoC) 490,000원부터 먼저 검증하고, 본 구축은 2,900,000원부터 진행할 수 있어요. 상담 신청을 남기시면 확인 후 안내드립니다.' },
};
const infoOf = (key) => PRODUCT_INFO[key] || { price: '', grad: ['#0b1d27', '#13868a'], points: [], intro: '' };
const landingUrl = (origin, base, key, code) => `${origin}${base}/p/${key}${code ? `?ref=${code}` : ''}`;
function qrSvg(text, size = 512) {
  const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(), m = 4, total = n + m * 2;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + m} ${y + m}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${total} ${total}"><rect width="${total}" height="${total}" fill="#fff"/><path d="${d}" fill="#14232b"/></svg>`;
}
function productCard(base, prod) {
  const info = infoOf(prod.key);
  return `<a class="pcard" href="${base}/product/${prod.key}"><span class="art" style="background:linear-gradient(140deg,${info.grad[0]},${info.grad[1]})">${info.img ? `<img src="${info.img}" alt="${esc(prod.name)}" loading="lazy" onerror="this.remove()">` : ''}<b>${esc(prod.name)}</b></span><span class="in"><span class="pill t">${esc(TYPE_LABEL[prod.type] || '')}</span><span class="price" style="display:block">${esc(info.price)}</span><p>${esc(prod.desc)}</p><span class="go">상품 상세·영업자료 보기 →</span></span></a>`;
}
function payOrConsult(base, prod, code) {
  const pay = prod.online
    ? `<a class="btn orange" href="${code ? `${base}/r/${code}/${prod.key}` : esc(prod.url)}">온라인 결제하기</a>`
    : '';
  return `<div class="row">${pay}<a class="btn ${prod.online ? 'line' : 'orange'}" href="${base}/p/${prod.key}${code ? `?ref=${code}` : ''}#consult">상담 신청하기</a></div>`;
}
function productDetail(base, origin, prod, partner) {
  const info = infoOf(prod.key);
  const code = partner?.code || '';
  const target = landingUrl(origin, base, prod.key, code);
  const intro = `${info.intro}\n${target}\n(애드블스 파트너 활동으로 수수료를 받을 수 있습니다.)`;
  const body = `<section class="hero" style="background:linear-gradient(140deg,${info.grad[0]},${info.grad[1]})"><div class="wrap">
<p style="margin:0 0 8px"><a href="${base}/" style="color:#dff3f2;font-weight:700">← 파트너 홈</a></p>
<h1>${esc(prod.name)}</h1><p>${esc(prod.desc)}</p>
<div class="row"><span class="pill o">${esc(TYPE_LABEL[prod.type] || '')}</span><span class="pill">${esc(info.price)}</span></div>
</div></section>
<section class="blk"><div class="wrap"><h2>상품 설명</h2><div class="card"><ul style="margin:0;padding-left:18px">${info.points.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
<p class="note" style="margin:12px 0">수수료는 <b>CPS 방식</b>입니다. 클릭이나 가입만으로는 발생하지 않고, 고객이 실제로 구매(결제)한 금액을 기준으로 내 등급 요율만큼 수수료가 계산됩니다.</p>
${payOrConsult(base, prod, code)}</div></div></section>
<section class="blk" style="padding-top:0"><div class="wrap"><h2>영업자료</h2><p class="lead">${code ? '내 추천 코드가 들어간 랜딩페이지 주소와 QR입니다. 고객이 이 주소로 결제·상담하면 내 실적으로 기록됩니다.' : '로그인하면 내 추천 코드가 들어간 주소와 QR로 바뀝니다. 지금은 기본 주소입니다.'}</p>
<div class="card qrbox"><div class="qr">${qrSvg(target, 196)}</div><div style="flex:1;min-width:260px">
<p style="margin:0 0 6px"><b>랜딩페이지 주소</b></p><p class="note" style="word-break:break-all;margin:0 0 12px">${esc(target)}</p>
<div class="row"><button type="button" class="btn sm line" data-copy="${esc(target)}">링크 복사</button>
<a class="btn sm line" href="${base}/product/${prod.key}/qr.svg${code ? `?ref=${code}` : ''}" download="adbles-${prod.key}-qr.svg">QR 다운로드</a>
<a class="btn sm" href="${esc(target)}" target="_blank" rel="noopener">랜딩페이지 열기</a></div>
<p style="margin:16px 0 6px"><b>소개 문구</b></p>
<textarea class="copy" readonly>${esc(intro)}</textarea>
<div class="row" style="margin-top:8px"><button type="button" class="btn sm line" data-copy="${esc(intro)}">소개 문구 복사</button></div>
</div></div></div></section>`;
  return shell(base, prod.name, body, { partner, desc: prod.desc });
}
async function productLanding(env, base, origin, prod, refCode, partner) {
  const info = infoOf(prod.key);
  let code = '';
  if (refCode && CODE_RE.test(refCode)) {
    const row = await first(env, "SELECT code FROM partners WHERE code = ? AND status = 'active'", refCode);
    if (row) code = row.code;
  }
  const payUrl = (() => { const u = new URL(prod.url); if (code) u.searchParams.set('ref', code); return u.toString(); })();
  const body = `<section class="hero" style="background:linear-gradient(140deg,${info.grad[0]},${info.grad[1]})"><div class="wrap">
<h1>${esc(prod.name)}</h1><p>${esc(prod.desc)}</p>
<div class="row"><span class="pill o">${esc(TYPE_LABEL[prod.type] || '')}</span><span class="pill">${esc(info.price)}</span></div>
<div class="row" style="margin-top:18px">${prod.online ? `<a class="btn orange" href="${esc(payUrl)}">온라인 결제하기</a>` : ''}<a class="btn ghost" href="#consult">상담 신청하기</a></div>
</div></section>
<section class="blk"><div class="wrap"><h2>이런 점이 좋습니다</h2><div class="card"><ul style="margin:0;padding-left:18px">${info.points.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
<p class="note" style="margin:12px 0 0">가격은 ${esc(info.price)}입니다.${prod.online ? ' 온라인 결제 후 진행 절차를 안내드립니다.' : ' 상담 후 계약해 진행합니다.'}</p></div></div></section>
<section class="blk" id="consult" style="padding-top:0"><div class="wrap"><h2>상담 신청</h2><p class="lead">이름과 연락처를 남기시면 확인 후 연락드립니다.</p>
<form class="form card" style="margin:0;max-width:560px" data-api="${base}/api/consult">
<input type="hidden" name="product" value="${esc(prod.key)}"><input type="hidden" name="ref" value="${esc(code)}">
<label class="f">이름<input name="name" required maxlength="40" autocomplete="name"></label>
<label class="f">연락처(휴대폰)<input name="phone" required maxlength="20" inputmode="tel" autocomplete="tel" placeholder="010-0000-0000"></label>
<label class="f">문의 내용<textarea name="message" maxlength="1000" rows="4" style="display:block;width:100%;margin-top:6px;padding:10px 12px;border:1.5px solid #cfdcdf;border-radius:11px;font:inherit;font-size:16px;background:#fff;color:var(--ink)"></textarea></label>
<label class="c"><input type="checkbox" name="agree" required><span>상담 연락을 위해 이름·연락처를 수집하는 데 동의합니다.</span></label>
<button class="btn orange" type="submit" style="width:100%">상담 신청하기</button><p class="msg" role="alert"></p>
${code ? '<p class="note">이 페이지는 애드블스 파트너의 소개 링크로 열렸습니다. 결제·계약 시 파트너에게 구매금액 기준 수수료(CPS)가 지급될 수 있습니다.</p>' : ''}
</form></div></section>`;
  return shell(base, prod.name, body, { partner, index: true, desc: prod.desc, headers: code ? { 'set-cookie': refCookie(new URL(origin).hostname, code) } : {} });
}
async function apiConsult(env, request, ctx) {
  if (limited(`consult:${ipOf(request)}`, 5, 10 * 60 * 1000)) return jsonRes({ error: '신청이 많습니다. 잠시 뒤 다시 시도해 주세요.' }, 429);
  const b = await request.json().catch(() => ({}));
  const prod = productOf(clip(b.product, 30));
  const name = clip(b.name, 40), phone = clip(b.phone, 20), message = clip(b.message, 1000);
  const code = clip(b.ref, 20).toLowerCase();
  if (!prod || prod.hidden) return jsonRes({ error: '상품을 확인해 주세요.' }, 400);
  if (!name || phone.replace(/\D/g, '').length < 9) return jsonRes({ error: '이름과 연락처를 확인해 주세요.' }, 400);
  if (!b.agree) return jsonRes({ error: '개인정보 수집 동의가 필요합니다.' }, 400);
  let partner = null;
  if (code && CODE_RE.test(code)) partner = await first(env, "SELECT id, name, code, email, phone FROM partners WHERE code = ? AND status = 'active'", code);
  if (partner) {
    const self = phone.replace(/\D/g, '') === String(partner.phone || '').replace(/\D/g, '') ? 1 : 0;
    await run(env,
      `INSERT INTO partner_orders (id, partner_id, code, source, ext_token, product, product_name, customer_name, customer_email, customer_phone4, amount, stage, ordered_at, self_flag, memo, updated_at)
       VALUES (?, ?, ?, 'lead', ?, ?, ?, ?, '', ?, NULL, 'lead', ?, ?, ?, ?)`,
      uuid(), partner.id, partner.code, `landing-${uuid()}`, prod.key, `${prod.name} (상담 신청)`, name, phone.replace(/\D/g, '').slice(-4), nowIso(), self, `랜딩페이지 상담 신청: ${message.slice(0, 200)}`, nowIso());
  }
  const mail = sendSystemMail(env, { to: ADMIN_MAIL, subject: `[애드블스 상담] ${prod.name} 상담 신청: ${name}`, title: '랜딩페이지 상담 신청이 들어왔어요', lines: [`상품: ${prod.name} (${infoOf(prod.key).price})`, `이름: ${name} · 연락처: ${phone}`, message ? `문의: ${message}` : '문의 내용 없음', partner ? `소개 파트너: ${partner.name} (${partner.code})` : '소개 파트너: 없음', '계약되면 파트너 관리 > 주문에서 금액을 넣고 단계를 "결제 완료"로 바꿔 주세요. 그때 구매금액 기준 수수료(CPS)가 계산됩니다.'], button: { label: '파트너 관리 열기', url: 'https://gw.adbles.com/groupware/admin?section=partners' } }).catch(() => {});
  if (ctx?.waitUntil) ctx.waitUntil(mail);
  return jsonRes({ ok: true, message: '상담 신청이 접수됐습니다. 확인 후 연락드리겠습니다.' });
}

/* ---------- 소개 ---------- */
async function landing(env, base, partner) {
  const [grades, s] = await Promise.all([getGrades(env), getSettings(env)]);
  const auto = grades.filter((g) => g.kind === 'auto');
  const top = Math.max(0, ...auto.flatMap((g) => [g.rate_sub, g.rate_build, g.rate_diag].map(Number)));
  const first = auto[0];
  const body = `
<section class="hero"><div class="wrap">
<h1>애드블스 서비스를 소개하고<br><em>실결제 금액의 최대 ${top}%</em>를 수익으로 받으세요</h1>
<p>수수료는 <b>CPS 방식</b>으로, 클릭이나 가입이 아니라 고객이 실제로 구매(결제)한 금액을 기준으로 계산됩니다. 가입하면 바로 ${esc(first ? `L${first.level} ${first.name}` : '첫')} 등급으로 시작하고, 실적이 쌓이면 등급이 자동으로 올라가요. 상품마다 내 링크를 받아 소개하고, 고객이 결제한 뒤 ${s.hold_days}일(환불 기간) 동안 취소가 없으면 수익이 확정돼 출금 신청을 할 수 있어요. 직원도, 일반인도 가입할 수 있습니다.</p>
<div class="row">${partner ? `<a class="btn orange" href="${base}/dashboard">내 대시보드 열기</a>` : `<a class="btn orange" href="${base}/join">파트너 가입하기</a><a class="btn ghost" href="${base}/login">로그인</a>`}</div>
</div></section>
<section class="blk"><div class="wrap"><h2>수익이 확정되는 과정</h2><p class="lead">CPS(구매금액 기준 수수료) 방식입니다. 처음 주문이 들어온 순간부터 확정·출금까지 대시보드에서 단계별로 볼 수 있어요.</p>
<ol class="steps">
<li><b>가입하고 링크 받기</b><span>영업코드는 하나예요. 상품마다 그 코드가 들어간 링크가 바로 만들어져요.</span></li>
<li><b>소개하기</b><span>블로그·SNS·지인에게 링크를 보내요. 링크를 누른 뒤 ${REF_DAYS}일 안의 결제·상담 신청이 내 실적이에요.</span></li>
<li><b>결제</b><span>고객이 구매(결제)하면 구매금액 × 내 등급 요율로 수수료(CPS)가 '확정 대기'로 잡혀요. 맞춤형 상품은 상담 뒤 계약되면 잡혀요.</span></li>
<li><b>${s.hold_days}일 뒤 확정·출금</b><span>결제일부터 ${s.hold_days}일(환불 기간) 동안 취소가 없으면 확정. ${won(s.min_payout)}원부터 출금 신청할 수 있어요.</span></li>
</ol></div></section>
<section class="blk" style="padding-top:0"><div class="wrap"><h2>등급별 커미션</h2><p class="lead">가입하면 L1부터 시작합니다. 확정된 실적이 기준을 넘으면 다음 결제부터 높은 요율이 자동으로 적용돼요(내려가지 않아요).</p><div class="card">${gradeTable(grades, partner?.grade)}</div></div></section>
<section class="blk" style="padding-top:0"><div class="wrap"><h2>추천인 보상</h2><div class="card"><ul style="margin:0;padding-left:18px">
<li>내 추천 링크로 가입한 파트너가 실적을 내면, 그 결제 금액의 <b>${s.referral_rate}%</b>를 회사 몫에서 따로 드려요. 추천받은 파트너의 커미션은 줄지 않아요.</li>
<li>추천 보상은 <b>바로 아래 한 단계까지만</b> 인정해요. 그 아래(3단계 이상)는 적립하지 않아요. 가입비·구매 조건도 없어요.</li>
</ul></div></div></section>
<section class="blk" style="padding-top:0"><div class="wrap"><h2>소개할 수 있는 상품</h2><p class="lead">카드를 누르면 상품 설명과 QR·소개 문구 같은 영업자료, 고객용 랜딩페이지를 볼 수 있어요. 웹사이트·AI 진단은 온라인 결제까지 자동으로 기록되고, 맞춤형 상품(ERP·그룹웨어, AI 시범·본 구축, 광고대행)은 상담 신청이 내 실적으로 접수된 뒤 계약되면 구매금액 기준 수수료(CPS)가 기록돼요.</p>
<div class="pcards">${LINK_PRODUCTS.filter((p) => p.key !== 'home').map((p) => productCard(base, p)).join('')}</div></div></section>
<section class="blk" style="padding-top:0"><div class="wrap"><h2>그룹원으로 활동하기</h2><p class="lead">파트너가 정식으로 그룹원에 가입하면 애드블스 그룹웨어에서 직접 활동할 수 있어요.</p><div class="card"><ul style="margin:0;padding-left:18px">
<li>그룹웨어에서는 영업관리(업체관리, 진행 기록, 계약 관리), 자료실의 영업 전략 자료, 게시판과 그룹톡을 함께 사용합니다. 담당 업체가 할당되면 그 업체의 진행 상황을 직접 기록하고 관리할 수 있어요.</li>
<li>가입과 활동 방식, 권한 범위는 상담을 통해 정합니다. 상담은 <b>강석기 대표와 직접</b> 진행해 주세요.</li>
<li>관심 있으시면 편한 시간을 알려 주세요. 상담 후 가입 절차를 안내드립니다.</li>
</ul><div class="row" style="margin-top:14px"><a class="btn orange" href="mailto:contact@adbles.com?subject=%5B%EC%95%A0%EB%93%9C%EB%B8%94%EC%8A%A4%20%ED%8C%8C%ED%8A%B8%EB%84%88%5D%20%EA%B7%B8%EB%A3%B9%EC%9B%90%20%EA%B0%80%EC%9E%85%20%EC%83%81%EB%8B%B4">그룹원 가입 상담 문의</a><a class="btn line" href="https://gw.adbles.com/groupware/login">그룹웨어 바로가기</a></div></div></div></section>
<section class="blk" style="padding-top:0"><div class="wrap"><h2>꼭 알아 두세요</h2><div class="card"><ul style="margin:0;padding-left:18px">
<li>소개 글에는 "애드블스 파트너 활동으로 수수료를 받을 수 있음"처럼 <b>광고·제휴 사실을 표시</b>해야 해요(공정거래위원회 추천·보증 심사지침).</li>
<li>본인이나 가족 명의 결제, 거짓·과장 광고, 스팸 홍보로 생긴 주문은 수익에서 빠져요.</li>
<li>주문이 취소·환불되면 그 커미션도 자동으로 빠져요. 이미 지급한 뒤라면 다음 출금에서 빼요. 커미션은 실제 결제 금액(할인가) 기준이에요.</li>
<li>개인(프리랜서)은 사업소득 원천징수(${s.tax_rate}%)를 빼고, 사업자는 원천징수 없이 세금계산서(면세사업자는 계산서, 용역명 '${SERVICE_NAME}')를 받고 보내 드려요.</li>
</ul></div></div></section>`;
  return shell(base, '파트너 프로그램', body, { partner, index: true, desc: `애드블스 서비스를 소개하고 실결제 금액의 최대 ${top}%를 받는 파트너 프로그램. 상품별 내 링크, 자동 승급, 주문 진행 확인, ${s.hold_days}일 뒤 확정·출금.` });
}

function terms(base, s) {
  return shell(base, '파트너 약관', `<div class="wrap" style="max-width:780px;padding-top:26px"><h1>애드블스 파트너 약관</h1><div class="card"><ol style="padding-left:18px;margin:0">
<li><b>목적</b>: 이 약관은 애드블스(이하 회사)의 서비스를 소개하고 커미션을 받는 파트너 활동의 조건을 정합니다.</li>
<li><b>가입</b>: 만 19세 이상 누구나 가입할 수 있으며 회사 직원도 가입할 수 있습니다. 가입하면 L1 등급으로 시작합니다. 가입비나 구매 조건은 없습니다.</li>
<li><b>실적 인정</b>: 파트너 링크를 누른 고객이 ${REF_DAYS}일 안에 결제하거나 상담을 신청하면 그 파트너의 실적입니다. 여러 파트너 링크를 눌렀다면 마지막 링크가 기준입니다. 맞춤형 상품은 상담 신청 때 저장된 영업코드(또는 상담 때 확인된 영업코드)로 회사가 계약 금액을 등록합니다.</li>
<li><b>커미션(CPS)</b>: 수수료는 클릭·가입 기준(CPA)이 아니라 구매금액 기준(CPS)입니다. 실제 결제 금액(할인가)에 결제 시점 등급의 상품 유형별 비율(구독형·구축형·AI 진단)을 곱합니다. 확정된 누적 실적이 등급 기준을 넘으면 등급이 자동으로 오르고, 오른 비율은 그 뒤 결제분부터 적용합니다. 회사가 지정한 예외 등급은 1년 차(첫 결제) 비율과 2년 차 이후 갱신 비율을 따로 정합니다. 등급과 비율은 회사가 정하고 바꿀 수 있으며, 바뀐 비율은 그 뒤 결제분부터 적용합니다.</li>
<li><b>추천인 보상</b>: 파트너가 추천해 가입한 파트너(하위 파트너)의 실적에 대해, 추천한 파트너(상위 파트너)에게 결제 금액의 ${s.referral_rate}%를 회사 몫에서 따로 지급합니다. 하위 파트너의 커미션은 줄지 않습니다. 추천 보상은 상위 한 단계까지만 인정하며, 그 위(3단계 이상)로는 적립하지 않습니다.</li>
<li><b>확정</b>: 결제일부터 ${s.hold_days}일(환불 기간) 동안 취소·환불이 없으면 확정됩니다. 확정 전 취소·환불 건의 커미션은 자동으로 취소되고, 지급 뒤 환불된 건은 다음 지급에서 뺍니다.</li>
<li><b>출금·세금</b>: 확정 금액이 ${won(s.min_payout)}원 이상이면 출금 신청할 수 있습니다. 개인(프리랜서)은 사업소득 원천징수(${s.tax_rate}%)를 뺀 금액을 보내고, 사업자는 원천징수 없이 세금계산서(면세사업자는 계산서)를 받은 뒤 보냅니다. 세금계산서의 품목은 실제 용역명('${SERVICE_NAME}')으로 적습니다. 지급은 파트너 명의 계좌로만 합니다.</li>
<li><b>금지</b>: 본인·가족 명의 결제, 거짓·과장 광고, 회사 사칭, 스팸·무단 문자, 광고 표시 없는 홍보, 검색 광고에 회사 상표 무단 사용, 가입이나 구매를 조건으로 하위 파트너를 모으는 행위. 위반하면 해당 커미션을 취소하고 활동을 멈출 수 있습니다.</li>
<li><b>광고 표시</b>: 파트너는 공정거래위원회 추천·보증 심사지침에 따라 경제적 이해관계를 소개 글에 표시해야 합니다.</li>
<li><b>개인정보</b>: 이름·이메일·휴대폰·활동 채널·추천인(가입), 은행·예금주·계좌번호·사업자 정보(출금)를 파트너 관리와 커미션 지급에 쓰며, 탈퇴 후 관계 법령에 따른 기간(세금 관련 5년)이 지나면 지웁니다. 계좌번호는 암호화해 저장합니다.</li>
<li><b>탈퇴·변경</b>: 파트너는 언제든 탈퇴를 요청할 수 있고(contact@adbles.com), 확정된 커미션은 탈퇴 후에도 지급합니다. 회사는 이 약관을 바꿀 때 포털에 미리 알립니다.</li>
</ol></div></div>`, { index: true });
}

/* ---------- 가입·로그인 화면 ---------- */
function joinPage(base, by = '') {
  const code = CODE_RE.test(String(by).toLowerCase()) ? String(by).toLowerCase() : '';
  return shell(base, '파트너 가입', `<div class="wrap"><form class="form card" data-api="${base}/api/join">
<h1>파트너 가입</h1><p class="lead">가입하면 바로 L1 등급으로 활동을 시작해요.</p>
<label class="f">이름<input name="name" required maxlength="30" autocomplete="name"></label>
<label class="f">이메일 (로그인 아이디)<input type="email" name="email" required maxlength="100" autocomplete="email"></label>
<label class="f">휴대폰<input name="phone" required inputmode="tel" maxlength="20" autocomplete="tel" placeholder="010-0000-0000"></label>
<label class="f">비밀번호<input type="password" name="pw" required minlength="8" maxlength="64" autocomplete="new-password"><small>8자 이상</small></label>
<label class="f">비밀번호 확인<input type="password" name="pw2" required minlength="8" maxlength="64" autocomplete="new-password"></label>
<label class="f">주로 소개할 곳<select name="channel" required><option value="">선택해 주세요</option>${CHANNELS.map((c) => `<option>${esc(c)}</option>`).join('')}</select></label>
<label class="f">채널 주소 (선택)<input name="channel_url" maxlength="200" placeholder="블로그·SNS 주소"></label>
<label class="f">추천인 영업코드 (선택)<input name="by" maxlength="7" value="${esc(code)}" placeholder="예: ad3k7mz" autocapitalize="off"><small>나를 소개한 파트너가 있으면 적어 주세요. 가입한 뒤에는 바꿀 수 없어요.</small></label>
<label class="c"><input type="checkbox" name="agree_terms"><span>[필수] <a href="${base}/terms" target="_blank" rel="noopener">파트너 약관</a>에 동의합니다.</span></label>
<label class="c"><input type="checkbox" name="agree_privacy"><span>[필수] 개인정보 수집·이용에 동의합니다.</span></label>
<div class="agree-box">수집 항목: 이름, 이메일, 휴대폰, 활동 채널, 추천인 · 목적: 파트너 관리와 커미션 지급 · 보관: 탈퇴 후 관계 법령 기간(세금 관련 5년)까지</div>
<label class="c"><input type="checkbox" name="marketing"><span>[선택] 파트너 소식·프로모션 안내를 받겠습니다.</span></label>
<button class="btn orange" type="submit" style="width:100%">가입하고 시작하기</button><p class="msg" role="alert"></p>
<p class="note">이미 가입하셨나요? <a href="${base}/login">로그인</a></p></form></div>`);
}

function loginPage(base, next = '') {
  return shell(base, '로그인', `<div class="wrap"><form class="form card" data-api="${base}/api/login">
<h1>파트너 로그인</h1><p class="lead">내 링크와 주문 진행, 수익을 확인하세요.</p><input type="hidden" name="next" value="${esc(next)}">
<label class="f">이메일<input type="email" name="email" required autocomplete="email"></label>
<label class="f">비밀번호<input type="password" name="pw" required autocomplete="current-password"></label>
<button class="btn" type="submit" style="width:100%">로그인</button><p class="msg" role="alert"></p>
<p class="note"><a href="${base}/forgot">비밀번호를 잊으셨나요?</a> · <a href="${base}/join">파트너 가입</a></p></form></div>`);
}
function forgotPage(base) {
  return shell(base, '비밀번호 찾기', `<div class="wrap"><form class="form card" data-api="${base}/api/forgot">
<h1>비밀번호 찾기</h1><p class="lead">가입한 이메일로 새 비밀번호를 정하는 링크를 보내 드려요(1시간 동안 유효).</p>
<label class="f">이메일<input type="email" name="email" required autocomplete="email"></label>
<button class="btn" type="submit" style="width:100%">링크 받기</button><p class="msg" role="alert"></p></form></div>`);
}
function resetPage(base, token) {
  return shell(base, '새 비밀번호', `<div class="wrap"><form class="form card" data-api="${base}/api/reset">
<h1>새 비밀번호 정하기</h1><input type="hidden" name="token" value="${esc(token)}">
<label class="f">새 비밀번호<input type="password" name="pw" required minlength="8" maxlength="64" autocomplete="new-password"><small>8자 이상</small></label>
<label class="f">새 비밀번호 확인<input type="password" name="pw2" required minlength="8" maxlength="64" autocomplete="new-password"></label>
<button class="btn" type="submit" style="width:100%">바꾸기</button><p class="msg" role="alert"></p></form></div>`);
}

/* ---------- 대시보드 ---------- */
function progress(o) {
  if (o.stage === 'canceled') return '<span class="pill r">취소</span>';
  const idx = STAGES.findIndex(([k]) => k === o.stage);
  return `<div class="prog">${STAGES.map((_, i) => `<i class="${i <= idx ? 'on' : ''}"></i>`).join('')}</div><div class="prog-l">${esc(STAGE_LABEL[o.stage] || o.stage)}</div>`;
}
function commissionCell(o, s) {
  if (o.c_status) {
    const tone = { hold: 'o', confirmed: 't', requested: 't', paid: 'g', canceled: 'r' }[o.c_status] || '';
    const when = o.c_status !== 'hold' ? '' : s.require_prd && o.stage === 'paid' ? `<div class="note">PRD 접수 후, ${ymd(o.hold_until)}부터 확정</div>` : `<div class="note">${ymd(o.hold_until)} 확정 예정</div>`;
    return `<b>${won(o.c_amount)}원</b> <span class="note">(${Number(o.c_rate)}%${o.is_renewal ? ' · 갱신' : ''})</span><div><span class="pill ${tone}">${COMMISSION_LABEL[o.c_status] || o.c_status}</span></div>${when}`;
  }
  if (o.stage === 'canceled') return '<span class="muted">-</span>';
  if (o.self_flag) return '<span class="pill r">본인 주문 확인 중</span>';
  if (o.stage === 'lead') return '<span class="muted">상담 중 · 계약되면 계산</span>';
  if (o.stage === 'ordered') return '<span class="muted">결제 후 계산</span>';
  if (!o.amount) return '<span class="muted">금액 확인 중</span>';
  return `<span class="muted">곧 반영 (${s.hold_days}일 확정 대기)</span>`;
}

// 다음 자동 등급까지 남은 실적(확정된 내 주문 기준)
function nextGrade(p, grades, stat) {
  const g = grades.find((x) => x.level === Number(p.grade));
  if (!g || g.kind !== 'auto') return '';
  const nx = grades.filter((x) => x.kind === 'auto' && x.level > g.level).sort((a, b) => a.level - b.level)[0];
  if (!nx) return '가장 높은 자동 등급이에요.';
  return `다음 등급 L${nx.level} ${esc(nx.name)}까지: 확정 누적 ${won(stat?.sales)}원 / ${won(nx.min_sales)}원, 또는 ${Number(stat?.n || 0)}건 / ${Number(nx.min_count)}건`;
}
const rootOf = (origin, base) => (/(^|\.)adbles\.com$/.test(new URL(origin).hostname) ? 'https://partner.adbles.com' : `${origin}${base}`);

async function dashboard(env, request, base, p) {
  await settle(env).catch((e) => console.error('settle', e?.message));
  p = { ...p, ...(await first(env, 'SELECT grade, grade_at FROM partners WHERE id = ?', p.id)) }; // 방금 자동 승급됐을 수 있다
  const origin = new URL(request.url).origin;
  const [grades, s, sum, orders, payouts, clicks, stat, kids, refc] = await Promise.all([
    getGrades(env), getSettings(env), summaryOf(env, p.id),
    all(env, `SELECT o.*, c.status AS c_status, c.amount AS c_amount, c.rate AS c_rate, c.hold_until FROM partner_orders o LEFT JOIN partner_commissions c ON c.order_id = o.id WHERE o.partner_id = ? ORDER BY o.ordered_at DESC LIMIT 100`, p.id),
    all(env, 'SELECT * FROM partner_payouts WHERE partner_id = ? ORDER BY requested_at DESC LIMIT 50', p.id),
    all(env, "SELECT product, SUM(n) AS n FROM partner_clicks WHERE code = ? AND day >= date('now', '-30 days') GROUP BY product", p.code),
    first(env, "SELECT COALESCE(SUM(base), 0) AS sales, COUNT(*) AS n FROM partner_commissions WHERE partner_id = ? AND kind = 'direct' AND status IN ('confirmed', 'requested', 'paid')", p.id),
    all(env, 'SELECT name, code, created_at, status FROM partners WHERE parent_id = ? ORDER BY created_at DESC LIMIT 100', p.id),
    all(env, "SELECT c.*, o.product_name, o.product, o.code AS child_code, o.ordered_at FROM partner_commissions c LEFT JOIN partner_orders o ON o.id = c.src_order_id WHERE c.partner_id = ? AND c.kind IN ('referral', 'clawback') ORDER BY c.created_at DESC LIMIT 100", p.id),
  ]);
  const clickBy = Object.fromEntries(clicks.map((c) => [c.product, c.n]));
  const clickTotal = clicks.reduce((a, c) => a + Number(c.n || 0), 0);
  const biz = taxTypeOf(p) !== 'individual';
  const busy = payouts.some((x) => x.status === 'requested');
  const canPayout = sum.confirmed >= s.min_payout && sum.confirmed > 0 && p.bank_account_enc && !busy && (!biz || p.biz_no);
  const t = payoutTax(p, sum.confirmed, s);
  const payoutWhy = !p.bank_account_enc ? '아래 계정 설정에서 정산 계좌를 먼저 등록해 주세요.'
    : biz && !p.biz_no ? '아래 계정 설정에서 사업자등록번호를 먼저 적어 주세요.'
      : busy ? '처리 중인 출금 신청이 있어요. 지급되면 다시 신청할 수 있어요.'
        : sum.confirmed < s.min_payout ? `확정 금액이 ${won(s.min_payout)}원 이상이면 신청할 수 있어요.` : '';
  const payoutLine = biz
    ? `확정 ${won(sum.confirmed)}원 · ${p.tax_type === 'exempt' ? '계산서' : '세금계산서'}(용역명 '${SERVICE_NAME}')를 받은 뒤 원천징수 없이 <b>${won(t.net)}원</b> 입금`
    : `확정 ${won(sum.confirmed)}원 − 원천징수 ${won(t.tax)}원 = <b>${won(t.net)}원</b> 입금 예정`;
  const root = rootOf(origin, base);
  const joinLink = `${root}/join?by=${p.code}`;
  const refSum = refc.filter((c) => c.status !== 'canceled').reduce((a, c) => a + Number(c.amount || 0), 0);
  const next = nextGrade(p, grades, stat);

  const body = `<div class="wrap">
${p.status === 'paused' ? '<div class="card" style="border-color:#f3b27a;background:#fff7f0"><b>활동이 잠시 멈춰 있어요.</b> 링크를 통한 새 주문은 기록되지 않아요. 문의: contact@adbles.com</div>' : ''}
<div class="dash-head"><h1>${esc(p.name)}님의 파트너 대시보드</h1><span class="badge-grade">${esc(gradeName(p.grade, grades))} · <b>${esc(rateSummary(p, grades))}</b>${p.is_staff ? ' · 직원' : ''}</span></div>
${next ? `<p class="note" style="margin:-6px 0 12px">${next}</p>` : ''}
<div class="stats">
<div class="stat main"><span>출금 가능(확정)</span><b>${won(sum.confirmed)}원</b></div>
<div class="stat"><span>확정 대기</span><b>${won(sum.hold)}원</b></div>
<div class="stat"><span>출금 신청 중</span><b>${won(sum.requested)}원</b></div>
<div class="stat"><span>누적 지급</span><b>${won(sum.paid)}원</b></div>
</div>
<div class="card"><div class="row" style="align-items:center;justify-content:space-between"><div><b>출금 신청</b><div class="note">${canPayout ? payoutLine : esc(payoutWhy)}</div></div>
<form data-api="${base}/api/payout" data-confirm="확정 금액 ${won(sum.confirmed)}원을 출금 신청할까요?"><button class="btn orange" type="submit" ${canPayout ? '' : 'disabled'}>출금 신청</button><p class="msg" role="alert"></p></form></div></div>

<div class="card links"><div class="row" style="justify-content:space-between;align-items:center"><div><b>상품별 내 링크</b> <span class="note">영업코드 <b>${esc(p.code)}</b> 하나로 모든 상품 · 최근 30일 클릭 ${won(clickTotal)}회 · 링크를 누른 뒤 ${REF_DAYS}일 동안 실적 인정</span></div></div>
<ul>${LINK_PRODUCTS.map((x) => { const l = `${root}/r/${p.code}/${x.key}`; return `<li><strong>${esc(x.name)} <span class="pill">${esc(TYPE_LABEL[x.type] || '')} ${rateFor(p, grades, x.type, false)}%</span></strong><button type="button" class="btn sm line" data-copy="${esc(l)}">링크 복사</button><small>${esc(x.desc)} · 클릭 ${won(clickBy[x.key] || 0)}회</small><code>${esc(l)}</code></li>`; }).join('')}</ul>
<p class="note" style="margin:10px 0 0">소개 글에는 "애드블스 파트너 활동으로 수수료를 받을 수 있음"을 꼭 함께 적어 주세요. 맞춤형 상품은 내 링크로 들어온 상담 신청이 '상담 접수'로 기록되고, 계약되면 금액이 들어가요. 고객이 상담할 때 영업코드 <b>${esc(p.code)}</b>를 말해도 돼요.</p></div>

<div class="card links"><b>파트너 추천</b> <span class="note">이 링크로 가입한 파트너가 실적을 내면 결제 금액의 ${s.referral_rate}%를 회사 몫에서 따로 드려요(바로 아래 한 단계까지만).</span>
<ul><li><strong>추천 가입 링크</strong><button type="button" class="btn sm line" data-copy="${esc(joinLink)}">링크 복사</button><small>내가 추천한 파트너 ${kids.length}명 · 추천 보상 ${won(refSum)}원</small><code>${esc(joinLink)}</code></li></ul>
${kids.length ? `<div class="tbl" style="margin-top:8px"><table><thead><tr><th>추천한 파트너</th><th>영업코드</th><th>가입일</th></tr></thead><tbody>${kids.map((k) => `<tr><td>${esc(maskName(k.name))}</td><td>${esc(k.code)}</td><td>${ymd(k.created_at)}${k.status !== 'active' ? ' <span class="pill r">멈춤</span>' : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}
${refc.length ? `<div class="tbl" style="margin-top:8px"><table><thead><tr><th>날짜</th><th>내용</th><th>금액</th><th>상태</th></tr></thead><tbody>${refc.map((c) => `<tr><td>${ymd(c.created_at)}</td><td>${esc(KIND_LABEL[c.kind] || c.kind)} · ${esc(c.product_name || productOf(c.product)?.name || '-')}${c.child_code ? `<div class="note">파트너 ${esc(c.child_code)} · 결제 ${won(c.base)}원 × ${Number(c.rate)}%</div>` : ''}</td><td><b>${won(c.amount)}원</b></td><td><span class="pill">${COMMISSION_LABEL[c.status] || c.status}</span>${c.status === 'hold' ? `<div class="note">${ymd(c.hold_until)} 확정 예정</div>` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>

<div class="card"><b>주문 진행</b> <span class="note">상담 접수 → 주문 접수 → 결제 완료 → PRD 접수 → 제작·진행 → 완료. ${s.require_prd ? 'PRD 접수 후 ' : ''}결제일부터 ${s.hold_days}일(환불 기간)이 지나면 커미션 확정</span>
${orders.length ? `<div class="tbl" style="margin-top:10px"><table><thead><tr><th>주문일</th><th>상품 · 고객</th><th>결제 금액</th><th>진행</th><th>커미션</th></tr></thead><tbody>${orders.map((o) => `<tr><td>${ymd(o.ordered_at)}</td><td><b>${esc(o.product_name || productOf(o.product)?.name || '-')}</b><div class="note">${esc(maskName(o.customer_name))}${o.is_renewal ? ' · 갱신' : ''}</div></td><td>${o.amount ? `${won(o.amount)}원` : `<span class="muted">${o.stage === 'lead' ? '계약 전' : '확인 중'}</span>`}</td><td>${progress(o)}</td><td>${commissionCell(o, s)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:10px 0 0">아직 들어온 주문이 없어요. 위 링크를 소개해 보세요.</p>'}</div>

<div class="card"><b>출금 내역</b>${payouts.length ? `<div class="tbl" style="margin-top:10px"><table><thead><tr><th>신청일</th><th>신청 금액</th><th>세금</th><th>입금액</th><th>상태</th></tr></thead><tbody>${payouts.map((x) => `<tr><td>${ymd(x.requested_at)}</td><td>${won(x.gross)}원</td><td>${x.tax_type && x.tax_type !== 'individual' ? (x.tax_type === 'exempt' ? '계산서' : '세금계산서') : `${won(x.tax)}원`}</td><td><b>${won(x.net)}원</b></td><td><span class="pill ${x.status === 'paid' ? 'g' : x.status === 'rejected' ? 'r' : 'o'}">${PAYOUT_LABEL[x.status] || x.status}</span>${x.processed_at ? `<div class="note">${ymd(x.processed_at)}</div>` : ''}${x.memo && x.status !== 'requested' ? `<div class="note">${esc(x.memo)}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:10px 0 0">출금 신청 내역이 없어요.</p>'}</div>

<details class="card"><summary>등급 안내</summary><div style="margin-top:10px">${gradeTable(grades, p.grade)}<p class="note">확정된 내 주문 실적이 기준을 넘으면 등급이 자동으로 올라가고, 다음 결제부터 새 요율이 적용돼요. 커미션율은 결제 시점의 등급 기준이에요.</p></div></details>

<details class="card" ${p.bank_account_enc ? '' : 'open'}><summary>계정 설정 · 정산 계좌 · 세금</summary>
<form data-api="${base}/api/account" style="margin-top:12px;max-width:520px">
<label class="f">휴대폰<input name="phone" value="${esc(p.phone)}" required inputmode="tel" maxlength="20"></label>
<label class="f">주로 소개할 곳<select name="channel">${CHANNELS.map((c) => `<option${c === p.channel ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
<label class="f">채널 주소<input name="channel_url" value="${esc(p.channel_url || '')}" maxlength="200"></label>
<label class="f">세금 처리<select name="tax_type">${Object.entries(TAX_TYPES).map(([k, v]) => `<option value="${k}"${k === taxTypeOf(p) ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select><small>사업자는 원천징수 없이 지급하고, 출금 때 세금계산서(면세사업자는 계산서)를 받아요.</small></label>
<label class="f">사업자등록번호 (사업자만)<input name="biz_no" value="${esc(p.biz_no || '')}" inputmode="numeric" maxlength="12" placeholder="000-00-00000"></label>
<label class="f">상호 (사업자만)<input name="biz_name" value="${esc(p.biz_name || '')}" maxlength="40"></label>
<label class="f">은행<select name="bank_name"><option value="">선택</option>${BANKS.map((b) => `<option${b === p.bank_name ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select></label>
<label class="f">예금주<input name="bank_holder" value="${esc(p.bank_holder || '')}" maxlength="30"><small>파트너 본인(사업자는 그 사업자) 명의 계좌만 받을 수 있어요.</small></label>
<label class="f">계좌번호<input name="bank_account" inputmode="numeric" maxlength="30" placeholder="${p.bank_last4 ? `저장됨 ****${esc(p.bank_last4)} (바꿀 때만 입력)` : '숫자만'}"></label>
<label class="f">새 비밀번호 (바꿀 때만)<input type="password" name="new_pw" minlength="8" maxlength="64" autocomplete="new-password"></label>
<label class="f">현재 비밀번호 (비밀번호를 바꿀 때)<input type="password" name="cur_pw" maxlength="64" autocomplete="current-password"></label>
<button class="btn" type="submit">저장</button><p class="msg" role="alert"></p></form></details>
</div>`;
  return shell(base, '내 대시보드', body, { partner: p });
}

/* ---------- API ---------- */
async function apiJoin(env, request, base) {
  if (limited(`join:${ipOf(request)}`, 5, 3600e3)) return jsonRes({ error: '잠시 뒤 다시 시도해 주세요.' }, 429);
  const b = await request.json().catch(() => ({}));
  const name = clip(b.name, 30);
  const email = clip(b.email, 100).toLowerCase();
  const phone = clip(b.phone, 20).replace(/\D/g, '');
  const pw = typeof b.pw === 'string' ? b.pw : '';
  if (!name) return jsonRes({ error: '이름을 적어 주세요.' }, 400);
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/.test(email)) return jsonRes({ error: '이메일을 확인해 주세요.' }, 400);
  if (!/^01\d{8,9}$/.test(phone)) return jsonRes({ error: '휴대폰 번호를 확인해 주세요.' }, 400);
  if (pw.length < 8 || pw.length > 64) return jsonRes({ error: '비밀번호는 8자 이상으로 정해 주세요.' }, 400);
  if (pw !== b.pw2) return jsonRes({ error: '비밀번호 확인이 맞지 않아요.' }, 400);
  if (!CHANNELS.includes(b.channel)) return jsonRes({ error: '주로 소개할 곳을 골라 주세요.' }, 400);
  if (b.agree_terms !== true || b.agree_privacy !== true) return jsonRes({ error: '필수 동의 항목에 체크해 주세요.' }, 400);
  if (await first(env, 'SELECT 1 FROM partners WHERE email = ?', email)) return jsonRes({ error: '이미 가입된 이메일이에요. 로그인해 주세요.' }, 409);
  // 추천인(1단계 위만 기록). 추천 보상은 이 한 단계까지만 계산한다
  const by = clip(b.by, 10).toLowerCase();
  let parent = null;
  if (by) {
    if (!CODE_RE.test(by)) return jsonRes({ error: '추천인 영업코드를 확인해 주세요(ad로 시작하는 7자리). 없으면 비워 두세요.' }, 400);
    parent = await first(env, "SELECT id, code, name FROM partners WHERE code = ? AND status = 'active'", by);
    if (!parent) return jsonRes({ error: '추천인 영업코드를 찾지 못했어요. 없으면 비워 두고 가입하셔도 돼요.' }, 400);
  }
  const [s, grades] = await Promise.all([getSettings(env), getGrades(env)]);
  const preset = Number(s.presets[email]);
  const grade = grades.some((g) => g.level === preset && g.kind !== 'legacy') ? preset : (grades.find((g) => g.kind === 'auto')?.level || 1);
  const id = uuid();
  const code = await newCode(env);
  const now = nowIso();
  await run(env,
    `INSERT INTO partners (id, code, email, password_hash, name, phone, channel, channel_url, grade, is_staff, marketing_agree, parent_id, grade_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, code, email, await hashPassword(env, pw), name, phone, b.channel, clip(b.channel_url, 200) || null, grade,
    email.endsWith('@adbles.com') ? 1 : 0, b.marketing === true ? 1 : 0, parent?.id || null, now, now, now);
  const cookie = await startSession(env, id, base);
  sendSystemMail(env, { to: ADMIN_MAIL, subject: `[애드블스 파트너] 새 가입: ${name}`, title: '새 파트너가 가입했어요', lines: [`${name} · ${email} · 영업코드 ${code}`, `주로 소개할 곳: ${b.channel}${b.channel_url ? ` (${clip(b.channel_url, 200)})` : ''}`, `시작 등급: ${gradeName(grade, grades)}`, `추천인: ${parent ? `${parent.name} (${parent.code})` : '없음'}`, '등급·커미션은 그룹웨어 > 관리자 > 파트너 관리에서 바꿀 수 있어요.'], button: { label: '파트너 관리 열기', url: 'https://gw.adbles.com/groupware/admin?section=partners' } }).catch(() => {});
  return jsonRes({ ok: true, next: `${base}/dashboard` }, 200, { 'set-cookie': cookie });
}

async function apiLogin(env, request, base) {
  if (limited(`login:${ipOf(request)}`, 10, 600e3)) return jsonRes({ error: '로그인 시도가 많아요. 10분 뒤 다시 시도해 주세요.' }, 429);
  const b = await request.json().catch(() => ({}));
  const email = clip(b.email, 100).toLowerCase();
  const p = await first(env, 'SELECT id, password_hash, status FROM partners WHERE email = ?', email);
  const ok = p ? (await verifyPassword(env, String(b.pw || ''), p.password_hash)).ok : false;
  if (!ok) return jsonRes({ error: '이메일 또는 비밀번호가 맞지 않아요.' }, 401);
  if (p.status === 'closed') return jsonRes({ error: '탈퇴(종료)된 계정이에요. contact@adbles.com 으로 문의해 주세요.' }, 403);
  const next = typeof b.next === 'string' && b.next.startsWith(`${base}/`) ? b.next : `${base}/dashboard`;
  return jsonRes({ ok: true, next }, 200, { 'set-cookie': await startSession(env, p.id, base) });
}

async function apiForgot(env, request, base) {
  if (limited(`forgot:${ipOf(request)}`, 5, 3600e3)) return jsonRes({ error: '잠시 뒤 다시 시도해 주세요.' }, 429);
  const b = await request.json().catch(() => ({}));
  const email = clip(b.email, 100).toLowerCase();
  const p = await first(env, "SELECT id, name FROM partners WHERE email = ? AND status <> 'closed'", email);
  if (p) {
    const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
    await run(env, 'INSERT INTO partner_resets (token_hash, partner_id, expires_at) VALUES (?, ?, ?)', await sha256Hex(token), p.id, new Date(Date.now() + 3600e3).toISOString());
    const link = `${new URL(request.url).origin}${base}/reset?t=${token}`;
    await sendSystemMail(env, { to: email, subject: '[애드블스 파트너] 비밀번호 다시 정하기', title: `${p.name}님, 새 비밀번호를 정해 주세요`, lines: ['아래 버튼을 누르면 새 비밀번호를 정할 수 있어요. 링크는 1시간 동안만 쓸 수 있어요.', '직접 요청하지 않으셨다면 이 메일은 무시하셔도 됩니다.'], button: { label: '새 비밀번호 정하기', url: link } }).catch((e) => console.error('reset mail', e?.message));
  }
  return jsonRes({ ok: true, message: '가입된 이메일이면 링크를 보냈어요. 메일함(스팸함 포함)을 확인해 주세요.' });
}

async function apiReset(env, request, base) {
  const b = await request.json().catch(() => ({}));
  const pw = typeof b.pw === 'string' ? b.pw : '';
  if (pw.length < 8 || pw.length > 64) return jsonRes({ error: '비밀번호는 8자 이상으로 정해 주세요.' }, 400);
  if (pw !== b.pw2) return jsonRes({ error: '비밀번호 확인이 맞지 않아요.' }, 400);
  const row = await first(env, 'SELECT token_hash, partner_id FROM partner_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?', await sha256Hex(String(b.token || '')), nowIso());
  if (!row) return jsonRes({ error: '링크가 만료됐어요. 비밀번호 찾기를 다시 해 주세요.' }, 400);
  await run(env, 'UPDATE partner_resets SET used_at = ? WHERE token_hash = ?', nowIso(), row.token_hash);
  await run(env, 'UPDATE partners SET password_hash = ?, updated_at = ? WHERE id = ?', await hashPassword(env, pw), nowIso(), row.partner_id);
  await run(env, 'DELETE FROM partner_sessions WHERE partner_id = ?', row.partner_id);
  return jsonRes({ ok: true, next: `${base}/dashboard` }, 200, { 'set-cookie': await startSession(env, row.partner_id, base) });
}

async function apiAccount(env, request, p) {
  const b = await request.json().catch(() => ({}));
  const phone = clip(b.phone, 20).replace(/\D/g, '');
  if (!/^01\d{8,9}$/.test(phone)) return jsonRes({ error: '휴대폰 번호를 확인해 주세요.' }, 400);
  const channel = CHANNELS.includes(b.channel) ? b.channel : p.channel;
  const bankName = BANKS.includes(b.bank_name) ? b.bank_name : (b.bank_name ? null : p.bank_name);
  const holder = clip(b.bank_holder, 30);
  const account = clip(b.bank_account, 30).replace(/[^\d]/g, '');
  // 세금 처리: 개인(3.3% 원천징수) / 사업자(세금계산서) / 면세사업자(계산서)
  const taxType = TAX_TYPES[b.tax_type] ? b.tax_type : taxTypeOf(p);
  const bizDigits = clip(b.biz_no, 14).replace(/\D/g, '');
  if (taxType !== 'individual' && bizDigits.length !== 10) return jsonRes({ error: '사업자는 사업자등록번호 10자리를 적어 주세요.' }, 400);
  const bizNo = taxType === 'individual' ? null : `${bizDigits.slice(0, 3)}-${bizDigits.slice(3, 5)}-${bizDigits.slice(5)}`;
  const bizName = taxType === 'individual' ? null : clip(b.biz_name, 40) || null;
  const sets = ['phone = ?', 'channel = ?', 'channel_url = ?', 'tax_type = ?', 'biz_no = ?', 'biz_name = ?', 'updated_at = ?'];
  const args = [phone, channel, clip(b.channel_url, 200) || null, taxType, bizNo, bizName, nowIso()];
  if (bankName !== undefined) { sets.push('bank_name = ?'); args.push(bankName || null); }
  if (holder || b.bank_holder === '') { sets.push('bank_holder = ?'); args.push(holder || null); }
  if (account) {
    if (account.length < 8) return jsonRes({ error: '계좌번호를 확인해 주세요.' }, 400);
    if (!holder && !p.bank_holder) return jsonRes({ error: '예금주를 적어 주세요.' }, 400);
    if (!bankName && !p.bank_name) return jsonRes({ error: '은행을 골라 주세요.' }, 400);
    sets.push('bank_account_enc = ?', 'bank_last4 = ?');
    args.push(await sealPassword(env, `partner:${p.id}`, account), account.slice(-4));
  }
  if (b.new_pw) {
    if (String(b.new_pw).length < 8) return jsonRes({ error: '새 비밀번호는 8자 이상으로 정해 주세요.' }, 400);
    if (!(await verifyPassword(env, String(b.cur_pw || ''), p.password_hash)).ok) return jsonRes({ error: '현재 비밀번호가 맞지 않아요.' }, 400);
    sets.push('password_hash = ?'); args.push(await hashPassword(env, String(b.new_pw)));
  }
  await run(env, `UPDATE partners SET ${sets.join(', ')} WHERE id = ?`, ...args, p.id);
  return jsonRes({ ok: true, message: '저장했어요.' });
}

async function apiPayout(env, p) {
  await settle(env, { force: true });
  const s = await getSettings(env);
  if (!p.bank_account_enc) return jsonRes({ error: '정산 계좌를 먼저 등록해 주세요.' }, 400);
  const taxType = taxTypeOf(p);
  if (taxType !== 'individual' && !p.biz_no) return jsonRes({ error: '계정 설정에서 사업자등록번호를 먼저 적어 주세요.' }, 400);
  if (await first(env, "SELECT 1 FROM partner_payouts WHERE partner_id = ? AND status = 'requested'", p.id)) return jsonRes({ error: '처리 중인 출금 신청이 있어요.' }, 409);
  // 확정 금액(지급 뒤 환불된 건의 차감 항목 포함)
  const rows = await all(env, "SELECT id, amount FROM partner_commissions WHERE partner_id = ? AND status = 'confirmed'", p.id);
  const gross = rows.reduce((a, r) => a + Number(r.amount || 0), 0);
  if (!gross || gross < s.min_payout) return jsonRes({ error: `확정 금액이 ${won(s.min_payout)}원 이상이면 신청할 수 있어요.` }, 400);
  const { tax, net } = payoutTax(p, gross, s);
  const id = uuid();
  const now = nowIso();
  const snap = `${p.bank_name || ''} ${p.bank_holder || ''} ****${p.bank_last4 || ''}`.trim();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO partner_payouts (id, partner_id, gross, tax, net, status, bank_snapshot, tax_type, requested_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(id, p.id, gross, tax, net, 'requested', snap, taxType, now),
    ...rows.map((r) => env.DB.prepare("UPDATE partner_commissions SET status = 'requested', payout_id = ?, updated_at = ? WHERE id = ? AND status = 'confirmed'").bind(id, now, r.id)),
  ]);
  const taxLine = taxType === 'individual'
    ? `${p.name} (${p.code}) · 확정 ${won(gross)}원 − 원천징수 ${won(tax)}원 = 입금 ${won(net)}원`
    : `${p.name} (${p.code}) · ${TAX_TYPES[taxType]} · ${p.biz_name || ''} ${p.biz_no || ''} · 확정 ${won(gross)}원 전액 입금(원천징수 없음)`;
  const how = taxType === 'individual'
    ? '그룹웨어 > 관리자 > 파트너 관리 > 출금에서 계좌를 확인하고 이체한 뒤 "지급 완료"를 눌러 주세요.'
    : `${taxType === 'exempt' ? '계산서' : '세금계산서'}(품목 '${SERVICE_NAME}')를 받은 뒤 이체하고 "지급 완료"를 눌러 주세요. 금액에 부가세를 포함할지는 계약 기준을 따릅니다.`;
  await sendSystemMail(env, { to: ADMIN_MAIL, subject: `[애드블스 파트너] 출금 신청: ${p.name} ${won(net)}원`, title: '파트너 출금 신청이 들어왔어요', lines: [taxLine, `계좌: ${snap}`, how], button: { label: '출금 처리하기', url: 'https://gw.adbles.com/groupware/admin?section=partners' } }).catch(() => {});
  return jsonRes({ ok: true, message: taxType === 'individual' ? `출금 신청했어요. 입금 예정 ${won(net)}원` : `출금 신청했어요. ${taxType === 'exempt' ? '계산서' : '세금계산서'}(품목 '${SERVICE_NAME}', 금액 ${won(gross)}원) 발행을 안내해 드릴게요.` });
}

/* ---------- 링크 클릭 ---------- */
async function referral(env, request, url, ctx, code, key) {
  code = String(code || '').toLowerCase();
  const product = productOf(key) || productOf('home');
  const dest = new URL(product.url);
  if (!CODE_RE.test(code)) return Response.redirect(dest.toString(), 302);
  const p = await first(env, "SELECT id FROM partners WHERE code = ? AND status = 'active'", code);
  if (!p) return Response.redirect(dest.toString(), 302);
  dest.searchParams.set('ref', code);
  ctx?.waitUntil?.(run(env, "INSERT INTO partner_clicks (code, product, day, n) VALUES (?, ?, date('now', '+9 hours'), 1) ON CONFLICT(code, product, day) DO UPDATE SET n = n + 1", code, product.key).catch(() => {}));
  return new Response(null, { status: 302, headers: { location: dest.toString(), 'cache-control': 'no-store', 'set-cookie': refCookie(url.hostname, code), 'referrer-policy': 'no-referrer-when-downgrade' } });
}

/* ---------- 진입점 ---------- */
export const isPartnerHost = (host) => /^partner\./.test(host);

export async function handlePartner(request, env, ctx) {
  const url = new URL(request.url);
  const onHost = isPartnerHost(url.hostname);
  const base = onHost ? '' : '/partner';
  const path = (onHost ? url.pathname : url.pathname.slice(base.length)).replace(/\/+$/, '') || '/';
  const method = request.method;

  // web.adbles.com 프록시가 알려 주는 주문(서버 → 서버)
  if (path === '/api/hook/order' && method === 'POST') {
    if (!env.PARTNER_HOOK_KEY || request.headers.get('x-partner-key') !== env.PARTNER_HOOK_KEY) return jsonRes({ error: 'forbidden' }, 403);
    return jsonRes(await recordWebOrder(env, await request.json().catch(() => ({}))));
  }

  // web.adbles.com 프록시가 알려 주는 상담 신청(맞춤형 상품, 금액은 계약 뒤 관리자가 넣는다)
  if (path === '/api/hook/lead' && method === 'POST') {
    if (!env.PARTNER_HOOK_KEY || request.headers.get('x-partner-key') !== env.PARTNER_HOOK_KEY) return jsonRes({ error: 'forbidden' }, 403);
    const b = await request.json().catch(() => ({}));
    const res = await recordWebLead(env, b);
    if (res.ok && res.created) {
      const mail = sendSystemMail(env, { to: ADMIN_MAIL, subject: `[애드블스 파트너] 상담 신청 접수: ${res.partner.name}`, title: '파트너 링크로 상담 신청이 들어왔어요', lines: [`파트너 ${res.partner.name} (${res.partner.code}) · ${productOf(res.product)?.name || '상담'}`, `web.adbles.com 상담 신청 접수 번호 ${b.lead_id}`, '계약되면 파트너 관리 > 주문에서 금액을 넣고 단계를 "결제 완료"로 바꿔 주세요. 그때 커미션이 계산돼요.'], button: { label: '파트너 관리 열기', url: 'https://gw.adbles.com/groupware/admin?section=partners' } }).catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(mail);
    }
    return jsonRes(res);
  }

  if (path.startsWith('/api/') && method === 'POST') {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return jsonRes({ error: '허용되지 않은 요청이에요.' }, 403);
    if (path === '/api/join') return apiJoin(env, request, base);
    if (path === '/api/login') return apiLogin(env, request, base);
    if (path === '/api/forgot') return apiForgot(env, request, base);
    if (path === '/api/consult') return apiConsult(env, request, ctx);
    if (path === '/api/reset') return apiReset(env, request, base);
    const p = await currentPartner(env, request);
    if (!p) return jsonRes({ error: '다시 로그인해 주세요.', next: `${base}/login` }, 401);
    if (path === '/api/account') return apiAccount(env, request, p);
    if (path === '/api/payout') return apiPayout(env, p);
    return jsonRes({ error: '없는 경로입니다.' }, 404);
  }
  if (method !== 'GET' && method !== 'HEAD') return jsonRes({ error: '없는 경로입니다.' }, 404);

  const r = path.match(/^\/r\/([a-z0-9]+)(?:\/([a-z_-]+))?$/i);
  if (r) return referral(env, request, url, ctx, r[1], r[2] || 'home');

  if (onHost && path === '/robots.txt') return new Response(`User-agent: *\nAllow: /$\nAllow: /terms\nDisallow: /\n`, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const p = await currentPartner(env, request);
  if (path === '/') return landing(env, base, p);
  const pm = path.match(/^\/product\/([a-z_-]+)(\/qr\.svg)?$/);
  if (pm) {
    const prod = productOf(pm[1]);
    if (!prod || prod.hidden || prod.key === 'home') return shell(base, '없는 상품', `<div class="wrap form"><h1>상품을 찾을 수 없어요</h1><p><a href="${base}/">파트너 홈으로</a></p></div>`);
    if (pm[2]) {
      const ref = (url.searchParams.get('ref') || '').toLowerCase();
      const code = CODE_RE.test(ref) ? ref : '';
      return new Response(qrSvg(landingUrl(url.origin, base, prod.key, code)), { headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'content-disposition': `attachment; filename="adbles-${prod.key}-qr.svg"`, 'cache-control': 'no-store' } });
    }
    return productDetail(base, url.origin, prod, p);
  }
  const lm = path.match(/^\/p\/([a-z_-]+)$/);
  if (lm) {
    const prod = productOf(lm[1]);
    if (!prod || prod.hidden || prod.key === 'home') return shell(base, '없는 상품', `<div class="wrap form"><h1>상품을 찾을 수 없어요</h1><p><a href="${base}/">파트너 홈으로</a></p></div>`);
    return productLanding(env, base, url.origin, prod, (url.searchParams.get('ref') || cookieOf(request, 'adb_ref') || '').toLowerCase(), p);
  }
  if (path === '/terms') return terms(base, await getSettings(env));
  if (path === '/join') return p ? go(`${base}/dashboard`) : joinPage(base, url.searchParams.get('by') || '');
  if (path === '/login') return p ? go(`${base}/dashboard`) : loginPage(base, url.searchParams.get('next') || '');
  if (path === '/forgot') return forgotPage(base);
  if (path === '/reset') return resetPage(base, url.searchParams.get('t') || '');
  if (path === '/logout') {
    const token = cookieOf(request, 'adp');
    if (token) await run(env, 'DELETE FROM partner_sessions WHERE token_hash = ?', await sha256Hex(token));
    return go(`${base}/`, `adp=; Path=${base || '/'}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
  }
  if (path === '/dashboard') return p ? dashboard(env, request, base, p) : go(`${base}/login?next=${encodeURIComponent(`${base}/dashboard`)}`);
  return shell(base, '없는 페이지', `<div class="wrap form"><h1>페이지를 찾을 수 없어요</h1><p><a href="${base}/">파트너 홈으로</a></p></div>`);
}
