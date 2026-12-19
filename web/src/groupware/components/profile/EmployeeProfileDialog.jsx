import { useEffect, useState } from 'react';

import { useAuth } from '../../context/AuthContext.jsx';
import { BUSINESS_CARDS, cardForProfile, cardImage, cardUrl } from '../../config/businessCards.js';
import ProfileAvatar from './ProfileAvatar.jsx';

// 직원 검색에서 고른 사람의 명함카드를 여는 팝업. 명함이 있으면 앞·뒷면과
// 디지털 명함 열기를 먼저 보여 주고, 등록 정보는 아래에 둔다. 전화·메일은 눌러서 바로 걸고 보낼 수 있다.
function Row({ label, children }) {
  if (!children) return null;
  return (
    <div className="gw-emp-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export default function EmployeeProfileDialog({ employee, onClose }) {
  const { user } = useAuth();
  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const [side, setSide] = useState('front');
  const name = employee.display_name || employee.full_name;
  const org = [...new Set([employee.department_name, employee.position_name, employee.job_title_name].filter(Boolean))].join(' · ');
  const tel = (value) => (value ? <a href={`tel:${String(value).replace(/[^0-9+]/g, '')}`}>{value}</a> : null);
  // 명함은 회사 이메일 앞부분(sk·hk)으로 찾고, 검색 결과에 이메일이 없으면 이름으로 찾는다.
  const card = cardForProfile(employee) || Object.values(BUSINESS_CARDS).find((item) => item.name === name) || null;

  return (
    <div className="gw-target-dialog-layer" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="gw-emp-dialog" role="dialog" aria-modal="true" aria-label={`${name} 명함카드`} style={card ? { width: 'min(520px, 100%)' } : undefined}>
        <button type="button" className="gw-target-dialog-close gw-emp-close" onClick={onClose} aria-label="닫기" autoFocus>×</button>
        <header className="gw-emp-head">
          <ProfileAvatar profile={employee} size="large" />
          <h2>{name}</h2>
          {org && <p>{org}</p>}
        </header>
        {card && (
          <div style={{ margin: '0 0 14px' }}>
            <button
              type="button"
              onClick={() => setSide((s) => (s === 'front' ? 'back' : 'front'))}
              aria-label={`${name} 명함 뒤집기`}
              style={{ display: 'block', width: '100%', padding: 0, border: 0, background: 'none', cursor: 'pointer' }}
            >
              <img
                src={cardImage(card, side)}
                alt={`${name} 명함 ${side === 'front' ? '앞면' : '뒷면'}`}
                width="1200"
                height="667"
                style={{ display: 'block', width: '100%', height: 'auto', borderRadius: 10, boxShadow: '0 6px 20px rgba(0,0,0,.18)' }}
              />
            </button>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <a className="gw-primary-button" href={cardUrl(card)} target="_blank" rel="noopener noreferrer" style={{ flex: 1, textAlign: 'center' }}>디지털 명함 열기</a>
              <button type="button" className="gw-secondary-button" onClick={() => setSide((s) => (s === 'front' ? 'back' : 'front'))}>
                {side === 'front' ? '뒷면 보기' : '앞면 보기'}
              </button>
            </div>
          </div>
        )}
        <dl className="gw-emp-list">
          <Row label="휴대전화">{tel(employee.mobile_phone)}</Row>
          <Row label="사무실 전화">{tel(employee.office_phone)}</Row>
          <Row label="내선">{employee.extension_number}</Row>
          <Row label="이메일">{employee.company_email ? <a href={`mailto:${employee.company_email}`}>{employee.company_email}</a> : null}</Row>
          <Row label="근무지">{employee.work_location}</Row>
          <Row label="소개">{employee.introduction}</Row>
        </dl>
        {!employee.mobile_phone && !employee.office_phone && !employee.company_email && !employee.extension_number && (
          <p className="gw-emp-empty">등록된 연락처가 없습니다.</p>
        )}
      </section>
    </div>
  );
}
