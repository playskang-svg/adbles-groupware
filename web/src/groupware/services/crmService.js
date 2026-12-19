import { apiFetch } from '../lib/api.js';

// 영업관리(노션 연동 + 조사대상). 서버(api/routes/crm.js)가 노션 API를 대신 호출한다.
// key: targets(업체 등록) | records(진행 기록) | contracts(계약 관리)
async function call(path, options = {}) {
  const result = await apiFetch(`/crm${path}`, options);
  if (result.error) throw result.error;
  return result.data;
}

export const crmService = {
  list: (key) => call(`/${key}`),
  add: (key, input) => call(`/${key}`, { method: 'POST', body: input }),
  update: (key, id, input) => call(`/${key}/${encodeURIComponent(id)}`, { method: 'PATCH', body: input }),
  remove: (key, id) => call(`/${key}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // 기존 호출 호환
  targets: () => call('/targets'),
  addTarget: (input) => call('/targets', { method: 'POST', body: input }),
  updateTarget: (id, input) => call(`/targets/${encodeURIComponent(id)}`, { method: 'PATCH', body: input }),
  records: () => call('/records'),
  contracts: () => call('/contracts'),
  importTargets: (rows) => call('/targets/import', { method: 'POST', body: { rows } }),
  prospects: () => call('/prospects'),
  addProspect: (input) => call('/prospects', { method: 'POST', body: input }),
  updateProspect: (id, input) => call(`/prospects/${encodeURIComponent(id)}`, { method: 'PATCH', body: input }),
  removeProspect: (id) => call(`/prospects/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  importProspects: (rows) => call('/prospects/import', { method: 'POST', body: { rows } }),
  transferProspects: (ids) => call('/prospects/transfer', { method: 'POST', body: { ids } }),
  me: () => call('/me'),
  permissions: () => call('/permissions'),
  setRole: (userId, role) => call(`/permissions/${encodeURIComponent(userId)}`, { method: 'PUT', body: { role } }),
  setAssignee: (companyId, assigneeUserId) => call(`/assignments/${encodeURIComponent(companyId)}`, { method: 'PUT', body: { assigneeUserId: assigneeUserId || null } }),
};
