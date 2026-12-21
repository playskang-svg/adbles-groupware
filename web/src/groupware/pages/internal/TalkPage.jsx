import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { useAuth } from '../../context/AuthContext.jsx';
import { announceTalkUnread, chatService } from '../../services/chatService.js';
import PeoplePicker from '../../components/messenger/PeoplePicker.jsx';
import { CHAT_ACCEPT, CHAT_ALLOWED, CHAT_MAX_BYTES, FileBubble, ImageBubble, timeLabel } from '../../components/messenger/ChatBubbles.jsx';

// 커뮤니케이션: 왼쪽은 1:1 대화와 그룹 대화로 나눈 목록, 오른쪽은 고른 대화의 실시간 대화.
// 회의 내역은 삭제하지 않고 모두 남기며, 이전 내역은 '더 보기'로 끝까지 불러온다.
// 회의는 종료 선언 전까지 상주·실시간 대화 유지(meeting_status=in_meeting).
// 주소: /talk(목록), /talk/<방 id>(대화), /talk?with=<직원 id>(그 사람과의 1:1 방을 열거나 만든다).

const dayLabel = (iso) => new Date(iso).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
const listTime = (iso) => {
  if (!iso) return '';
  const date = new Date(iso);
  return date.toDateString() === new Date().toDateString()
    ? timeLabel(iso)
    : date.toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
};
const initial = (name) => [...String(name || '?').trim()][0] || '?';
const sortRooms = (rooms) => [...rooms].sort((a, b) => String(b.last_message_at || b.created_at).localeCompare(String(a.last_message_at || a.created_at)));
const upsert = (rooms, room) => sortRooms([room, ...rooms.filter((r) => r.id !== room.id)]);
const previewOf = (m) => (m.attachment ? `📎 ${m.attachment.name}` : m.content);
const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const quoteOf = (m) => ({ id: m.id, sender_id: m.sender_id, sender_name: m.sender_name || '',
  content: m.attachment ? `📎 ${m.attachment.name}` : [...String(m.content || '')].slice(0, 120).join('') });

function Avatar({ room }) {
  return <span className={`gw-talk-avatar${room.kind === 'group' ? ' is-group' : ''}`} aria-hidden="true">{room.kind === 'group' ? room.members.length : initial(room.title)}</span>;
}

function Dialog({ title, onClose, children }) {
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="gw-talk-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="gw-talk-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <header><h2>{title}</h2><button type="button" onClick={onClose} aria-label="닫기">×</button></header>
        {children}
      </section>
    </div>
  );
}

// 새 대화: 한 명을 고르면 1:1 대화, 두 명 이상이면 그룹 대화. 한 명이라도 대화 이름을 적으면 그룹 대화(나중에 사람 추가 가능).
function NewTalkDialog({ onClose, onCreated }) {
  const [picked, setPicked] = useState([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event) => {
    event.preventDefault();
    if (!picked.length || busy) return;
    setBusy(true); setError('');
    try {
      const room = picked.length === 1 && !name.trim()
        ? await chatService.openDirect(picked[0].id)
        : await chatService.createGroup(name.trim(), picked.map((p) => p.id));
      onCreated(room);
    } catch (problem) { setError(problem?.message || '대화를 만들지 못했습니다.'); setBusy(false); }
  };
  return (
    <Dialog title="새 대화" onClose={onClose}>
      <form className="gw-talk-dialog-body" onSubmit={submit}>
        <PeoplePicker value={picked} onChange={setPicked} label="대화 상대" autoFocus />
        {picked.length >= 1 && (
          <label className="gw-field"><span>{picked.length >= 2 ? '대화 이름 (선택)' : '대화 이름 (적으면 그룹 대화, 비우면 1:1 대화)'}</span>
            <input value={name} maxLength={40} onChange={(event) => setName(event.target.value)} placeholder={picked.length >= 2 ? picked.map((p) => p.display_name).join(', ') : '예: 애드블스 전체, 영업팀'} />
          </label>
        )}
        {error && <p className="gw-talk-error" role="alert">{error}</p>}
        <div className="gw-talk-dialog-actions">
          <button type="button" className="gw-secondary-button" onClick={onClose}>취소</button>
          <button type="submit" className="gw-primary-button" disabled={!picked.length || busy}>
            {busy ? '여는 중…' : (picked.length >= 2 || name.trim()) ? `${picked.length + 1}명 그룹 대화 시작` : '1:1 대화 시작'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function AddMembersDialog({ room, onClose, onDone }) {
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true); setError('');
    try { onDone(await chatService.addMembers(room.id, picked.map((p) => p.id))); }
    catch (problem) { setError(problem?.message || '추가하지 못했습니다.'); setBusy(false); }
  };
  return (
    <Dialog title="참여자 추가" onClose={onClose}>
      <form className="gw-talk-dialog-body" onSubmit={submit}>
        <PeoplePicker value={picked} onChange={setPicked} exclude={room.members.map((m) => m.user_id)} label="추가할 사람" autoFocus />
        {error && <p className="gw-talk-error" role="alert">{error}</p>}
        <div className="gw-talk-dialog-actions">
          <button type="button" className="gw-secondary-button" onClick={onClose}>취소</button>
          <button type="submit" className="gw-primary-button" disabled={!picked.length || busy}>{busy ? '추가 중…' : '추가'}</button>
        </div>
      </form>
    </Dialog>
  );
}

function Conversation({ room, me, onBack, onRoomChange, onLeft, incoming, readEvent, reactionEvent }) {
  const [messages, setMessages] = useState([]);
  const [reads, setReads] = useState({}); // 상대 user_id → 읽은 시각
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [replyTarget, setReplyTarget] = useState(null); // 답장할 원글
  const [menu, setMenu] = useState(null); // { message, x, y } 글상자 메뉴
  const [highlightId, setHighlightId] = useState('');
  const msgRefs = useRef(new Map());
  const pressRef = useRef(null);
  const endRef = useRef(null);
  const fileRef = useRef(null);
  const inputRef = useRef(null);
  const toBottom = () => window.requestAnimationFrame(() => endRef.current?.scrollIntoView({ block: 'end' }));

  useEffect(() => {
    let alive = true;
    setMessages([]); setReads({}); setError(''); setLoading(true); setReplyTarget(null); setMenu(null);
    chatService.history(room.id)
      .then(({ messages: rows, reads: list }) => { if (!alive) return; setMessages(rows); setHasOlder(rows.length >= 100); setReads(Object.fromEntries(list.map((r) => [r.user_id, r.last_read_at]))); toBottom(); chatService.markRead(room.id).catch(() => {}); })
      .catch(() => alive && setError('대화 내역을 불러오지 못했습니다.'))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [room.id]);

  // 이 방에 새 메시지가 오면(상위에서 넘겨줌) 이어 붙이고 바로 읽음 처리한다.
  useEffect(() => {
    if (!incoming || incoming.room_id !== room.id) return;
    setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
    chatService.markRead(room.id).catch(() => {});
    toBottom();
  }, [incoming, room.id]);

  // 상대가 방을 읽으면 그 시각을 반영한다(내 글 옆 "1"이 사라진다).
  useEffect(() => {
    if (!readEvent || readEvent.room_id !== room.id) return;
    setReads((prev) => ({ ...prev, [readEvent.user_id]: readEvent.last_read_at }));
  }, [readEvent, room.id]);

  // 다른 사람이 이모지 반응을 바꾸면 그 글의 반응만 갈아 끼운다.
  useEffect(() => {
    if (!reactionEvent || reactionEvent.room_id !== room.id) return;
    setMessages((prev) => prev.map((m) => (m.id === reactionEvent.message_id ? { ...m, reactions: reactionEvent.reactions || [] } : m)));
  }, [reactionEvent, room.id]);

  // 내 글을 아직 안 읽은 사람 수. 상대가 읽은 시각이 글을 보낸 시각보다 이르면 안 읽은 것이다.
  const unreadBy = (m) => (m.pending ? 0 : Object.values(reads).filter((at) => String(at) < String(m.created_at)).length);

  const pushSaved = (saved, tempId) => {
    setMessages((prev) => (tempId ? prev.map((m) => (m.id === tempId ? saved : m)) : [...prev, saved]));
    onRoomChange({ ...room, last_message_at: saved.created_at, last_message_preview: previewOf(saved), unread: 0 });
  };

  const sendText = async (event) => {
    event.preventDefault();
    const value = text.trim();
    if (!value || busy) return;
    setText(''); setError('');
    const target = replyTarget; setReplyTarget(null);
    const temp = { id: `temp-${Date.now()}`, room_id: room.id, sender_id: me, content: value, created_at: new Date().toISOString(), attachment: null, pending: true,
      reply_to_id: target?.id || null, reply_to: target ? quoteOf(target) : null, reactions: [] };
    setMessages((prev) => [...prev, temp]);
    toBottom();
    try { pushSaved(await chatService.send(room.id, value, target?.id || ''), temp.id); }
    catch (problem) {
      setMessages((prev) => prev.filter((m) => m.id !== temp.id));
      setText(value);
      setError(problem?.message || '메시지를 보내지 못했습니다.');
    }
    inputRef.current?.focus();
  };

  const sendFile = async (file) => {
    if (!file || busy) return;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!CHAT_ALLOWED.has(ext)) return setError('이 종류의 파일은 보낼 수 없습니다. (이미지, PDF, 오피스·한글 문서, 텍스트, 압축 파일)');
    if (file.size > CHAT_MAX_BYTES) return setError('파일은 20MB까지 보낼 수 있습니다.');
    if (file.size < 1) return setError('빈 파일은 보낼 수 없습니다.');
    setError(''); setBusy(`${file.name} 보내는 중…`);
    const target = replyTarget; setReplyTarget(null);
    try { pushSaved(await chatService.sendFile(room.id, file, target?.id || '')); toBottom(); }
    catch (problem) { setError(problem?.message || '파일을 보내지 못했습니다.'); }
    finally { setBusy(''); }
  };

  // 클립보드에 사진이 있으면(캡처 붙여넣기) 파일로 보낸다.
  const onPaste = (event) => {
    const file = [...(event.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) { event.preventDefault(); sendFile(new File([file], file.name && file.name !== 'image.png' ? file.name : `캡처-${Date.now()}.png`, { type: file.type })); }
  };

  const rename = async () => {
    const name = window.prompt('대화 이름 (비우면 참여자 이름으로 보입니다)', room.name || '');
    if (name === null) return;
    try { onRoomChange(await chatService.renameRoom(room.id, name)); } catch (problem) { setError(problem?.message || '이름을 바꾸지 못했습니다.'); }
  };
  const leave = async () => {
    if (!window.confirm(`'${room.title}' 대화에서 나갈까요? 대화 내역은 그대로 남습니다.`)) return;
    try { await chatService.leaveRoom(room.id); onLeft(room.id); } catch (problem) { setError(problem?.message || '나가지 못했습니다.'); }
  };

  const setMeeting = async (status) => {
    try { onRoomChange(await chatService.setMeetingStatus(room.id, status)); }
    catch (problem) { setError(problem?.message || '회의 상태를 바꾸지 못했습니다.'); }
  };


  // 글상자 메뉴: 클릭·길게 누르기·우클릭으로 연다. 답장하기와 기본 이모지 반응.
  const openMenu = (event, m) => {
    if (m.pending) return;
    const x = Math.min(event.clientX || 16, window.innerWidth - 248);
    const y = Math.min(event.clientY || 16, window.innerHeight - 132);
    setMenu({ message: m, x: Math.max(8, x), y: Math.max(8, y) });
  };
  const bubbleHandlers = (m) => ({
    onClick: (event) => { if (event.target.closest('button, a')) return; openMenu(event, m); },
    onContextMenu: (event) => { event.preventDefault(); openMenu(event, m); },
    onTouchStart: (event) => {
      const touch = event.touches[0];
      pressRef.current = window.setTimeout(() => openMenu({ clientX: touch.clientX, clientY: touch.clientY }, m), 500);
    },
    onTouchEnd: () => window.clearTimeout(pressRef.current),
    onTouchMove: () => window.clearTimeout(pressRef.current),
  });
  useEffect(() => {
    if (!menu) return undefined;
    const close = (event) => { if (event.key === 'Escape') setMenu(null); };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [menu]);

  const toggleReaction = async (m, emoji) => {
    setMenu(null);
    try {
      const { reactions } = await chatService.toggleReaction(room.id, m.id, emoji);
      setMessages((prev) => prev.map((row) => (row.id === m.id ? { ...row, reactions } : row)));
    } catch (problem) { setError(problem?.message || '반응을 남기지 못했습니다.'); }
  };

  // 인용을 누르면 원글로 이동해 잠깐 표시한다. 아직 안 불러온 옛 글이면 이전 내역을 이어 불러온다.
  const jumpTo = async (id) => {
    let node = msgRefs.current.get(id);
    for (let i = 0; !node && hasOlder && i < 10; i += 1) {
      await loadOlder(); // eslint-disable-line no-await-in-loop
      await new Promise((resolve) => { window.setTimeout(resolve, 60); }); // eslint-disable-line no-await-in-loop
      node = msgRefs.current.get(id);
    }
    if (!node) { setError('원글을 찾지 못했습니다. 이전 내역을 더 불러온 뒤 다시 눌러 주세요.'); return; }
    node.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setHighlightId(id);
    window.setTimeout(() => setHighlightId(''), 1600);
  };

  // 회의 내역 전체 보기: 가장 오래된 글보다 앞선 내역을 이어 붙인다.
  const loadOlder = async () => {
    const first = messages.find((m) => !m.pending);
    if (!first || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const { messages: rows } = await chatService.history(room.id, 100, first.id);
      setMessages((prev) => [...rows.filter((r) => !prev.some((m) => m.id === r.id)), ...prev]);
      setHasOlder(rows.length >= 100);
    } catch { setError('이전 회의 내역을 불러오지 못했습니다.'); }
    finally { setLoadingOlder(false); }
  };

  const others = room.members.filter((m) => m.user_id !== me);
  const subtitle = room.kind === 'direct' ? (others[0]?.department_name || '') : `${room.members.length}명 · ${room.members.map((m) => m.display_name).join(', ')}`;

  return (
    <section className="gw-talk-conv" aria-label={`${room.title} 대화`}>
      <header className="gw-talk-conv-head">
        <button type="button" className="gw-talk-back" onClick={onBack} aria-label="커뮤니케이션 목록으로">‹</button>
        <Avatar room={room} />
        <div className="gw-talk-conv-title">
          <strong>{room.title}</strong>
          {subtitle && <small title={subtitle}>{subtitle}</small>}
        </div>
        <div className="gw-talk-conv-actions">
          <span className="gw-talk-meeting-status" role="status">
            {room.kind === 'group' ? '그룹 대화' : '1:1 대화'} · {room.meeting_status === 'in_meeting' ? '회의 중 (종료 선언 전까지 상주)' : room.meeting_status === 'ended' ? '회의 종료' : '회의 대기'}
          </span>
          {room.meeting_status === 'in_meeting'
            ? <button type="button" className="is-primary" onClick={() => setMeeting('ended')}>회의 종료 선언</button>
            : <button type="button" className="is-primary" onClick={() => setMeeting('in_meeting')}>회의 시작</button>}
          {room.kind === 'group' && <button type="button" onClick={() => setAdding(true)}>사람 추가</button>}
          {room.kind === 'group' && <button type="button" onClick={rename}>이름 변경</button>}
          {room.kind === 'group' && <button type="button" className="is-quiet" onClick={leave}>나가기</button>}
        </div>
      </header>

      <div className="gw-talk-log" role="log" aria-live="polite">
        {loading && <p className="gw-talk-empty">회의 내역을 불러오는 중…</p>}
        {!loading && hasOlder && (
          <p className="gw-talk-older"><button type="button" onClick={loadOlder} disabled={loadingOlder}>{loadingOlder ? '불러오는 중…' : '이전 회의 내역 더 보기'}</button></p>
        )}
        {!loading && messages.length === 0 && !error && <p className="gw-talk-empty">첫 메시지를 보내 보세요.</p>}
        {messages.map((m, index) => {
          const prev = messages[index - 1];
          const mine = m.sender_id === me;
          const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
          const showName = room.kind === 'group' && !mine && (newDay || prev.sender_id !== m.sender_id);
          return (
            <div key={m.id}>
              {newDay && <p className="gw-talk-day"><span>{dayLabel(m.created_at)}</span></p>}
              <div className={`gw-chat-row${mine ? ' is-mine' : ''}${m.pending ? ' is-pending' : ''}${highlightId === m.id ? ' is-highlight' : ''}`}
                ref={(node) => { if (node) msgRefs.current.set(m.id, node); else msgRefs.current.delete(m.id); }}>
                {showName && <span className="gw-talk-sender">{m.sender_name || '직원'}</span>}
                <div className="gw-chat-bubble" {...bubbleHandlers(m)} title="눌러서 답장·반응">
                  {m.reply_to && (
                    <button type="button" className="gw-chat-quote" onClick={() => jumpTo(m.reply_to.id)} title="원글로 이동">
                      <strong>{m.reply_to.sender_name || '직원'}에게 답장</strong>
                      <span>{m.reply_to.content}</span>
                    </button>
                  )}
                  {m.attachment ? (m.attachment.is_image ? <ImageBubble message={m} /> : <FileBubble message={m} />) : m.content}
                </div>
                {m.reactions?.length > 0 && (
                  <span className="gw-chat-reactions">
                    {m.reactions.map((r) => (
                      <button key={r.emoji} type="button" className={r.mine ? 'is-mine' : ''} onClick={() => toggleReaction(m, r.emoji)}
                        aria-label={`${r.emoji} 반응 ${r.count}개${r.mine ? ', 내 반응 취소' : ''}`}>{r.emoji} {r.count}</button>
                    ))}
                  </span>
                )}
                <span className="gw-chat-foot">
                  {mine && unreadBy(m) > 0 && <b className="gw-chat-unread" aria-label={`안 읽은 사람 ${unreadBy(m)}명`}>{unreadBy(m)}</b>}
                  <time dateTime={m.created_at}>{timeLabel(m.created_at)}</time>
                </span>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {(error || busy) && <p className={error ? 'gw-chat-error' : 'gw-chat-busy'} role={error ? 'alert' : 'status'}>{error || busy}</p>}

      {replyTarget && (
        <div className="gw-talk-reply-bar">
          <span><strong>{replyTarget.sender_name || '직원'}에게 답장</strong> {previewOf(replyTarget)}</span>
          <button type="button" onClick={() => setReplyTarget(null)} aria-label="답장 취소">×</button>
        </div>
      )}

      {menu && (
        <>
          <div className="gw-talk-menu-backdrop" onMouseDown={() => setMenu(null)} />
          <div className="gw-talk-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
            <div className="gw-talk-menu-emojis">
              {REACTION_EMOJIS.map((emoji) => (
                <button key={emoji} type="button" onClick={() => toggleReaction(menu.message, emoji)} aria-label={`${emoji} 반응`}>{emoji}</button>
              ))}
            </div>
            <button type="button" className="gw-talk-menu-reply" onClick={() => { setReplyTarget(menu.message); setMenu(null); inputRef.current?.focus(); }}>답장하기</button>
          </div>
        </>
      )}

      <form className="gw-chat-form gw-talk-form" onSubmit={sendText}>
        <input ref={fileRef} type="file" accept={CHAT_ACCEPT} hidden onChange={(event) => { sendFile(event.target.files?.[0]); event.target.value = ''; }} />
        <button type="button" className="gw-chat-attach" onClick={() => fileRef.current?.click()} disabled={Boolean(busy)} aria-label="사진·파일 첨부" title="사진·파일 첨부">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
        </button>
        <input ref={inputRef} type="text" value={text} onChange={(event) => setText(event.target.value)} onPaste={onPaste} maxLength={2000} placeholder="메시지를 입력하세요" aria-label="메시지" autoComplete="off" />
        <button type="submit" className="gw-chat-send" disabled={!text.trim() || Boolean(busy)} aria-label="보내기">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z" /></svg>
        </button>
      </form>
      <p className="gw-talk-note">회의 내역은 삭제하지 않고 모두 남깁니다. 첨부파일은 20MB까지 보낼 수 있습니다.</p>

      {adding && <AddMembersDialog room={room} onClose={() => setAdding(false)} onDone={(next) => { setAdding(false); onRoomChange(next); }} />}
    </section>
  );
}

export default function TalkPage() {
  const { user } = useAuth();
  const me = user?.id;
  const { roomId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [rooms, setRooms] = useState([]);
  const [extra, setExtra] = useState(null); // 목록에 아직 없는 방(글 없는 새 1:1 방)
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [incoming, setIncoming] = useState(null);
  const [readEvent, setReadEvent] = useState(null);
  const [reactionEvent, setReactionEvent] = useState(null);
  const activeRef = useRef(roomId);
  activeRef.current = roomId;

  const load = useCallback(() => chatService.listRooms()
    .then((rows) => { setRooms(sortRooms(rows)); setError(''); })
    .catch(() => setError('커뮤니케이션 목록을 불러오지 못했습니다.'))
    .finally(() => setLoading(false)), []);
  useEffect(() => { load(); }, [load]);

  // /talk?with=<직원 id>: 그 사람과의 1:1 방으로 바로 간다.
  const withId = params.get('with');
  useEffect(() => {
    if (!withId) return;
    chatService.openDirect(withId)
      .then((room) => { setExtra(room); navigate(`/talk/${room.id}`, { replace: true }); })
      .catch((problem) => { setError(problem?.message || '대화를 열지 못했습니다.'); navigate('/talk', { replace: true }); });
  }, [withId, navigate]);

  useEffect(() => {
    if (!me) return undefined;
    const channel = chatService.subscribe(me, {
      onMessage: (msg) => {
        if (msg.room_id === activeRef.current) setIncoming(msg);
        setRooms((prev) => {
          const room = prev.find((r) => r.id === msg.room_id);
          if (!room) { load(); return prev; }
          return upsert(prev, { ...room, last_message_at: msg.created_at, last_message_preview: previewOf(msg),
            unread: msg.room_id === activeRef.current ? 0 : (room.unread || 0) + 1 });
        });
      },
      onRead: (ev) => setReadEvent({ ...ev }),
      onReaction: (ev) => setReactionEvent({ ...ev }),
      onRoom: (room) => setRooms((prev) => upsert(prev, { ...room, unread: prev.find((r) => r.id === room.id)?.unread ?? room.unread ?? 0 })),
    });
    return () => { channel?.unsubscribe?.(); };
  }, [me, load]);

  const active = rooms.find((r) => r.id === roomId) || (extra?.id === roomId ? extra : null);

  // 목록에 없는 방 주소(30일이 지나 정리됐거나 나간 방).
  const notFound = Boolean(roomId && !loading && !active && extra?.id !== roomId);

  // 방을 열면 그 방의 안 읽은 수를 목록에서 지운다.
  useEffect(() => {
    if (!roomId) return;
    setRooms((prev) => prev.map((r) => (r.id === roomId && r.unread ? { ...r, unread: 0 } : r)));
    announceTalkUnread();
  }, [roomId]);

  const changeRoom = (room) => {
    setRooms((prev) => upsert(prev, room));
    if (extra?.id === room.id) setExtra(null);
  };

  const list = extra && !rooms.some((r) => r.id === extra.id) ? [extra, ...rooms] : rooms;

  return (
    <div className={`gw-talk${roomId ? ' has-room' : ''}`}>
      <aside className="gw-talk-side" aria-label="커뮤니케이션 목록">
        <header className="gw-talk-side-head">
          <h1>커뮤니케이션</h1>
          <button type="button" className="gw-primary-button" onClick={() => setCreating(true)}>새 대화</button>
        </header>
        {error && !roomId && <p className="gw-talk-error" role="alert">{error}</p>}
        {loading && <p className="gw-talk-empty">불러오는 중…</p>}
        {!loading && list.length === 0 && (
          <div className="gw-talk-empty">
            <p>아직 대화가 없습니다.</p>
            <p>‘새 대화’로 직원을 골라 1:1 대화 또는 그룹 대화를 시작하세요.</p>
          </div>
        )}
        {(() => {
          const groups = list.filter((r) => r.kind === 'group');
          const directs = list.filter((r) => r.kind !== 'group');
          const roomItem = (room) => (
            <li key={room.id}>
              <button type="button" className={`gw-talk-room${room.id === roomId ? ' is-active' : ''}${room.unread ? ' is-unread' : ''}`}
                onClick={() => navigate(`/talk/${room.id}`)} aria-current={room.id === roomId ? 'true' : undefined}>
                <Avatar room={room} />
                <span className="gw-talk-room-main">
                  <strong><span className={`gw-talk-kind${room.kind === 'group' ? ' is-group' : ''}`}>{room.kind === 'group' ? '그룹' : '1:1'}</span>{room.title}{room.kind === 'group' ? ` (${room.members.length}명)` : ''}{room.meeting_status === 'in_meeting' ? ' · 회의 중' : room.meeting_status === 'ended' ? ' · 회의 종료' : ''}</strong>
                  <small>{room.last_message_preview || (room.kind === 'group' ? `${room.members.length}명이 참여 중` : '1:1 대화')}</small>
                </span>
                <span className="gw-talk-room-meta">
                  <time>{listTime(room.last_message_at || room.created_at)}</time>
                  {room.unread > 0 && <span className="gw-talk-badge" aria-label={`안 읽은 메시지 ${room.unread}개`}>{room.unread > 99 ? '99+' : room.unread}</span>}
                </span>
              </button>
            </li>
          );
          const section = (label, rooms) => rooms.length > 0 && (
            <section key={label} className="gw-talk-section" aria-label={label}>
              <h2 className="gw-talk-section-head">{label} <span>{rooms.length}</span></h2>
              <ul className="gw-talk-rooms">{rooms.map(roomItem)}</ul>
            </section>
          );
          return <div className="gw-talk-sections">{section('그룹 대화', groups)}{section('1:1 대화', directs)}</div>;
        })()}
      </aside>

      <div className="gw-talk-main">
        {active ? (
          <Conversation
            key={active.id}
            room={active}
            me={me}
            incoming={incoming}
            readEvent={readEvent}
            reactionEvent={reactionEvent}
            onBack={() => navigate('/talk')}
            onRoomChange={changeRoom}
            onLeft={(id) => { setRooms((prev) => prev.filter((r) => r.id !== id)); navigate('/talk'); }}
          />
        ) : (
          <div className="gw-talk-placeholder">
            {notFound ? <p role="alert">대화를 찾을 수 없습니다. 대화에서 나갔을 수 있습니다. 대화 내역은 그대로 남아 있습니다.</p> : (
              <>
                <span aria-hidden="true">💬</span>
                <p>왼쪽에서 대화를 고르거나 새 대화를 시작하세요.</p>
              </>
            )}
          </div>
        )}
      </div>

      {creating && <NewTalkDialog onClose={() => setCreating(false)} onCreated={(room) => { setCreating(false); changeRoom(room); if (!room.last_message_at) setExtra(room); navigate(`/talk/${room.id}`); }} />}
    </div>
  );
}
