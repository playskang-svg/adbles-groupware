// 그룹톡 첨부 규칙, 파일 저장소, 30일 정리.
// 애드블스 계정은 R2(FILES)가 아직 꺼져 있어 첨부는 KV(CHAT_FILES)에 둔다. 나중에 R2 를 켜면 FILES 를 먼저 쓴다.
// KV 에는 만료(30일)를 걸어 두므로 따로 지우지 않아도 사라진다(KV 쓰기 한도 절약).
import { all, run, placeholders } from './db.js';

export const CHAT_RETENTION_DAYS = 30; // 대화(글)와 첨부를 두는 기간
export const CHAT_FILE_MAX_BYTES = 20 * 1024 * 1024;

// 확장자 → 내려줄 Content-Type. 목록에 없는 확장자(exe, js, html, svg 등)는 받지 않는다.
// 이미지는 화면에 미리 보이고(inline), 나머지는 내려받기(attachment)로만 열린다.
export const CHAT_FILE_TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  hwp: 'application/x-hwp', hwpx: 'application/vnd.hancom.hwpx', zip: 'application/zip',
};
export const isImageType = (type) => /^image\//.test(String(type || ''));

export const extOf = (name) => (String(name).toLowerCase().match(/\.([a-z0-9]{1,5})$/) || [])[1] || '';

// 경로·제어문자를 걷어낸 표시용 파일 이름(최대 120자).
export function safeFileName(name) {
  const base = String(name ?? '').split(/[\\/]/).pop().replace(/[\u0000-\u001F\u007F"<>|:*?]/g, '').trim();
  return [...(base || '파일')].slice(0, 120).join('');
}

// 저장소 어댑터: R2(FILES)가 있으면 R2, 없으면 KV(CHAT_FILES).
export function chatStore(env) {
  if (env.FILES) {
    return {
      ready: true,
      put: (key, body, type) => env.FILES.put(key, body, { httpMetadata: { contentType: type } }),
      get: async (key) => (await env.FILES.get(key))?.body ?? null,
      del: (keys) => (keys.length ? env.FILES.delete(keys) : null),
    };
  }
  if (env.CHAT_FILES) {
    return {
      ready: true,
      put: (key, body, type) => env.CHAT_FILES.put(key, body, { expirationTtl: CHAT_RETENTION_DAYS * 86_400, metadata: { type } }),
      get: (key) => env.CHAT_FILES.get(key, { type: 'stream' }),
      del: async () => {}, // 만료로 지워진다
    };
  }
  return { ready: false, put: async () => { throw new Error('no_store'); }, get: async () => null, del: async () => {} };
}

// 대화(메시지)와 첨부를 CHAT_RETENTION_DAYS 일이 지나면 지운다. 매일 새벽 정리 작업(scheduled)에서 부른다.
export async function purgeOldChat(env, days = CHAT_RETENTION_DAYS) {
  const store = chatStore(env);
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  for (;;) {
    const rows = await all(env, 'SELECT id, attachment_key FROM chat_messages WHERE created_at<? LIMIT 200', cutoff);
    if (!rows.length) break;
    await store.del(rows.map((r) => r.attachment_key).filter(Boolean));
    await run(env, `DELETE FROM chat_messages WHERE id IN (${placeholders(rows.length)})`, ...rows.map((r) => r.id));
    if (rows.length < 200) break;
  }
  // 글이 전부 지워진 방은 "마지막 글" 표시를 비우고, 오래됐는데 빈 방과 참여자가 없는 방은 방 자체를 지운다.
  await run(env, 'UPDATE chat_rooms SET last_message_at=NULL, last_message_preview=NULL WHERE last_message_at<?', cutoff);
  for (;;) {
    const rooms = (await all(env, 'SELECT id FROM chat_rooms WHERE (created_at<? AND last_message_at IS NULL) OR id NOT IN (SELECT room_id FROM chat_room_members) LIMIT 100', cutoff)).map((r) => r.id);
    if (!rooms.length) return;
    const holders = placeholders(rooms.length);
    await store.del((await all(env, `SELECT attachment_key FROM chat_messages WHERE room_id IN (${holders}) AND attachment_key IS NOT NULL`, ...rooms)).map((r) => r.attachment_key));
    await run(env, `DELETE FROM chat_messages WHERE room_id IN (${holders})`, ...rooms);
    await run(env, `DELETE FROM chat_rooms WHERE id IN (${holders})`, ...rooms);
    if (rooms.length < 100) return;
  }
}
