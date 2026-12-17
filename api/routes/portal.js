// portal 도메인(대시보드·빠른 링크·링크 페이지·버튼 박스·사용량·직원 검색). 구현은 portal-*.js 에 나눠 두었다.
import { registerDashboard, registerQuickLinks } from './portal-dashboard.js';
import { registerButtonBoxes, registerLinkPages } from './portal-links.js';
import { registerMisc } from './portal-misc.js';
import { registerDirectory } from './portal-directory.js';

export function register(router) {
  registerDashboard();
  registerQuickLinks();
  registerButtonBoxes();
  registerLinkPages();
  registerMisc();
  registerDirectory();
}
