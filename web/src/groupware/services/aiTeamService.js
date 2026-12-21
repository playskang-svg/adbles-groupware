import { apiFetch } from '../lib/api.js';

// AI팀 API(서버: api/routes/aiTeam.js). 관리자(admin) 이상만 토큰을 발급·조회·폐기한다.
async function call(path, options = {}) {
  const result = await apiFetch(`/ai${path}`, options);
  if (result.error) throw result.error;
  return result.data;
}

export const aiTeamService = {
  // 구성원 조직도(사람 2명 + AI 12명). member_type === 'ai' 로 AI 직원만 고른다.
  org: () => call('/org'),
  // 발급 이력(평문 토큰 없음)
  tokens: () => call('/tokens'),
  // 평문 토큰은 이 응답에서 한 번만 돌아온다.
  issueToken: (loginId, name) => call('/tokens', { method: 'POST', body: { login_id: loginId, name } }),
  revokeToken: (id) => call('/tokens/revoke', { method: 'POST', body: { id } }),
};
