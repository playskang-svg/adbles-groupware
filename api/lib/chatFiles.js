// 회의실 첨부 규칙과 파일 저장소. 회의 내역(글·첨부)은 삭제하지 않고 모두 남긴다(2026-12-21 대표 지시).
// 애드블스 계정은 R2(FILES)가 아직 꺼져 있어 첨부는 KV(CHAT_FILES)에 둔다. 나중에 R2 를 켜면 FILES 를 먼저 쓴다.
// KV 에 만료를 걸지 않는다. 회의 첨부도 내역과 함께 남긴다.

export const CHAT_RETENTION_DAYS = 0; // 0 = 무기한 보존(자동 삭제 없음)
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
      put: (key, body, type) => env.CHAT_FILES.put(key, body, { metadata: { type } }),
      get: (key) => env.CHAT_FILES.get(key, { type: 'stream' }),
      del: async (keys) => { for (const k of keys) await env.CHAT_FILES.delete(k); },
    };
  }
  return { ready: false, put: async () => { throw new Error('no_store'); }, get: async () => null, del: async () => {} };
}

// 회의 내역 보존: 자동 삭제를 하지 않는다. 옛 호출부가 남아 있어도 아무것도 지우지 않는다.
export async function purgeOldChat() { return; }
