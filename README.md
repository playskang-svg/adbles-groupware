# 애드블스 그룹웨어 (기본판)

재경 그룹웨어(jeakyung2)를 복사해 애드블스용으로 줄인 사내 그룹웨어입니다. 2026-12-17 생성.

## 들어 있는 것
- 로그인 · 가입 신청 · 승인 대기 · 비밀번호 재설정 (재경과 같은 화면, 색만 애드블스 남색·청록)
- 대시보드: 내 프로필, 공지사항, 최신 게시글, 게시판 바로가기, 사내앨범
- 게시판 4개(기본): 공지사항(관리자만 글쓰기) · 자유게시판 · 자료실 · 사내앨범(갤러리)
- 조직도, 내 프로필, 통합 검색
- E-mail(웹메일, 2026-12-17 재경에서 이식): mail.adbles.com(IWINV) IMAP 993 / SMTP 465. 3단 화면·쓰기·주소록·내보내기/가져오기, 상단 📬 안 읽은 수(1분 주기). 메일 계정 등록·변경은 sk@adbles.com 로그인에서만(관리자 > 메일 계정). 알림함·알림톡·실시간 푸시는 없음.
- 관리자: 회원 승인, 직원 프로필·역할, 조직 기준, 대시보드 위젯, 게시판 구성·권한, 사용량·첨부 정리

## 뺀 것 (재경 전용 또는 기본판 밖)
전자결재, 출퇴근, 명함, 증명서, 핫라인, 공유폴더, 사내일정(구글 캘린더), 쪽지함, 재경톡(메신저·실시간),
푸시·카카오 알림, 알림톡, 공개 사이트 글·팝업, 물류 소식, 링크 페이지·버튼 박스 관리 화면.
다시 붙일 때는 재경 스킬 `jeakyung-groupware-webmail / -mailbox / -talk` 의 소스 사본을 쓴다.

## 구조
- `worker.js` → `/api/gw/*` 는 `api/index.js`, 화면은 `dist/` (`/groupware/*` SPA)
- `api/routes`: auth, identity, boards, portal(대시보드·위젯·빠른 링크·직원 검색·사용량)
- `d1/migrations`: 0001 core, 0010 identity, 0100 boards, 0101 기본 게시판, 0102 기본 조직(부서·직급·직책), 0300 portal, 0510
- `web/`: Vite + React (`web/src/groupware`), 빌드 결과 `../dist`

## 로컬 실행
```powershell
cd C:\Window_DEV\ADBLES-groupware\web; node node_modules\vite\bin\vite.js build
cd ..; $w='C:\Window_DEV\JEAKYUNG\.tools\wrangler\node_modules\wrangler\bin\wrangler.js'
node $w d1 migrations apply adbles-groupware-db --local
node $w dev --local --port 8799     # http://127.0.0.1:8799/groupware/login
```
첫 관리자: 가입 신청 후 로컬 DB에서 profiles.membership_status='approved', user_role_assignments·user_active_roles 에 'super_admin'.

## 비밀값
- `WEBMAIL_SECRET` (32바이트 랜덤, 메일 비번 암호화 키. 운영에서 바꾸면 등록된 메일 계정을 다시 등록해야 함). 로컬은 `.dev.vars`(git 제외)에 있고 로컬 시험용으로 `WEBMAIL_MANAGER=tester@adbles.com` 도 둠. 운영은 WEBMAIL_MANAGER 를 넣지 않는다(기본 sk@adbles.com).

## 배포 (아직 안 함, 사용자 승인 후)
Cloudflare psaksg 계정(`$env:XDG_CONFIG_HOME='C:\Users\sgk76\.cf-adbles'`).
1. `wrangler d1 create adbles-groupware-db` → wrangler.jsonc 의 database_id 교체
2. `wrangler r2 bucket create adbles-groupware-files`
3. `wrangler d1 migrations apply adbles-groupware-db --remote`
4. `wrangler secret put WEBMAIL_SECRET`
5. 도메인 결정(권장 gw.adbles.com) → wrangler.jsonc routes 추가 → `wrangler deploy`
