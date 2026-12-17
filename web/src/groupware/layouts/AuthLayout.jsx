import { Outlet } from 'react-router-dom';

import GroupwareBrand from '../components/GroupwareBrand.jsx';

export default function AuthLayout() {
  return (
    <div className="gw-auth-shell">
      <header className="gw-auth-header">
        <GroupwareBrand to="/login" />
        <a className="gw-public-link" href="https://adbles.com/">애드블스 홈페이지로 이동</a>
      </header>
      <main className="gw-auth-main" id="groupware-main">
        <div className="gw-auth-intro" aria-hidden="true">
          <span className="gw-auth-kicker">ADBLES · WEB SOLUTION WORKSPACE</span>
          <strong>광고·웹·자동화,<br />한 팀의 작업 공간.</strong>
          <p>캠페인 운영, 홈페이지 제작, 업무 자동화 프로젝트를 한곳에서 나누고 기록합니다.</p>
          <ul className="ax-auth-services">
            <li><b>AD</b>온라인광고대행</li>
            <li><b>WEB</b>검색형 홈페이지</li>
            <li><b>AUTO</b>자동화컨설팅</li>
          </ul>
          <div className="ax-auth-window">
            <div className="ax-auth-window__bar"><i /><i /><i /><span>workspace.adbles.com</span></div>
            <div className="ax-auth-window__body">
              <div className="ax-auth-window__chart"><em style={{ height: '38%' }} /><em style={{ height: '56%' }} /><em style={{ height: '47%' }} /><em style={{ height: '72%' }} /><em style={{ height: '64%' }} /><em style={{ height: '88%' }} /></div>
              <div className="ax-auth-window__code"><span /><span /><span /><span /></div>
            </div>
          </div>
        </div>
        <Outlet />
      </main>
      <footer className="gw-auth-footer">
        <span>구성원 전용 시스템</span>
        <span>문의: master@adbles.com</span>
      </footer>
    </div>
  );
}
