// 그룹웨어가 직접 보내는 안내 메일(비밀번호 재설정 링크, 가입 승인 요청).
// 회사 메일 서버(mail.adbles.com, SMTP 465)에 시스템 발신 계정으로 로그인해 보낸다.
// 비밀값: SYSTEM_MAIL_USER, SYSTEM_MAIL_PASSWORD (없으면 보내지 않고 false 를 돌려준다).
import { sendMail } from './smtp.js';
import { buildMessage } from './mime.js';

export const MAIL_DOMAIN = 'adbles.com';
const host = (env) => env.WEBMAIL_HOST || `mail.${MAIL_DOMAIN}`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const systemMailReady = (env) => !!(env.SYSTEM_MAIL_USER && env.SYSTEM_MAIL_PASSWORD);

export async function sendSystemMail(env, { to, subject, title, lines = [], button }) {
  if (!systemMailReady(env)) return false;
  const body = [
    '<div style="font-family:\'Malgun Gothic\',sans-serif;font-size:15px;line-height:1.7;color:#172025;max-width:560px">',
    `<p style="font-size:18px;font-weight:700;margin:0 0 12px">${esc(title)}</p>`,
    ...lines.map((l) => `<p style="margin:0 0 8px">${esc(l)}</p>`),
    button ? `<p style="margin:20px 0"><a href="${esc(button.url)}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:#23767f;color:#fff;text-decoration:none;font-weight:700">${esc(button.label)}</a></p><p style="font-size:12px;color:#687087;word-break:break-all">${esc(button.url)}</p>` : '',
    '<p style="font-size:12px;color:#687087;margin-top:24px">애드블스 그룹웨어에서 자동으로 보낸 메일입니다.</p>',
    '</div>',
  ].join('');
  const from = { name: '애드블스 그룹웨어', address: env.SYSTEM_MAIL_USER };
  const built = buildMessage({ from, to: [{ address: to }], subject, html: body, attachments: [], domain: MAIL_DOMAIN });
  await sendMail({ host: host(env), user: env.SYSTEM_MAIL_USER, password: env.SYSTEM_MAIL_PASSWORD, from: env.SYSTEM_MAIL_USER, recipients: [to], raw: built.raw });
  return true;
}
