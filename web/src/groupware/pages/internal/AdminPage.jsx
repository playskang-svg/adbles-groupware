import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import AdminControlIndexPanel from '../../components/admin/AdminControlIndexPanel.jsx';
import MembershipApprovalPanel from '../../components/admin/MembershipApprovalPanel.jsx';
import OrganizationManagementPanel from '../../components/admin/OrganizationManagementPanel.jsx';
import DashboardWidgetPanel from '../../components/admin/DashboardWidgetPanel.jsx';
import SystemUsagePanel from '../../components/admin/SystemUsagePanel.jsx';
import EmployeeProfilePanel from '../../components/admin/EmployeeProfilePanel.jsx';
import WebmailAccountAdminPanel from '../../components/admin/WebmailAccountAdminPanel.jsx';
import ActivityLogPanel from '../../components/admin/ActivityLogPanel.jsx';

const PartnerAdminPanel = lazy(() => import('../../components/admin/PartnerAdminPanel.jsx'));
import { EMPTY_DIRECTORY, getAdminOverview } from '../../services/adminOverviewService.js';

const EMPTY_OVERVIEW = { directory: null, usage: null, approval: null, popups: null };

export default function AdminPage() {
  const [overview, setOverview] = useState(EMPTY_OVERVIEW);
  const [loading, setLoading] = useState(true);
  // 첫 화면은 점검 목록만 보이게 비워 둔다. 항목을 고른 뒤에야 해당 패널을 펼친다.
  // 선택한 섹션은 주소(?section=)에 반영한다. 그래야 AppShell의 페이지 이동 기록이
  // '관리자 · 활동 로그'처럼 섹션 단위로 남고, 새로고침·링크 공유 시에도 같은 패널이 열린다.
  const [searchParams, setSearchParams] = useSearchParams();
  const section = searchParams.get('section') || '';
  const setSection = useCallback((next) => {
    setSearchParams(next ? { section: next } : {});
  }, [setSearchParams]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getAdminOverview();
      setOverview({
        directory: result.directory.data,
        usage: result.usage.data,
        approval: null,
        popups: null,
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

      <AdminControlIndexPanel
        directory={overview.directory}
        usage={overview.usage}
        approval={overview.approval}
        popups={overview.popups}
        loading={loading}
        onReload={load}
        activeSection={section}
        onSelectSection={setSection}
      />

      {section === 'membership' && <MembershipApprovalPanel directory={directory} />}
      {section === 'employee' && <EmployeeProfilePanel directory={directory} />}
      {section === 'organization' && <OrganizationManagementPanel directory={directory} onReload={load} />}
      {section === 'widgets' && <DashboardWidgetPanel directory={directory} />}
      {section === 'usage' && <SystemUsagePanel usage={overview.usage} loading={loading} onReload={load} />}
      {section === 'webmail' && <WebmailAccountAdminPanel />}
      {section === 'activity' && <ActivityLogPanel />}
      {section === 'partners' && <Suspense fallback={<p className="gw-pt-sub">불러오는 중…</p>}><PartnerAdminPanel /></Suspense>}
    </article>
  );
}
