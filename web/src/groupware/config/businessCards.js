// 명함관리 + 디지털 명함(2026-12-18).
// - 그림: web/static/cards/<slug>-front.png · -back.png(1200px, 재단선 90×50 기준), -sign.png(메일 서명용 720px)
//   인쇄 원본은 성원애드피아에 넘긴 CMYK PDF 와 같은 디자인이다. 명함을 다시 찍으면 그림도 같이 바꾼다.
// - 공개 페이지: Worker(api/cards.js) 가 /card/<slug> (HTML), /card/<slug>.vcf (연락처), /card/<slug>.json 으로 내보낸다.
// - 대시보드·내 프로필(BusinessCardPanel)과 메일 서명(WebmailPage)이 같은 값을 쓴다. 화면과 Worker 가 이 파일 하나를 같이 읽는다.
// - 사람 찾기: 회사 이메일 @ 앞부분(sk, hk) = slug.

export const CARD_ORIGIN = 'https://gw.adbles.com';

const COMMON = {
  company: '애드블스',
  companyEn: 'ADBLES',
  website: 'https://www.adbles.com',
  tagline: '비즈니스를 키우는 웹솔루션 · AI 파트너',
  services: ['웹사이트 제작', '맞춤형 ERP', 'AI 업무자동화', '온라인 광고대행'],
};

export const BUSINESS_CARDS = {
  sk: { ...COMMON, slug: 'sk', name: '강석기', department: '개발본부', role: '본부장', title: '전무이사', phone: '010-5516-0301', email: 'sk@adbles.com' },
  hk: { ...COMMON, slug: 'hk', name: '최학규', department: '마케팅본부', role: '본부장', title: '상무이사', phone: '010-7102-4129', email: 'hk@adbles.com' },
};

export function cardSlugFromEmail(email) {
  const local = String(email || '').trim().toLowerCase().split('@')[0];
  return BUSINESS_CARDS[local] ? local : '';
}

export function cardForEmail(email) {
  const slug = cardSlugFromEmail(email);
  return slug ? BUSINESS_CARDS[slug] : null;
}

export function cardForProfile(profile) {
  return cardForEmail(profile?.company_email) || cardForEmail(profile?.email) || null;
}

export const cardUrl = (card, origin = CARD_ORIGIN) => `${origin}/card/${card.slug}`;
export const cardImage = (card, side = 'front', origin = '') => `${origin}/cards/${card.slug}-${side}.png`;
export const cardVcfUrl = (card, origin = '') => `${origin}/card/${card.slug}.vcf`;
export const cardHeadline = (card) => `${card.department} ${card.role} | ${card.title}`;
export const cardShareText = (card) => `${card.company} ${card.name} ${card.title} 디지털 명함`;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 메일 서명: 명함 앞면 그림(누르면 디지털 명함) + 한 줄 안내. 그림은 공개 주소라 받는 쪽 메일 프로그램이 불러온다.
// 720px 그림을 360px 로 보여 고해상도 화면에서도 선명하다.
export function cardSignatureHtml(card, origin = CARD_ORIGIN) {
  const url = cardUrl(card, origin);
  return `<p><a href="${esc(url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(cardImage(card, 'sign', origin))}" alt="${esc(`${card.company} ${card.name} 명함`)}" width="360" height="200"></a></p>`
    + `<p><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">디지털 명함 보기 · 연락처 저장</a></p>`;
}

// SNS 공유 주소. 카카오톡은 별도 앱 키가 없어 기기 공유창(navigator.share)으로 보낸다.
export function shareTargets(url, text) {
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(text);
  return [
    { id: 'facebook', label: '페이스북', href: `https://www.facebook.com/sharer/sharer.php?u=${u}` },
    { id: 'x', label: 'X', href: `https://twitter.com/intent/tweet?url=${u}&text=${t}` },
    { id: 'linkedin', label: '링크드인', href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}` },
    { id: 'band', label: '밴드', href: `https://band.us/plugin/share?body=${encodeURIComponent(`${text}\n${url}`)}&route=${encodeURIComponent('gw.adbles.com')}` },
    { id: 'line', label: '라인', href: `https://social-plugins.line.me/lineit/share?url=${u}` },
    { id: 'sms', label: '문자', href: `sms:?&body=${encodeURIComponent(`${text} ${url}`)}` },
    { id: 'mail', label: '이메일', href: `mailto:?subject=${t}&body=${encodeURIComponent(`${text}\n${url}`)}` },
  ];
}

// 연락처 파일(vCard 3.0). 휴대폰에서 열면 바로 연락처 저장 화면이 뜬다.
export function cardVcard(card, origin = CARD_ORIGIN) {
  const v = (s) => String(s).replace(/\\/g, '\\\\').replace(/,/g, '\\,').replace(/;/g, '\\;').replace(/\n/g, '\\n');
  const family = card.name.slice(0, 1);
  const given = card.name.slice(1);
  return [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `N;CHARSET=UTF-8:${v(family)};${v(given)};;;`,
    `FN;CHARSET=UTF-8:${v(card.name)}`,
    `ORG;CHARSET=UTF-8:${v(card.company)};${v(card.department)}`,
    `TITLE;CHARSET=UTF-8:${v(`${card.role} / ${card.title}`)}`,
    `TEL;TYPE=CELL,VOICE:${card.phone}`,
    `EMAIL;TYPE=INTERNET,WORK:${card.email}`,
    `URL:${card.website}`,
    `URL;TYPE=CARD:${cardUrl(card, origin)}`,
    `NOTE;CHARSET=UTF-8:${v(card.tagline)}`,
    'END:VCARD',
    '',
  ].join('\r\n');
}
