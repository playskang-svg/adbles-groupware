// 디지털 명함 공개 페이지(로그인 없이 열림). worker.js 가 /card/* 를 여기로 보낸다.
//   /card/<slug>       명함 앞·뒷면, 전화·문자·메일·웹사이트, 연락처 저장, SNS 공유 (휴대폰 화면 기준)
//   /card/<slug>.vcf   연락처 파일
//   /card/<slug>.json  명함 값(그룹웨어 화면 확인용)
// 값은 화면과 같은 파일(web/src/groupware/config/businessCards.js)에서 읽는다.
import { BUSINESS_CARDS, cardHeadline, cardImage, cardShareText, cardUrl, cardVcard, shareTargets } from '../web/src/groupware/config/businessCards.js';

export const isCardPath = (pathname) => pathname === '/card' || pathname.startsWith('/card/');

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const ICONS = {
  sms: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12Z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  kakao: '<path d="M12 4c-5 0-9 3.1-9 7 0 2.5 1.7 4.7 4.2 6l-.9 3.4 3.9-2.6c.6.1 1.2.2 1.8.2 5 0 9-3.1 9-7s-4-7-9-7Z"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  web: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="8.5" cy="10" r="1.5"/><path d="m21 16-5-5-9 9"/>',
  save: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>`;

function page(card, origin) {
  const url = cardUrl(card, origin);
  const front = cardImage(card, 'front', origin);
  const frontRel = cardImage(card, 'front');
  const backRel = cardImage(card, 'back');
  const text = cardShareText(card);
  const headline = cardHeadline(card);
  const desc = `${card.company} ${headline} · ${card.tagline}`;
  const shares = shareTargets(url, text).map((s) => `<a class="sh" href="${esc(s.href)}" target="_blank" rel="noopener noreferrer">${icon(s.id)}<span>${esc(s.label)}</span></a>`).join('');
  return `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(card.name)} | ${esc(card.company)} 디지털 명함</title>
<meta name="description" content="${esc(desc)}">
<meta name="theme-color" content="#091729">
<meta property="og:type" content="profile"><meta property="og:site_name" content="${esc(card.company)}">
<meta property="og:title" content="${esc(`${card.name} ${card.title} | ${card.company}`)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(front)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="667">
<meta property="og:url" content="${esc(url)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${esc(front)}">
<link rel="icon" href="/favicon.svg">
<style>
*{box-sizing:border-box}html,body{margin:0}
body{font-family:Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;background:#eef3f4;color:#132029;word-break:keep-all}
main{max-width:480px;margin:0 auto;padding:20px 16px 40px}
.flip{position:relative;width:100%;aspect-ratio:1200/667;perspective:1400px;cursor:pointer;border:0;padding:0;background:none;display:block}
.in{position:absolute;inset:0;transition:transform .6s;transform-style:preserve-3d}
.flip.on .in{transform:rotateY(180deg)}
.in img{position:absolute;inset:0;width:100%;height:100%;border-radius:10px;backface-visibility:hidden;box-shadow:0 10px 30px rgba(9,23,41,.22)}
.in img.b{transform:rotateY(180deg)}
.hint{margin:8px 0 18px;text-align:center;font-size:12.5px;color:#6a7884}
.who{background:#fff;border-radius:14px;padding:18px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
.who h1{margin:0;font-size:22px;letter-spacing:.06em}.who p{margin:4px 0 0;color:#516170;font-size:14.5px}
.who .tg{margin-top:10px;font-size:13px;color:#1b8f80}
.act{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:14px}
.act a{display:flex;flex-direction:column;align-items:center;gap:5px;padding:12px 4px;border-radius:12px;background:#f2f7f7;color:#0b1628;text-decoration:none;font-size:12.5px;font-weight:600}
.act a svg{width:22px;height:22px;color:#13897a}
.save{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;margin-top:12px;padding:14px;border-radius:12px;background:#0b1628;color:#fff;text-decoration:none;font-weight:700;font-size:15px}
.save svg{width:20px;height:20px}
h2{font-size:14px;margin:24px 2px 10px;color:#3c4b57}
.shr{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.save.alt{background:#fff;color:#0b1628;border:1.5px solid #0b1628;cursor:pointer;font:inherit}
.sh{display:flex;flex-direction:column;align-items:center;gap:5px;padding:10px 2px;border:0;border-radius:12px;background:#fff;color:#132029;text-decoration:none;font:inherit;font-size:11.5px;cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.sh svg{width:22px;height:22px;color:#0b1628}.sh.kk svg{color:#3a1d1d}.sh.kk{background:#fee500}
.sv{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:6px 12px;font-size:13.5px;color:#3c4b57}
.sv li:before{content:"";display:inline-block;width:8px;height:8px;background:#19b3a0;margin-right:7px;vertical-align:1px}
.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#0b1628;color:#fff;padding:10px 16px;border-radius:999px;font-size:13.5px;opacity:0;transition:opacity .2s;pointer-events:none}
.toast.on{opacity:1}
footer{margin-top:28px;text-align:center;font-size:12px;color:#7d8a95}footer a{color:inherit}
</style></head>
<body><main>
<button class="flip" type="button" id="flip" aria-label="명함 앞뒤 뒤집기"><span class="in"><img src="${esc(frontRel)}" alt="${esc(card.name)} 명함 앞면"><img class="b" src="${esc(backRel)}" alt="${esc(card.company)} 명함 뒷면"></span></button>
<p class="hint">명함을 누르면 뒷면을 볼 수 있습니다</p>
<section class="who">
<h1>${esc(card.name)}</h1>
<p>${esc(card.company)} · ${esc(headline)}</p>
<p class="tg">${esc(card.tagline)}</p>
<div class="act">
<a href="tel:${esc(card.phone.replace(/-/g, ''))}">${icon('phone')}전화</a>
<a href="sms:${esc(card.phone.replace(/-/g, ''))}">${icon('sms')}문자</a>
<a href="mailto:${esc(card.email)}">${icon('mail')}메일</a>
<a href="${esc(card.website)}" target="_blank" rel="noopener">${icon('web')}웹사이트</a>
</div>
<a class="save" href="/card/${esc(card.slug)}.vcf">${icon('save')}연락처 저장</a>
<button class="save alt" type="button" id="imgSave">${icon('image')}명함 이미지 저장</button>
</section>
<h2>명함 공유하기</h2>
<div class="shr">
<button class="sh kk" type="button" data-share="kakao">${icon('kakao')}<span>카카오톡</span></button>
${shares}
<button class="sh" type="button" data-share="copy">${icon('copy')}<span>링크 복사</span></button>
</div>
<h2>하는 일</h2>
<ul class="sv">${card.services.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
<footer><a href="${esc(card.website)}" target="_blank" rel="noopener">${esc(card.website.replace(/^https?:\/\//, ''))}</a></footer>
</main>
<div class="toast" id="toast" role="status"></div>
<script>
(function(){
var url=${JSON.stringify(url)},title=${JSON.stringify(text)};
var t=document.getElementById('toast');
function toast(m){t.textContent=m;t.classList.add('on');clearTimeout(toast.h);toast.h=setTimeout(function(){t.classList.remove('on')},2200)}
function copy(m){(navigator.clipboard?navigator.clipboard.writeText(url):Promise.reject()).then(function(){toast(m)},function(){prompt('링크를 복사하세요',url)})}
var flip=document.getElementById('flip');
flip.onclick=function(){this.classList.toggle('on')};
document.getElementById('imgSave').onclick=function(){
var back=flip.classList.contains('on');
var src=back?${JSON.stringify(backRel)}:${JSON.stringify(frontRel)};
var name=${JSON.stringify(card.name+'_'+card.company+'_명함')}+(back?'_뒷면':'')+'.png';
fetch(src).then(function(r){if(!r.ok)throw 0;return r.blob()}).then(function(b){
var a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=name;document.body.appendChild(a);a.click();a.remove();
setTimeout(function(){URL.revokeObjectURL(a.href)},4000);toast('명함 이미지를 저장했습니다');
}).catch(function(){window.open(src,'_blank')});
};
document.querySelectorAll('[data-share]').forEach(function(b){b.onclick=function(){
var k=b.getAttribute('data-share');
if(k==='copy')return copy('링크를 복사했습니다');
if(navigator.share)return navigator.share({title:title,text:title,url:url}).catch(function(){});
copy(k==='kakao'?'링크를 복사했습니다. 카카오톡 대화창에 붙여 넣으세요':'링크를 복사했습니다');
}});
})();
</script>
</body></html>`;
}

export function handleCard(request, url) {
  const m = url.pathname.match(/^\/card\/([a-z0-9_-]+)(\.vcf|\.json)?\/?$/i);
  const card = m && BUSINESS_CARDS[m[1].toLowerCase()];
  if (!card) return new Response('명함을 찾을 수 없습니다.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  // 운영 주소는 항상 https 로 적는다(공유 미리보기·연락처 파일에 남는 주소).
  const origin = url.hostname.endsWith('adbles.com') ? `https://${url.host}` : url.origin;
  if (m[2] === '.vcf') {
    const name = encodeURIComponent(`${card.name}_${card.company}.vcf`);
    return new Response(cardVcard(card, origin), { headers: { 'Content-Type': 'text/vcard; charset=utf-8', 'Content-Disposition': `attachment; filename="${card.slug}.vcf"; filename*=UTF-8''${name}`, 'Cache-Control': 'public, max-age=600' } });
  }
  if (m[2] === '.json') return Response.json({ ...card, url: cardUrl(card, origin) }, { headers: { 'Cache-Control': 'public, max-age=600' } });
  return new Response(page(card, origin), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=600' } });
}
