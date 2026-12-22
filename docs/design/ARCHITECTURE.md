# 아키텍처

```
data/            밸런스 JSON (match·items·bots·economy·gear(병맛 장비 특성·파밍 꾸러미, RC-062)) + bot_brain.json(봇 MLP 가중치, 학습 결과 — RC-036)
src/branding.ts  게임 이름 (한 곳)
src/core/        순수 게임 로직 — 서버·클라이언트 공유 (DOM·Node 금지, tsconfig.core.json 으로 강제)
  data.ts        JSON 로드 + 타입 + 검증, 봇 이름(botName)
  rng.ts         시드 RNG
  map.ts         섬 생성(마을·건물·나무·바위·상자·루팅), 공간 격자, 높이 있는 충돌(resolveCollision·isBlocked),
                 바닥 높이(groundHeight, 경사로 포함), 3D 광선(raycast·rayCylinder)·시야(hasLineOfSight)
  building.ts    건물 한 채를 조각으로: 외벽(문 구멍)·층 바닥(계단 구멍)·꺾인 계단(경사로)·옥상 난간·
                 지붕 덮개·옥상 기계실/물탱크, 층별 루팅 지점
  movement.ts    stepBody — 걷기·달리기·점프·중력 낙하·계단·강하/착지. 서버와 클라 예측이 같이 쓴다
  posture.ts     자세(서기·앉기·엎드리기) 수치·규칙 resolvePose — 서버·예측 공통 (RC-054)
  hitbox.ts      피격 부위 캡슐(머리·몸통·팔·다리)·광선 판정 — 서버 사격·화면 조준점·?hitbox 공통 (RC-056)
  gear.ts        병맛 장비 특성 정의·뽑기(따로 만든 난수)·이름·gear.json 검사 (RC-062). 비밀은 '어느 바닥 아이템이 어떤 특성인지'뿐 → Match.traits(아이템 목록과 따로)
  zone.ts        자기장 단계·축소
  match.ts       매치 상태·1틱 진행(stepMatch)·3D 사격(헤드샷)·근접·피해·줍기(같은 층)·회복·사망·승패·나가기
  bots.ts        봇 AI (매치 RNG 사용 → 결정론). 문 경유 경로, 3D 시야, 위아래 조준.
                 생각마다 행동 8종(fight·charge·flee·loot·zone·heal·reload·roam) 중 하나를 고른다:
                 두뇌 봇 = observe(상황 27개 숫자) → MLP, 규칙 봇 = ruleThink(if 문). 이동·조준·사격은 같은 코드 (RC-036)
  bot_brain.ts   봇 두뇌 MLP 순수 계산(ReLU·argmax, 난수 없음): 입력·행동 목록, forward/decide, 성격(personaFor), 가중치 검사,
                 손잡이(BrainTuning·applyTuning·decideTuned — 어드민에서 조정, RC-037), 봇 유형(BotType·pickType·combineTuning·TrainGoal, RC-039)
  settings_scope.ts  설정 값의 적용 범위(live=다음 경기 / deploy=재배포)·변경 비교·live 덮어쓰기 — 서버·어드민 화면 공용 (RC-037)
  characters.ts  고를 수 있는 캐릭터 11명 id → 남녀·얼굴 번호 (서버 검사·화면 공용, RC-173)
  protocol.ts    메시지 타입(v7), 스냅숏 생성(첫 안전 구역 숨김), 클라이언트 메시지 검증
server/          Node (ws)
  index.ts       HTTP(dist/ 정적 제공, /healthz, /api/status — 첫 화면용: 사람 수·대기실/경기·배경음악 선택, RC-051) + 어드민·회원 API + WebSocket /ws (8KB 넘는 메시지만 압축)
  rooms.ts       방 여러 개(RC-066): 접속 → hello 읽고 hello.join 대로(빠른 매칭 chooseRoom / 친구 방 만들기·코드 참가, RC-067) → Room.adopt. 빈 방 닫기, 어드민·/api/status 용 합친 통계·방별 현황(roomList)·재배포 대기 중 새 경기 멈춤(holdStarts, RC-068)
  room.ts        방 하나: 대기실 → 매치 → 결과 순환, 수송기 봇 자리 이어받기(takeOver), 30Hz 틱, 15Hz 스냅숏, 입력 큐, 빈 자리 봇. hello.token → 회원 닉네임.
                 경기 시작 때 설정 공급자(SettingsStore)의 값, 경기 끝 알림, 두뇌 봇 통계·입력 표본(어드민용)
  admin/         어드민(RC-037, D-017): auth.ts(환경변수 관리자·잠금·토큰) · settings.ts(배포된 값/저장값/실제 쓰는 값) ·
                 service.ts(저장·커밋 시점·두뇌 정보) · github.ts(Git Data API 커밋) · http.ts(/api/admin/*)
  auth/          회원(D-013): service.ts(인증번호·가입·로그인·찾기 규칙) · http.ts(/api/auth/*) · store.ts(AccountStore · MemoryAccountStore · JsonAccountStore = 개발용 .data/accounts.json) · pg_store.ts(PgAccountStore = DATABASE_URL 의 Postgres/Neon: 시작 때 전부 읽고 바뀐 행만 뒤에서 씀, RC-041 — 표 구조·명명 규칙은 `docs/design/database.md`) · mailer.ts(ConsoleMailer)
src/client/      브라우저   (src/core/music_catalog.ts = 배경음악 목록·페이지·검사, 서버·화면·어드민 공용 — RC-051)
  main.ts        화면 전환(로딩 → 인트로 → 타이틀 → 대기실 → 게임 → 결과), 입력 전송, 예측·보정, 보간, 이벤트 처리, 3인칭 조준점 → 조준 각
  world.ts       three.js 장면(지형·플레이어·아이템·자기장·궤적), 3인칭(어깨 너머, 3D 충돌)·1인칭 카메라, 1인칭 손·총
  chunks.ts      섬 조각을 칸마다 한 메시로 모으는 도구(PieceWriter·ChunkSet)·땅 나누기(splitGrid) (RC-180)
  facades.ts     벽·지붕·간판·소품 무늬 = 텍스처 배열 한 장(코드로 그림)과 그 재질 (RC-180)
  decor.ts       건물 벽 장식 배치(간판·차양·자판기…, 순수 함수) (RC-180)
  buildings.ts   core 건물 조각 + 박공 지붕·벽 장식을 칸 메시에 넣음
  humanoid.ts    관절 사람 모델(뼈대) + 자세 애니메이션, 조준 상하 각(applyAim: 상체 40%·머리 60%·팔과 총)
  first_person.ts 1인칭 손: 스킨 팔 + IK(총·주먹·근접) + bob·sway·반동 (RC-028)
  ik.ts          팔 두 관절 IK (humanoid·1인칭 공용)
  camera_config.ts  3인칭 숄더뷰 카메라 수치 한 곳 (fov·거리·높이·어깨·조준·충돌·설정 범위)
  camera_rig.ts  숄더뷰 계산 순수 함수 (벽 충돌·위치·보간·조준 각) — tests/client
  sky.ts         하늘 돔(그라데이션 셰이더)+로우폴리 구름, 지평선 색 = 안개 색 (RC-027)
  gfx_presets.ts 화질 낮음/중간/높음·개별 옵션·저장값 읽기·실제 렌더 값(qualityProfile) — 순수, tests/client
  post.ts        높음 전용 후처리: EffectComposer + GTAO + OutputPass (동적 import)
  perf_overlay.ts FPS·드로우콜·삼각형 표시 (?fps)
  lighting.ts    렌더링 설정: sRGB·ACES 톤매핑, 코드로 만든 하늘 환경맵(PMREM), 품질 프로필(고화질/저사양), 상점 스튜디오 조명
  outfit.ts      스킨 → 관절별 합친 지오메트리(정점 색, 캐시): 얼굴·머리 모양·옷 10+5종·모자·소품, 옷감 텍스처 · 표면 종류(SURF, 정점 속성 surf → applySurfaces 셰이더, RC-029) · 거리별 상세도 Lod 0/1/2(world 가 거리로 setLod)
  music.ts       배경음악 합성(RC-051): 곡 6개 악보(16분음표 칸 함수) + MusicPlayer(0.3초 앞 예약·교차 페이드). 무엇을 틀지는 /api/status(bgm)
  nickname.ts    게스트 랜덤 닉네임(혈압마라톤식 패턴, 12자 이하) · news.ts 첫 화면 새 소식 3줄(손으로 관리)
  hud.ts         DOM HUD, 미니맵(화면 배율·가까운 지역 이름)·전체 지도(건물 발자국), 킬로그(4줄·아이콘)·가운데 안내 줄, deviceIcon(🖥️/📱)
  hud_icons.ts   킬로그 무기 아이콘(인라인 SVG, RC-030)
  feedback.ts    손맛 순수 함수: 머리 명중 추정·맞은 방향·땅 종류·걸음 간격·흔들림 (RC-031)
  fx.ts          맞은 곳 조각(InstancedMesh)·총구 화염 (RC-031)
  fx_settings.ts 소리·손맛 설정 값 검사 (RC-031)
  environment.ts 판정 없는 장식 배치(길·풀 금지 격자·소품·나무 모양) — 지도 시드로, 순수 함수 (RC-032)
  terrain.ts     땅 텍스처(캔버스)·가까운 땅 무늬 셰이더 (RC-032·181)
  trees.ts       나무 4종을 칸마다 한 메시로 구움·잎 반투명 (RC-032·180)
  foliage.ts     카메라 주변 풀숲·들꽃·덤불, 바람, 나눠 채우기 (RC-032·181)
  props.ts       울타리·전봇대·드럼통·상자·버스정류장·바위를 칸 메시에 (RC-032·180)
  aircraft.ts    수송기 모델(둥근 동체·프로펠러 회전·꼬리 화물 문·항법등) (RC-034)
  chute.ts       칸 나뉜 날개형 낙하산 + 줄 (사람당 한 덩어리) (RC-034)
  drop.ts        수송기·낙하 연출 계산(남은 시간·탑승 인원·낙하산 펴짐·착지 자세·엔진/바람 크기, 순수 함수) (RC-034)
  input.ts       키보드·마우스·포인터 잠금 (yaw, pitch = 조준 각) + 터치 값(touchMove·touchFire·touchSprint), press(키 코드)
  touch.ts       모바일 터치 조작: 조이스틱·시점 끌기·버튼 (버튼 → Input.press 로 키보드와 같은 길)
  splash.ts      첫 화면 배경: public/images/splash_battle.webp 를 꽉 차게 + 천천히 줌·섬광(FLASH_SPOTS)·먼지 효과. 타이틀·대기실 배경, 경기 중엔 멈춤
  settings.ts    감도 설정(마우스·터치 배율, localStorage)과 슬라이더 UI
  auth.ts        회원 화면(전체 화면: 로그인·가입·아이디 찾기·비밀번호 찾기), 토큰·프로필 localStorage, equipSkin·openBox·chooseCharacter
  home.ts        회원 메인 화면(전체 화면): 왼쪽 사이드바(위아래 끝까지: GAME START·상점·캐릭터·AI 연구소·설정·내 계정) + 그 오른쪽 맨 위 가로 막대(왼쪽 게임 이름) + 아래 탭 칸
  char_preview.ts 메인 화면의 3D 캐릭터 그림: Preview(돌려 보기)·photograph(카드 찍기) — 상점·캐릭터 탭 공용 (RC-174)
  character_tab.ts 캐릭터 탭: 얼굴 11종 고르기 (RC-174)
  player_look.ts 명단(RosterInfo) → 그릴 옷·몸·얼굴 (고른 캐릭터 + 스킨, RC-173)
  shop.ts        상점 칸(mountShop → 정리 함수): 3D 미리보기·옷 카드(char_preview.ts)·랜덤 상자 열기(RC-171 — 결과는 서버 `/api/shop/box`, 확률 계산은 `core/economy.ts` boxOdds 를 서버와 같이)·장착, coinText·earnHelp
  platform.ts    접속 환경 판별(웹/앱 = display-mode, PC/모바일 = pointer), 서비스 워커 등록, 모바일 전체 화면
src/admin/       어드민 화면(admin.html, three.js 없음): main.ts(로그인·탭·저장 막대) · editor.ts(JSON → 입력칸) · schema.ts(이름·범위) ·
                 brain_tab.ts(두뇌 손잡이·예상 행동) · brain_graph.ts(MLP 노드 그래프, 캔버스 — RC-038) · training_tab.ts(봇 유형·학습, RC-039) · users_tab.ts(회원·기록·비밀번호 초기화, RC-040) · overview_tab.ts · state.ts · dom.ts · admin.css
public/          그대로 dist/ 로 복사: manifest.webmanifest, sw.js(캐시 없음), icons/(scripts/make_icons.ts 로 생성), images/splash_battle.webp(첫 화면 그림, 사용자 제공)
  net.ts / sound.ts
scripts/         dev.mjs(서버+Vite), sim.ts(봇 시뮬), smoke.ts(접속 → 착지 → 점프 테스트), make_icons.ts(앱 아이콘 PNG),
                 train_bots.ts(봇 두뇌 학습: 기본 = 따라 하기 → 진화, --type = 유형 두뇌 진화·짝 비교·보고서, 작업자 스레드 bot_worker.ts),
                 bench_bots.ts(두뇌 vs 규칙 반반 대결), bot_lab.ts(공용: runMatch 자리별 두뇌·botScore 목표 무게)
.github/workflows/train_bots.yml  봇 학습(RC-039): 수동 실행, 유형별 병렬, 결과 → training-results 브랜치
tests/core/      Vitest (data-map.test.ts, match.test.ts, economy.test.ts, bot_brain.test.ts)
tests/server/    Vitest (auth.test.ts, admin.test.ts — 서버 tsconfig 로 타입 검사)
```

## 좌표·방향
- 지면 XZ, 위 Y. 섬은 -550 ~ +550 (`map.size` 1100, RC-106). 앞 방향 = `(sin yaw, cos yaw)`. pitch 는 위가 + (최대 ±1.45rad).
- 미니맵: 오른쪽 = +x, 아래 = +z (지형 텍스처와 같음).
- 건물 좌표: 긴 축 A(`b.axis`), 짧은 축 B. 정면 = `b.front`(B 축 부호) 쪽에 문, 계단은 반대편(뒤) 벽을 따라 두 줄.

## 3D 판정 (D-002, RC-010)
- 장애물은 `y0`(바닥)~`h`(꼭대기) 높이를 가진 상자·원기둥·경사로. 건물 조각은 `b`(건물 번호)·`part` 를 가진다.
- 이동: `alt` = 발 높이. 서 있을 때(`vy = 0`) `stepHeight`(0.5m) 안에서 오르내리며 붙어 가고, 발밑이 비거나 점프하면 `vy` + 중력. 머리 위에 장애물이 있으면 못 오른다. 몸 높이(1.8m) 범위와 겹치는 장애물만 막는다(머리 위 바닥판 아래로는 지나감).
- 사격: 눈(자세 눈높이, `poseDims`)에서 yaw·pitch(+퍼짐) 방향 광선 → 장애물(경사로 제외)·땅(y=0)·사람 부위 캡슐 중 가장 가까운 것. 사람은 `src/core/hitbox.ts`(RC-056) — 머리 구·몸통·팔 2·다리 2 캡슐(자세·조준 각·든 것 반영), 넓은 원기둥으로 먼저 거른 뒤 정밀 판정, 먼저 맞은 부위 하나. 피해 = 무기 `headDamage` × 부위 배율(`player.hitbox.zones`), 저격 맨머리 한 방, 조끼는 몸통만.
- 근접: 높이 차 ≤ `meleeHeight` + 3D 시야. 줍기: 높이 차 ≤ `pickupHeight`(같은 층).
- 지연 보정(RC-059): `stepMatch` 에서 모든 사람을 움직인 직후(자기장 처리 전) 모든 사람의 위치·자세·조준 각을 `m.hist` 에 한 칸씩(0.5초). 사격 때 `rewindFor` = min(경기 시각 − input.vt, 0.35, rtt + 0.12 + 0.06)만큼 되돌린 상태(`rewound`, 두 칸 사이 보간)로 캡슐 판정. 벽은 그대로, 쏜 사람 위치는 지금. 봇은 0 → 난수·결과 그대로
- 3인칭 조준: 카메라가 어깨 너머라, 화면 가운데 광선이 맞는 지점을 구해 **눈에서 그 지점으로의 각**을 서버에 보낸다.

## 한 틱 (`stepMatch`)
수송기 이동 → 봇 생각(입력 채움) → 플레이어별: 액션(줍기·장전·회복·교체·점프) → 이동(stepBody) → 타이머 → 사격·근접 → 자기장 진행·피해 → 종료 판정(생존자 1명 이하 또는 사람 전원 탈락).
이벤트(`shot`·`melee`·`hit`·`kill`·`itemAdd/Del`·`zone`·`jump`·`land`…)는 `m.events` 에 쌓이고 서버가 스냅숏마다 꺼낸다.

## 네트워크 (D-009, 프로토콜 v17)
- C→S: `hello{v,name,client{kind:web|app,device:pc|mobile}}`, `ready{ready}`, `spectate`, `leave`, `input{seq,mx,mz,yaw,pitch,fire,sprint,act?,pose?,vt?}`(vt = 화면이 다른 사람을 그리던 경기 시각, RC-059)·`pong{n}` (30Hz, pose = 원하는 자세 1 앉기·2 엎드리기 — 서버가 `resolvePose` 로 정함, RC-054). `act` 의 `jump` 는 수송기 강하이자 땅 점프, `attack` 은 클릭 한 번(RC-055 — 근접·주먹은 클릭마다 한 번 휘두름, 30Hz 사이의 짧은 클릭도 놓치지 않게 행동으로 보냄. 서버는 `tapInterval` 안의 클릭을 1방까지 저장)
- S→C: `welcome{v,id}`, `ping{n,rtt}`(2초마다, 받으면 바로 pong — 서버가 왕복 지연을 재 지연 보정 상한에 씀, RC-059), `lobby{players[{id,name,state,client?}],countdown,matchRunning,maxPlayers,match}`, `start{seed,roster[{id,name,color,bot,client?}],items,you,plane}`, `snap{time,phase,alive,plane,zone,p[],ev[],me?}` (RC-056: `ev` 의 shot 에 `part` = 맞은 부위 0 머리·1 몸통·2 팔·3 다리·−1 빗나감, kill 에 `head`), `end{winner,reason,results}`, `gear{kind,ref,trait}`(RC-062 — 방금 주운 장비의 정체, **주운 사람에게만**. 봇에겐 없음). `start.roster[].fist` = 주먹 특성(모두에게 공개). RC-064: `ev` 에 `gearFx{id,fx: dry·jam·break·teleport}`, shot·melee 의 `fx`(boing·plead·loud), kill 의 `trait`(처치 때 무기 이름 공개). 바닥 아이템(`start.items`·`itemAdd`)에는 특성이 없고, 죽은 사람이 떨어뜨린 장비만 `trait` 가 붙어 공개
- `snap.p` 는 사람마다 12칸: id, x, z, alt, yaw, hp, life, weapon, armor, pitch(조준 상하 각 — 머리·총 방향 표시), pose(0 서기·1 앉기·2 엎드리기), fx(병맛 장비 연출 비트 1 무지개·2 반짝·4 조용한 발·8 큰 발, RC-065)
- `snap.me`(나에게만): ack·소지품(총 칸 `trait`·`meleeTrait`·`fistTrait` — 내 장비 특성, RC-062)·장전/회복 진행·처치·`vy`(점프 중 보정용)·`pose`(자세 보정용)·`pick`(줍는 중 남은 초, RC-058)
- 지도는 보내지 않는다: 양쪽이 `generateMap(seed)` 로 같은 섬을 만든다 (테스트로 보장).
- 아이템은 `start` 에 전체(좌표 cm 반올림, 약 190KB → 압축), 이후 `itemAdd/itemDel` 이벤트로 변경분.
- 첫 안전 구역: 시작 후 `zone.firstRevealSec` 동안 `snap.zone` 의 목표를 현재 원으로 보낸다(클라가 미리 알 수 없음).
- 서버는 사람마다 입력 큐에서 틱당 1개 소비, 비면 직전 입력 유지. 큐 6개 초과 시 오래된 것 버림(액션은 보존).
- 클라: 예측 → 스냅숏 `me.ack` 이후 입력 재적용(위치·높이·vy) → 2m 이내 오차는 화면에서 부드럽게 흡수.

## 성능 (2026-12-07 측정)
- 서버 시뮬: 100명(봇) 틱당 약 0.05~0.1ms, 한 판 9~10분
- 스냅숏 약 4KB(100명) × 15Hz × 접속자 수, 시작 메시지 약 190KB(압축 전)
- 클라이언트: rAF 콜백 JS 약 9ms (자동화 Chrome, 100명, 건물 약 300채·장애물 약 1만 2천 조각). 건물·소품·나무는 칸마다 메시 하나(RC-180), 먼 아이템(120m)·사람은 그리지 않음
