import { apiFetch } from '../lib/api.js';

let lastPath = '';
let lastAt = 0;

// 페이지/메뉴 이동 기록(클라이언트 30초 중복 방지, 실패해도 화면을 막지 않음).
export function logPageView(path, label) {
  if (!path || path === '/login') return;
  const now = Date.now();
  if (path === lastPath && now - lastAt < 30_000) return;
  lastPath = path;
  lastAt = now;
  apiFetch('/activity/view', { method: 'POST', body: { path, label } }).catch(() => {});
}

export async function listActivityLogs(params = {}) {
  const sp = new URLSearchParams();
  if (params.scope) sp.set('scope', params.scope);
  if (params.userId) sp.set('userId', params.userId);
  if (params.kind) sp.set('kind', params.kind);
  if (params.q) sp.set('q', params.q);
  if (params.limit) sp.set('limit', String(params.limit));
  const qs = sp.toString();
  const result = await apiFetch(`/activity${qs ? `?${qs}` : ''}`);
  if (result.error) throw result.error;
  return result.data;
}
