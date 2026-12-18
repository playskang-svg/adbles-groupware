import { apiFetch } from '../lib/api.js';

// 영업 CRM(노션 연동). 서버(api/routes/crm.js)가 노션 API를 대신 호출한다.
async function call(path, options = {}) {
  const result = await apiFetch(`/crm${path}`, options);
  if (result.error) throw result.error;
  return result.data;
}

export const crmService = {
  targets: () => call('/targets'),
  addTarget: (input) => call('/targets', { method: 'POST', body: input }),
  updateTarget: (id, input) => call(`/targets/${encodeURIComponent(id)}`, { method: 'PATCH', body: input }),
  records: () => call('/records'),
  contracts: () => call('/contracts'),
};
