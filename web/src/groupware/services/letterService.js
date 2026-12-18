import { requireSupabase } from '../lib/supabase.js';
import { createChannel } from '../lib/realtime.js';

// 사내레터(직원 쪽지). 서버: api/routes/letters.js.
async function rpc(name, params = {}) {
  const { data, error } = await requireSupabase().rpc(name, params);
  if (error) throw error;
  return data;
}

// 다른 화면(상단 배지)이 안 읽은 수를 다시 세도록 알리는 이벤트.
export const LETTER_UNREAD_CHANGED_EVENT = 'gw:letter-unread-changed';
export const announceLetterUnread = () => window.dispatchEvent(new Event(LETTER_UNREAD_CHANGED_EVENT));

export const letterService = {
  list: (box = 'inbox') => rpc('letter_list', { p_box: box }).then((rows) => rows ?? []),
  unreadTotal: () => rpc('letter_unread_total').then((n) => n ?? 0),
  send: (receiverId, title, body) => rpc('letter_send', { p_receiver_id: receiverId, p_title: title, p_body: body }),
  read: (id) => rpc('letter_read', { p_id: id }).finally(announceLetterUnread),
  remove: (id) => rpc('letter_delete', { p_id: id }).finally(announceLetterUnread),
  // 실시간: 새 레터가 오거나 보낸 레터가 읽히면 알린다.
  subscribe(userId, onChange) {
    const channel = createChannel(`letters:${userId}:${Math.random().toString(36).slice(2)}`);
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'letters' }, (payload) => onChange?.(payload));
    return channel.subscribe();
  },
};
