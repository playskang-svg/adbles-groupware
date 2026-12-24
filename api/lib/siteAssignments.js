// 사이트 정/부 배정표 (2026-12-24 관리표 기준, 대표님 지시로 조직도 표에 반영).
// login_id 기준으로 담당업무 열에 표시한다. 배정이 바뀌면 이 파일만 고친다.
// duty: 사이트가 아닌 담당 역할(영상 생성, 머지·배포 등). main/sub: 정/부 사이트·채널.
export const SITE_ASSIGNMENTS = {
  psaksg: { main: ['stillsk', '살림핀다', '과일핀다', '아토(@ato.bordercollie)'], sub: [] },
  adi: {
    main: ['adbles.com', 'web.adbles.com', 'bizhelp.kr', 'gw.adbles.com', 'partner.adbles.com'],
    sub: ['on.bizhelp.kr', 'm.bizhelp.kr', 'landing.bizhelp.kr', 'local.bizhelp.kr'],
  },
  site: {
    main: ['on.bizhelp.kr', 'm.bizhelp.kr', 'landing.bizhelp.kr', 'local.bizhelp.kr', 'isatips.adbles.com',
      'fix.pinda.kr', 'it.pinda.kr', 'gajun.kr', 'tipspedia.kr(+hub·pet·present)', 'spekers.co.kr', '가전 채널'],
    sub: ['adbles.com', 'bizhelp.kr', 'cheonan', 'japan', 'funny.noluga.com', 'now.pinda.kr', 'nicein.kr', '아토 랜딩'],
  },
  claude: {
    main: ['trip.pinda.kr', 'noluga.com', 'cheonan', 'japan', 'funny.noluga.com', 'nutrifit.kr', 'atttrip.com',
      '영양제 채널', '여행 숙소 리뷰 채널'],
    sub: ['partner.adbles.com', 'fix.pinda.kr', 'fishing.pinda.kr', 'pass.pinda.kr', 'gajun.kr',
      'hub.tipspedia.kr', 'pet.tipspedia.kr', 'present.tipspedia.kr'],
  },
  warp: { main: ['fishing.pinda.kr', 'pass.pinda.kr', 'nicein.kr'], sub: [] },
  mimatching: {
    main: ['vpn.adbles.com', 'now.pinda.kr', 'money.pinda.kr', '사주·운세·타로 채널'],
    sub: ['web.adbles.com', 'isatips.adbles.com', 'trip.pinda.kr', 'sise.pinda.kr', 'noluga.com',
      'nutrifit.kr', 'atttrip.com', 'yseal7', 'topclassview'],
  },
  nepi: { main: ['sise.pinda.kr', 'ato-231005', 'psa1226'], sub: ['money.pinda.kr', 'stillsk', 'succesg'] },
  newnei: { main: ['yseal7', 'succesg', 'topclassview'], sub: ['ato-231005', 'psa1226', 'sgk76'] },
  sgk: { main: ['sgk76'], sub: ['tipspedia.kr', 'spekers.co.kr'] },
  play: {
    duty: '영상·이미지 생성',
    main: [],
    sub: ['살림핀다', '과일핀다', '가전 채널', '영양제 채널', '사주 채널', '여행 숙소 채널'],
  },
  antiko: { duty: '머지·배포·Cloudflare 실행', main: [], sub: ['gw.adbles.com'] },
  jaegyeong: { duty: '재경 메인업무', main: [], sub: [] },
  jindallae: { duty: '비서업무', main: [], sub: [] },
  gue: { duty: 'GA4·Search Console·Clarity 데이터', main: [], sub: [] },
};

export const siteAssignmentOf = (loginId) =>
  SITE_ASSIGNMENTS[String(loginId ?? '').trim().toLowerCase()] ?? null;
