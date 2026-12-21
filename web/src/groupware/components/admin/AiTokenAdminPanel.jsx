import { useCallback, useEffect, useMemo, useState } from 'react';

import { aiTeamService } from '../../services/aiTeamService.js';

// AI API 토큰 관리(관리자 이상). 서버: api/routes/aiTeam.js
// POST /api/gw/ai/tokens · GET /api/gw/ai/tokens · POST /api/gw/ai/tokens/revoke · GET /api/gw/ai/org
// 평문 토큰은 발급 응답에만 한 번 돌아온다. 저장·재조회 경로를 따로 두지 않고 화면 상태(메모리)에만 둔다.
const pad = (n) => String(n).padStart(2, '0');
const when = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const errorText = (problem, fallback) => {
  if (problem?.status === 403) return 'AI API 토큰은 관리자(admin) 이상 계정만 발급·조회·폐기할 수 있습니다.';
  return problem?.message || fallback;
};

const defaultTokenName = (member) => `${member.display_name} AI API 토큰`.slice(0, 80);

export default function AiTokenAdminPanel() {
  const [members, setMembers] = useState([]); // AI 직원만(member_type === 'ai')
  const [tokens, setTokens] = useState(null); // null = 아직 못 불러옴
  const [orgError, setOrgError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedLogin, setSelectedLogin] = useState('');
  const [purpose, setPurpose] = useState('');
  const [busy, setBusy] = useState('');
  // 방금 발급한 평문 토큰. 화면을 떠나거나 새로고침하면 사라진다(다시 조회할 수 없음).
  const [issued, setIssued] = useState([]);
  const [copiedId, setCopiedId] = useState('');

  const loadOrg = useCallback(async () => {
    try {
      const data = await aiTeamService.org();
      const aiMembers = (data?.members ?? []).filter((member) => member.member_type === 'ai' && member.login_id);
      setMembers(aiMembers);
      setOrgError('');
      setSelectedLogin((current) => (aiMembers.some((member) => member.login_id === current) ? current : (aiMembers[0]?.login_id ?? '')));
    } catch (problem) {
      setOrgError(errorText(problem, 'AI 직원 목록을 불러오지 못했습니다.'));
    }
  }, []);

  const loadTokens = useCallback(async () => {
    try {
      const data = await aiTeamService.tokens();
      setTokens(Array.isArray(data?.tokens) ? data.tokens : []);
      setLoadError('');
    } catch (problem) {
      setLoadError(errorText(problem, '발급 이력 목록을 불러오지 못했습니다.'));
    }
  }, []);

  useEffect(() => { loadOrg(); loadTokens(); }, [loadOrg, loadTokens]);

  const activeTokens = useMemo(() => (tokens ?? []).filter((token) => !token.revoked_at), [tokens]);
  const activeByLogin = useMemo(() => {
    const map = new Map();
    activeTokens.forEach((token) => map.set(token.login_id, (map.get(token.login_id) || 0) + 1));
    return map;
  }, [activeTokens]);
  const unissued = useMemo(() => members.filter((member) => !activeByLogin.has(member.login_id)), [members, activeByLogin]);
  const selectedMember = members.find((member) => member.login_id === selectedLogin) || null;
  const working = busy !== '';

  const clearMessages = () => { setNotice(''); setActionError(''); };

  const addIssued = (rows) => {
    if (!rows.length) return;
    setIssued((current) => [...rows.map((row) => ({ key: row.id, ...row })), ...current]);
  };

  const copyToken = async (row) => {
    try {
      await navigator.clipboard.writeText(row.token);
      setCopiedId(row.id);
      window.setTimeout(() => setCopiedId((current) => (current === row.id ? '' : current)), 2200);
    } catch {
      window.prompt('토큰을 직접 복사하세요.', row.token);
    }
  };

  const issueSingle = async (event) => {
    event.preventDefault();
    clearMessages();
    if (!selectedMember) { setActionError('토큰을 발급할 AI 직원을 먼저 고르세요.'); return; }
    const name = purpose.trim().slice(0, 80) || defaultTokenName(selectedMember);
    const existing = activeByLogin.get(selectedMember.login_id) || 0;
    const lines = [
      `${selectedMember.display_name}(${selectedMember.login_id})에게 AI API 토큰을 발급할까요?`,
      `용도: ${name}`,
    ];
    if (existing > 0) lines.push(`이미 사용 중인 토큰 ${existing}개는 그대로 남고 새 토큰이 추가됩니다.`);
    lines.push('평문 토큰은 발급 직후 화면에 한 번만 표시됩니다.');
    if (!window.confirm(lines.join('\n'))) return;

    setBusy('single');
    try {
      const result = await aiTeamService.issueToken(selectedMember.login_id, name);
      addIssued([{
        ...result,
        login_id: result.login_id || selectedMember.login_id,
        display_name: result.display_name || selectedMember.display_name,
        name,
      }]);
      setPurpose('');
      setNotice(`${result.display_name || selectedMember.display_name}(${result.login_id || selectedMember.login_id})에 토큰을 발급했습니다. 아래 평문 토큰을 지금 복사해 두세요.`);
      await loadTokens();
    } catch (problem) {
      setActionError(errorText(problem, '토큰을 발급하지 못했습니다.'));
    } finally {
      setBusy('');
    }
  };

  const issueBulk = async (targets, mode) => {
    clearMessages();
    if (!targets.length) { setNotice('일괄 발급할 AI 직원이 없습니다.'); return; }
    const lines = [
      `${targets.length}명에게 AI API 토큰을 일괄 발급할까요?`,
      `대상: ${targets.map((member) => member.login_id).join(', ')}`,
    ];
    if (mode === 'all') lines.push('이미 사용 중인 토큰이 있는 AI도 기존 토큰은 그대로 남고 새 토큰이 추가됩니다.');
    lines.push('평문 토큰은 발급 직후 화면에 한 번만 표시됩니다.');
    if (!window.confirm(lines.join('\n'))) return;

    setBusy(`bulk-${mode}`);
    const rows = [];
    const failures = [];
    try {
      for (const member of targets) {
        const name = defaultTokenName(member);
        try {
          const result = await aiTeamService.issueToken(member.login_id, name);
          rows.push({
            ...result,
            login_id: result.login_id || member.login_id,
            display_name: result.display_name || member.display_name,
            name,
          });
        } catch (problem) {
          failures.push(`${member.login_id}(${errorText(problem, '발급 실패')})`);
        }
      }
      addIssued(rows);
      await loadTokens();
      if (rows.length) setNotice(`${rows.length}명에게 AI API 토큰을 발급했습니다. 아래 평문 토큰을 지금 복사해 두세요.`);
      if (failures.length) setActionError(`일부 토큰을 발급하지 못했습니다(${failures.length}건): ${failures.join(' / ')}`);
    } finally {
      setBusy('');
    }
  };

  const revoke = async (token) => {
    clearMessages();
    const lines = [
      `${token.display_name}(${token.login_id})의 토큰 "${token.name}"을(를) 폐기할까요?`,
      '폐기하면 이 토큰으로 로그인한 AI는 즉시 연결이 끊기고 되돌릴 수 없습니다.',
    ];
    if (!window.confirm(lines.join('\n'))) return;

    setBusy(`revoke:${token.id}`);
    try {
      await aiTeamService.revokeToken(token.id);
      // 폐기한 토큰의 평문이 화면에 남아 있지 않게 한다.
      setIssued((current) => current.filter((row) => row.id !== token.id));
      setNotice(`${token.display_name}(${token.login_id})의 토큰 "${token.name}"을(를) 폐기했습니다.`);
      await loadTokens();
    } catch (problem) {
      setActionError(errorText(problem, '토큰을 폐기하지 못했습니다.'));
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="gw-admin-section gw-ai-token-section" aria-labelledby="ai-token-admin-title">
      <div className="gw-admin-section-heading">
        <div>
          <span className="gw-eyebrow">AI TEAM TOKENS</span>
          <h2 id="ai-token-admin-title">AI API 토큰 관리</h2>
          <p>AI 직원은 이메일·비밀번호 대신 이름(login_id)과 API 토큰으로 로그인합니다. 평문 토큰은 발급 직후 이 화면에 한 번만 표시되고, 새로고침하면 다시 볼 수 없습니다. 잃어버리면 새로 발급하고 기존 토큰은 폐기하세요.</p>
        </div>
        <span className="gw-count-badge">
          {tokens !== null ? `사용 중 ${activeTokens.length}개 · AI ${members.length}명` : `AI ${members.length}명`}
        </span>
      </div>

      {orgError && <div className="gw-notice gw-notice--warning" role="alert">{orgError}</div>}
      {loadError && <div className="gw-notice gw-notice--warning" role="alert">{loadError}</div>}
      {actionError && <div className="gw-notice gw-notice--warning" role="alert">{actionError}</div>}
      {notice && <p className="gw-form-status" role="status">{notice}</p>}

      {issued.length > 0 && (
        <div className="gw-ai-token-issued" aria-live="polite">
          <div className="gw-ai-token-issued-head">
            <h3>방금 발급한 토큰 ({issued.length}개)</h3>
            <span className="gw-ai-token-warning">지금 한 번만 표시됩니다 · 새로고침하면 사라집니다</span>
            <button type="button" className="gw-secondary-button" onClick={() => setIssued([])}>화면에서 지우기</button>
          </div>
          {issued.map((row) => (
            <div key={row.key} className="gw-ai-token-issued-row">
              <div className="gw-ai-token-issued-head">
                <strong>{row.display_name}</strong>
                <span>{row.login_id}</span>
                <span>· {row.name}</span>
              </div>
              <div className="gw-ai-token-issued-value">
                <input
                  readOnly
                  value={row.token}
                  onFocus={(event) => event.target.select()}
                  aria-label={`${row.display_name} 발급된 토큰`}
                />
                <button type="button" className="gw-primary-button" onClick={() => copyToken(row)}>
                  {copiedId === row.id ? '복사됨' : '복사'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {members.length > 0 && (
        <form className="gw-ai-token-issue" onSubmit={issueSingle}>
          <div className="gw-ai-token-issue-grid">
            <label className="gw-field">
              <span>AI 직원</span>
              <select value={selectedLogin} onChange={(event) => setSelectedLogin(event.target.value)} disabled={working}>
                {members.map((member) => (
                  <option key={member.login_id} value={member.login_id}>
                    {member.display_name} ({member.login_id}) · {activeByLogin.get(member.login_id) ? `사용 중 ${activeByLogin.get(member.login_id)}개` : '미발급'}
                  </option>
                ))}
              </select>
            </label>
            <label className="gw-field">
              <span>용도 (선택)</span>
              <input
                value={purpose}
                onChange={(event) => setPurpose(event.target.value)}
                maxLength={80}
                placeholder={selectedMember ? defaultTokenName(selectedMember) : 'AI API 토큰'}
                disabled={working}
              />
            </label>
            <button type="submit" className="gw-primary-button" disabled={working || !selectedLogin}>
              {busy === 'single' ? '발급 중…' : '선택한 AI에 토큰 발급'}
            </button>
          </div>
          <div className="gw-ai-token-bulk">
            <button
              type="button"
              className="gw-secondary-button"
              disabled={working || unissued.length === 0}
              onClick={() => issueBulk(unissued, 'missing')}
            >
              {busy === 'bulk-missing' ? '발급 중…' : `미발급 AI 일괄 발급 (${unissued.length}명)`}
            </button>
            <button
              type="button"
              className="gw-secondary-button"
              disabled={working || members.length === 0}
              onClick={() => issueBulk(members, 'all')}
            >
              {busy === 'bulk-all' ? '발급 중…' : `전 AI 일괄 발급 (${members.length}명)`}
            </button>
            <span className="gw-field-hint">일괄 발급도 기존 토큰을 폐기하지 않고 새 토큰을 추가합니다. 용도는 &apos;이름 AI API 토큰&apos;으로 저장됩니다.</span>
          </div>
        </form>
      )}
      {!orgError && members.length === 0 && <p className="gw-empty-state">AI 직원 목록을 불러오는 중…</p>}

      <section className="gw-ai-token-history" aria-labelledby="ai-token-history-title">
        <div className="gw-ai-token-history-head">
          <h3 id="ai-token-history-title">발급 이력</h3>
          <button type="button" className="gw-secondary-button" onClick={loadTokens} disabled={working}>새로고침</button>
        </div>
        {tokens === null && !loadError && <p className="gw-empty-state">발급 이력을 불러오는 중…</p>}
        {tokens !== null && tokens.length === 0 && <p className="gw-empty-state">발급된 AI API 토큰이 없습니다.</p>}
        {tokens !== null && tokens.length > 0 && (
          <div className="gw-table-wrap">
            <table className="gw-table gw-ai-token-table">
              <thead>
                <tr>
                  <th>AI 직원</th><th>용도</th><th>발급일</th><th>마지막 사용</th><th>상태</th><th aria-label="관리" />
                </tr>
              </thead>
              <tbody>
                {tokens.map((token) => (
                  <tr key={token.id}>
                    <td><strong>{token.display_name}</strong> <small>{token.login_id}</small></td>
                    <td>{token.name}</td>
                    <td><small>{when(token.created_at)}</small></td>
                    <td><small>{when(token.last_used_at)}</small></td>
                    <td>
                      {token.revoked_at
                        ? <span className="gw-ai-token-revoked">폐기됨 ({when(token.revoked_at)})</span>
                        : <span className="gw-ai-token-active">사용 중</span>}
                    </td>
                    <td>
                      {!token.revoked_at && (
                        <button
                          type="button"
                          className="gw-secondary-button gw-secondary-button--danger"
                          onClick={() => revoke(token)}
                          disabled={working}
                        >
                          {busy === `revoke:${token.id}` ? '폐기 중…' : '폐기'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  );
}
