import { apiFetch } from '../lib/api.js';

// 대표님 지시사항. 서버: api/routes/ceoDirectives.js
async function call(path, options = {}) {
  const result = await apiFetch(`/ceo-directives${path}`, options);
  if (result.error) throw result.error;
  return result.data;
}

export const ceoDirectiveService = {
  list: (params = {}) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v));
    return call(q.size ? `?${q}` : '');
  },
  create: (input) => call('', { method: 'POST', body: input }),
  update: (id, input) => call(`/${encodeURIComponent(id)}`, { method: 'PATCH', body: input }),
};
