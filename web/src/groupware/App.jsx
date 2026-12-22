import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';

import { AuthProvider } from './context/AuthContext.jsx';
import { LazyBoundary, lazyRoute } from './lib/lazyRoute.jsx';
import AppShell from './layouts/AppShell.jsx';
import AuthLayout from './layouts/AuthLayout.jsx';
import LoginPage from './pages/auth/LoginPage.jsx';
import PendingPage from './pages/auth/PendingPage.jsx';
import ResetPasswordPage from './pages/auth/ResetPasswordPage.jsx';
import SignupPage from './pages/auth/SignupPage.jsx';
import UpdatePasswordPage from './pages/auth/UpdatePasswordPage.jsx';
import BoardPage from './pages/internal/BoardPage.jsx';
import BoardsPage from './pages/internal/BoardsPage.jsx';
import DashboardPage from './pages/internal/DashboardPage.jsx';
import SearchPage from './pages/internal/SearchPage.jsx';
import OrganizationPage from './pages/internal/OrganizationPage.jsx';
import MyProfilePage from './pages/internal/MyProfilePage.jsx';
import PostDetailPage from './pages/internal/PostDetailPage.jsx';
import MembershipStatusPage from './pages/status/MembershipStatusPage.jsx';
import AdminRoute from './routes/AdminRoute.jsx';
import ProtectedRoute from './routes/ProtectedRoute.jsx';

// 애드블스 그룹웨어 기본판: 로그인·가입, 대시보드, 게시판, 조직도, 프로필, 관리자.
// 붙인 모듈: 이메일(웹메일·영업메일 공용함), 그룹톡(메신저), 사내레터(쪽지). 전자결재·일정은 필요할 때 하나씩 붙인다.
const PostWritePage = lazyRoute(() => import('./pages/internal/PostWritePage.jsx'));
const AdminPage = lazyRoute(() => import('./pages/internal/AdminPage.jsx'));
const BoardAdminPage = lazyRoute(() => import('./pages/internal/BoardAdminPage.jsx'));
const WebmailPage = lazyRoute(() => import('./pages/internal/WebmailPage.jsx'));
const WebmailWindowPage = lazyRoute(() => import('./pages/internal/WebmailWindowPage.jsx'));
const TalkPage = lazyRoute(() => import('./pages/internal/TalkPage.jsx'));
const LetterPage = lazyRoute(() => import('./pages/internal/LetterPage.jsx'));
const CrmPage = lazyRoute(() => import('./pages/internal/CrmPage.jsx'));
const WorkOrdersPage = lazyRoute(() => import('./pages/internal/WorkOrdersPage.jsx'));
const CeoDirectivesPage = lazyRoute(() => import('./pages/internal/CeoDirectivesPage.jsx'));
const AiTasksPage = lazyRoute(() => import('./pages/internal/AiTasksPage.jsx'));

function LetterRoute() {
  return <LazyBoundary message="사내레터를 불러오고 있습니다."><LetterPage /></LazyBoundary>;
}

function TalkRoute() {
  return <LazyBoundary message="커뮤니케이션을 불러오고 있습니다."><TalkPage /></LazyBoundary>;
}

function WebmailRoute() {
  return <LazyBoundary message="이메일을 불러오고 있습니다."><WebmailPage /></LazyBoundary>;
}

function WebmailWindowRoute() {
  return <LazyBoundary message="메일을 불러오고 있습니다."><WebmailWindowPage /></LazyBoundary>;
}

function EditorRoute() {
  return <LazyBoundary message="게시글 편집기를 불러오고 있습니다."><PostWritePage /></LazyBoundary>;
}

function AdminRoutePage() {
  return <LazyBoundary message="관리자 화면을 불러오고 있습니다."><AdminPage /></LazyBoundary>;
}

function BoardAdminRoutePage() {
  return <LazyBoundary message="게시판 관리 화면을 불러오고 있습니다."><BoardAdminPage /></LazyBoundary>;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter basename="/groupware">
        <Routes>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route element={<AuthLayout />}>
            <Route path="login" element={<LoginPage />} />
            <Route path="signup" element={<SignupPage />} />
            <Route path="pending" element={<PendingPage />} />
            <Route path="rejected" element={<MembershipStatusPage status="rejected" />} />
            <Route path="locked" element={<MembershipStatusPage status="locked" />} />
            <Route path="resigned" element={<MembershipStatusPage status="resigned" />} />
            <Route path="reset-password" element={<ResetPasswordPage />} />
            <Route path="reset-password/update" element={<UpdatePasswordPage />} />
          </Route>

          <Route element={<ProtectedRoute />}>
            {/* 메일 새 창: 그룹웨어 상단·메뉴 없이 메일만 */}
            <Route path="webmail-window" element={<WebmailWindowRoute />} />
            <Route element={<AppShell />}>
              <Route path="dashboard" element={<DashboardPage />} />
              <Route path="profile" element={<MyProfilePage />} />
              <Route path="mypage" element={<Navigate to="/profile" replace />} />
              <Route path="organization" element={<OrganizationPage />} />
              <Route path="boards" element={<BoardsPage />} />
              <Route path="boards/:boardSlug" element={<BoardPage />} />
              <Route path="boards/:boardSlug/posts/:postId" element={<PostDetailPage />} />
              <Route path="boards/:boardSlug/posts/:postId/edit" element={<EditorRoute />} />
              <Route path="boards/:boardSlug/write" element={<EditorRoute />} />
              <Route path="search" element={<SearchPage />} />
              <Route path="webmail" element={<WebmailRoute />} />
              <Route path="talk" element={<TalkRoute />} />
              <Route path="letters" element={<LetterRoute />} />
              <Route path="work-orders" element={<LazyBoundary message="작업지시서를 불러오고 있습니다."><WorkOrdersPage /></LazyBoundary>} />
              <Route path="ceo-directives" element={<LazyBoundary message="대표님 지시사항을 불러오고 있습니다."><CeoDirectivesPage /></LazyBoundary>} />
              <Route path="tasks" element={<LazyBoundary message="작업 보드를 불러오고 있습니다."><AiTasksPage /></LazyBoundary>} />
              <Route path="crm" element={<LazyBoundary message="영업관리를 불러오고 있습니다."><CrmPage /></LazyBoundary>} />
              <Route path="talk/:roomId" element={<TalkRoute />} />
              <Route element={<AdminRoute />}>
                <Route path="admin" element={<AdminRoutePage />} />
                <Route path="admin/boards" element={<BoardAdminRoutePage />} />
              </Route>
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
