import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import PeoplePicker from '../../components/messenger/PeoplePicker.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { letterService } from '../../services/letterService.js';

// 사내레터(직원 쪽지): 받은 레터·보낸 레터 목록, 열어 읽으면 읽음 표시, 새 레터 쓰기.
// 접속자 목록에서 사람을 골라 오면 ?to=<id>&name=<이름> 으로 받는 사람이 채워진 채 열린다.
const when = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return sameDay ? hhmm : `${d.getMonth() + 1}/${d.getDate()} ${hhmm}`;
};

export default function LetterPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [box, setBox] = useState('inbox');
  const [letters, setLetters] = useState(null);
  const [opened, setOpened] = useState(null);
  const [writing, setWriting] = useState(false);
  const [receiver, setReceiver] = useState([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback((which = box) => {
    letterService.list(which)
      .then((rows) => { setLetters(rows); setError(''); })
      .catch(() => setError('사내레터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'));
  }, [box]);

  useEffect(() => { setLetters(null); setOpened(null); load(box); }, [box]); // eslint-disable-line react-hooks/exhaustive-deps

  // 새 레터가 오면 목록을 다시 불러온다.
  useEffect(() => {
    if (!user?.id) return undefined;
    const channel = letterService.subscribe(user.id, () => load());
    return () => { channel?.unsubscribe?.(); };
  }, [user?.id, load]);

  // 접속자 목록 등에서 받는 사람을 골라 들어온 경우.
  useEffect(() => {
    const to = params.get('to');
    if (!to) return;
    setReceiver([{ id: to, display_name: params.get('name') || '받는 사람' }]);
    setWriting(true);
    setParams({}, { replace: true });
  }, [params, setParams]);

  const open = async (letter) => {
    setOpened(letter);
    if (box === 'inbox' && !letter.read_at) {
      try {
        const read = await letterService.read(letter.id);
        setOpened(read);
        setLetters((rows) => (rows || []).map((l) => (l.id === read.id ? read : l)));
      } catch { /* 읽음 표시 실패해도 내용은 보인다 */ }
    }
  };

  const remove = async (letter) => {
    if (!window.confirm('이 레터를 지울까요? 내 목록에서만 사라집니다.')) return;
    try {
      await letterService.remove(letter.id);
      setOpened(null);
      setLetters((rows) => (rows || []).filter((l) => l.id !== letter.id));
    } catch { setError('지우지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
  };

  const send = async (event) => {
    event.preventDefault();
    if (!receiver.length) { setError('받는 사람을 고르세요.'); return; }
    if (!body.trim()) { setError('내용을 적으세요.'); return; }
    setSending(true); setError('');
    try {
      await letterService.send(receiver[0].id, title.trim(), body.trim());
      setWriting(false); setReceiver([]); setTitle(''); setBody('');
      setNotice(`${receiver[0].display_name}님에게 사내레터를 보냈습니다.`);
      setBox('sent');
    } catch (problem) {
      setError(problem?.message || '보내지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally { setSending(false); }
  };

  const reply = (letter) => {
    setReceiver([{ id: letter.sender_id, display_name: letter.sender_name }]);
    setTitle(letter.title ? `Re: ${letter.title}`.slice(0, 80) : '');
    setBody('');
    setWriting(true);
    setOpened(null);
  };

  return (
    <div className="gw-page gw-letter-page">
      <header className="gw-page-header">
        <div>
          <h1>사내레터</h1>
          <p>직원끼리 주고받는 쪽지입니다.</p>
        </div>
        <button type="button" className="gw-primary-button" onClick={() => { setWriting(true); setOpened(null); setNotice(''); }}>
          레터 쓰기
        </button>
      </header>

      {notice && <div className="gw-notice" role="status">{notice}</div>}
      {error && <div className="gw-notice gw-notice--warning" role="alert">{error}</div>}

      <div className="gw-letter-tabs" role="tablist" aria-label="사내레터 목록">
        <button type="button" role="tab" aria-selected={box === 'inbox'} className={box === 'inbox' ? 'is-on' : ''} onClick={() => setBox('inbox')}>받은 레터</button>
        <button type="button" role="tab" aria-selected={box === 'sent'} className={box === 'sent' ? 'is-on' : ''} onClick={() => setBox('sent')}>보낸 레터</button>
      </div>

      {writing && (
        <form className="gw-letter-write" onSubmit={send}>
          <PeoplePicker value={receiver} onChange={(rows) => setReceiver(rows.slice(-1))} label="받는 사람" autoFocus />
          <input
            type="text" value={title} maxLength={80} placeholder="제목 (없어도 됩니다)"
            aria-label="제목" onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            value={body} rows={7} maxLength={4000} placeholder="내용을 적으세요"
            aria-label="내용" onChange={(e) => setBody(e.target.value)}
          />
          <div className="gw-letter-actions">
            <button type="submit" className="gw-primary-button" disabled={sending}>{sending ? '보내는 중…' : '보내기'}</button>
            <button type="button" className="gw-secondary-button" onClick={() => setWriting(false)}>취소</button>
          </div>
        </form>
      )}

      {opened ? (
        <article className="gw-letter-open">
          <header>
            <h2>{opened.title || '(제목 없음)'}</h2>
            <p>
              {box === 'inbox' ? `${opened.sender_name}님이 보냄` : `${opened.receiver_name}님에게 보냄`}
              {' · '}{when(opened.created_at)}
              {box === 'sent' && (opened.read_at ? ` · 읽음 ${when(opened.read_at)}` : ' · 아직 안 읽음')}
            </p>
          </header>
          <div className="gw-letter-body">{opened.body}</div>
          <div className="gw-letter-actions">
            {box === 'inbox' && <button type="button" className="gw-primary-button" onClick={() => reply(opened)}>답장</button>}
            <button type="button" className="gw-secondary-button" onClick={() => setOpened(null)}>목록으로</button>
            <button type="button" className="gw-secondary-button" onClick={() => remove(opened)}>지우기</button>
          </div>
        </article>
      ) : (
        <ul className="gw-letter-list">
          {letters === null && <li className="gw-letter-empty">불러오는 중…</li>}
          {letters?.length === 0 && (
            <li className="gw-letter-empty">{box === 'inbox' ? '받은 사내레터가 없습니다.' : '보낸 사내레터가 없습니다.'}</li>
          )}
          {(letters || []).map((letter) => (
            <li key={letter.id}>
              <button type="button" className={box === 'inbox' && !letter.read_at ? 'is-unread' : ''} onClick={() => open(letter)}>
                <span className="gw-letter-who">{box === 'inbox' ? letter.sender_name : letter.receiver_name}</span>
                <span className="gw-letter-title">{letter.title || letter.body.slice(0, 60)}</span>
                {box === 'sent' && <small>{letter.read_at ? '읽음' : '안 읽음'}</small>}
                <time>{when(letter.created_at)}</time>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
