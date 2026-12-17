import { apiJson } from '../lib/api.js';

// 파트너 관리(최고관리자 전용). 서버: api/routes/partnerAdmin.js
const post = (path, body) => apiJson(`/partner-admin${path}`, { method: 'POST', body: body ?? {} });

export const partnerAdminService = {
  overview: () => apiJson('/partner-admin/overview'),
  sync: () => post('/sync'),
  saveSettings: (settings) => post('/settings', settings),
  saveGrades: (grades) => post('/grades', { grades }),
  savePartner: (id, patch) => post(`/partners/${encodeURIComponent(id)}`, patch),
  bank: (id) => apiJson(`/partner-admin/partners/${encodeURIComponent(id)}/bank`),
  createOrder: (order) => post('/orders', order),
  saveOrder: (id, patch) => post(`/orders/${encodeURIComponent(id)}`, patch),
  saveCommission: (id, patch) => post(`/commissions/${encodeURIComponent(id)}`, patch),
  processPayout: (id, action, memo) => post(`/payouts/${encodeURIComponent(id)}`, { action, memo }),
};
