# CLAUDE.md — janky_royale "Janky Royale" (브라우저 3D 온라인 배틀로얄)

수송기에서 섬으로 뛰어내려 무기를 줍고, 줄어드는 자기장 안에서 **최후의 1인**이 될 때까지 싸우는 오리지널 배틀로얄.
three.js 로우폴리 3D, 1·3인칭 시점, 서버 권위형 온라인 멀티플레이(경기 인원 기본 50명·어드민에서 최대 100명, 빈 자리는 봇 `[BOT]n`).
섬 1600m, 마을·도시·공단 24곳, 들어갈 수 있는 건물(층·계단·옥상), 3D 사격(위아래 조준·헤드샷), 점프.

> 상태: **v0.5** (2026-12-21 RC-138 — 최신 상태는 HANDOFF '현재 상태'. **아트 방향 전환 진행 중: 툰·로우폴리 + 물리 코미디(D-024)**. 아래는 RC-034 까지의 목록 — 수송기·낙하 연출(프로펠러 수송기·탑승 인원·고도 막대·바람/엔진 소리·낙하산 펴짐·착지 먼지)·인터넷 배포(Render)·맵 장식(땅·나무 4종·풀숲·소품·창문)·손맛·효과음(명중·데미지 숫자·피격 방향·총소리·발소리·음량)·HUD 정리(미니맵·킬로그 아이콘·휴대폰 버튼)·캐릭터 마감(재질·손·머리·LOD·걸음새·쓰러짐)·1인칭 손(스킨 팔)·화질 낮음/중간/높음·하늘 돔·FPS 표시·3인칭 숄더뷰 카메라(우클릭 조준·어깨 전환)·실사풍 렌더링(ACES·환경맵·그래픽 품질 설정)·사실적인 캐릭터·스킨 11종(기본 캐릭터로 시작)·총 든 자세·사이드바 메인 화면·상점·경기 보상 코인·회원가입·로그인(이메일 인증, 임시 저장)·웹·홈 화면 앱(PWA)·모바일 터치·기기 이모지·조준 자연스럽게·감도 설정·로딩/전장 인트로). 저장소 https://github.com/psung616/Janky-Royale (`main`)
> 코드는 `docs/requirements/TASKS.md` 의 작업 ID 단위로, 기획 변경은 `CHANGES.md` 에 `RC-NNN` 으로 등록하고 작성한다.

## 반드시 먼저 읽을 문서
문서 지도: `docs/README.md`. 아래 문서는 `@` import 로 매 세션 자동 로드된다.

@docs/governance/PRINCIPLES.md
@docs/governance/DECISIONS.md
@docs/process/HANDOFF.md

- `README.md` — 새 PC 설치·실행 방법 (사람용)
- `docs/game/GDD.md` — 기획·콘텐츠 · `docs/design/ARCHITECTURE.md` — 코드·네트워크 구조 · `docs/design/BALANCE.md` — 수치·튜닝 기록
- `docs/design/database.md` — **DB 명명 규칙·모든 표 구조** (표·열을 만들거나 바꾸기 전에 먼저 이 문서를 고친다, D-020)
- `docs/design/quality_plan.md` — **사용자 개선 계획(1~13단계, 진행 중)** — 한 단계씩 계획·승인 후 진행
- `docs/requirements/TASKS.md` — 작업 목록 · `docs/requirements/CHANGES.md` — 변경 이력
- `docs/process/orchestration.md` — **작업 절차(브리핑 → 승인 → 구현 → 독립 검증 → 영역 문서 갱신)** · 영역 지식 `docs/areas/bots.md`(봇 두뇌·학습 성능 기록·알려진 이슈) · `docs/areas/admin.md`(어드민 동작·현재 상태·알려진 이슈)

## 사용자 작업 규칙 (사용자가 직접 지시한 것 — 다른 PC 에서도 지킨다)
1. **이 프로젝트(janky_royale)만 작업한다** (2026-12-06 지시). 같은 상위 폴더의 다른 프로젝트(이전 게임 백업 `claude_game_bungbung` 등)는 건드리지 않는다
2. **브라우저 자동 테스트는 소리를 끄고** 한다: 주소에 `?mute` (예: `http://localhost:5173/?mute`, `http://localhost:8787/?mute`). 터치 화면은 `?touch&mute`
3. 폴더·파일 이름을 새로 만들 땐 소문자 + 띄어쓰기는 `_`
4. 대화·문서·커밋 메시지는 한국어. 커밋 메시지 첫 줄에 `RC-NNN:` 을 붙인다
5. 기능을 마치면 `npm run check` 통과 → 관련 문서(CHANGES·HANDOFF·GDD 등) 갱신 → 커밋·push (사용자가 매 단계 push 를 원해 왔다)
6. 유료·계정 작업(Render 가입·배포 연결 등)은 사람이 한다. 절차만 안내한다
7. **모든 작업은 `docs/process/orchestration.md` 절차로** (2026-12-09 지시): 계획 맨 앞에 '작업 브리핑'(닿는 영역의 `docs/areas/*.md` 를 끝까지 읽고 알려진 이슈·교차 영향·기준 수치 대조 — `context-scout` 에이전트 또는 `/brief`), 커밋 전에 `task-verifier` 에이전트(또는 `/verify`)로 독립 검증 → ❌ 없을 때만 커밋, 새로 안 수치·이슈는 영역 문서에 덧붙인다. 봇·어드민을 직접 안 건드려도 교차 영향표(§3)에 걸리면 그 영역 문서를 읽는다
8. **큰 기능은 방법을 골라서** (2026-12-10 지시): 새 큰 기능(여러 영역·서버 수정·며칠짜리)을 개발할 땐 계획 전에 구현 방법을 2~4가지로 정리해 **선택지로 묻는다**(AskUserQuestion — 추천안을 맨 앞에 '(추천)', 장단점·규모·위험 한 줄씩). 고른 방법으로 계획 → 승인 → 구현. 무엇부터 할지 고를 때도 같은 방식
9. **정할 것은 항상 선택지로** (2026-12-10 지시): 사용자가 정해야 할 것(켤지·고칠지·수치 등)은 무엇이든 글로만 나열하지 말고 AskUserQuestion 선택지로 묻는다(추천안 맨 앞 '(추천)', 장단점 한 줄)
10. **작은 단계로 나눠 단계마다 승인** (2026-12-21 지시): 토큰이 다 떨어져 중간에 끊길 수 있으니 큰 작업은 작은 단계(한 번에 끝나는 크기)로 나눈다. 단계마다 계획 승인 → 구현 → 검증 → 커밋·push 하고, 다음 단계로 넘어가기 전에 사용자 승인을 받는다(끊겨도 push 된 단계까지는 남게). 진행 상황은 HANDOFF·해당 설계 문서에 단계마다 적는다
11. **개발일지를 계속 쓴다** (2026-12-22 지시): 단계를 끝낼 때마다 커밋 전에 `docs/dev_log.md` 맨 아래에 한 항목을 더한다(처음 → 문제 → 시도 → 결과 → 배운 점, 실패·버린 시도도, 쉬운 말로 — 형식은 그 문서 '쓰는 법'). 발표 자료(PPT)는 요청이 있을 때만 고치고 따로 보고하지 않는다

## 절대 원칙 (요약 — 원문은 PRINCIPLES.md 가 우선)
1. 게임 로직(`src/core`)은 DOM·Node 에 의존하지 않는다 — 서버와 브라우저가 같은 코드를 쓴다
2. 밸런스 수치는 `data/*.json` 에만
3. 오리지널 콘텐츠만 — 다른 게임(특정 배틀로얄 포함)의 이름·맵·캐릭터·아트·UI·문구 복제 금지 (D-007)
4. 런타임 의존성 추가는 사람 승인 후에만 (현재: three, ws, pg — D-008·D-019)
5. 게임 이름은 `src/branding.ts` 한 곳

## 명령어
```
npm ci             # 처음 한 번 (Node 24 필요 — .node-version)
npm run dev        # 게임 서버(8787) + Vite(5173) 동시 실행 → http://localhost:5173
npm run check      # 타입 검사(클라·core·서버) + 테스트 — 작업 완료 전 필수
npm run build      # 클라이언트 빌드 → dist/
npm start          # 서버가 dist/ 까지 제공 → http://localhost:8787 (배포·LAN 접속용)
npm run sim        # 봇만으로 한 판 시뮬레이션 (밸런스 측정): npm run sim -- [시드] [인원]
npm run train:bots # 봇 MLP 두뇌 학습 → data/bot_brain.json (RC-036, D-016). 입력·행동 목록을 바꾸면 꼭 다시 학습
npm run train:bots -- --type aggressive   # 유형 두뇌 학습 (RC-039). 보통은 어드민 → GitHub Actions(.github/workflows/train_bots.yml)
npm run bench:bots # 두뇌 봇 vs 규칙 봇 반반 대결: npm run bench:bots -- [판 수]
node scripts/smoke.ts [포트]   # 실행 중인 서버에 접속해 착지·점프까지 확인
# 어드민: http://localhost:8787/admin (npm start, 개발 계정 admin / admin1234) · 개발 서버는 http://localhost:5173/admin.html
```

배포: Render 무료 플랜 (`render.yaml`, 절차는 `docs/process/DEPLOY.md`) — **https://janky-royale.onrender.com** (2026-12-08 연결, `main` push 마다 자동 재배포)
