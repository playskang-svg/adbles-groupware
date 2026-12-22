// /api/gw/* 진입점. worker.js 가 이 경로를 여기로 넘긴다.
// 도메인 모듈은 routes/*.js 에서 router.add(...) 또는 rpc(name, fn) 으로 등록한다.
import { createRouter } from './lib/router.js';
import { json, HttpError } from './lib/http.js';
import { getRpc } from './lib/rpc.js';
import { currentUser } from './lib/auth.js';

import { register as registerAuth } from './routes/auth.js';
import { register as registerIdentity } from './routes/identity.js';
import { register as registerBoards } from './routes/boards.js';
import { register as registerPortal } from './routes/portal.js';
import { register as registerWebmail } from './routes/webmail.js';
import { register as registerWebmailAddressbook } from './routes/webmailAddressbook.js';
import { register as registerPartnerAdmin } from './routes/partnerAdmin.js';
import { register as registerRealtime } from './routes/realtime.js';
import { register as registerLetters } from './routes/letters.js';
import { register as registerCrm } from './routes/crm.js';
import { register as registerActivity, recordApiActivity } from './routes/activity.js';
import { register as registerAiTeam } from './routes/aiTeam.js';
import { register as registerWorkOrders } from './routes/workOrders.js';
import { register as registerCeoDirectives } from './routes/ceoDirectives.js';
import { register as registerAiTasks } from './routes/aiTasks.js';
import { ensureAiTeam } from './lib/aiTeam.js';
import { ensureIdeaBoard } from './lib/ideaBoard.js';

const router = createRouter();
[registerAuth, registerIdentity, registerBoards, registerPortal, registerWebmail, registerWebmailAddressbook, registerPartnerAdmin, registerRealtime, registerLetters, registerCrm, registerActivity, registerAiTeam, registerWorkOrders, registerCeoDirectives, registerAiTasks]
  .forEach((register) => register(router));

// rpc 호환 엔드포인트: 프론트의 supabase.rpc(name, params) 가 그대로 여기로 온다.
router.add('POST', '/api/gw/rpc/:name', async (ctx) => {
  const fn = getRpc(ctx.params.name);
  if (!fn) throw new HttpError(404, `알 수 없는 함수: ${ctx.params.name}`, 'rpc_not_found');
  return json({ data: (await fn(ctx, await ctx.body())) ?? null });
});

export async function handleApi(request, env, execCtx) {
  const url = new URL(request.url);
  const found = router.match(request.method, url.pathname);
  if (!found) return json({ error: { message: '없는 경로입니다.', code: 'not_found' } }, 404);

  let parsedBody;
  const ctx = {
    request, env, execCtx, url,
    params: found.params,
    query: Object.fromEntries(url.searchParams),
    // body() 는 JSON 본문을 한 번만 파싱해 캐시한다. 본문이 없으면 {}.
    async body() {
      if (parsedBody === undefined) {
        try { parsedBody = await request.json(); } catch { parsedBody = {}; }
      }
      return parsedBody ?? {};
    },
    user: () => currentUser(ctx),
  };

  try {
    await Promise.all([
      ensureAiTeam(env).catch((e) => console.error('ai team ensure', e?.message)),
      ensureIdeaBoard(env).catch((e) => console.error('idea board ensure', e?.message)),
    ]);
    const res = await found.handler(ctx);
    const finalRes = res instanceof Response ? res : json({ data: res ?? null });
    if (finalRes.status >= 200 && finalRes.status < 300) {
      // 쓰기 요청은 직후 활동 로그 조회에 바로 보이도록 응답 전에 저장한다.
      // 단순 읽기(GET /api/gw/ai/*)는 waitUntil 로 백그라운드 기록해 응답 지연을 줄인다.
      const actJob = recordApiActivity(ctx, parsedBody).catch(() => {});
      if (request.method.toUpperCase() === 'GET' && execCtx?.waitUntil) execCtx.waitUntil(actJob);
      else await actJob;
    }
    return finalRes;
  } catch (e) {
    if (e instanceof HttpError) return json({ error: { message: e.message, code: e.code } }, e.status);
    console.error('api error', e?.stack || e);
    return json({ error: { message: '서버 오류가 발생했습니다.', code: 'internal' } }, 500);
  }
}
