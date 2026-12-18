import { useEffect, useState } from 'react';

import { chatService } from '../../services/chatService.js';

// 그룹톡 말풍선 속 첨부: 사진(미리보기), 파일(눌러서 받기).
// 서버는 대화와 첨부를 30일 뒤 지운다(애드블스판은 드라이브 보관 없음).
export const CHAT_MAX_BYTES = 20 * 1024 * 1024;
export const CHAT_ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.hwp,.hwpx,.zip';
export const CHAT_ALLOWED = new Set(CHAT_ACCEPT.replace(/\./g, '').split(','));

export const sizeLabel = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`);
export const timeLabel = (iso) => new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });

// 보관이 끝난 첨부(재경판 호환용. 애드블스판 서버는 archived 를 보내지 않는다).
export function ArchivedBubble({ attachment }) {
  return (
    <span className="gw-chat-archived">
      <strong>{attachment.name}</strong>
      <small>보관 기간이 지난 파일입니다.</small>
      {attachment.drive_url && <a href={attachment.drive_url} target="_blank" rel="noopener noreferrer">드라이브에서 열기 ↗</a>}
    </span>
  );
}

export function ImageBubble({ message }) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (message.attachment.archived) return undefined;
    let alive = true;
    chatService.fileUrl(message.id).then((url) => { if (alive) setSrc(url); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [message.id, message.attachment.archived]);
  if (message.attachment.archived) return <ArchivedBubble attachment={message.attachment} />;
  if (failed) return <span className="gw-chat-expired">사진을 불러올 수 없습니다. 보관 기간(30일)이 지났을 수 있습니다.</span>;
  if (!src) return <span className="gw-chat-image-wait" aria-label="사진 불러오는 중" />;
  return (
    <a href={src} target="_blank" rel="noopener noreferrer" className="gw-chat-image" aria-label={`${message.attachment.name} 크게 보기`}>
      <img src={src} alt={message.attachment.name} />
    </a>
  );
}

export function FileBubble({ message }) {
  const [error, setError] = useState('');
  const save = async () => {
    setError('');
    try { await chatService.saveFile(message); } catch (problem) { setError(problem?.code === 'file_expired' ? '보관 기간(30일)이 지나 파일이 없습니다.' : '파일을 받을 수 없습니다.'); }
  };
  if (message.attachment.archived) return <ArchivedBubble attachment={message.attachment} />;
  return (
    <>
      <button type="button" className="gw-chat-file" onClick={save}>
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>
        <span><strong>{message.attachment.name}</strong><small>{sizeLabel(message.attachment.size)} · 눌러서 받기</small></span>
      </button>
      {error && <span className="gw-chat-expired">{error}</span>}
    </>
  );
}

