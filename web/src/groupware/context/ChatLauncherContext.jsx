import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useAuth } from './AuthContext.jsx';
import { TALK_UNREAD_CHANGED_EVENT, chatService } from '../services/chatService.js';
import { WEBMAIL_UNREAD_EVENT, getWebmailUnread, webmailService } from '../services/webmailService.js';
import { LETTER_UNREAD_CHANGED_EVENT, letterService } from '../services/letterService.js';

// E-mail 받은메일함(내 개인메일) 안 읽은 수. 상단 버튼이 화면이 보이는 동안 1분마다 확인한다(usePollWebmail).
export function useWebmailUnread() {
  const [count, setCount] = useState(getWebmailUnread());
  useEffect(() => {
    const on = (e) => setCount(typeof e.detail === 'number' ? e.detail : getWebmailUnread());
    window.addEventListener(WEBMAIL_UNREAD_EVENT, on);
    return () => window.removeEventListener(WEBMAIL_UNREAD_EVENT, on);
  }, []);
  return count;
}

// 새 메일 확인: 화면이 보일 때 1분마다. AppShell 에서 한 번만 부른다.
export function usePollWebmail() {
  const { status } = useAuth();
  useEffect(() => {
    if (status !== 'approved') return undefined;
    const tick = () => { if (document.visibilityState === 'visible') webmailService.check().catch(() => {}); };
    tick();
    const timer = window.setInterval(tick, 60000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [status]);
}

// 어느 화면에서든 그 직원과의 그룹톡 1:1 대화로 간다(직원 정보 팝업·조직도).
// openChat({ id | profile_id | user_id })
export function useChatLauncher() {
  const navigate = useNavigate();
  return useCallback((person) => {
    const id = person?.profile_id ?? person?.user_id ?? person?.id;
    if (id) navigate(`/talk?with=${encodeURIComponent(id)}`);
  }, [navigate]);
}

// 상단(AppShell)이 센 그룹톡 안 읽은 수를 다른 화면(대시보드 바로가기)이 같이 쓴다.
// 화면마다 따로 세면 서버 요청과 실시간 구독이 두 벌이 된다.
const TALK_UNREAD_COUNT_EVENT = 'gw:talk-unread-count';
let lastTalkUnread = 0;
export function useTalkUnreadShared() {
  const [count, setCount] = useState(lastTalkUnread);
  useEffect(() => {
    const on = (e) => setCount(typeof e.detail === 'number' ? e.detail : lastTalkUnread);
    window.addEventListener(TALK_UNREAD_COUNT_EVENT, on);
    return () => window.removeEventListener(TALK_UNREAD_COUNT_EVENT, on);
  }, []);
  return count;
}

// 그룹톡 안 읽은 메시지 수. 새 메시지가 오거나 방을 읽으면 다시 센다. AppShell 에서 한 번만 부른다.
export function useTalkUnread() {
  const { user, status } = useAuth();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (status !== 'approved' || !user?.id) return undefined;
    let alive = true;
    const refresh = () => chatService.unreadTotal().then((n) => {
      if (!alive) return;
      setCount(n);
      lastTalkUnread = n;
      window.dispatchEvent(new CustomEvent(TALK_UNREAD_COUNT_EVENT, { detail: n }));
    }).catch(() => {});
    refresh();
    const channel = chatService.subscribe(user.id, { onMessage: refresh });
    window.addEventListener(TALK_UNREAD_CHANGED_EVENT, refresh);
    // 소켓이 끊겨 있던 동안 온 메시지도 세도록 2분마다 한 번 더 센다.
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 120000);
    return () => { alive = false; channel?.unsubscribe?.(); window.removeEventListener(TALK_UNREAD_CHANGED_EVENT, refresh); window.clearInterval(timer); };
  }, [status, user?.id]);
  return count;
}

// 사내레터 안 읽은 수. 새 레터가 오거나 읽으면 다시 세고, 소켓이 끊긴 동안 온 것도 세도록 2분마다 한 번 더 센다.
export function useLetterUnread() {
  const { user, status } = useAuth();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (status !== 'approved' || !user?.id) return undefined;
    let alive = true;
    const refresh = () => letterService.unreadTotal().then((n) => { if (alive) setCount(n); }).catch(() => {});
    refresh();
    const channel = letterService.subscribe(user.id, refresh);
    window.addEventListener(LETTER_UNREAD_CHANGED_EVENT, refresh);
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 120000);
    return () => { alive = false; channel?.unsubscribe?.(); window.removeEventListener(LETTER_UNREAD_CHANGED_EVENT, refresh); window.clearInterval(timer); };
  }, [status, user?.id]);
  return count;
}
