import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import AdminControlIndexPanel from '../../components/admin/AdminControlIndexPanel.jsx';
import MembershipApprovalPanel from '../../components/admin/MembershipApprovalPanel.jsx';
import OrganizationManagementPanel from '../../components/admin/OrganizationManagementPanel.jsx';
import DashboardWidgetPanel from '../../components/admin/DashboardWidgetPanel.jsx';
import SystemUsagePanel from '../../components/admin/SystemUsagePanel.jsx';
import EmployeeProfilePanel from '../../components/admin/EmployeeProfilePanel.jsx';
import WebmailAccountAdminPanel from '../../components/admin/WebmailAccountAdminPanel.jsx';
import ActivityLogPanel from '../../components/admin/ActivityLogPanel.jsx';
import AiTokenAdminPanel from '../../components/admin/AiTokenAdminPanel.jsx';

const PartnerAdminPanel = lazy(() => import('../../components/admin/PartnerAdminPanel.jsx'));
import { EMPTY_DIRECTORY, getAdminOverview } from '../../services/adminOverviewService.js';

const EMPTY_OVERVIEW = { directory: null, usage: null, approval: null, popups: null, tokens: null };
const KNOWN_SECTIONS = ['membership', 'employee', 'ai-tokens', 'organization', 'widgets', 'usage', 'webmail', 'activity', 'partners'];

export default function AdminPage() {
  const [overview, setOverview] = useState(EMPTY_OVERVIEW);
  const [loading, setLoading] = useState(true);
  // 첫 화면은 점검 버튼 목록만 보인다. 버튼을 누르면 ?section= 주소로 이동해
  // 해당 설정 패널만 결과 페이지로 열린다(목록 아래에 펼치지 않는다).
  // 주소에 섹션이 남으므로 AppShell의 페이지 이동 기록이 '관리자 · 활동 로그'처럼
  // 섹션 단위로 남고, 새로고침·링크 공유 시에도 같은 페이지가 열린다.
  const [searchParams] = useSearchParams();
  const section = searchParams.get('section') || '';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getAdminOverview();
      setOverview({
        directory: result.directory.data,
        usage: result.usage.data,
        approval: null,
        popups: null,
        tokens: result.tokens?.ok ? (result.tokens.data?.tokens ?? []) : null,
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const directory = overview.directory ?? EMPTY_DIRECTORY;

  return (
    <article className="gw-page gw-admin-page" aria-labelledby="page-title">
      <header className="gw-page-header">
        <div>
          <h1 id="page-title">관리자</h1>
          <p>회원·조직, 시스템 사용량과 대시보드·게시판 구성을 서버 권한 검증과 감사 로그를 거쳐 관리합니다.</p>
        </div>
      </header>

      {!section && (
        <AdminControlIndexPanel
          directory={overview.directory}
          usage={overview.usage}
          approval={overview.approval}
          popups={overview.popups}
          tokens={overview.tokens}
          loading={loading}
          onReload={load}
        />
      )}

      {section && (
        <>
          <nav className="gw-admin-result-nav" aria-label="관리자 화면 이동">
            <Link className="gw-secondary-button gw-admin-back-link" to="/admin">← 관리 기능 점검으로</Link>
          </nav>
          {section === 'membership' && <MembershipApprovalPanel directory={directory} />}
          {section === 'employee' && <EmployeeProfilePanel directory={directory} />}
          {section === 'ai-tokens' && <AiTokenAdminPanel />}
          {section === 'organization' && <OrganizationManagementPanel directory={directory} onReload={load} />}
          {section === 'widgets' && <DashboardWidgetPanel directory={directory} />}
          {section === 'usage' && <SystemUsagePanel usage={overview.usage} loading={loading} onReload={load} />}
          {section === 'webmail' && <WebmailAccountAdminPanel />}
          {section === 'activity' && <ActivityLogPanel />}
          {section === 'partners' && <Suspense fallback={<p className="gw-pt-sub">불러오는 중…</p>}><PartnerAdminPanel /></Suspense>}
          {!KNOWN_SECTIONS.includes(section) && (
            <p className="gw-notice gw-notice--warning" role="status">
              알 수 없는 관리 항목입니다. 위 버튼으로 관리 기능 점검 목록으로 돌아가 주세요.
            </p>
          )}
        </>
      )}
    </article>
  );
}
