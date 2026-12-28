// 대표님 지시사항: 대표님이 직접 지시한 일만 모아 진행 상태를 본다.
// 웹 화면(/ceo-directives)과 AI API(/api/gw/ai/directives)가 같은 핸들러를 쓴다.
// 인증은 세션·AI 토큰 모두 requireMember 로 통과한다.
// 애디-018: ceo_directives 테이블이 원본이고, 작업 보드(aiTasks.js)가 이
// 파일의 헬퍼로 지시를 합쳐 보여 준다(통합 뷰, 중복 레코드 없음).
// 등록·상태 갱신은 진달래·총괄·각 AI가 이 API로 한다.
import { all, first, nowIso, run, uuid } from '../lib/db.js';
import { fail } from '../lib/http.js';
import { requireMember } from '../lib/auth.js';

export const DIRECTIVE_STATUSES = ['pending', 'in_progress', 'blocked', 'done'];
const STATUS_LABEL = { pending: '대기', in_progress: '진행중', blocked: '막힘', done: '완료' };
const normalizeStatus = (v) => {
  const s = String(v ?? '').trim().toLowerCase();
  if (['pending', 'todo', 'waiting', '대기'].includes(s)) return 'pending';
  if (['in_progress', 'doing', 'working', '진행중'].includes(s)) return 'in_progress';
  if (['blocked', '막힘'].includes(s)) return 'blocked';
  if (['done', 'completed', 'finished', '완료'].includes(s)) return 'done';
  return null;
};

// 2026-12-22 지시문 기준 초기 표시 건. 상태는 담당이 이 화면/API로 갱신한다.
const SEED = [
  { title: '애그넷 보드 바로가기 버튼 + 대표님 지시사항 메뉴·페이지 신설 (애디-010)', status: 'in_progress', assignee: 'adi' },
  { title: '안티코-001 spekers 애드센스 정비', status: 'pending', assignee: 'antiko' },
  { title: 'AI 14인 역할 재정비·전원 배정', status: 'pending', assignee: '' },
  { title: '선행 해제 3건 (토큰 발급·표시명 정정 등)', status: 'pending', assignee: '' },
];

// 배포 워크플로가 마이그레이션을 적용하지 않으므로 테이블을 멱등하게 만든다(모듈 캐시로 1회만).
let tablesReady = null;
function ensureTables(env) {
  if (!tablesReady) {
    tablesReady = (async () => {
      await run(env, `CREATE TABLE IF NOT EXISTS ceo_directives (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        assignee_login_id TEXT NOT NULL DEFAULT '',
        result_url TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        due_at TEXT,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      await run(env, 'CREATE INDEX IF NOT EXISTS idx_ceo_directives_status ON ceo_directives(status, updated_at)');
      const row = await first(env, 'SELECT COUNT(*) AS n FROM ceo_directives');
      if (!row?.n) {
        const now = nowIso();
        for (const seed of SEED) {
          await run(env,
            `INSERT INTO ceo_directives (id,title,body,status,assignee_login_id,result_url,note,due_at,created_by,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            uuid(), seed.title, '', seed.status, seed.assignee, '',
            '초기 등록(2026-12-22 지시문 기준). 실제 상태는 담당이 갱신해 주세요.',
            null, 'system-seed', now, now);
        }
      }
    })().catch((e) => { tablesReady = null; throw e; });
  }
  return tablesReady;
}

const present = (r) => (r ? { ...r, status_label: STATUS_LABEL[r.status] ?? r.status } : r);

// 작업 보드 통합 뷰(애디-018)용 내보내기. 상태는 보드 표기(대기/진행중/막힘/완료)로 맞춘다.
export const ensureCeoDirectives = ensureTables;
export const CEO_STATUS_TO_TASK = STATUS_LABEL;
export const TASK_STATUS_TO_CEO = {
  '대기': 'pending', '진행중': 'in_progress', '막힘': 'blocked', '완료': 'done',
};
export const normalizeCeoStatus = normalizeStatus;

// ceo_directives 행을 ai_tasks 행과 같은 모양으로 바꾼다. id 는 'ceo:<uuid>' 로
// 구분하고 원본 id 는 ceo_directive_id 에 남긴다. 원본 행은 건드리지 않는다.
export function ceoDirectiveAsTask(r, canEdit = false) {
  if (!r) return r;
  const status = STATUS_LABEL[r.status] ?? r.status;
  return {
    id: `ceo:${r.id}`,
    task_no: '대표 지시',
    title: r.title,
    description: r.body ?? '',
    owner_login_id: r.assignee_login_id ?? '',
    owner_label: r.assignee_login_id ?? '',
    status,
    due_date: r.due_at ?? null,
    result_url: r.result_url ?? '',
    blocked_reason: r.status === 'blocked' ? (r.note ?? '') : '',
    comment: r.note ?? '',
    source: 'ceo',
    is_ceo_directive: true,
    is_ceo_linked: false,
    ceo_directive_id: r.id,
    ceo_status: r.status,
    created_by: r.created_by ?? '',
    created_at: r.created_at,
    updated_at: r.updated_at,
    can_edit: canEdit,
    events: [],
  };
}

export async function listCeoDirectiveRows(env) {
  await ensureTables(env);
  return all(env, 'SELECT * FROM ceo_directives ORDER BY updated_at DESC LIMIT 500');
}

export async function getCeoDirectiveRow(env, id) {
  await ensureTables(env);
  return first(env, 'SELECT * FROM ceo_directives WHERE id=?', id);
}

// 보드에서 대표 지시를 고칠 때 쓰는 위임 수정. 필드 이름은 ceo_directives
// 기준(status 는 pending|in_progress|blocked|done)으로 받는다.
export async function updateCeoDirectiveRow(env, id, fields) {
  await ensureTables(env);
  const sets = [];
  const args = [];
  const set = (col, value) => { sets.push(`${col}=?`); args.push(value); };
  if (fields.status !== undefined) set('status', fields.status);
  if (fields.title !== undefined) set('title', String(fields.title).slice(0, 200));
  if (fields.body !== undefined) set('body', String(fields.body).slice(0, 20000));
  if (fields.assignee_login_id !== undefined) {
    set('assignee_login_id', String(fields.assignee_login_id).trim().slice(0, 60));
  }
  if (fields.result_url !== undefined) set('result_url', String(fields.result_url).trim().slice(0, 1000));
  if (fields.note !== undefined) set('note', String(fields.note).slice(0, 5000));
  if (fields.due_at !== undefined) set('due_at', fields.due_at || null);
  if (sets.length) {
    set('updated_at', nowIso());
    args.push(id);
    await run(env, `UPDATE ceo_directives SET ${sets.join(', ')} WHERE id=?`, ...args);
  }
  return getCeoDirectiveRow(env, id);
}

export async function createCeoDirectiveRow(env, input, createdBy) {
  await ensureTables(env);
  const id = uuid();
  const now = nowIso();
  await run(env,
    `INSERT INTO ceo_directives (id,title,body,status,assignee_login_id,result_url,note,due_at,created_by,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    id, String(input.title).slice(0, 200), String(input.body ?? '').slice(0, 20000),
    input.status ?? 'pending',
    String(input.assignee_login_id ?? '').trim().slice(0, 60),
    String(input.result_url ?? '').trim().slice(0, 1000),
    String(input.note ?? '').slice(0, 5000),
    input.due_at || null, createdBy, now, now);
  return getCeoDirectiveRow(env, id);
}

async function getDirective(env, id) {
  const row = await first(env, 'SELECT * FROM ceo_directives WHERE id=?', id);
  if (!row) fail(404, '대표님 지시사항을 찾을 수 없습니다.', 'directive_not_found');
  return present(row);
}

export function register(router) {
  const bases = ['/api/gw/ceo-directives', '/api/gw/ai/directives'];
  for (const base of bases) {
    // 목록: ?status=pending|in_progress|blocked|done
    router.add('GET', base, async (ctx) => {
      await ensureTables(ctx.env);
      await requireMember(ctx);
      const status = normalizeStatus(ctx.query.status);
      if (ctx.query.status && !status) fail(400, '상태 값이 올바르지 않습니다.', 'invalid_status');
      const rows = status
        ? await all(ctx.env, 'SELECT * FROM ceo_directives WHERE status=? ORDER BY updated_at DESC LIMIT 200', status)
        : await all(ctx.env,
          `SELECT * FROM ceo_directives
            ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'blocked' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END,
                     updated_at DESC LIMIT 200`);
      const counts = await all(ctx.env, 'SELECT status, COUNT(*) AS n FROM ceo_directives GROUP BY status');
      return {
        directives: rows.map(present),
        counts: Object.fromEntries(DIRECTIVE_STATUSES.map((s) => [s, counts.find((c) => c.status === s)?.n ?? 0])),
        board: {
          sheet_url: 'https://docs.google.com/spreadsheets/d/15dOp1tW8vC675Nx3ecFPlYpbnsTm36vYn_rIJmBSlTg/edit',
          drive_url: 'https://drive.google.com/drive/folders/1_gdnK1kCz4jOveV2PYYseE0prWrPtFpo',
        },
      };
    });

    // 등록: 대표님 직접 지시 건만 올린다.
    router.add('POST', base, async (ctx) => {
      await ensureTables(ctx.env);
      const { user } = await requireMember(ctx);
      const body = await ctx.body();
      const title = String(body.title ?? '').trim();
      if (!title) fail(400, '제목이 필요합니다.', 'title_required');
      const status = normalizeStatus(body.status) ?? 'pending';
      const id = uuid();
      const now = nowIso();
      await run(ctx.env,
        `INSERT INTO ceo_directives (id,title,body,status,assignee_login_id,result_url,note,due_at,created_by,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        id, title.slice(0, 200), String(body.body ?? '').slice(0, 20000), status,
        String(body.assignee_login_id ?? '').trim().slice(0, 60),
        String(body.result_url ?? '').trim().slice(0, 1000),
        String(body.note ?? '').slice(0, 5000),
        body.due_at || null, user.id, now, now);
      return getDirective(ctx.env, id);
    });

    // 수정: 상태·담당·결과 링크·최근 코멘트(note)·마감
    router.add('PATCH', `${base}/:id`, async (ctx) => {
      await ensureTables(ctx.env);
      await requireMember(ctx);
      await getDirective(ctx.env, ctx.params.id);
      const body = await ctx.body();
      const sets = [];
      const args = [];
      if (body.status !== undefined) {
        const status = normalizeStatus(body.status);
        if (!status) fail(400, '상태 값이 올바르지 않습니다.', 'invalid_status');
        sets.push('status=?'); args.push(status);
      }
      if (body.title !== undefined) {
        const title = String(body.title).trim();
        if (!title) fail(400, '제목이 필요합니다.', 'title_required');
        sets.push('title=?'); args.push(title.slice(0, 200));
      }
      if (body.body !== undefined) { sets.push('body=?'); args.push(String(body.body).slice(0, 20000)); }
      if (body.assignee_login_id !== undefined) {
        sets.push('assignee_login_id=?'); args.push(String(body.assignee_login_id).trim().slice(0, 60));
      }
      if (body.result_url !== undefined) {
        sets.push('result_url=?'); args.push(String(body.result_url).trim().slice(0, 1000));
      }
      if (body.note !== undefined) { sets.push('note=?'); args.push(String(body.note).slice(0, 5000)); }
      if (body.due_at !== undefined) { sets.push('due_at=?'); args.push(body.due_at || null); }
      if (sets.length) {
        sets.push('updated_at=?'); args.push(nowIso(), ctx.params.id);
        await run(ctx.env, `UPDATE ceo_directives SET ${sets.join(', ')} WHERE id=?`, ...args);
      }
      return getDirective(ctx.env, ctx.params.id);
    });
  }
}
