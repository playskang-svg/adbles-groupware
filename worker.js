// 애드블스 그룹웨어 Worker.
//   /api/gw/*      → 그룹웨어 API (api/index.js)
//   /groupware/*   → 화면(SPA). 파일이 아닌 주소는 groupware/index.html(자산 주소 /groupware/)로 돌려준다.
//   /              → /groupware/login
//   partner.adbles.com/*, 그 밖의 주소 /partner/*  → 파트너 포털 (api/partner/portal.js)
import { handleApi } from './api/index.js';
import { runBoardAttachmentCleanup } from './api/lib/boardFiles.js';
import { handlePartner, isPartnerHost } from './api/partner/portal.js';
import { settle } from './api/partner/core.js';
import { purgeOldChat } from './api/lib/chatFiles.js';
import { handleCard, isCardPath } from './api/cards.js';

// 그룹톡 실시간 허브(접속자·새 메시지 푸시). wrangler.jsonc durable_objects 와 짝이다.
export { PresenceHub } from './api/do/presence-hub.js';

function withHeaders(response, pathname) {
  const res = new Response(response.body, response);
  const h = res.headers;
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  h.set('X-Frame-Options', 'SAMEORIGIN');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  // 사내 시스템이라 검색에 노출하지 않는다.
  h.set('X-Robots-Tag', 'noindex, nofollow');
  if (pathname.startsWith('/assets/')) h.set('Cache-Control', 'public, max-age=31536000, immutable');
  return res;
}

export default {
  // 매일 04:10(KST) 게시판 첨부 정리. wrangler.jsonc triggers.crons 와 짝이다.
  async scheduled(_event, env, ctx) {
    // 파일 저장소(R2)가 아직 없으면 정리할 것도 없다.
    if (env.FILES) ctx.waitUntil(runBoardAttachmentCleanup(env, { calledBy: 'schedule' }));
    // 파트너 수익 정리(주문 상태 확인 → 커미션 생성·취소 → 기간 지난 건 확정)
    ctx.waitUntil(settle(env, { force: true }).catch((e) => console.error('partner settle', e?.message)));
    // 그룹톡 30일 지난 대화 정리
    ctx.waitUntil(purgeOldChat(env).catch((e) => console.error('chat purge', e?.message)));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname.startsWith('/api/gw/')) return handleApi(request, env, ctx);
    if (isPartnerHost(url.hostname) || pathname === '/partner' || pathname.startsWith('/partner/')) return handlePartner(request, env, ctx);

    // 디지털 명함(공개, 로그인 없이). 그림은 /cards/*.png 정적 파일.
    if (isCardPath(pathname)) return withHeaders(handleCard(request, url), pathname);

    if (pathname === '/' || pathname === '/groupware') {
      return Response.redirect(new URL('/groupware/login', url).toString(), 302);
    }

    if (pathname.startsWith('/groupware/') && !pathname.split('/').at(-1).includes('.')) {
      const page = await env.ASSETS.fetch(new Request(new URL('/groupware/', url), request));
      return withHeaders(page, pathname);
    }

    if (pathname === '/robots.txt') {
      return new Response('User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }

    return withHeaders(await env.ASSETS.fetch(request), pathname);
  },
};
