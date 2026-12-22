// 구글 시트 '뮤즈 작업 공유표' 작업표 export(JSON) -> ai_tasks 이관 도구 (애디-015).
//
// 사용법:
//   node scripts/import-ai-tasks.mjs <export.json> [--sql out.sql] [--seed api/lib/aiTasksSeed.js]
//
// export.json 형식: Google Sheets API values 응답({values:[[...]]}) 또는 행 배열.
// 시트 원본은 읽기만 한다(수정·삭제 없음). 변환 규칙은 api/lib/aiTaskSheet.js 공유.
// --sql: wrangler d1 execute 로 실행할 멱등 SQL(task_no 기준 INSERT OR IGNORE) 생성.
// --seed: 서버 자동 시드 파일(api/lib/aiTasksSeed.js) 재생성.
// 둘 다 없으면 통계만 출력한다(건조 실행).
import { readFileSync, writeFileSync } from 'node:fs';
import { sheetRowsToTasks } from '../api/lib/aiTaskSheet.js';

const args = process.argv.slice(2);
const input = args.find((a) => !a.startsWith('--'));
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
if (!input) {
  console.error('사용법: node scripts/import-ai-tasks.mjs <export.json> [--sql out.sql] [--seed api/lib/aiTasksSeed.js]');
  process.exit(1);
}

const data = JSON.parse(readFileSync(input, 'utf8'));
const rows = Array.isArray(data) ? data : data.values;
if (!Array.isArray(rows)) {
  console.error('export.json 에서 values 행 배열을 찾을 수 없습니다.');
  process.exit(1);
}
const { tasks, stats } = sheetRowsToTasks(rows);
console.log(JSON.stringify(stats, null, 2));
const unassigned = tasks.filter((t) => !t.owner_login_id);
if (unassigned.length) {
  console.log('미배정(복수 담당 등, owner_label 원문 보존):');
  for (const t of unassigned) console.log(`  ${t.task_no}: ${t.owner_label}`);
}

const slim = tasks.map(({ owner_mapped, owner_multi, status_raw, ...t }) => t);

const sqlPath = opt('--sql');
if (sqlPath) {
  const esc = (v) => (v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
  const now = new Date().toISOString();
  const lines = [
    '-- ai_tasks 시트 이관 (멱등: task_no 중복이면 건너뜀, 기존 행 무수정)',
    ...slim.map((t) => `INSERT OR IGNORE INTO ai_tasks
  (id,task_no,title,description,owner_login_id,owner_label,status,due_date,result_url,blocked_reason,comment,source,created_by,created_at,updated_at)
VALUES (${esc(crypto.randomUUID())},${esc(t.task_no)},${esc(t.title)},${esc(t.description)},${esc(t.owner_login_id)},${esc(t.owner_label)},${esc(t.status)},${esc(t.due_date)},${esc(t.result_url)},${esc(t.blocked_reason)},${esc(t.comment)},'sheet','sheet-import',${esc(now)},${esc(now)});`),
  ];
  writeFileSync(sqlPath, `${lines.join('\n')}\n`);
  console.log(`SQL ${tasks.length}건 -> ${sqlPath}`);
}

const seedPath = opt('--seed');
if (seedPath) {
  const out = `// 구글 시트 '뮤즈 작업 공유표' 작업표 스냅샷 (머리글 제외 ${tasks.length}행).
// scripts/import-ai-tasks.mjs 로 다시 만들 수 있다. 서버는 task_no 기준
// INSERT OR IGNORE 로만 넣으므로 이미 있는 작업은 덮어쓰지 않는다(멱등).
// 복수 담당 등 미배정 ${stats.owner_unassigned}행은 owner_login_id='' , 원문은 owner_label 보존.
export const AI_TASKS_SEED = ${JSON.stringify(slim, null, 1)};
`;
  writeFileSync(seedPath, out);
  console.log(`seed ${tasks.length}건 -> ${seedPath}`);
}
