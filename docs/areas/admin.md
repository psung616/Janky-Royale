# 영역 지식: 어드민 (/admin · 설정 저장 · 학습 · 회원 관리)

> 이 영역을 건드리는 작업은 시작 전에 이 문서를 끝까지 읽고, 작업 브리핑(`docs/process/orchestration.md` §2)에 "알려진 이슈" 중 해당하는 것을 적는다.
> 작업이 끝나면 새로 알게 된 문제·상태를 §5 에 **덧붙인다**(지우지 말고 날짜와 함께).
> 마지막 갱신: 2026-12-22 (RC-171 랜덤 상자 — A38)

## 1. 한 줄 요약
`/admin` 은 게임과 분리된 관리자 페이지다. 환경변수 관리자 계정 하나로 로그인하고, `data/*.json` 설정을 화면에서 고쳐 **다음 경기부터** 적용하며, 바꾼 설정은 **GitHub main 에 커밋**해 보관한다(D-017). 봇 두뇌 들여다보기·조정, GitHub Actions 무료 학습(D-018), 회원 목록·비밀번호 초기화(RC-040)도 여기서 한다.

## 2. 파일 지도
| 무엇 | 어디 |
|---|---|
| 페이지·탭 | `admin.html` + `src/admin/main.ts` (탭: 현황 · 경기 · 무기·아이템 · 봇 · 봇 두뇌 · 봇 유형·학습 · 경제·스킨 · **음악**(RC-051) · 회원) |
| 설정 편집기 | `src/admin/editor.ts`(JSON 을 훑어 입력칸 생성) · `schema.ts`(이름·도움말·범위·숨김) · `state.ts` |
| 봇 두뇌 | `brain_tab.ts`(비율·손잡이·예상 행동·가중치 교체) · `brain_graph.ts`(노드 그래프) |
| 봇 유형·학습 | `training_tab.ts` |
| 회원 | `users_tab.ts` |
| 음악 | `music_tab.ts` — `match.audio.bgm` 페이지별 곡 선택 + 미리 듣기(게임과 같은 `src/client/music.ts`). 'live' 범위, 화면은 `/api/status` 로 받음 |
| 공용 | `dom.ts`(api·session·toast·confirm) · `admin.css` |
| 적용 범위(다음 경기/재배포) | `src/core/settings_scope.ts` scopeOf — **서버·화면 공용** |
| 서버 | `server/admin/auth.ts`(로그인·잠금) · `settings.ts`(SettingsStore 세 벌) · `service.ts`(저장·학습·두뇌) · `github.ts`(커밋·워크플로·결과 읽기) · `http.ts`(`/api/admin/*`) |
| 회원 데이터 | `server/auth/service.ts` listUsers·userDetail·adminResetPassword → 저장은 `docs/design/database.md` |
| 학습 워크플로 | `.github/workflows/train_bots.yml` |
| 테스트 | `tests/server/admin.test.ts`(로그인·적용 범위·저장소·저장 흐름·GitHub 커밋·Actions 학습 — 가짜 GitHub `FakeGitHub`) · `tests/server/auth.test.ts`(회원 관리) |

## 3. 동작 모델 (헷갈리기 쉬운 곳)
- **설정 세 벌**: 배포된 값(dist 와 같이 나간 파일) · 저장값(어드민이 저장한 것) · 실제 쓰는 값 = 배포된 값 + 저장값 중 '다음 경기' 범위. 서버 방(`room.ts`)은 **경기 시작 때** `settings.current()` 를 읽는다 → 진행 중 경기는 그대로
- **적용 범위**(`scopeOf`): 화면 코드(src/client)도 읽는 값 = '재배포', 서버만 읽는 값 = '다음 경기'
  - 다음 경기만 바뀜 → `[skip render]` 커밋(재배포 없음). 서버는 켜질 때 저장소 최신 파일을 가져온다(`loadRemote`)
  - 재배포 값 포함 → 진행 중 경기가 끝난 뒤 일반 커밋 → Render 재배포
- **GitHub 없는 경우**: 개발 = 이 PC 의 `data/*.json` 을 직접 고침(커밋은 사람이) · 배포 = 메모리만(재시작하면 사라짐, 재배포 값은 저장 불가 → 내려받기 안내)
- **로그인**: `ADMIN_ID`·`ADMIN_PASSWORD`(10자 이상). 배포에서 없으면 어드민 꺼짐. 개발 기본 `admin / admin1234`. IP 당 10분 5번 틀리면 15분 잠금. 토큰 8시간, 서버 메모리 + 브라우저 sessionStorage(쿠키 없음) → **서버 재시작 = 다시 로그인**
- **학습**: 어드민 → `workflow_dispatch`(유형마다 작업 하나) → 결과는 `training-results` 브랜치 `runs/<요청 번호>/` → 어드민이 비교표·그래프 → 사람이 **적용**해야 `data/bot_type_brains.json` 에 들어감(`[skip render]`). 학습은 **main 에 저장된 설정**으로 돈다
- **회원 관리**: 목록·상세·최근 경기. 비밀번호(해시 포함)는 API 가 보내지 않는다. 초기화 = 로그인 막기 + 모든 기기 로그아웃 + 24시간 재설정 링크(메일이 있으면 메일, 없으면 관리자 화면에 한 번)
- 환경변수: `ADMIN_ID` · `ADMIN_PASSWORD` · `GITHUB_TOKEN` · `GITHUB_REPO` · `GITHUB_BRANCH` · `GITHUB_API_URL`(테스트·Enterprise) · `PUBLIC_URL`(재설정 링크 주소) · `TRUST_PROXY`

## 4. 현재 상태 (2026-12-09)
| 항목 | 상태 |
|---|---|
| 코드 | main 에 합쳐짐(PR #1·#2, 2026-12-08). RC-050 에서 '최대 인원' → **'경기 인원 (사람 + 봇)'**(2~100, 다음 경기) |
| 배포 어드민 | **꺼져 있음** — Render 에 `ADMIN_ID`·`ADMIN_PASSWORD`·`GITHUB_TOKEN` 아직 안 넣음 (P6-16b) |
| GitHub Actions 학습 | **한 번도 안 돎** — `training-results` 브랜치 없음. 토큰에 Actions 읽기·쓰기 권한 필요 (P6-17b) |
| 회원 탭 저장 위치 | 배포는 Neon(`DATABASE_URL` 연결됨, RC-045 마이그레이션 001·002, RC-063 003·004 — 경기·코인 원장 표) |
| 메일 | Brevo 연결됨(RC-046) → 초기화 링크는 메일로 감(관리자 화면엔 안 보임) |

- 2026-12-22 RC-146: 경기 탭에 '스스로 쓰러지기 켜기'(`features.flop`, 꺼 둠)·최대 시간·다시 쓰기·일어나며 못 쏘는 시간 — 모두 재배포 범위(화면 예측이 읽음, A14 와 같은 성질). RC-149 에 켬(휴대폰 버튼·조작법까지 끝남) — 끄면 버튼·조작법 줄도 숨지만 재배포 뒤부터

## 5. 알려진 이슈 · 위험 (작업 브리핑에 해당하는 것을 반드시 적을 것)
| # | 이슈 | 영향 | 상태 |
|---|---|---|---|
| A1 | 배포 어드민 꺼짐(환경변수 없음) | 배포 서버에서 어드민 기능을 사람이 아직 못 써 봄 → **배포 환경에서 검증된 적 없음** | 열림 (P6-16b, 사람) |
| A2 | 실제 GitHub Actions 학습 0회. RC-039 검증은 로컬 bare 저장소 + 가짜 GitHub API 로만 | 실제 토큰 권한·러너 시간·결과 올리기는 미검증 | 열림 (P6-17b) |
| A3 | **어드민 저장은 main 에 커밋한다** → 다른 세션이 로컬에서 `data/*.json` 을 고치기 전에 `git pull` 안 하면 충돌·덮어쓰기 | 설정 유실 | 규칙 — 작업 시작 때 `git pull` |
| A4 | 화면 코드가 새로 어떤 설정 값을 읽게 되면 `scopeOf` 에서 그 경로를 'deploy' 로 바꿔야 한다. 안 하면 저장 후 서버만 새 값 → 예측·표시 어긋남 | 조용한 버그 | 규칙 — `src/client` 에서 `DATA.` 를 새로 읽는 변경은 반드시 확인 |
| A5 | 50명 경기(RC-050)에서 학습 기본값(150세대·개체 16·6판)으로 유형 학습을 하면 두뇌당 봇 **1명**/판 → 학습 신호 약함(`docs/areas/bots.md` B2) | 어드민에서 학습해도 나아지지 않을 수 있음 | 열림 — 학습 시작 전에 판 수↑ 또는 개체↓ 권장 |
| A6 | 처음 저장하면 `1.0` 같은 표기가 `1` 로 바뀐다(값은 같음) | 첫 커밋 diff 가 큼 | 성질 |
| A7 | '예상 행동' 막대·노드 그래프의 실제 상황은 **그 서버에서 경기가 한 번 돈 뒤**에 생긴다(표본 1,500개, 메모리) | 서버 재시작 직후엔 비어 보임 | 성질 |
| A8 | 학습은 main 에 저장된 설정으로 돈다 — 저장 안 한 편집은 반영 안 됨(화면이 먼저 저장하라고 함) | — | 성질 |
| A9 | 관리자 화면용 API(`listUsers`·`userDetail`)에 `passHash`·`resetHash` 를 넣으면 안 된다(테스트가 잡음). 관리자 기록 `detail` 에도 비밀번호·토큰 금지 | 보안 | 불변식 |
| A10 | 재설정 링크 주소는 `PUBLIC_URL` 또는 요청 주소(프록시 뒤 `X-Forwarded-Proto`). 틀리면 메일 링크가 엉뚱한 주소 | — | 성질 |
| A11 | RC-039 때 쓴 '가짜 GitHub API 서버'는 **저장소에 없다**(그 세션 작업 폴더에만 있었음). 저장소에는 테스트용 `FakeGitHub`(admin.test.ts)만 | 화면 흐름을 손으로 다시 볼 때 직접 만들어야 함 | 열림 (필요하면 `scripts/` 로 추가) |
| A12 | HANDOFF '현재 상태' 표의 어드민 탭 목록은 옛 목록(회원·봇 유형·학습 탭 빠짐) — 이 문서 §2 가 맞음 | 혼동 | RC-052 에서 HANDOFF 고침 |
| A13 | 음악 탭(RC-051): 개발 서버에서 저장하면 `data/match.json` 이 직접 바뀌고 `1.0`→`1` 정리도 같이 일어남(A6) — 시험 뒤 되돌릴 것. 화면이 `DATA.match.audio` 를 직접 읽게 바꾸면 'live' 가 거짓이 됨(A4) | 시험 흔적·조용한 버그 | 규칙 |
| A14 | 자세 수치 `match.player.postures`·기능 스위치 `match.features`(RC-054)는 화면 예측·카메라도 읽으므로 **재배포 범위**(`scopeOf` match 기본값 deploy). 어드민에서 '앉기·엎드리기 켜기'를 끄면 서버는 다음 경기부터 서기만, 화면은 재배포 뒤부터 | 재배포 전엔 화면만 앉는 모양을 잠깐 보였다가 서버 보정으로 서게 됨 | 성질 |
| A15 | 근접 `tapInterval`(RC-055, 클릭 연타 최소 간격)은 서버만 쓰므로 `scopeOf` items 규칙상 **다음 경기**(live). 화면은 클릭마다 동작만 하고 간격을 모름 — 화면이 이 값을 읽게 바꾸면 deploy 로(A4) | 조용한 버그 가능 | 규칙 |
| A16 | 피격 부위(RC-056): 무기 `headDamage`·`headshotKill` 은 서버만(다음 경기), `match.player.hitbox`(반지름·부위 배율)는 화면 조준점·`?hitbox` 도 읽어 **재배포**. 무기 `damage` 키는 없어짐 — 옛 이름으로 저장하면 데이터 검사에서 막혀야 함(타입상 headDamage 필수). RC-132: 화면도 `headDamage` 를 래그돌 날림 세기로 읽음 — 연출만이라 재배포 전 옛 값이어도 무해(live 그대로) | 옛 설정을 붙여 넣으면 실패 | 성질 |
| A17 | RC-058 새 값: `match.player.pickupSec·pickupMoveMul·strafeSpeedMul·backSpeedMul·sprintAngleDeg` 는 화면 예측·줍기 막대가 읽어 **재배포**(match 기본값 deploy), 무기 `drawSec`·`bots.settleSec·settleAimMul` 은 서버만(다음 경기) | 재배포 전엔 예측이 잠깐 어긋남 | 성질 |
| A18 | `match.lagComp`(RC-059)는 화면 보간 시간(interpSec)을 화면도 읽어 **재배포**(match 기본값 deploy). 저장 검사: 모두 0 이상, historySec ≥ maxRewindSec | 서버만 바뀌면 상한과 화면 보간이 어긋남 | 성질 |
| A19 | **병맛 장비(RC-062)**: 새 설정 파일 `gear`(`data/gear.json`) + 탭 '병맛 장비'. 등급 이름·색과 특성 이름·설명·등급·붙는 장비는 화면이 읽어 **재배포**, 특성 무게·효과·`loot`·`limits` 는 **다음 경기**(효과는 RC-064 부터 실제 적용. 단 화면이 읽는 효과 `holdSpeedMul`·`revealOnHitSec`·`reloadMul` 과 RC-065 신발·헬멧 이동·듣기 효과(`moveMul`·`jumpMul`·`burst*`·`slideRate`·`randomSpeed`·`hearMul`)는 **재배포**). RC-065: `gear.helmets`·`gear.shoes`(바닥 표시 이름·색) = 재배포. RC-070: 가방 설명 카드가 **모든 효과 수치**로 문장을 만든다(`gear_text.ts`) — 효과는 여전히 '다음 경기'(서버 동작이 바로 바뀜)지만, 재배포 전까지 가방 설명 문장만 옛 수치로 보인다(표시만, 판정 영향 없음). RC-069: 회복·탄약 특성(heal.*·ammo.*) 이름·설명 = 재배포, 회복 효과 중 `useSec`(진행 막대)·`tintScreen`(초록 화면) = 재배포, 나머지 회복·탄약 효과 = 다음 경기(카페인 이동 배율은 SelfState.buff 로 받음). 특성을 더하거나 빼면 재배포. 저장 검사: 장비마다 정상 ≥ 50%·꽝 < 1%·모르는 효과 부품·없는 장비 id. 스위치 `match.features.gear` 는 재배포 범위(화면도 읽음). 서버는 시작 때 GitHub 에서 `data/gear.json` 도 읽는다(main 에 있어야 함) | 옛 서버(파일 목록에 gear 없음)와 섞이면 저장 실패 | 성질 |
| A20 | **방 여러 개(RC-066)**: 어드민은 `RoomManager` 의 합친 통계를 본다(사람·생존·봇·행동 횟수는 모든 방 합, 경기 시간은 가장 긴 방, `rooms` = 열린 방 수). 방별 화면은 3단계 예정. 재배포 커밋은 `matchRunning`(어느 방이든 경기 중)이 거짓일 때만 → 방이 번갈아 경기하면 미뤄진 커밋이 오래 기다릴 수 있음('지금 커밋' 버튼도 같은 조건). 새 설정 `match.maxRooms`(동시 방 수 최대) = 서버만(live), 새 방을 만들 때부터 | 재배포 설정이 늦게 적용 | **해결 RC-068** — 재배포 커밋을 기다리는 동안 새 경기 시작을 멈춤(대기실에 안내, 커밋 뒤에도 재시작까지 멈춤·8분 뒤 자동 해제) + '강제 커밋' 버튼. 현황 탭에 방별 표(`roomList`). 주의: 멈춘 동안 친구 방·빠른 매칭 모두 시작 못 함 — 경기가 길면 최대 한 판(약 10분) 기다림 |
| A22 | **봇 H 단계(RC-073)**: 두뇌 입력 33·행동 10 — 봇 두뇌 탭·노드 그래프에 새 라벨(헬멧·내 총 피해 배율·총 위험·장비 이동 배율·내/적 자세, 앉아서 싸우기·엎드려 버티기). 새 설정 `bots.meleeTapSec`(봇 근접 클릭 간격, 0 = 누르고 있기) = 서버만(live). `gear.traits.*.botValue`(−2~2 정수, 봇 판단) = live. 학습 기본값 `bots.training` 개체 8·세대당 8판 | 옛 두뇌(27·8개)를 유형 두뇌로 적용하려 하면 데이터 검사 실패 | 성질 |
| A21 | **UFO 보급상자(RC-072)**: `match.supplyDrop` 은 서버만 읽어 **다음 UFO 부터 바로**(화면은 ufo 사건의 시각만 보고 그림), 스위치 `match.features.supplyDrop` 은 재배포. 새 등급 `alien`·특성 `gun.alien`(무게 0 — 보급상자에서만) 이름·색은 재배포. 저장 검사: phases 2~단계 수, 하강(approachSec + heightM/descendSpeed)이 그 단계 기다림 안 | 기다림을 줄이면 저장 실패할 수 있음(검사 메시지대로 하강 속도를 올릴 것) | 성질 |
| A23 | **임시 관리자 계정(RC-075, 사용자 지시 2026-12-10)**: 배포에 `ADMIN_ID`·`ADMIN_PASSWORD` 가 없으면 `server/admin/auth.ts` TEMP_ADMIN(아이디 admin, 비밀번호는 sha256 만 코드에 — 원문은 사용자에게 대화로 전달)으로 켜짐. 회원 계정과 별개라 회원은 어드민에 못 들어옴. 로그인 화면에 경고 | **비밀번호가 4자리라 사실상 공개**(공개 저장소의 해시는 즉시 풀림, 테스트에도 원문) — 누구나 설정을 바꾸고 회원 탭(이메일)을 볼 수 있음. 또 GITHUB_TOKEN 이 없어 저장은 메모리(saveMode memory) → 서버가 잠들거나 재배포되면 사라지고 재배포 값은 저장 불가 | 👤 Render 환경변수(ADMIN_ID·ADMIN_PASSWORD·GITHUB_TOKEN)를 넣으면 임시 계정은 자동으로 꺼짐 |
| A24 | **무료 서버 설정(RC-080)**: `match.botBudget`(서버 전체 살아 있는 봇 목표 70)·`minRoomBots`(20)·`maxRooms` 2 — 모두 live(다음 경기부터). 봇 수는 새 경기를 시작하는 순간 다른 방 봇 수로 정해지고 경기 중에는 바뀌지 않음 | 방 2개가 거의 동시에 시작하면 둘째 방은 봇 21명 정도(20~49) | 성질 |
| A25 | **지형 설정(RC-082)**: `match.features.terrain`·`match.map.terrain.*`(섬 만들기 › 지형, 라벨 `schema.ts`) — 화면도 같은 섬을 만들므로 deploy 범위(`settings_scope.ts` match 기본값) | 어드민에서 켜고 재배포가 끝나기 전에 경기가 열리면 서버는 지형, 화면은 평지로 예측해 발 높이·낙하산이 크게 어긋남(A14 와 같은 성질, 정도가 큼) | 성질 — 켤 땐 경기 없는 때 저장해 재배포까지 기다릴 것 |
| A29 | **숨은 적 기억(RC-108)**: `bots.chaseMemorySec`(초, 봇 탭 라벨, 0 = 기억 안 함) — 서버만 쓰는 봇 값(다음 경기) | 0 으로 두면 예전처럼 숨으면 다른 데로 감 | 성질 |
| A31 | **조준 보조(RC-114)**: `match.player.aimAssist.*`(켜기·끌림 빠르기·범위 각·최대 거리·감속·감속 반지름·견착/조준 배율·휴대폰 배율, 경기 탭 라벨) — 화면이 읽지만 번들이 아니라 `/api/status` 의 `aim` 으로 받으므로 **live**(`settings_scope.ts` 예외, 배경음악과 같은 방식). 화면은 대기실에 들어갈 때마다 다시 받는다 → 저장하면 다음 대기실부터. 화면 코드에서 `DATA.match.player.aimAssist` 는 받기 전 시작값으로만 씀 | 경기 중에 바꾸면 그 경기는 옛 값, 이미 대기실에 있던 사람은 다음 대기실부터 | 성질 |
| A32 | **사람 탄 퍼짐 배율(RC-115)**: `match.player.humanSpreadMul`(0~1, 경기 탭 '사람 탄 퍼짐 배율') — 서버 fire 만 읽고 화면은 안 읽으므로 **live**(`settings_scope.ts` 예외). 봇은 늘 ×1 | 저장하면 다음 경기부터. 배포 어드민이 임시 계정(A23)이면 재시작 때 사라짐 → 유지하려면 data 파일 커밋 | 성질 |
| A33 | **착지 보호 시간(RC-125)**: `match.player.landProtectSec`(0~15초, 0 = 끔, 경기 탭 '착지 보호 시간') — 서버 피해 판정과 화면 연출(main.ts 가 land 사건에서 보호 표시)이 같이 읽어서 **deploy**(재배포). 서버 검사 `validateData` 0~15 | 큰 값이면 모두가 오래 무적이고 봇이 아무도 노리지 않음(봇 findEnemy 제외) | 지켜봄 — 사람 플레이로 5초가 적당한지 확인 |
| A34 | **초반 봇 느슨함(RC-126)**: `bots.earlyCalm.*`(봇 탭 '초반 느슨함 시간'·'초반 시야 배율'·'초반 조준 오차 배율'·'초반 반응 시간 배율'·'초반 총 없을 때 교전 거리', RC-127 '초반 느슨함 풀리는 시간'·'초반 반격 기억') — 서버 봇만 읽어 **live**(bots 파일 전체 live). `validateData` 범위 검사 | untilSec 를 크게 하면 경기 내내 봇이 약함, 0 이면 끔 | 지켜봄 — 사람 플레이로 초반 속도 확인 |
| A35 | **터지는 가스통(RC-133)**: `match.features.barrels`(경기 탭 '터지는 가스통 켜기', RC-137 부터 켬)·`match.barrels.*` 17칸(스위치 RC-137 에 켬 — 통 90개·마을 반지름 × [0.15, 0.95])·RC-134 `match.player.launchFriction`(날아간 뒤 멈춤)·`launchAirControl`(날아가는 동안 조작 ×0.3) — 화면 예측도 씀. 화면도 같은 시드·같은 값으로 통을 놓아 몸 충돌을 예측하므로 **모두 재배포 범위**(서버만 바꾸면 통 자리가 어긋남). 켜면 지도 장애물이 늘어 아이템·차 위치가 바뀜(끄면 sim 글자까지 같음) | 서버 값만 바뀐 채 경기를 하면 화면에 없는 통에 막힘 | 성질 |
| A36 | **봇 가스통 노리기(RC-136)**: 봇 탭 `bots.barrelShot.enemyM`(적이 통에서 이 거리 안, 0 이면 끔)·`safeM`(내 안전 거리) — 서버만 읽음(다음 경기). 가스통 스위치(`features.barrels`)가 꺼져 있으면 아무 일 없음 | 봇은 통을 거의 안 터뜨림 — 사람용 기능(bots B27) | 성질 |
| A37 | **쏜 뒤 총 내미는 시간(RC-167)**: `match.player.gunUpSec`(0~10초, 경기 탭) — 견착·조준 없이 쏜 뒤 총을 앞으로 내민 채 있는 시간. 서버만 읽고 화면은 연출 비트로 받으므로 **live**(`settings_scope.ts` 예외). 팔의 맞는 범위도 같이 바뀜 | 저장하면 다음 경기부터. 0 이면 쏘아도 거의 내밀지 않음 | 성질 |
| A38 | **랜덤 상자(RC-171)**: `economy.box.price`·`refundShare`(중복 환급 비율)·`odds.*`(등급별 무게, 합이 100 이 아니어도 됨) — 경제 탭, 화면도 읽어 재배포. 스킨의 `price` 는 없어짐. 비율을 바꾸면 상점의 확률 안내도 자동으로 같이 바뀜 | 값을 바꾼 뒤 열어 둔 옛 화면에서 누르면 서버가 거절하고 새로고침을 안내. 등급을 0 으로 두면 그 등급은 안 나오고 '모은 수'에서도 빠짐 | 성질 |
| A30 | **공격형 PPO 두뇌(RC-111)**: `data/bot_type_brains.json` 에 `aggressive`(PPO 강화학습), 공격형 손잡이 `bots.types[0].tuning.actionBias` 는 비움 — 봇 유형 탭에서 손잡이를 다시 올리면 이미 공격적인 두뇌를 더 밀어 순위가 나빠짐(측정: 손잡이 있으면 공격형 순위 29.8, 없으면 28.3). GitHub Actions 유형 학습으로 공격형을 다시 학습·적용하면 PPO 두뇌가 덮어써짐 | 유형 학습 결과 비교 때 PPO 두뇌가 '지금 두뇌' 기준 | 성질 |
| A28 | **사격 방식(RC-103)**: `match.player.aimModes.*`(견착·조준 탄 퍼짐·이동 배율 + RC-105 settleSec 퍼짐 적용까지 0.2초, 경기 탭 라벨) — 화면 예측이 이동 배율을 읽어 deploy 범위(match 기본값) | 재배포 전엔 견착·조준 이동 예측이 잠깐 어긋남(A17 과 같은 성질) | 성질 |
| A27 | **대기실 자동 시작 끔(RC-102)**: `match.lobbyCountdownSec` 는 더 쓰지 않음(라벨 '(안 씀)'). 빠른 매칭 방은 전원 준비해야 시작 → 준비 안 하는 사람이 대기실에 남아 있으면 빠른 매칭(`rooms.ts` chooseRoom — 사람 많은 대기실 우선)으로 온 모두가 그 방에서 기다리고, 그 방이 동시 방 수 한 칸을 차지(친구 방 만들기가 '방을 더 만들 수 없습니다'일 수 있음) | 사용자 결정 '그대로 두기'(2026-12-10) | 성질 — 문제가 되면 '준비한 사람만 출발' 또는 배정 변경 |
| A26 | **차량 설정(RC-085)**: `match.features.vehicles`·`match.vehicles.*`(카트 수치) — 아직 `schema.ts` 라벨 없음(V1c). 화면 예측(V1b)이 같은 수치를 쓰므로 deploy 범위(`settings_scope.ts` match 기본값 그대로) | RC-087 에 라벨(차 종류 수치는 `kinds.*`, `bots.vehicleDodge` 도), RC-088 에 의자 `rocket.*`·`seatRadius`·`towns` | 해결(RC-087) |

## 6. 검증 방법 (이 영역을 바꿨을 때)
1. `npm run check` — 특히 `tests/server/admin.test.ts`·`auth.test.ts`
2. `npm run build` → `npm start`(8787) → `http://localhost:8787/admin` 에 `admin / admin1234`
3. 바꾼 탭을 헤드리스 Chrome 으로 캡처(1366×768 + 휴대폰 폭 390), 콘솔 오류 0 (HANDOFF '테스트·자동화'의 방법)
4. 저장을 건드렸으면: '다음 경기' 값 하나 저장 → 진행 중 경기 그대로·다음 경기에 반영되는지(RC-037 방식: 두뇌 비율 1→0.5 저장 후 다음 경기 두뇌/규칙 봇 수 확인). 개발 서버는 `data/*.json` 이 직접 바뀌므로 **확인 후 되돌릴 것**
5. 적용 범위를 건드렸으면: `settings_scope.ts` 테스트 + 화면 코드에서 그 값을 읽는지 `grep -rn "DATA\.<파일>" src/client`
6. 학습 흐름을 건드렸으면: admin.test.ts 'GitHub Actions 학습' + 워크플로 문법(`.github/workflows/train_bots.yml`)
7. 회원 탭을 건드렸으면: 목록 응답에 해시가 없는지(테스트) + 초기화 → 옛 비밀번호 로그인 거부 → 링크로 새 비밀번호
8. 비밀(토큰·비밀번호·연결 문자열)을 로그·화면·커밋에 남기지 않았는지

## 7. 다른 영역에 미치는 영향 (교차 영향)
- `data/*.json` 구조(키 추가·이름 변경) → 편집기는 자동이지만 이름·범위는 `schema.ts`, 적용 범위는 `settings_scope.ts`
- `src/core/bot_brain.ts` 입력·행동 이름 → `schema.ts` INPUT_LABELS·ACTION_LABELS, 노드 그래프 라벨
- 회원 계정 필드 → `users_tab.ts`·`listUsers`(해시 제외) + DB(`docs/design/database.md`)
- `room.ts` 경기 시작·종료 → 설정 적용 시점·경기 끝 커밋·두뇌 표본
