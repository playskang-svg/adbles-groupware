import { useState } from 'react';
import { Link } from 'react-router-dom';

import FormStatus from '../../components/FormStatus.jsx';
import SupabaseConfigurationNotice from '../../components/SupabaseConfigurationNotice.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { getSafeAuthMessage } from '../../services/authService.js';

export default function ResetPasswordPage() {
  const auth = useAuth();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setMessage('');
    setError('');
    const form = new FormData(event.currentTarget);
    try {
      await auth.resetPassword(String(form.get('email')).trim());
      setMessage('회사 메일(아이디@adbles.com)로 재설정 링크를 보냈습니다. 1시간 안에 메일의 단추를 눌러 새 비밀번호를 정해 주세요. 메일은 mail.adbles.com 에서도 볼 수 있습니다.');
    } catch (submitError) {
      setError(getSafeAuthMessage(submitError, '재설정 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="gw-auth-card" aria-labelledby="reset-title">
      <div className="gw-auth-card-heading">
        <span className="gw-eyebrow">PASSWORD RESET</span>
        <h1 id="reset-title">비밀번호 재설정</h1>
        <p>아이디를 입력하면 회사 메일로 비밀번호 재설정 링크를 보내 드립니다.</p>
      </div>
      {!auth.configured && <SupabaseConfigurationNotice />}
      <form className="gw-form" onSubmit={handleSubmit} aria-describedby="reset-status">
        <div className="gw-field">
          <label htmlFor="reset-email">아이디</label>
          <div className="ax-id-field"><input id="reset-email" name="email" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="예: sk" pattern="[A-Za-z0-9._-]+(@adbles\.com)?" title="회사 메일의 @ 앞부분(예: sk)" required /><span aria-hidden="true">@adbles.com</span></div>
        </div>
        <FormStatus id="reset-status" message={error || message} tone={error ? 'error' : 'info'} />
        <button className="gw-primary-button" type="submit" disabled={!auth.configured || submitting}>
          {submitting ? '요청 중…' : '재설정 요청'}
        </button>
      </form>
      <p className="gw-auth-return"><Link to="/login">로그인 화면으로 돌아가기</Link></p>
    </section>
  );
}
