import { apiFetch } from '../lib/api.js';

// 작업 보드. 서버: api/routes/aiTasks.js (/api/gw/tasks, AI API는 /api/gw/ai/tasks)
async function call(path, options = {}) {
  const result = await apiFetch(`/tasks${path}`, options);
  if (result.error) throw result.error;
  return result.data;
}

export const aiTaskService = {
  list: (params = {}) => {
    const q = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v !== '' && v != null));
    return call(q.size ? `?${q}` : '');
  },
  get: (id) => call(`/${encodeURIComponent(id)}`),
  create: (input) => call('', { method: 'POST', body: input }),
  update: (id, input) => call(`/${encodeURIComponent(id)}`, { method: 'PATCH', body: input }),
  comment: (id, body) => call(`/${encodeURIComponent(id)}/comments`, { method: 'POST', body: { body } }),
  presenceSummary: () => call('/presence-summary'),
};
