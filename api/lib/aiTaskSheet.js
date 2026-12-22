// 구글 시트 '뮤즈 작업 공유표' 작업표 행 -> ai_tasks 변환 (애디-015).
// 순수 함수만 둔다. 서버 시드(api/lib/aiTasks.js)와 이관 스크립트
// (scripts/import-ai-tasks.mjs)가 같은 매핑을 쓴다.

export const AI_TASK_STATUSES = ['대기', '진행중', '완료', '막힘', '보류'];

// 담당계정 문자열 앞머리 이름 -> 애그넷 login_id (지시문 매핑 그대로).
export const OWNER_NAME_TO_LOGIN = Object.freeze({
  '진달래': 'jindallae',
  '용가리': 'psaksg',
  '애디': 'adi',
  '플레이': 'play',
  '사이트': 'site',
  '웹디': 'site',
  '워프': 'warp',
  '제휴': 'claude',
  '재경이': 'jaegyeong',
  '뉴네이': 'newnei',
  '마케팅': 'mimatching',
  '마케': 'mimatching',
  '수익': 'sgk',
  '구에': 'gue',
  '네피': 'nepi',
  '안티코': 'antiko',
});

// '애디 (adbles@gmail.com)' -> adi. '전원 (...)'·'용가리·사이트·워프' 같은
// 복수 담당은 대표 담당자를 임의로 정하지 않고 미배정('')으로 두되,
// 원문은 owner_label 에 그대로 보존한다.
export function mapOwnerLabel(label) {
  const raw = String(label ?? '').trim();
  if (!raw) return { owner_login_id: '', mapped: false, multi: false };
  const head = raw.split(/[\s(·]/)[0].trim();
  if (head === '전원' || raw.includes('·')) {
    return { owner_login_id: '', mapped: false, multi: true };
  }
  const login = OWNER_NAME_TO_LOGIN[head];
  return login
    ? { owner_login_id: login, mapped: true, multi: false }
    : { owner_login_id: '', mapped: false, multi: false };
}

// '완료(일부 확인 남음)'처럼 완료로 시작하면 완료로 정규화한다.
// 빈 값은 대기, 그 밖의 알 수 없는 값은 원문을 유지한다(호출자가 통계로 센다).
export function normalizeSheetStatus(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '대기';
  if (raw.startsWith('완료')) return '완료';
  return raw;
}

// 시트 한 행(A~I: 작업번호,작업,담당계정,상태,마감,결과물 폴더 주소,막힌 점,지시문,코멘트)
export function sheetRowToTask(row) {
  const cell = (i) => String(row?.[i] ?? '').trim();
  const ownerLabel = cell(2);
  const owner = mapOwnerLabel(ownerLabel);
  return {
    task_no: cell(0),
    title: cell(1),
    owner_login_id: owner.owner_login_id,
    owner_label: ownerLabel,
    owner_mapped: owner.mapped,
    owner_multi: owner.multi,
    status: normalizeSheetStatus(cell(3)),
    status_raw: cell(3),
    due_date: cell(4) || null,
    result_url: cell(5),
    blocked_reason: cell(6),
    description: cell(7),
    comment: cell(8),
    source: 'sheet',
  };
}

// 머리글 행을 건너뛰고 변환한다. 작업번호 없는 행은 건너뛰고 통계에 남긴다.
export function sheetRowsToTasks(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const body = list.length && String(list[0]?.[0] ?? '').trim() === '작업번호'
    ? list.slice(1) : list;
  const tasks = [];
  const stats = {
    total_rows: body.length,
    converted: 0,
    skipped_no_task_no: 0,
    duplicate_task_no: 0,
    owner_mapped: 0,
    owner_unassigned: 0,
    owner_multi: 0,
    owner_unmapped: 0,
    status_normalized: 0,
    status_unknown: 0,
  };
  const seen = new Set();
  for (const row of body) {
    const task = sheetRowToTask(row);
    if (!task.task_no) { stats.skipped_no_task_no += 1; continue; }
    if (seen.has(task.task_no)) { stats.duplicate_task_no += 1; continue; }
    seen.add(task.task_no);
    if (task.owner_mapped) stats.owner_mapped += 1;
    else {
      stats.owner_unassigned += 1;
      if (task.owner_multi) stats.owner_multi += 1;
      else stats.owner_unmapped += 1;
    }
    if (task.status !== task.status_raw && task.status_raw) stats.status_normalized += 1;
    if (!AI_TASK_STATUSES.includes(task.status)) stats.status_unknown += 1;
    tasks.push(task);
    stats.converted += 1;
  }
  return { tasks, stats };
}
