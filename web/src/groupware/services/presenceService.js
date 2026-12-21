import { requireSupabase } from '../lib/supabase.js';
import { ensurePresence, isRealtimeOpen, getPresenceUsers, realtimeUserId } from '../lib/realtime.js';

// 접속 현황.
//
// 로그인한 동안 WebSocket(Durable Object PresenceHub) 하나가 열려 있으면 그것이 곧 "접속 중" 신호다.
// 그래서 AuthContext 의 주기적 touchPresence() 는 소켓이 살아 있으면 서버를 부르지 않는다(요청·D1 쓰기 절약).
// 소켓을 못 열면(네트워크/차단) 예전처럼 하트비트 rpc 로 되돌아간다.
async function rpc(name, params = {}) {
  const { data, error } = await requireSupabase().rpc(name, params);
  if (error) throw error;
  return data;
}

export async function touchPresence() {
  ensurePresence();
  if (isRealtimeOpen()) return;
  return rpc('touch_presence', { p_user_agent: navigator.userAgent?.slice(0, 300) ?? null });
}

export async function getOnlineProfiles() {
  ensurePresence();
  const me = realtimeUserId();
  // 소켓 접속자만 반환하면 heartbeat 로 상주하는 AI 구성원이 화면에서 빠진다.
  // 서버 명단(소켓+heartbeat, AI 35분)과 소켓 명단을 합쳐 중복 없이 보여 준다.
  const [users, rows] = await Promise.all([
    getPresenceUsers().catch(() => null),
    rpc('get_online_profiles').catch(() => null),
  ]);
  const byId = new Map();
  for (const r of rows ?? []) byId.set(r.profile_id, { ...r, is_me: r.profile_id === me || !!r.is_me });
  for (const u of users ?? []) {
    if (!byId.has(u.user_id)) {
      byId.set(u.user_id, { profile_id: u.user_id, display_name: u.name, department_name: u.department || null, is_me: u.user_id === me });
    }
  }
  return [...byId.values()]
    .sort((a, b) => (b.is_me - a.is_me) || a.display_name.localeCompare(b.display_name, 'ko'));
}

// 관리자 전용.
export const getMemberLoginSummary = () => rpc('get_member_login_summary').then((rows) => rows ?? []);
export const getMemberLoginEvents = (profileId, limit = 50) =>
  rpc('get_member_login_events', { p_profile_id: profileId, p_limit: limit }).then((rows) => rows ?? []);
