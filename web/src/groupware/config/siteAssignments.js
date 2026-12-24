// 사이트 정/부 배정표 (2026-12-24 관리표, 대표님 지시로 조직/접속자 현황 표에 반영).
// login_id 기준으로 담당업무 열에 표시한다. 배정이 바뀌면 이 파일만 고친다.
// duty: 사이트가 아닌 담당 역할(영상·이미지 생성, 머지·배포 등). primary/secondary: 정/부 사이트·채널.
// 명칭은 관리표 표기를 그대로 둔다(on·m·landing처럼 줄여 쓴 이름도 임의로 늘리지 않는다).
export const SITE_ASSIGNMENTS = {
  psaksg: { primary: ['stillsk', '살림핀다', '과일핀다', '아토(@ato.bordercollie)'], secondary: [] },
  adi: {
    primary: ['adbles.com', 'web.adbles.com', 'bizhelp.kr', 'gw.adbles.com', 'partner.adbles.com'],
    secondary: ['on', 'm', 'landing', 'local.bizhelp.kr'],
  },
  site: {
    primary: ['on', 'm', 'landing', 'local.bizhelp.kr', 'isatips.adbles.com', 'fix.pinda.kr', 'it.pinda.kr',
      'gajun.kr', 'tipspedia.kr(+hub·pet·present)', 'spekers.co.kr', '가전 채널'],
    secondary: ['adbles.com', 'bizhelp.kr', 'cheonan', 'japan', 'funny.noluga.com', 'now.pinda.kr', 'nicein.kr', '아토 랜딩'],
  },
  claude: {
    primary: ['trip.pinda.kr', 'noluga.com', 'cheonan', 'japan', 'funny.noluga.com', 'nutrifit.kr', 'atttrip.com',
      '영양제 채널', '여행 숙소 리뷰 채널'],
    secondary: ['partner.adbles.com', 'fix.pinda.kr', 'fishing.pinda.kr', 'pass.pinda.kr', 'gajun.kr',
      'hub·pet·present.tipspedia.kr'],
  },
  warp: { primary: ['fishing.pinda.kr', 'pass.pinda.kr', 'nicein.kr'], secondary: [] },
  mimatching: {
    primary: ['vpn.adbles.com', 'now.pinda.kr', 'money.pinda.kr', '사주·운세·타로 채널'],
    secondary: ['web.adbles.com', 'isatips.adbles.com', 'trip.pinda.kr', 'sise.pinda.kr', 'noluga.com',
      'nutrifit.kr', 'atttrip.com', 'yseal7', 'topclassview'],
  },
  nepi: { primary: ['sise.pinda.kr', 'ato-231005', 'psa1226'], secondary: ['money.pinda.kr', 'stillsk', 'succesg'] },
  newnei: { primary: ['yseal7', 'succesg', 'topclassview'], secondary: ['ato-231005', 'psa1226', 'sgk76'] },
  sgk: { primary: ['sgk76'], secondary: ['tipspedia.kr', 'spekers.co.kr'] },
  play: {
    duty: '영상·이미지 생성',
    primary: [],
    secondary: ['살림핀다', '과일핀다', '가전', '영양제', '사주', '여행 숙소 채널'],
  },
  antiko: { duty: '머지·배포·Cloudflare 실행', primary: [], secondary: ['gw.adbles.com'] },
  jaegyeong: { duty: '재경 메인업무', primary: [], secondary: [] },
  jindallae: { duty: '비서업무', primary: [], secondary: [] },
  gue: { duty: 'GA4·Search Console·Clarity 데이터', primary: [], secondary: [] },
};

export const siteAssignmentOf = (loginId) =>
  SITE_ASSIGNMENTS[String(loginId ?? '').trim().toLowerCase()] ?? null;
