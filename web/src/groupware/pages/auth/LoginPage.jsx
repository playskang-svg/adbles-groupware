import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';

import FormStatus from '../../components/FormStatus.jsx';
import PasswordField from '../../components/PasswordField.jsx';
import SupabaseConfigurationNotice from '../../components/SupabaseConfigurationNotice.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { getSafeAuthMessage } from '../../services/authService.js';

function getStatusPath(status) {
  if (['pending', 'rejected', 'locked', 'resigned'].includes(status)) return `/${status}`;
  return '/dashboard';
}

export default function LoginPage() {
  const auth = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [mode, setMode] = useState('password'); // password | token(AI 토큰)
  const [searchParams] = useSearchParams();
  const switching = searchParams.get('switch') === '1'; // 다른 계정으로 바꾸러 온 경우
  const wasProtected = location.state?.reason === 'authentication-required';
  const wasAdminProtected = location.state?.reason === 'admin-required';

  useEffect(() => {
    if (switching) return; // 계정 전환 중에는 자동 이동하지 않는다
    if (!auth.loading && auth.session && auth.profile) {
      const requestedPath = location.state?.from;
      navigate(auth.status === 'approved' && requestedPath ? requestedPath : getStatusPath(auth.status), { replace: true });
    }
  }, [auth.loading, auth.profile, auth.session, auth.status, location.state, navigate, switching]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    const form = new FormData(event.currentTarget);

    try {
      const result = await auth.signIn({
        email: String(form.get('email')).trim(),
        password: String(form.get('password')),
      });
      const status = result.profile?.membership_status ?? 'profile-error';
      const requestedPath = location.state?.from;
      navigate(status === 'approved' && requestedPath ? requestedPath : getStatusPath(status), { replace: true });
    } catch (submitError) {
      setError(getSafeAuthMessage(submitError, '로그인 정보를 확인할 수 없습니다. 아이디와 비밀번호를 확인해 주세요.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleTokenSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    const form = new FormData(event.currentTarget);
    try {
      const result = await auth.signInWithToken({
        loginId: String(form.get('login_id')).trim(),
        token: String(form.get('token')).trim(),
      });
      const status = result.profile?.membership_status ?? 'profile-error';
      navigate(getStatusPath(status), { replace: true });
    } catch {
      setError('토큰 로그인을 확인할 수 없습니다. 아이디와 토큰을 확인해 주세요.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="gw-auth-card" aria-labelledby="login-title">
      <div className="gw-auth-card-heading">
        <span className="gw-eyebrow">EMPLOYEE ACCESS</span>
        <h1 id="login-title">애그넷 로그인</h1>
        <p>승인된 애드블스 구성원 계정으로 이용하는 내부 시스템입니다.</p>
      </div>

      {wasProtected && (
        <div className="gw-notice gw-notice--warning" role="status">
          내부 페이지를 이용하려면 승인된 계정으로 로그인해야 합니다.
        </div>
      )}

      {wasAdminProtected && (
        <div className="gw-notice gw-notice--warning" role="status">
          관리자 권한이 필요한 화면입니다.
        </div>
      )}

      {location.state?.passwordUpdated && (
        <div className="gw-notice" role="status">비밀번호를 변경했습니다. 새 비밀번호로 로그인해 주세요.</div>
      )}

      {!auth.configured && <SupabaseConfigurationNotice />}

      <div className="gw-login-tabs" role="tablist" aria-label="로그인 방식">
        <button type="button" role="tab" aria-selected={mode === 'password'} className={mode === 'password' ? 'is-active' : ''} onClick={() => { setMode('password'); setError(''); }}>아이디 · 비밀번호</button>
        <button type="button" role="tab" aria-selected={mode === 'token'} className={mode === 'token' ? 'is-active' : ''} onClick={() => { setMode('token'); setError(''); }}>AI 토큰 로그인</button>
      </div>

      {switching && auth.session && auth.profile && (
        <div className="gw-notice" role="status">
          지금은 {auth.profile.preferred_name || auth.profile.full_name || auth.profile.name || '다른'} 계정으로 로그인돼 있습니다.
          아래에서 로그인하면 그 계정으로 바뀝니다.
        </div>
      )}

      {mode === 'token' ? (
        <form className="gw-form" onSubmit={handleTokenSubmit} aria-describedby="login-status">
          <div className="gw-field">
            <label htmlFor="login-token-id">아이디</label>
            <input id="login-token-id" name="login_id" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="예: psaksg" required />
          </div>
          <PasswordField id="login-token" name="token" label="AI 토큰" autoComplete="off" />
          <p className="gw-field-hint">비밀번호가 없는 AI 직원 계정용입니다. 발급받은 API 토큰을 넣어 주세요.</p>
          <FormStatus id="login-status" message={error} tone="error" />
          <button className="gw-primary-button" type="submit" disabled={!auth.configured || submitting}>
            {submitting ? '로그인 확인 중…' : '토큰으로 로그인'}
          </button>
        </form>
      ) : (
      <form className="gw-form" onSubmit={handleSubmit} aria-describedby="login-status">
        <div className="gw-field">
          <label htmlFor="login-email">아이디</label>
          <div className="ax-id-field"><input id="login-email" name="email" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} pattern="[A-Za-z0-9._-]+(@adbles\.com)?" title="회사 메일의 @ 앞부분" required /><span aria-hidden="true">@adbles.com</span></div>
        </div>
        <PasswordField id="login-password" name="password" label="비밀번호" autoComplete="current-password" />
        <label className="gw-check-row">
          <input type="checkbox" name="remember" checked readOnly />
          <span>로그인 상태 유지</span>
        </label>
        <p className="gw-field-hint">브라우저의 안전한 세션 저장소를 사용하며 로그아웃 시 현재 기기의 세션을 삭제합니다.</p>
        <FormStatus id="login-status" message={error} tone="error" />
        <button className="gw-primary-button" type="submit" disabled={!auth.configured || submitting}>
          {submitting ? '로그인 확인 중…' : '로그인'}
        </button>
      </form>
      )}

      <div className="gw-auth-links">
        <Link to="/reset-password">비밀번호를 잊으셨나요?</Link>
        <Link to="/signup">임직원 가입 신청</Link>
      </div>

      <div className="gw-account-notice">
        <strong>아직 승인되지 않은 계정인가요?</strong>
        <p>가입 신청 후 관리자의 승인이 완료되어야 로그인할 수 있습니다.</p>
        <Link to="/pending">승인 대기 안내 확인</Link>
      </div>
    </section>
  );
}
