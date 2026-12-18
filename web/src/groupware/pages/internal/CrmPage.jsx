import { CRM_URL } from '../../config/quickLinks.js';

// 영업 CRM(노션)을 그룹웨어 안에서 연다. 노션 페이지가 '웹에 공유(보기 전용)'로 설정돼 있어야
// 별도 노션 로그인 없이 보인다. 안 보이면 오른쪽 위 버튼으로 새 창에서 연다.
export default function CrmPage() {
  return (
    <div className="gw-page gw-crm-page">
      <header className="gw-page-header">
        <div>
          <h1>영업 CRM</h1>
          <p>노션 영업 CRM을 그룹웨어 안에서 봅니다.</p>
        </div>
        <a className="gw-secondary-button" href={CRM_URL} target="_blank" rel="noopener noreferrer">새 창에서 열기</a>
      </header>
      <iframe
        className="gw-crm-frame"
        src={CRM_URL}
        title="영업 CRM (노션)"
        loading="lazy"
        referrerPolicy="no-referrer"
      />
      <p className="gw-crm-note">
        화면이 비어 있거나 로그인을 요구하면, 노션에서 이 페이지를 '웹에 공유(보기 전용)'로 설정해야 합니다.
        공유하면 링크를 아는 사람은 그룹웨어 밖에서도 볼 수 있으니, 고객 정보가 있으면 공유 범위를 먼저 확인하세요.
      </p>
    </div>
  );
}
