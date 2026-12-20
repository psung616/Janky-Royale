# 세션 인수인계

새 세션(또는 새 PC)은 여기서 시작한다. 작업을 마치면 갱신한다. 지난 이력 전체는 `docs/requirements/CHANGES.md`.

## 새 PC 에서 이어 하기
1. Node 24 설치 → `git clone https://github.com/psung616/Janky-Royale.git janky_royale` → `cd janky_royale` → `npm ci`
2. `npm run check` — 타입 3종 + 테스트 72개 통과 확인
3. `npm run dev` → http://localhost:5173/?mute 로 한 판 (자동 테스트는 항상 `?mute`)
4. 이 문서의 "다음 할 일" 부터. Claude Code 는 `CLAUDE.md` 의 **사용자 작업 규칙**을 따른다 — 작업마다 `docs/process/orchestration.md`(브리핑 → 승인 → 구현 → `task-verifier` 독립 검증 → 영역 문서 갱신)
- 이전 PC 의 Claude 메모리는 따라오지 않는다 — 필요한 규칙은 모두 `CLAUDE.md` 에 옮겨 두었다
- 이전 게임 백업 `../claude_game_bungbung/` 은 원래 PC 에만 있다 (저장소에 없음, 이 게임과 무관)

## 현재 상태 (2026-12-21, v0.5, 마지막 변경 RC-115 사람 탄 퍼짐 ×0.5 — RC-114 사람 조준 보조 — RC-113 가입 인증메일 정상 확인 기록 — RC-112 PPO 기본 두뇌 도전(채택 안 함·잠시 중단, --anchor 도구) — RC-111 PPO 두뇌를 공격형 봇(30%)에 채택 — 플레이 피드백 설계(RC-101) 진행 중)
| 영역 | 상태 |
|---|---|
| 첫 화면 | 로딩 화면(index.html 인라인 CSS) → 전장 인트로(사용자가 준 실사풍 그림 `public/images/splash_battle.webp` + 천천히 줌·섬광·먼지·비네팅·필름 그레인, 약 3초·누르면 넘어감, 로고가 패널 자리로 이동) → **2.5D 장면 배경**(RC-055: 하늘·먼 섬·가까운 소품 3겹이 마우스에 따라 시차 이동, 첫 화면·회원 메인·대기실 — `public/images/bg/`) → 게스트 첫 화면(RC-051: 왼쪽 정렬 패널·🎲 혈압마라톤식 랜덤 닉네임·글자 수·접속 중 스피너, 오른쪽 위 서버 상태·음소거, 오른쪽 아래 새 소식·버전·개인정보/약관/문의). **배경음악** 콘셉트 6곡 × 페이지 3곳(첫 화면·회원 메인·대기실), 어드민 '음악' 탭에서 선택(재배포 없이 `/api/status` 로 적용) |
| 매치 | **방 여러 개**(RC-066, `server/rooms.ts`): 빠른 매칭 = 자리 있는 대기실 → 수송기가 8초 넘게 더 나는 방(봇 자리 이어받기) → 새 방(동시 방 수 최대 `match.maxRooms` 3, 어드민 전역) → 꽉 차면 곧 끝날 방에서 기다림. 사람 없는 방은 닫힘. **친구 방**(RC-067): 시작 → 고르기 화면(빠른 매칭·친구 방 만들기·코드 참가), 6자리 코드·초대 링크 `?room=코드`, 방장이 봇 채우기 선택·시작(3초 뒤), 빠른 매칭에 안 나옴. 방마다: 대기실(상태 목록·준비·관전·나가기 — 자동 시작 없음, 전원 준비 시 3초 뒤, RC-102) → 수송기 → 강하 → 파밍 → 자기장 6단계 → 결과. 경기 인원 기본 50명(어드민 '경기 인원'으로 전역 조정 2~100, RC-050), 빈 자리 봇 `[BOT]n`. 사람이 모두 탈락·나가면 즉시 종료. Esc → 나가기 |
| 섬 | 1100m(RC-106, 예전 1600m), 마을·도시·공단 12곳, 건물 약 185채 5종(주택·상가·창고·사무실·12~22층 아파트), 매치마다 시드로 생성(서버·클라 같은 섬) |
| 건물 | core 가 조각(벽·층 바닥·계단 경사로·난간·지붕 덮개·옥상 기계실/물탱크)으로 생성. 정면 1층 문, 뒤쪽 꺾인 계단으로 옥상까지(평지붕), 층마다 아이템 |
| 이동 | 걷기 4.5 / 달리기(Shift) 8.5 m/s, 점프(Space, 약 1m), 계단 오르내리기, 중력 낙하, 지붕·옥상 착지. **방향별 속도**(RC-058): 달리기는 앞 50° 안만, 옆 0.85·뒤 0.6배, 줍기 0.25초(RC-102, 느려짐)·무기 꺼내는 시간 0.4~0.8초. **자세**(RC-054): C 앉기 2.7 m/s · Z 엎드리기 1.2 m/s(눈높이·맞는 몸 높이·탄 퍼짐·발소리가 자세별, `src/core/posture.ts`, 수치 `match.player.postures`, 스위치 `match.features.postures`) |
| 전투 | 3D 사격(위아래 조준, 눈높이에서 광선, 높이 엄폐). **피격 부위**(RC-056): 머리 구·몸통·팔·다리 캡슐(`src/core/hitbox.ts`, 자세·조준 각·든 것 반영), 피해 = 무기 머리 피해 × 머리 1·몸통 0.5·팔다리 0.25, 조끼 = 몸통만, K14 저격총 맨머리 한 방, 무기 이름 K 시리즈, 개발 서버 `?hitbox` 로 캡슐 보기, 근접 무기 3종 + 주먹(RC-055: 클릭마다 즉시·모션 캔슬 연타, 주먹 최소 0.15초·1방 저장, 누르고 있으면 0.45초), 방어구·회복 |
| 카메라 | 3인칭 숄더뷰(RC-026, 수치 `camera_config.ts`·설정 메뉴): 세로 fov 55·뒤 2.6m·오른쪽 어깨 0.7m·카메라 +0.2m(RC-028), 우클릭 누름 = 견착(fov 40·1.4m), 짧게 = 조준(1인칭 가늠쇠, RC-103 — 좁은 퍼짐은 0.2초 유지 뒤, RC-105), Q 어깨 전환, 벽 충돌 부드럽게 당김(최소 0.6m)·가까우면 서서히 반투명·잎 반투명. 1인칭 손 = 스킨 팔 + IK·bob·sway(`first_person.ts`). 조준점 = 탄착(눈에서 카메라 광선 명중점으로 각도 계산, 서버 그대로) |
| 자기장 | 첫 안전 구역은 시작 60초 뒤 공개(서버가 숨김), 섬을 다 덮는 동안 벽 숨김 |
| 봇 | 문으로 건물 1층 출입, 3D 시야, 위아래 조준, 바깥 땅에 착지. 계단은 못 오름. **MLP 두뇌**(RC-036, D-016): 0.2초마다 상황 35개 숫자 → 행동 10종(RC-108: 숨은 적 기억 8초 — 총 있는 봇만 마지막 본 자리로, 기억 입력 2개는 PPO 전까지 가중치 0 / RC-073: 장비·자세 입력, 앉아서 싸우기·엎드려 버티기, 주운 장비는 botValue 로 판단·꽝은 버림, 근접 클릭 연타 — `bot_brain.ts`, 가중치 `data/bot_brain.json`, 학습 `npm run train:bots`, 비교 `npm run bench:bots`). 봇마다 성격(공격성·신중함·실력). **봇 유형**(RC-039): 공격형 30%·균형형 50%·생존형 20%, 유형마다 손잡이·학습 목표·두뇌(`data/bot_type_brains.json`, 없으면 기본 두뇌 — **RC-111: 공격형 = PPO 강화학습 두뇌·손잡이 없음**, 균형형·생존형 = 기본 두뇌). 두뇌 파일이 비거나 `brainShare` 밖이면 규칙 AI. 두뇌는 RC-073 에 50명·장비 켠 판에서 재학습(진화가 잘 안 돼 따라 하기 결과 채택 — bots B18) — 성능 기록·알려진 이슈는 `docs/areas/bots.md` |
| 어드민 | `/admin` 별도 페이지(RC-037, D-017): 환경변수 관리자 로그인, 탭(현황·경기·무기·아이템·봇·봇 두뇌·봇 유형·학습·경제·스킨·음악·회원 — 자세한 동작·알려진 이슈는 `docs/areas/admin.md`), 값마다 '다음 경기'/'재배포' 표시, 저장 = 검사 → 다음 경기부터 + GitHub 커밋(서버만 쓰는 값은 `[skip render]`, 화면 값은 경기 끝난 뒤 → 재배포). 봇 두뇌: 노드 그래프(실제 상황의 신호 흐름·연결 세기, RC-038)·비율·실력 폭·행동 성향·성격 영향·예상 행동 막대·가중치 교체. 봇 유형·학습 탭: 유형 카드, GitHub Actions 무료 학습 시작·진행·결과 비교·적용(RC-039, D-018). **Render 환경변수는 아직 안 넣음**(P6-16b) → 배포는 임시 계정 admin 으로 켜짐(RC-075, 위험은 admin A23 — 저장은 메모리뿐) |
| 웹·앱 | 웹 브라우저 + 홈 화면 앱(PWA: manifest·sw.js·아이콘). 모바일은 터치 조작(조이스틱·시점 끌기·버튼), 세로·가로 모두 플레이(RC-047: 세로는 시야각 넓힘·HUD 재배치·메인 화면 아래 탭 막대. RC-057: 세로 경기 화면 = 아래 끝 한 줄에 체력·무기 3칸(누르면 바꿈)·소지품, 그 위 오른쪽 엄지 버튼, 카메라 조금 멀리 — `style.css` 맨 아래 블록·`camera_config.ts` portrait*). 첫 화면엔 조작법·감도 설정을 띄우지 않음(RC-048: 설정 탭·Esc 메뉴에서만). 서버 로그에 접속 환경 `(웹·PC)`/`(앱·모바일)`, 화면(대기실·처치 알림·결과)에 🖥️/📱 |
| 조준·시점 | **조준 보조**(RC-114): 총을 들면 조준점 근처의 보이는 적 몸통 쪽으로 끌림 + 몸 위에서 회전 감속(어드민 경기 탭 `aimAssist`·재배포 없이, 개인 0~100% 감도 옆, 휴대폰·견착 더 셈 — `src/core/aim_assist.ts`). **사람 탄 퍼짐 ×0.5**(RC-115, 서버 fire, 봇 ×1, 어드민 `humanSpreadMul` 재배포 없이). 마우스 = 화면 회전(FPS/TPS). 캐릭터 머리·상체·팔·총이 조준 상하 각을 따라감, 몸 방향 = 실제 총알 방향. 마우스 원본 입력(unadjustedMovement)·튀는 값 무시. 감도 슬라이더(마우스·터치, 타이틀·Esc 메뉴) |
| 렌더링 | ACES 톤매핑·sRGB·하늘 돔+구름+지평선 먼 섬 띠(`sky.ts`, 안개 색 = 지평선 색, 띠 RC-055)·코드로 만든 하늘 환경맵·해(플레이어 주변 그림자, 1칸 맞춤)+반구광+옅은 보조광 (`lighting.ts`). 화질 낮음/중간/높음 + 개별 옵션(`gfx_presets.ts`), 높음은 주변광 차폐 후처리(`post.ts`). FPS 표시 `?fps`(`perf_overlay.ts`) |
| 회원 | 이메일 인증번호 가입·로그인(아이디/이메일)·아이디 찾기·비밀번호 재설정 (`/api/auth/*`, D-013). 게스트도 가능. 회원 경기 기록(판수·1등·처치·최고 순위 + 최근 20판, RC-040) — 게임 '내 계정'·어드민 '회원' 탭(관리자 비밀번호 초기화 = 재설정 링크, 비밀번호는 안 보임). 저장: `DATABASE_URL` 이 있으면 Neon Postgres(RC-041, D-019), 없으면 `.data/accounts.json`. Render 에 `DATABASE_URL` 연결됨(2026-12-08, 마이그레이션 001·002 — RC-045, **003·004 — RC-063**: 경기·결과·통산 누계·코인 원장·보유 스킨 표에 쓰기 시작, 읽기는 아직 `data`). 메일: `MAIL_PROVIDER`(brevo|resend)·`MAIL_API_KEY`·`MAIL_FROM` 이 있으면 실제 발송(RC-046, D-021), 없으면 서버 콘솔(개발 중엔 화면에도 인증번호) |
| 상점 | 로그인 → 메인 화면(home.ts, 사이드바 오른쪽 맨 위 가로 막대에 게임 이름, 위아래 끝까지 이어진 왼쪽 사이드바: 맨 위 GAME START · 가운데 🛒 상점·🧠 AI 연구소(RC-110) · 아래 ⚙️ 설정·👤 내 계정). 경기 보상 코인(참가·처치·순위, 90초 전 이탈 0, `data/economy.json`) → 스킨 11종(모두 기본 캐릭터로 시작, 체형·얼굴·머리·옷 종류·모자·하네스·탄입대·권총집 등 — `outfit.ts`) 구매·장착, 캐릭터 카드 + 3D 미리보기. 장착 스킨은 경기에서 다른 사람에게도 보인다 (D-014) |
| 네트워크 | 프로토콜 v26 (RC-103: 입력 ads 1 견착·2 조준 / RC-088: 차 줄 +연료·뿜는 중(12칸)·SelfState veh +연료 / RC-086: 시작 메시지 vehicles·스냅숏 v = 바뀐 차만·SelfState veh·사건 vehEnter/vehExit/vehHit/vehBoom / RC-072: 사건 ufo·시작 메시지 ufos / RC-070: 클라이언트 inv(가방 drop·use·swap)·SelfState weapons[].brk·used·negate·vestHits·meleeHits·사건 drop / RC-069: SelfState weapons[].magTrait·ammoQ·healRef·buff·hot / RC-068: lobby.hold — 서버 업데이트 대기 중 새 경기 멈춤 / RC-067: hello.join·begin·roomBots·lobby.friend·notice / RC-066: lobby.room 방 번호·`roster` 메시지(경기 중 봇 자리를 사람이 이어받음) / RC-065: snap 사람마다 12칸(+장비 연출 비트 1 무지개·2 반짝·4 조용한 발·8 큰 발)·SelfState 헬멧·조끼·신발 특성과 신발 상태(burst·mv·shoeRoll) / RC-064: 사건 `gearFx`·shot/melee `fx`·kill `trait` / RC-062: `gear{kind,ref,trait}` 주운 사람에게만·SelfState 장비 특성·roster.fist·죽어서 떨어진 장비만 item.trait / RC-059: 지연 보정 — input.vt·ping/pong, 서버가 0.5초 위치 기록에서 쏜 사람이 보던 시점으로 되돌려 판정, 상한 min(0.35초, 핑+0.18) / RC-058: SelfState.pick / RC-056: shot 사건 part·kill 사건 head / RC-055: 행동 attack = 클릭 한 번 / RC-054: input.pose·snap 사람마다 11칸(+pose)·SelfState.pose / v9 까지: roster.skin, reward 메시지, hello.token = 회원 토큰, snap 에 조준 상하 각, hello.client = 웹/앱·PC/모바일, lobby·roster 에 client, input.pitch, SelfState.vy). 30Hz 틱 / 15Hz 스냅숏, 예측·보정·보간. 큰 메시지만 압축 |
| 검증 | `npm run check` 통과(테스트 435개, 2026-12-21), 봇 100명 시뮬 9~10분·틱당 0.05~0.1ms, 연기 테스트 점프 1.07m, 브라우저 rAF JS 약 9ms, LAN 접속 확인(`npm start` + 방화벽 Node 허용) |

### 사람이 아직 확인 못 한 것
- **RC-016 시점 체감** — 실제 마우스로 움직임이 자연스러운지, 기본 감도(1.00× = 0.0025 rad/px)가 적당한지, 옆에서 본 캐릭터 고개·총 각도. 3인칭 실내 카메라, 점프 체감 — **실제 플레이 필요**
- 두 PC 동시 접속 플레이, 사람이 죽어서 끝나는 결과 화면(단위 테스트만)
- 터치 조작은 헤드리스 Chrome 모바일 흉내(780×360)로 화면 배치만 확인했다 — 실제 손가락 조작감·감도·성능은 휴대폰에서 확인 필요. PC 에서는 `?touch&mute` 로 화면 확인 가능
- 앱 설치는 HTTPS 필요 → 배포 주소 https://janky-royale.onrender.com 에서 휴대폰으로 '홈 화면에 추가' 해서 `(앱·모바일)` 로그가 찍히는지 확인

## 다음 할 일
- ◐ **조준 보조(RC-114, 2026-12-21)** — 👤 실제 PC·휴대폰 경기에서 붙는 느낌 확인(너무 세거나 약하면 어드민 경기 탭 `조준 보조 *` 또는 개인 설정). ✅ 사람 탄 퍼짐 ×0.5(RC-115, 어드민 `사람 탄 퍼짐 배율`). 👤 실제 경기에서 맞히는 느낌·봇이 너무 쉬운지 확인(bots B24)
- ◐ **플레이 피드백 설계 수정(RC-101, 2026-12-10)** — `docs/design/playtest_fix_plan.md` 가 우선. 순서: ✅ ① 줍기·시야각·나가기·대기실(RC-102) ✅ ② 사격 3방식(RC-103, v26) ✅ ③ 바닥 이름 공개(RC-104) ✅ ④ 맵 1100m·아이템 2배(RC-106) ◐ ⑤ ✅ ⑤a 봇 기억(RC-108) · ✅ ⑤b PPO(RC-109·111, D-023): 도구 완성, **RC-111 에 공격형 봇 두뇌로 채택**(보상 = botScore 분해, 300반복) — `python training/ppo/train.py --iters 300 --workers 7 --gamma 0.998 --reward survive=1.2`(Python 3.12·torch 2.15 CPU 를 이 PC 에 설치함, 다른 PC 는 `training/ppo/requirements.txt`). 기본 두뇌는 지도학습 그대로(PPO 는 순위가 나빠져 기본으론 안 씀). 다시 돌릴 땐 bots B22(평가 잡음) 먼저 · ⏸ **RC-112 기본 두뇌 교체 도전 — 채택 안 함, 사용자 결정으로 잠시 중단(2026-12-11)**: run6(생존 2.4·`--anchor 0.1`)·run7(생존 4.0·anchor 0.03) 모두 점수 +0.01~0.03 에 순위 0.2~0.4 나빠짐(수치 bots.md §4·CHANGES RC-112). **이어 하기**: 사용자가 다시 시작하라고 하면 ① 방법을 선택지로 묻기 — 순위 보상 더 키우기(survive 6~8)·반복 500·보상에 순위 변화 직접 넣기·기본 두뇌는 그대로 두고 균형형/생존형 유형 두뇌만 PPO 로 ② 학습 `python training/ppo/train.py --iters 300 --workers 7 --eval-every 20 --gamma 0.998 --reward survive=값 --anchor 값 --max-place-drop 0.3 --no-save`(약 45분, 결과 `training/ppo/runs/best.json`) ③ 채택 전 확인 3가지: 처음 보는 48판(800001~, 자리 바꿈)·`npm run bench:bots -- 24`(지금 1.083·순위 24.4)·실제 게임 구성 16판 유형별(지금 균형형 0.935·24.2, 생존형 0.879·24.5) — 모두 점수↑·순위 +0.3 안일 때만 · ✅ RC-110 AI 봇 소개: README '🧠 AI 봇'·`docs/ai_bots.md`·회원 메인 '🧠 AI 연구소' 탭 — 두뇌를 바꾸면 세 곳 수치도 같이
- ◐ **지형 높낮이·병맛 차량(RC-081 요구사항 `docs/design/terrain_vehicle_plan.md`)** — ✅ T1 높이맵·이동·건물 받침대·문 앞 경사로(RC-082) · ✅ T3 총알·시야·소리 지형 가림·봇·고리·미니맵(RC-083). ✅ **`features.terrain` 켬**(RC-090, 사용자 결정 "켜고 봇 재학습" — 재학습 2회 모두 출발점보다 나은 후보가 없어 두뇌는 RC-073 그대로, sim·bench 정상). 테스트는 `tests/setup_flat.ts` 가 평지로 고정(지형 테스트는 스위치를 직접 켬). ✅ T2 땅 색(RC-084). 👤 켜면 휴대폰에서 땅 메시(삼각형 +32만) 속도 확인. ◐ **V1 카트**: ✅ V1a core(RC-085) · ✅ V1b 통신·화면(RC-086 — 프로토콜 v24·운전자 예측·카트 모델·손잡이 IK·카메라·안내·소리, `features.vehicles` 꺼 둠, 로컬 확인은 data/match.json 에서 켜고 `?bench=medium&mute` 후 `__game.localNet.match` 로 카트 옆에 옮겨 F) · ✅ V1c 봇 차 피하기·이어받은 봇 내리기·어드민 라벨(RC-087) · ✅ **V2 로켓 사무실 의자**(RC-088 — 연료·자동 분사·앉은 자세·불꽃·로켓 소리, 운전자 몸 벽 검사, 프로토콜 v25). ✅ **차량 스위치 켬**(RC-089, 사용자 결정 "V2 끝나고 같이"). 👤 배포 주소에서 카트·의자 타 보기(휴대폰 포함 — 조작감·속도·그리기 부담). 끄려면 어드민 경기 탭 `병맛 차량 켜기`(재배포 범위)
- ◐ **성능 점검(개선 계획 8단계, RC-077)** — 측정 모드 `?bench=high&mute`, 기록 `docs/design/performance.md`. '높음' AO 최적화(23 → 30~37fps, 이 PC). ✅ 아이폰 '낮음' 60fps(화면은 원인 아님). RC-078 서버 계측(`/api/status` perf) → Render 무료 순간 멈춤(틱 66~103ms)·경기 시작 2.2초 멈춤 확인, RC-079 보간 자동 조절(0.12~0.25초). 👤 휴대폰 실제 경기에서 버벅임이 줄었는지 확인. RC-080 무료 서버 최적화(경기 미리 만들기·스냅숏 문자열 한 번·Node 메모리 옵션·방마다 봇 수 자동 botBudget 70·동시 방 2). 유료 서버는 쓰지 않음(사용자 결정) · ✅ '높음'에서 AO 뺌(사용자 선택)
- ◐ **방 여러 개(RC-066·067·068)** — 1단계(빠른 매칭·수송기 이어 타기·동시 방 수 3)·2단계(친구 방)·3단계(어드민 방별 현황·재배포 대기 중 새 경기 멈춤·강제 커밋) 완료. 👤 배포 주소에서 두 기기로 수송기 합류·새 방·친구 방 초대 링크(카카오톡 공유) 확인
- **진행 순서(2026-12-09 사용자 확정)**: ① 첫 화면 완성도(RC-051, `title_screen_plan.md`) → ② 병맛 장비 구현 A1~H (`docs/design/gear_design.md` §10 — 단계마다 `features` 스위치로 꺼 두고 main, 단계 끝날 때마다 사용자에게 보고·확인). 설계서의 확정 내용이 quality_plan 9~13단계·'기획 결정 모음'보다 우선
- **작업 절차**(RC-052, 사용자 지시): 모든 작업은 `docs/process/orchestration.md` — 브리핑에 영역 문서(`docs/areas/bots.md`·`admin.md`)의 알려진 이슈를 대조, 커밋 전 `task-verifier` 독립 검증
- ✅ 봇 재학습(P6-15d): RC-073 에 50명 기준 재학습 (B1·B2 해결, 진화 개선은 B18)
- ✅ 첫 화면 완성도(RC-051) 구현 완료. 👤 `public/privacy.html`·`terms.html` 본문은 사람이 작성
- ◐ **병맛 장비 A1 자세(RC-054) 구현 완료 — 👤 사용자 확인 대기**(실제 PC·휴대폰 조작감, 캐릭터 자세 모양). 확인되면 다음은 **A2 피격 부위**(`gear_design.md` §2·§10 — 머리 높이 임시값을 캡슐로 바꿈, 엎드린 몸 방향 반영)
- ✅ 2.5D 배경(RC-055): 사용자가 준 그림 4장을 넣음(D-005 예외). 더 큰 그림을 받으면 `python3 scripts/make_bg_layers.py <원본 폴더>`(파일 이름은 `docs/design/bg_image_prompts.md`) → 장면 배치는 `splash.ts` SCENE_LAYERS
- ◐ 주먹 연타(RC-055) 구현 — 👤 실제 PC·휴대폰 손맛 확인 대기
- ◐ **A2b 이동·줍기·무기 보정(RC-058, 사용자 추가 단계)** — 👤 실제 PC·휴대폰 달리기 체감 확인 대기
- ◐ **DB 2·3단계(RC-063)** — 배포되면 서버가 시작할 때 003·004 를 자동 적용. 👤 Neon 콘솔에서 `jr_matches`·`jr_coin_transactions` 에 회원 경기 뒤 줄이 생기는지 확인. 다음 DB 단계(005 세션 표 고치기·006 data 지우기)는 사람이 시작을 정함
- ◐ **D 신발·헬멧·조끼(RC-065)** — 헬멧 9·조끼 9·신발 12종, 방어구 = 머리·몸통 따로, F 로 바꿔 입기, 빠른 신발도 벽을 못 뚫게 0.4m 걸음 나눔. 같은 스위치로 꺼 둠
- ◐ **E 회복·탄약(RC-069)** — 회복 10·탄약 8종, H 키 자동 선택(정상 → 병맛 → 카페인), 병맛 탄약은 다음 장전 탄창 하나에 붙음. 같은 스위치로 꺼 둠. 👤 확인 대기
- ◐ **F 화면(RC-070)** — 줍기 카드(2초, 꽝 도장·희귀 반짝), 가방(Tab·휴대폰 가방 버튼, 효과 문장 자동 생성, 버리기·쓰기·칸 바꾸기). 같은 스위치로 꺼 둠. 👤 스위치를 켠 실제 경기에서 가방 조작감 확인 대기. ✅ G 완료(RC-072)
- ◐ **H 봇(RC-073)** — 병맛 장비 A1~H 모든 단계 구현 끝. 봇이 주운 장비를 판단(꽝 버림·나쁜 장비 바꿔 입기), 앉기·엎드리기, 클릭 연타, 50명 재학습. ✅ 장비·보급 스위치 켬(RC-074, 2026-12-10 배포). 👤 ② 봇 근접이 세졌는지(주먹 처치 2 → 11.7/판, 어드민 '근접 클릭 간격'으로 조정) ③ 진화 학습을 더 돌릴지(B18, GitHub Actions 판 수↑)
- ◐ **G UFO 보급상자(RC-072)** — 자기장 2·4단계 기다림에 다음 안전 구역 안 빈 땅으로 UFO 가 상자(희귀·외계 총 + 탄약·입을 것·구급상자)를 내림. `features.supplyDrop` 스위치(RC-074 에 켬, 내용의 특성은 `features.gear` 도 켜야). 👤 두 스위치를 켠 실제 경기에서 연출·소리·봇 몰림 확인 대기. RC-071(서서 총 든 두 손 IK)도 확인 대기. ✅ H 완료(RC-073)
- ◐ **B 장비 공통(RC-062) + C 무기 접두사(RC-064)** — `features.gear` 스위치로 **꺼 둔 채** main. 켜면 특성(정상·병맛·희귀·꽝)과 그 효과(탄 걸림·뿅·통관 대기·고장·머리 판정·밀어내기·자리 바꾸기·순간이동 등 효과 부품 29개)·자리마다 덤·총 옆 탄약 1~2·탄약 자동 줍기·주운 사람에게만 정체·죽어서 떨어진 장비 공개·처치 알림에 무기 전체 이름. 👤 확인 대기. 다음은 **D 신발·헬멧·조끼**(§5·§6)
- ◐ **조준점 고르기(RC-060)·전체 화면(RC-061)** — 👤 실제 화면에서 조준점이 잘 보이는지, 휴대폰에서 전체 화면이 켜지는지(아이폰은 '홈 화면에 추가' 안내) 확인 대기
- ◐ **A3 지연 보정(RC-059)** — 👤 배포 주소에서 움직이는 적이 조준점대로 맞는지 확인 대기. 다음은 **B 장비 공통**(`gear_design.md` §1·§10 — data/gear.json·특성·주운 사람에게만 gear 메시지·바닥 생성)
- ◐ **A2 피격 부위(RC-056) 구현 — 👤 사용자 확인 대기**. 봇 명중률이 떨어져 자기장 사망이 늘었다(`docs/areas/bots.md` B13)
- **개선 계획 진행 중**: `docs/design/quality_plan.md` (사용자 작성, 1~13단계 + 기획 결정 모음 + 부록 A 장비 이름). 규칙: 한 번에 한 단계, 계획 → 사용자 승인 → 구현 → 같은 위치 전/후 캡처 비교 → 단계별 커밋. 진행: 1단계 완료(RC-027), 2단계 완료(RC-028), 3단계 완료(RC-029: 맨손 자세·재질 구분·스킨 색 / 손·머리·얼굴·옷 디테일·LOD 3단 / 자세 보간·걸음새·쓰러짐 0.8초) , 4단계 완료(RC-030: HUD CSS 변수·미니맵 오른쪽 위·선명한 지역 이름·킬로그 4줄+아이콘·가운데 안내 줄·작은 핫바·휴대폰 버튼 재배치) , 5단계 완료(RC-031: 명중 표시 머리 구분·데미지 숫자(기본 꺼짐)·총구 화염·조각·맞은 방향 호·카메라 흔들림·처치 알림·1등 화면·무기별 총소리·발소리·좌우·음량 설정 — feedback.ts·fx.ts·fx_settings.ts) , 6단계 완료(RC-032: 땅 얼룩·2겹 흙길·나무 4종(칸별 묶음)·창문 8변형·문틀·풀숲·덤불·울타리·전봇대·드럼통, 판정 없는 장식만 — environment.ts·terrain.ts·trees.ts·foliage.ts·props.ts) · 7단계 완료(RC-034: 수송기 모델 aircraft.ts·탑승 인원/남은 시간·엔진/바람 소리(sound.setLoop)·고도 막대·속도선·날개형 낙하산 chute.ts(0.6초 펴짐)·착지 먼지·착지 자세 — drop.ts) · 사용자 요청 RC-035: PC 미니맵 오른쪽 아래(휴대폰은 버튼 자리라 오른쪽 위 그대로), 킬로그는 생존 수 바로 아래 → **다음은 8단계(성능 점검·최종 확인) 계획부터**. 승인된 계획은 CHANGES RC-029 와 직전 대화 기준. 핫바·다리 겹침은 4단계에서 핫바를 작게. TRELLIS.2 는 나중에 온라인 데모로 품질만 보고, 쓰면 소품·총 용도 + D-005 일부 변경을 그때 결정(설치 안 함). 사용자 요청으로 Q/E = 왼쪽/오른쪽 어깨 시점, 줍기 F, 수송기·낙하 시점 끊김 수정(틱 사이 보간)
  - 기획 결정 모음(항상 지킴): 병맛은 무기 이름·성능으로만, 그래픽·캐릭터는 진지하게(D-005 기본 도형, 비율 사실적). 9~13단계(지형·부위 판정·접두사 무기·신발·인벤토리)는 서버 수정 → 바꿀 서버 파일을 계획에 쓰고 승인
  - GLB 캐릭터 안(D-015 초안·glb_skin_plan)은 이 계획의 'D-005 유지'에 따라 폐기(커밋 안 하고 지움)
- ✅ 회원 DB 켜기(P6-13d): Render 에 `DATABASE_URL` 넣음(2026-12-08), 운영 DB 에 마이그레이션 001·002 적용 확인
- ✅ 메일 켜기(P6-13b): Render 에 Brevo 환경변수 3개 연결(2026-12-09). 2026-12-10 발송 실패 원인은 Brevo API 키 IP 차단(401 "unrecognised IP", Render 무료 서버의 나가는 IP 공용·바뀔 수 있음 — RC-075). 사용자가 Brevo Authorised IPs 차단을 끈 뒤 **배포 주소에서 가입 인증메일 수신·가입 완료 확인(사용자 확인, 2026-12-21 기록, RC-113)**. 다시 실패하면 Render 로그 `[mail] 메일 발송 실패 (brevo 숫자)` 부터
0. 👤 **어드민 켜기**(P6-16b): Render → Environment 에 ADMIN_ID·ADMIN_PASSWORD(10자+)·GITHUB_TOKEN(이 저장소 Contents + Actions 쓰기) — 절차 `docs/process/DEPLOY.md`. 안 넣으면 배포 어드민은 꺼져 있음. 그 뒤 어드민 → 봇 유형·학습 → 첫 학습(P6-17b)
0. ✅ 배포 완료(RC-033, 2026-12-08): **https://janky-royale.onrender.com** — Render 무료, `main` push 마다 자동 재배포. 계정 파일은 재배포·잠들기 때 사라짐(DB 전까지), 가입 인증번호는 Render Logs 에만 찍힘
1. P6-07b 휴대폰 플레이테스트 (같은 와이파이: `npm start` 후 `http://<PC IP>:8787`) — 터치 감도 `touch.ts` LOOK_SENS, 버튼 위치 `style.css` `.tbtn.t-*`
2. P5-10 사람 플레이테스트 — 조준감, 봇 난이도(`data/bots.json` aimErrorRad·reactionSec), 두 브라우저 동시 접속. **RC-036 두뇌 봇 체감**(P6-15b): 쏘면서 물러나는 성향·맨손 돌격 거의 없음·후반 생존이 많음이 괜찮은지 → 바꾸려면 `scripts/bot_lab.ts` botScore 수정 후 `npm run train:bots`, 전부 예전 봇으로는 `brainShare` 0
3. 사람이 고를 다음 후보 (TASKS P6): 봇 계단 오르기, 창문(관통·넘기), 앉기·엎드리기, 경사로(계단) 총알 판정, 지연 보상(P6-01, 인터넷 플레이에 필요)

## 함정·주의
### 실행·환경
- 서버는 `node server/index.ts` 로 .ts 를 직접 실행한다(Node 24 타입 제거). import 에 `.ts` 확장자 필수, enum·parameter property 금지(`erasableSyntaxOnly` 가 잡아 줌)
- `data/*.json` 을 바꾸면 서버도 재시작해야 한다 (`npm run dev` 는 `--watch` 로 서버 코드 변경만 감지)
- `npm start` 서버는 dist 파일을 메모리에 캐시한다 → 다시 빌드하면 서버도 재시작해야 새 화면이 나온다
- Windows 에서 `npm run dev`/`npm start` 를 강제 종료하면 node 가 남아 8787 을 잡고 있을 수 있다 → PowerShell `Get-NetTCPConnection -LocalPort 8787 | % { Stop-Process -Id $_.OwningProcess }`
- 줄바꿈은 `.gitattributes` 로 LF 고정. Windows 에서 CRLF 경고가 떠도 커밋 시 LF 로 바뀐다

### 코드 구조
- 지도는 네트워크로 보내지 않는다. `generateMap`·`addBuilding` 의 RNG 호출 순서·이름 목록을 바꾸면 서버·클라 모두 바뀌니 같이 배포
- 건물은 조각 장애물(`o.b` = 건물 번호, `o.part`)로 core 가 만들고 클라이언트(`src/client/buildings.ts`)는 그걸 그린다. 사람이 설 수 있는 곳의 장식은 반드시 core 조각으로(보이기만 하면 카메라·사람이 파묻힌다 — RC-010 에서 겪음)
- 총알 광선(`raycast`)은 경사로(계단)를 통과한다
- 이동은 세로 속도 `vy` 를 갖는다(0 = 서 있음). 클라 예측 보정에 `me.vy` 가 필요 — Body 에 필드를 더하면 SelfState 에도 넣을 것
- 스냅숏의 '든 것' 번호는 `protocol.weaponIndex()` = 총 id 다음 근접 id 순서. `data/items.json` 의 순서를 바꾸면 클라이언트도 같이 배포
- 프로토콜을 바꾸면 `PROTOCOL_VERSION` 을 올린다 (지금 26). `scripts/smoke.ts` 의 hello 버전도 같이
- 자세(RC-054): 판정·예측이 쓰는 키·눈높이는 `poseDims(cfg, pose)` 로만 얻을 것(`cfg.eyeHeight`·`cfg.height` 를 직접 쓰면 앉은·엎드린 사람에게 틀림). 자세를 바꾸는 규칙은 `resolvePose` 하나를 서버(`match.ts`)와 화면(`main.ts` sendInput)이 같이 쓴다 — 한쪽만 바꾸면 예측이 어긋남. 충돌 높이는 일부러 자세와 무관. 엎드린 몸을 눕히는 회전은 `world.ts`(PRONE_BACK·PRONE_LIFT), 팔다리는 `humanoid.ts` applyStance. 새 기능 단계는 `match.features.*` 스위치로 끄고 켠다(화면도 읽으므로 재배포 범위)
- 첫 화면(RC-051): 배경음악 선택은 화면이 **번들이 아니라 `/api/status`** 로 받는다(그래서 `match.audio` 는 live 범위) — 화면 코드에서 `DATA.match.audio` 를 직접 쓰지 말 것. 곡을 더하면 `src/core/music_catalog.ts` MUSIC_TRACKS + `src/client/music.ts` TRACKS(같은 id, 테스트가 잡음). 랜덤 닉네임은 `nickname.ts`(12자 이하 — 테스트), 새 소식은 `news.ts` 손으로. 공유 그림은 로고·그림을 바꾸면 `node scripts/make_og.mjs` 다시. og:url 은 배포 주소 고정(주소가 바뀌면 index.html)
- 피격 부위(RC-056): 판정 모양은 `src/core/hitbox.ts` 하나(서버 fire·화면 crosshairAim·`?hitbox` 디버그가 같이 씀). 뼈대 좌표는 humanoid.ts 대표 자세에 맞춘 모양 값 — 캐릭터 비율·총 든 자세·엎드린 배치(world.ts PRONE_BACK)를 바꾸면 여기도 같이, `?hitbox` 로 눈으로 확인. 굵기·부위 배율은 `match.player.hitbox`(화면도 읽음 → 재배포). 무기 피해는 `headDamage`(머리 기준). 헬멧은 D 단계 — `match.ts` hitPart 의 `helmet` 자리
- 병맛 장비(RC-062): 바닥 아이템의 특성 원본은 `Match.traits`(Map). **RC-104 부터 `Item.trait` 는 모든 바닥 아이템에 공개 사본**(addItem 이 같이 넣음 — 특성을 바꾸면 둘 다, 테스트 '바닥 특성은 모두에게 공개'). '죽어서 떨어진 것' 구분은 `m.deathDrops`(탄약 처음 줍기 배율) — `it.trait` 유무로 판단하지 말 것. 특성·꾸러미는 `m.gearRng`(시드 ^ GEAR_RNG_SALT) — `m.rng` 를 쓰면 아이템 위치·봇 난수가 바뀜. 정체는 `m.gearReveals` → room 이 그 사람 연결로만 `gear` 메시지. 봇 코드에서 `m.traits` 금지(B15)
- 병맛 장비 효과(RC-064): 효과는 `gear.ts` effectsOf(특성 → 기본값 채운 GearEffects, 캐시). 서버 `match.ts` fire·swing·startReload·killPlayer·stepPlayer 가 읽는다. 총 칸 상태(jamIn·breakAt·magsUsed·bloom·lockUntil·drain)는 서버만 — selfState 는 id·mag·trait 만 보낸다. 이동 배율(holdSpeedMul)은 화면 예측(`main.ts` Pending.speedMul)도 같은 값. 효과 난수는 `m.gearRng`(봇 난수 순서 그대로). 탄창 크기는 `magSizeOf`(가성비 1.5배 등). 떨어진 총의 효과 상태는 `m.gunStates`(아이템 id → 칸) — 총을 떨어뜨리는 새 길은 `dropGun` 으로. 화면이 새 효과를 읽게 되면 `settings_scope.ts` gear effects 예외 목록에 추가(A4)
- 가방(RC-070): 화면은 `src/client/inventory.ts`(표시만), 요청은 `inv` 메시지 → room → `queueInv` → 다음 틱 `applyInv`(서버 검사, 장비 스위치 꺼지면 무시). 효과 설명은 `gear_text.ts` describeEffects 로 수치에서 만든다 — **새 효과 부품을 더하면 여기에도 문장을 더할 것**(테스트 '효과 있는 특성은 모두 문장이 나온다'가 잡음). 가방 '현재 상태'에 새 값을 보이려면 selfState 에 나에게만 실어 보낼 것(서버 전용 상태 jamIn 등은 보내지 않음)
- 봇 장비 판단(RC-073): 봇은 **자기 칸의 특성만** 본다(`botValueOf(g, p.xxxTrait)` — `m.traits` 금지, 테스트가 잡음). 판단 값은 `data/gear.json` 특성마다 `botValue`(−2~+2, 새 특성을 더하면 같이). 봇이 버리는 건 `botInv`(바로 처리·아이템 번호 반환 → `b.rejected` 로 다시 안 주움). 두뇌 입력·행동이 35·10개(RC-108 기억 2개 덧붙임) — 바꾸면 재학습(B5). 기본 학습(`LAB_DATA`)은 장비·보급을 켠 판(`LAB_GEAR=0` 이면 끔), bench 도 같은 설정
- UFO 보급상자(RC-072): UFO 난수는 `m.dropRng`(시드 ^ DROP_RNG_SALT) — `m.rng`·`m.gearRng` 를 쓰면 스위치를 꺼도 sim 이 바뀜. 서버는 `ufo` 사건 하나(t0~t3)만, 화면(`ufo.ts`)은 `renderTime` 으로 위치 계산 → 연출 시간을 바꾸면 서버 `landCrate` 시각(t2)과 화면 계산을 같이. 보급 아이템은 `Item.supply`. 봇 목표는 `bots.ts` ufoGoal(규칙, 두뇌 입력 아님)
- 회복·탄약(RC-069): 병맛 회복은 `p.heals` 의 **특성 id 키**(정상은 items.heals id) — 회복 정의는 `gear.ts` healDefOf 하나로. 쓰기 = startHeal → finishHeal(다 쓴 순간 하나 줄임), 효과 시간은 stepHealFx. 병맛 탄약은 `p.ammoQ[탄 종류]` 줄 → 장전 끝에 `w.magTrait`, fire 가 `effectsOf(gear, w.magTrait)` 를 총 효과에 곱한다. 모두에게 가는 사건(heal 등)에 회복 특성 id 를 싣지 말 것. 카페인 이동 배율은 `healMoveMul` 을 서버 playerMoveMods·화면 sendInput(SelfState.buff) 이 같이 씀
- 헬멧·조끼·신발(RC-065): 방어구 계산은 장비 스위치를 켜면 `match.ts` wearAdjust(머리 = 헬멧, 몸통 = 조끼, 팔다리 = 없음) — 끄면 예전 조끼 계산 그대로. 이동 효과는 `gear.ts` moveMods 하나를 서버(`playerMoveMods`)와 화면 예측(`main.ts` sendInput)이 같이 쓴다. 신발 상태(폭주 burstLeft·burstCd, 미끄러짐 mvx·mvz)는 Body 필드라 SelfState 로 보정. 이동은 한 틱에 0.4m 넘으면 나눠 검사(`MAX_SUBSTEP_M`). 떨어진 조끼·신발 상태는 `m.wearStates`. 헬멧·신발은 아이템 종류 `helmet`·`shoes`(바닥 표시는 `gear.helmets`·`gear.shoes`), 꾸러미로만 나온다(매치 난수 그대로)
- 지형(RC-082): 땅 높이는 `terrainAt(map,x,z)` 하나(높이맵은 `map.heights`, 꺼지면 0). 새로 '땅 위'에 무엇을 놓거나 고도를 비교할 때 0 을 쓰지 말 것(낙하산 고도·착지·아이템 y 모두 땅 기준). 지형은 평지 생성 **뒤에** 올리므로(`liftOntoTerrain`) 생성 중 검사는 평지 기준 — 지도 난수 순서를 바꾸지 않게. 건물 1층 높이는 `Building.base`(화면 지붕·문틀이 씀). 총알·시야·카메라 광선(`raycast`)은 지형까지 본다(RC-083 `rayTerrain` — 높이맵의 maxH·maxGrade 로 건너뜀, 높이맵을 고치면 둘도 다시 계산), 소리 가림은 `terrainBlocks`(지형만)
- 병맛 차량(RC-085): 움직임은 `vehicle.ts` stepVehicle 하나(서버 `match.ts` stepVehicles·V1b 화면 예측이 같이 — 한쪽만 바꾸면 예측 어긋남). 차 난수는 `m.vehRng` 만. 탄 사람은 `p.vehicle`·`p.seat`, 위치는 매 틱 stepVehicles 가 자리에 맞춤(stepBody 안 탐). 새 길로 사람을 없애거나 옮기면 자리를 비울 것(killPlayer 가 leaveVehicle). 설정은 `match.vehicles`(새 파일 아님). 스냅숏의 차는 **바뀐 것만**(protocol.ts `sentVeh` — 방마다 스냅숏 문자열 하나라 모든 연결에 같음), 화면은 앞 스냅숏 값을 이어받아 채운다(main.ts handleSnap) — 새로 들어온 사람은 시작 메시지의 vehicles 로. 카트 모양·손잡이 위치를 바꾸면 `vehicles.ts` HANDLE_* (운전자 손 IK)와 판정 상자(halfLength·halfWidth·bodyH)를 같이. 로켓 연료(RC-088)는 `VehicleBody.fuel` — 분사는 stepVehicle(예측 같이), 차오름은 서버 stepVehicles 만. 의자 방석 높이를 바꾸면 `humanoid.ts` SIT_HIPS_Y 도
- 경기 생성(RC-080): `createMatch` = `prepareMatch`(참가자와 무관한 무거운 부분 — 섬·아이템, m.rng 를 먼저 씀) + `addRoster`. prepareMatch 안에서 참가자 수에 따라 달라지는 난수를 쓰면 미리 만든 경기와 결과가 달라진다(테스트가 잡음). 방은 카운트다운 중 미리 만든다(`room.ts` prepare, 설정 객체가 바뀌면 다시)
- 보간(RC-079): 화면 보간 시간은 `main.ts` INTERP_DELAY 가 수신 간격에 따라 interpSec~interpMaxSec 에서 움직인다 — 서버 rewindFor 상한이 interpMaxSec 기준이므로 둘을 같이 바꿀 것
- 지연 보정(RC-059): 사격 판정은 `rewound(m, o, rewind)` 의 상태를 쓴다 — 새 판정(부위·자세 등)을 더할 때 그 값이 `m.hist` 기록(HIST_FIELDS)에도 있어야 되돌린 판정에 반영됨. 보간 시간은 `lagComp.interpSec` 하나를 화면·서버가 같이 씀
- 이동 규칙(RC-058): 속도는 `movement.ts` moveDirMul(바라보는 방향 `yaw` 를 MoveIntent 로) — 서버(`match.ts`)와 예측(`main.ts` Pending.yaw·picking)이 같은 값을 넘겨야 어긋나지 않음. 줍기는 바로가 아니라 `startPickup`→`stepPickup`(테스트에서 바로 줍게 하려면 여러 틱 돌리기), 총을 손에 쥐어 바로 쏘는 테스트는 `p.drawnId = id` 로 꺼내기 시간 건너뜀
- 근접 클릭(RC-055): 클릭은 `attack` 행동(input.ts mousedown·touch.ts 사격 버튼)으로 보내고 서버는 `tapPending`(최대 1)·`tapReadyAt` 으로 처리. 누르고 있기(`inp.fire`) 길은 봇이 쓰므로 바꾸면 봇 동작·sim 기준선이 바뀐다. 화면은 클릭 즉시 휘두르고(main.ts predictSwing) 서버 melee 사건과 0.7초 안에서 짝지음
- 2.5D 장면(RC-055): 장면 그림 3겹은 `splash.ts` SCENE_LAYERS(깊이·배치), 인트로 끝은 `useSplash(true)` 기본 'scene', 부팅만 'intro'. 지평선 띠는 `sky.ts` BAND_*(원본 파노라마 px 기준 각도)
- 첫 화면 그림을 바꾸면 `splash.ts` 의 `FLASH_SPOTS`(포구·폭발 위치, 그림 기준 0~1 좌표)도 새 그림에 맞게 옮길 것. 큰 PNG 는 WebP 로 줄여서 넣는다(로딩이 그림을 기다림)
- 로딩 화면의 CSS 는 `index.html` 안에 있다(번들 CSS 보다 먼저 보여야 해서). 로고 글자를 바꾸면 `branding.ts` 와 함께 고칠 것
- 서비스 워커(`public/sw.js`)는 파일을 캐시하지 않는다 — 캐시를 넣으면 옛 화면이 남아 프로토콜이 어긋난다. 개발 서버(5173)에서는 등록 안 함
- 조준점(RC-060)은 `crosshair.ts` 가 SVG 로 `#crosshair` 에 그린다(색은 currentColor — `.blocked` 빨강이 그걸 덮음). 전체 화면(RC-061)은 `fullscreen.ts` 하나: 브라우저는 클릭·손 뗌 처리 안에서만 켜 준다(터치 pointerdown 은 안 됨 → touch.ts 는 pointerup 에서). 아이폰 Safari 는 미지원이라 안내만. 헤드리스 휴대폰 흉내에서는 접속 클릭으로 진짜 전체 화면이 켜져 경기 화면 버튼이 숨으니, 캡처할 땐 `localStorage janky_royale.fullscreen_auto = '0'`
- 바닥 아이템 그리기(RC-107)는 `item_view.ts` ItemView(종류별 InstancedMesh) — 아이템 종류를 더하면 그 파일의 KINDS·모양도. 아이템 하나에 Object3D 가 없으니 개별 메시를 찾는 코드를 새로 쓰지 말 것(위치는 ItemView 의 기록에서)
- 조준 보조(RC-114): 수치는 화면이 `/api/status` 의 `aim` 으로 받는다(live) — 화면 코드에서 `DATA.match.player.aimAssist` 를 새로 읽지 말 것(받기 전 시작값 하나뿐). 적 위치는 반드시 `lastInterp`(보간) — 최신 스냅숏·외삽 위치에 붙이면 서버 되돌림 판정과 어긋남. 감속은 `input.lookScale` 에 곱해 들어감
- 터치 버튼은 키 코드를 `Input.press` 로 보낸다 → 새 키 기능은 키보드·터치에 자동으로 같이 붙는다. 버튼 추가는 `touch.ts` BUTTONS + `style.css` `.tbtn.t-*`
- `HTMLElement.hidden` 타입이 `boolean | 'until-found'` 라 조건식엔 `=== true` 로 쓴다
- 사람이 모두 나가면 진행 중인 매치는 즉시 끝나고 대기실로 돌아간다

- 회원: 계정 저장을 DB 로 바꿀 땐 `server/auth/store.ts` 의 `AccountStore` 를 구현해 `server/index.ts` 에서 바꿔 끼운다. 메일은 `Mailer` 구현(`real = true`)을 끼우면 화면의 테스트 모드 상자가 사라진다. 배포(`NODE_ENV=production`)에서 메일 없이는 가입이 안 된다(일부러)
- **DB 표·열은 `docs/design/database.md` 규칙대로**(D-020): `jr_` + 복수형 표, `_id`·`_at`(timestamptz)·단위 접미사, 모든 표에 `meta jsonb`, 제약 `uq_/ix_/fk_/ck_<표>__<열>`, 바꾸지 말고 더하기(expand→contract). 지금 `jr_accounts.data`·`jr_sessions.hash/expires` 는 1단계 예외(§5 에서 옮김). `neon_auth` 스키마는 Neon Auth 것 — 건드리지 말 것
- 회원 DB(RC-041): 서비스는 동기식 AccountStore 만 본다 — 새 변경 메서드를 만들면 MemoryAccountStore 에서 꼭 `accountChanged`/`sessionsChanged` 를 불러야 DB 에 쓰인다(안 부르면 재시작 때 사라짐). 서버가 두 대가 되면 이 방식(메모리 + 뒤에서 쓰기)은 못 쓴다. 테스트는 PGlite, 손 E2E 는 `@electric-sql/pglite-socket` 으로 Postgres 프로토콜 서버를 띄워 `DATABASE_URL=postgres://postgres:postgres@127.0.0.1:포트/postgres?sslmode=disable`
- 회원 기록은 `room.giveRewards` → `auth.finishMatch`(회원만, RC-063 — 보상 지급·누계·경기 한 판 기록을 한 번에). 코인을 바꾸는 새 길을 만들면 `store.addCoins(id, delta, { reason })` 로 — 원장(`jr_coin_transactions`)이 같이 쌓인다. PgAccountStore 쓰기는 ① 계정·누계·로그인 ② 경기·원장 두 트랜잭션(②만 실패하면 ②만 다시, 6번이면 버리고 로그). 코드의 값 이름이 DB 와 다르면(`humansOut`) pg_store 에서 바꿔 넣을 것(END_REASON_DB). 계정 필드를 더하면 `store.ts` 로드 기본값도. 관리자 화면용 `listUsers`/`userDetail` 에 passHash·resetHash 를 절대 넣지 말 것(테스트가 잡음). 재설정 링크 주소가 틀리면 `PUBLIC_URL` 환경변수
- 스킨 추가는 `data/economy.json` 만 고치면 된다(카드 그림은 자동으로 찍힘). 옷·모자 종류를 늘리면 `src/core/data.ts` 의 *_KINDS + `outfit.ts` 의 build* 함수. 캐릭터 모양은 관절별로 합쳐지니 조각은 그 관절 좌표로 놓을 것. 도형끼리 표면이 거의 겹치면 얼룩지니(z-fighting) 확실히 안쪽이나 바깥에. 계정 필드를 더하면 `store.ts` 로드 때 기본값도 넣을 것(옛 파일 호환)
- 메인 화면 탭을 떠날 땐(탭 전환·GAME START·로그아웃) home.ts 의 clearPane 으로 상점 3D 미리보기(WebGL)를 해제한다 — 새 탭에 3D 를 넣으면 정리 함수를 돌려줄 것
- 화질은 `settings.ts` gfxSettings/setGfx(저장 `janky_royale.gfx2`) + `gfx_presets.ts` qualityProfile(실제 값). 하늘 돔은 toneMapped:false 여야 안개와 지평선 색이 맞는다. 캔버스 MSAA 는 페이지를 열 때만 정해짐(canvasMsaa). 그림자 설정이 바뀌면 재질을 다시 컴파일해야 해서 refreshMaterials. 환경맵은 Standard 재질만 받는다(땅·건물은 Lambert → 반구광이 밝기)
- 총 든 자세는 `humanoid.ts` reach(두 관절 IK)로 손을 총의 GRIP·FOREGRIP 에 맞춘다(달리기·엎드리기·RC-071 부터 서기·걷기 겨눔도 — 팔 각도를 숫자로만 정하면 손이 총을 지나침) — 총 모양·위치를 바꾸면 이 두 점도 같이
- 보상은 `room.giveRewards` 가 end 직후 지급. 판정 시각은 core `Player.outAt`
- 회원 API 는 Vite 개발 서버(5173)에서 `/api` 프록시로 8787 에 간다. `tests/server/` 는 `tsconfig.server.json` 으로 타입 검사(Node 타입 필요)

- 봇 두뇌: `src/core/bot_brain.ts` 의 `BRAIN_INPUTS`·`BRAIN_ACTIONS`(순서 포함)를 바꾸거나 `bots.ts` 의 `observe` 정규화를 바꾸면 **반드시 `npm run train:bots` 로 다시 학습**(데이터 검사가 입력 목록 불일치를 잡지만 정규화 변경은 못 잡음). 무기·자기장 수치(`data/*.json`)를 크게 바꿔도 다시 학습하는 게 좋다. 학습은 PC 코어 수만큼 작업자 스레드를 쓰고 2코어에서 150세대 약 30분
- 봇 두뇌 학습 점수(`scripts/bot_lab.ts` botScore)에서 순위만 크게 치면 '적이 보이면 도망'만 배운다(RC-036 1차 학습). 학습 스크립트는 적이 보일 때 교전 비율(`--engage`, 기본 25%) 미만인 두뇌는 고르지 않는다
- 봇 유형 학습: `node scripts/train_bots.ts --type 유형id [--gens N] [--report 파일] [--no-save]`. 지금 게임 구성을 상대로 학습하므로 `data/*` 를 바꾸고 바로 돌리면 그 설정이 반영된다. GitHub Actions 워크플로(`.github/workflows/train_bots.yml`)는 main 에 있어야 실행되고, 결과는 `training-results` 브랜치(main 아님 — 지우지 말 것). 유형 id 를 바꾸면 그 유형 두뇌는 연결이 끊긴다(검사가 잡음)
- `data/bot_brain.json` 은 클라이언트 번들에도 들어간다(data.ts 를 같이 쓰므로, 약 20KB). 클라이언트는 봇을 돌리지 않는다

- 어드민: 설정 값을 **게임 화면 코드(src/client)에서도 읽게 되면** `src/core/settings_scope.ts` scopeOf 에서 그 경로를 deploy 로 바꿀 것(안 그러면 어드민 저장 후 서버만 새 값을 써서 예측이 어긋남). 새 설정 값에 이름을 붙이려면 `src/admin/schema.ts` 에 한 줄. 새 두뇌 손잡이는 bot_brain.ts BrainTuning·applyTuning·validateTuning + bots.json brainTuning (화면엔 자동으로 칸이 생김)
- 어드민 저장은 `main` 에 커밋한다 → 로컬 작업 전 `git pull`. `[skip render]` 커밋은 재배포되지 않지만 서버가 켜질 때 저장소에서 가져와 쓴다. 서버 방은 `room.ts` 가 경기 시작 때 `settings.current()` 를 읽으므로 core 에서 DATA 를 직접 쓰지 말고 `m.data` 를 쓸 것
- 개발 서버(GitHub 미설정)에서 어드민 저장은 이 PC 의 data/*.json 을 직접 고친다(커밋은 직접). 계정 admin / admin1234

### 테스트·자동화
- **자동화 테스트는 소리 끄고**: `?mute` (사용자 요청)
- `window.__game` 디버그 핸들(`state`·`input`)은 개발 서버(5173)에서만 있다. 상태를 읽고 `KeyboardEvent` 를 dispatch 하면 된다
- 화면 캡처는 Chrome 확장 없이도 헤드리스로: `chrome.exe --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --window-size=1920,1080 --virtual-time-budget=20000 --screenshot=파일 "http://localhost:5173/?bench=medium&mute"` (휴대폰은 `&touch`, 세로는 폭 500 아래가 안 되니 배율 2). 디자인 개선 브리핑(2026-12-10, 10건) 진행: 1번 RC-091 · 2번 RC-092 · 3번 RC-093 · 4번 RC-094 · 5번 RC-095(원인 정리 — 테스트 창 크기, 코드 수정 없음) · 6번 RC-096 · 7번 RC-097 · 8번 RC-098 · 9번 RC-099(줍기 대상 금색 고리·이름표·[F] 키 칸 → RC-104 가까운 것 여러 개·특성 공개, `hud.setItemTags`·`main.ts` nearTags) · 10번 RC-100(로딩 글자·대기실 문구·고도 눈금) — 10건 모두 완료. 아이템 옆 캡처는 `__game.localNet.match` 의 아이템 옆으로 me 를 옮김
- 자동화 클릭으로는 포인터 잠금이 안 걸릴 수 있다. 사격은 잠금 없이도 되고, 잠금이 없으면 누른 채 끌어서 시점 회전(RC-091 — 거부되면 안내 문구도 바뀜). 이동 키 탭은 샘플 사이여도 1틱 움직임(`input.move()` 는 입력 틱마다 한 번만 부를 것). 시점은 `__game.input.yaw/pitch` 로 직접 바꿀 수 있다
- 자동화 Chrome 창이 뒤에 있으면 rAF 가 초당 1~3회로 묶인다(입력 전송도 rAF 에 묶임) → fps 대신 'rAF 콜백 JS 시간'을 잰다
- 브라우저 JS 실행 한 번이 45초를 넘으면 타임아웃 → 긴 이동은 `setInterval` 로 걸어 두고 따로 확인
- Chrome 확장이 없어도 화면 캡처 가능: Chrome 을 `--headless=new --remote-debugging-port` 로 띄우고 `ws` 로 DevTools 프로토콜(`Emulation.setDeviceMetricsOverride` mobile·`Runtime.evaluate`·`Page.captureScreenshot`)을 보낸다. WebGL 은 `--use-angle=swiftshader --enable-unsafe-swiftshader`. `npm start` 서버는 다시 빌드하면 재시작해야 새 화면
- 대기실 흐름을 빠르게 확인: `ws` 로 두 클라이언트를 붙여 hello → ready → leave → spectate 순서로 보내 보면 된다
