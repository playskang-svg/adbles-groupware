import { useState } from 'react';
import { Link } from 'react-router-dom';

import { useAuth } from '../../context/AuthContext.jsx';
import { cardForProfile, cardHeadline, cardImage, cardShareText, cardUrl, cardVcfUrl, shareTargets } from '../../config/businessCards.js';

// 명함관리: 내 명함 그림(앞·뒤) + 디지털 명함 공유 + 메일 서명 안내.
// 대시보드와 내 프로필에 같은 패널을 둔다. 명함이 없는 계정은 아무것도 그리지 않는다.
// 값·그림 주소는 config/businessCards.js 한 곳에 있다.

const LABEL_ICON = { kakao: '💬', native: '📤', facebook: 'f', x: '𝕏', linkedin: 'in', band: 'B', line: 'L', sms: '✉', mail: '@', copy: '🔗' };

export default function BusinessCardPanel({ compact = false }) {
  const auth = useAuth();
  const card = cardForProfile(auth.profile);
  const [side, setSide] = useState('front');
  const [notice, setNotice] = useState('');
  if (!card) return null;

  const url = cardUrl(card);
  const text = cardShareText(card);
  const say = (message) => { setNotice(message); window.clearTimeout(say.timer); say.timer = window.setTimeout(() => setNotice(''), 2600); };
  const copy = async (message = '디지털 명함 링크를 복사했습니다.') => {
    try { await navigator.clipboard.writeText(url); say(message); }
    catch { window.prompt('링크를 복사하세요', url); }
  };
  // 카카오톡은 별도 앱 키 없이 기기 공유창으로 보낸다(휴대폰·맥·윈도 공유창에 카카오톡이 뜬다). 공유창이 없으면 링크 복사.
  const nativeShare = async (kakao = false) => {
    if (navigator.share) {
      try { await navigator.share({ title: text, text, url }); } catch { /* 사용자가 닫음 */ }
      return;
    }
    await copy(kakao ? '링크를 복사했습니다. 카카오톡 대화창에 붙여 넣으세요.' : '디지털 명함 링크를 복사했습니다.');
  };

  return (
    <section className={`gw-panel gw-bizcard${compact ? ' gw-bizcard--compact' : ''}`} aria-labelledby="bizcard-title">
      <div className="gw-panel-heading gw-bizcard-heading">
        <div>
          <h2 id="bizcard-title">내 명함</h2>
          <p>{card.name} · {card.company} {cardHeadline(card)}</p>
        </div>
        <div className="gw-bizcard-sides" role="group" aria-label="명함 면 고르기">
          <button type="button" aria-pressed={side === 'front'} onClick={() => setSide('front')}>앞면</button>
          <button type="button" aria-pressed={side === 'back'} onClick={() => setSide('back')}>뒷면</button>
        </div>
      </div>

      <div className="gw-bizcard-body">
        <button type="button" className="gw-bizcard-image" onClick={() => setSide((s) => (s === 'front' ? 'back' : 'front'))} aria-label="명함 뒤집기">
          <img src={cardImage(card, side)} alt={`${card.name} 명함 ${side === 'front' ? '앞면' : '뒷면'}`} width="1200" height="667" loading="lazy" />
        </button>

        <div className="gw-bizcard-side">
          <div className="gw-bizcard-main-actions">
            <a className="gw-primary-button" href={url} target="_blank" rel="noopener noreferrer">디지털 명함 열기</a>
            <a className="gw-secondary-button" href={cardVcfUrl(card)} download>연락처 파일</a>
            <a className="gw-secondary-button" href={cardImage(card, side)} download={`${card.name}_명함_${side === 'front' ? '앞면' : '뒷면'}.png`}>이미지 저장</a>
          </div>

          <h3>SNS로 공유</h3>
          <div className="gw-bizcard-share">
            <button type="button" className="gw-bizcard-sh gw-bizcard-sh--kakao" onClick={() => nativeShare(true)}><i aria-hidden="true">{LABEL_ICON.kakao}</i>카카오톡</button>
            <button type="button" className="gw-bizcard-sh" onClick={() => nativeShare(false)}><i aria-hidden="true">{LABEL_ICON.native}</i>공유</button>
            {shareTargets(url, text).map((s) => (
              <a key={s.id} className={`gw-bizcard-sh gw-bizcard-sh--${s.id}`} href={s.href} target="_blank" rel="noopener noreferrer"><i aria-hidden="true">{LABEL_ICON[s.id]}</i>{s.label}</a>
            ))}
            <button type="button" className="gw-bizcard-sh" onClick={() => copy()}><i aria-hidden="true">{LABEL_ICON.copy}</i>링크 복사</button>
          </div>

          <p className="gw-bizcard-note">
            메일 서명: 새 메일과 답장 아래에 명함 그림이 자동으로 들어갑니다. 받는 사람이 그림을 누르면 디지털 명함이 열립니다.
            {' '}<Link to="/webmail?settings=1">메일 서명 보기</Link>
          </p>
          <p className="gw-bizcard-url"><span>{url.replace(/^https?:\/\//, '')}</span></p>
          {notice && <p className="gw-bizcard-notice" role="status">{notice}</p>}
        </div>
      </div>
    </section>
  );
}
