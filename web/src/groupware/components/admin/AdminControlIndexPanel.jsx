import { Link } from 'react-router-dom';

const count = (value) => Number(value) || 0;
const live = (items) => (Array.isArray(items) ? items.filter((item) => item.is_active && !item.archived_at).length : 0);

// 상태 표기는 세 가지만 쓴다.
// ok: 지금 운영 가능한 상태 / attention: 관리자가 손을 대야 하는 상태 / unknown: 조회 실패
const OK = 'ok';
const ATTENTION = 'attention';
const UNKNOWN = 'unknown';

// 코드로는 확인할 수 없지만 빠뜨리면 운영이 막히는 설정. 접어 두되 화면에서 사라지지는 않게 한다.
const EXTERNAL_SETTINGS = [
  ['가입 이메일 인증', 'Supabase 대시보드 → Authentication → Confirm email'],
  ['메일 화면 내장', '메일 서버가 x-frame-options로 iframe을 막고 있어 서버 설정 변경 필요'],
  ['공개 사이트 배포', 'main 브랜치에 push하면 GitHub Pages가 자동 배포'],
];

function membershipItem(usage) {
  if (!usage) return { state: '확인 불가', tone: UNKNOWN };
  const pending = count(usage.members?.pending);
  return pending > 0
    ? { state: `승인 대기 ${pending}명`, tone: ATTENTION }
    : { state: '대기 없음', tone: OK };
}

function employeeItem(usage) {
  if (!usage) return { state: '확인 불가', tone: UNKNOWN };
  const approved = count(usage.members?.approved);
  return approved > 0
    ? { state: `승인 회원 ${approved}명`, tone: OK }
    : { state: '등록된 직원 없음', tone: ATTENTION };
}

function aiTokenItem(tokens) {
  if (!tokens) return { state: '확인 불가', tone: UNKNOWN };
  const active = tokens.filter((token) => !token.revoked_at);
  const issued = new Set(active.map((token) => token.login_id)).size;
  return active.length > 0
    ? { state: `사용 중 ${active.length}개 · 발급 AI ${issued}명`, tone: OK }
    : { state: '발급된 토큰 없음', tone: ATTENTION };
}

function organizationItem(directory) {
  if (!directory) return { state: '확인 불가', tone: UNKNOWN };
  const groups = [
    ['부서', directory.departments],
    ['직급', directory.positions],
    ['직책', directory.jobTitles],
  ].map(([label, items]) => [label, (items ?? []).filter((item) => item.is_active).length]);
  const missing = groups.filter(([, total]) => total === 0).map(([label]) => label);
  return missing.length > 0
    ? { state: `${missing.join('·')} 미등록`, tone: ATTENTION }
    : { state: groups.map(([label, total]) => `${label} ${total}`).join(' · '), tone: OK };
}

function widgetItem(usage) {
  if (!usage) return { state: '확인 불가', tone: UNKNOWN };
  const active = count(usage.dashboards?.active);
  return active > 0
    ? { state: `활성 위젯 ${active}개`, tone: OK }
    : { state: '활성 위젯 없음', tone: ATTENTION };
}

function boardItem(usage) {
  if (!usage) return { state: '확인 불가', tone: UNKNOWN };
  const active = count(usage.content?.boards_active);
  return active > 0
    ? { state: `운영 ${active}개 · 보관 ${count(usage.content?.boards_archived)}개`, tone: OK }
    : { state: '운영 게시판 없음', tone: ATTENTION };
}

function approvalItem(approval) {
  if (!approval) return { state: '확인 불가', tone: UNKNOWN };
  const templates = live(approval.templates);
  return templates > 0
    ? { state: `양식 ${templates}개 · 분류 ${live(approval.categories)}개`, tone: OK }
    : { state: '사용 가능한 양식 없음', tone: ATTENTION };
}

function popupItem(popups) {
  if (!popups) return { state: '확인 불가', tone: UNKNOWN };
  const active = live(popups.documents);
  return { state: active > 0 ? `활성 문서 ${active}개` : '활성 문서 없음', tone: OK };
}

function cleanupItem(usage) {
  if (!usage) return { state: '확인 불가', tone: UNKNOWN };
  const due = count(usage.attachments?.due_cleanup_count);
  const orphan = count(usage.attachments?.orphan_object_count);
  if (due === 0 && orphan === 0) return { state: '정리 대상 없음', tone: OK };
  const parts = [];
  if (due > 0) parts.push(`기한 도래 ${due}개`);
  if (orphan > 0) parts.push(`미등록 객체 ${orphan}개`);
  return { state: parts.join(' · '), tone: ATTENTION };
}

// 모든 항목은 버튼으로 표시하고, 누르면 해당 설정 페이지가 열린다.
// section 항목은 /admin?section= 주소의 결과 페이지로, to 항목은 전용 화면으로 이동한다.
// 버튼 박스는 링크 페이지 안에서 구성하므로 이 목록에 따로 두지 않는다.
// (기능과 저장된 데이터는 그대로이고, /admin?section=buttonboxes 로는 계속 들어갈 수 있다.)
function buildItems({ directory, usage, approval, popups, tokens }) {
  return [
    { key: 'membership', title: '회원 승인', section: 'membership', ...membershipItem(usage) },
    { key: 'employee', title: '직원 프로필·역할', section: 'employee', ...employeeItem(usage) },
    { key: 'ai-tokens', title: 'AI API 토큰 관리', section: 'ai-tokens', ...aiTokenItem(tokens) },
    { key: 'organization', title: '조직 기준', section: 'organization', ...organizationItem(directory) },
    { key: 'widgets', title: '대시보드 위젯', section: 'widgets', ...widgetItem(usage) },
    { key: 'usage', title: '사용량·첨부 정리', section: 'usage', ...cleanupItem(usage) },
    { key: 'webmail', title: '메일 계정 (E-mail)', section: 'webmail', state: '직원별 회사 메일 주소·비밀번호 등록(sk@adbles.com 계정만)', tone: OK },
    { key: 'partners', title: '파트너 관리 (등급·수익·출금)', section: 'partners', state: '파트너 등급·커미션, 주문 진행, 수익·출금 처리(sk@adbles.com 계정만)', tone: OK },
    { key: 'activity', title: '사용자 활동 로그', section: 'activity', state: '전 직원 페이지 이동·업무 행동 실시간 기록(수퍼어드민 전체 조회)', tone: OK },
    { key: 'boards', title: '게시판 구성·권한', to: '/admin/boards', ...boardItem(usage) },
  ];
}

export default function AdminControlIndexPanel({ directory, usage, approval, popups, tokens, loading, onReload }) {
  const items = buildItems({ directory, usage, approval, popups, tokens });
  const attention = items.filter((item) => item.tone === ATTENTION).length;
  const unknown = items.filter((item) => item.tone === UNKNOWN).length;

  return (
    <section className="gw-admin-section gw-control-index" aria-labelledby="admin-control-index-title">
      <div className="gw-admin-section-heading">
        <div>
          <h2 id="admin-control-index-title">관리 기능 점검</h2>
          <p>관리 기능 전부와 현재 상태입니다. 버튼을 누르면 해당 설정 페이지가 열립니다.</p>
        </div>
        <div className="gw-control-index-summary">
          <span className={`gw-count-badge${attention > 0 ? ' gw-count-badge--attention' : ''}`}>
            {attention > 0 ? `점검 필요 ${attention}` : '점검 필요 없음'}
          </span>
          <button className="gw-secondary-button" type="button" onClick={onReload} disabled={loading}>
            {loading ? '점검 중…' : '다시 점검'}
          </button>
        </div>
      </div>

      <ul className="gw-control-index-list">
        {items.map((item) => (
          <li key={item.key}>
            <Link
              className={`gw-control-index-button is-${item.tone}`}
              to={item.to ?? `/admin?section=${item.section}`}
              aria-label={`${item.title} 설정 페이지 열기`}
            >
              <span className="gw-control-index-button-head">
                <span className="gw-state-dot" aria-hidden="true" />
                <strong>{item.title}</strong>
                <span className="gw-control-index-open" aria-hidden="true">열기 →</span>
              </span>
              <span className="gw-control-index-state">{item.state}</span>
            </Link>
          </li>
        ))}
      </ul>

      {unknown > 0 && (
        <p className="gw-notice gw-notice--warning" role="status">
          {unknown}개 항목의 상태를 조회하지 못했습니다. 관리자 역할과 Supabase 연결을 확인한 뒤 다시 점검해 주세요.
        </p>
      )}

      <details className="gw-control-index-external">
        <summary>코드 밖에서 관리하는 설정 {EXTERNAL_SETTINGS.length}건</summary>
        <dl>
          {EXTERNAL_SETTINGS.map(([title, where]) => (
            <div key={title}><dt>{title}</dt><dd>{where}</dd></div>
          ))}
        </dl>
      </details>
    </section>
  );
}
