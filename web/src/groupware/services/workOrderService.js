import { apiFetch } from '../lib/api.js';

// 작업지시서. 서버: api/routes/workOrders.js
async function call(path, options = {}) {
  const result = await apiFetch(`/work-orders${path}`, options);
  if (result.error) throw result.error;
  return result.data;
}

export const workOrderService = {
  list: (params = {}) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v));
    return call(q.size ? `?${q}` : '');
  },
  create: (input) => call('', { method: 'POST', body: input }),
  detail: (id) => call(`/${encodeURIComponent(id)}`),
  update: (id, input) => call(`/${encodeURIComponent(id)}`, { method: 'PATCH', body: input }),
  comment: (id, body) => call(`/${encodeURIComponent(id)}/comments`, { method: 'POST', body: { body } }),
};
