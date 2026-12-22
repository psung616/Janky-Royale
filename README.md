# Janky Royale

브라우저에서 바로 하는 3D 온라인 배틀로얄. 수송기에서 섬으로 뛰어내려 무기를 줍고, 줄어드는 자기장 안에서 **최후의 1인**이 될 때까지 싸운다.

- three.js 로우폴리 3D · 1인칭/3인칭 · 서버 권위형 온라인 멀티플레이 (경기 인원 기본 50명·어드민에서 최대 100명, 빈 자리는 봇 `[BOT]n`)
- 섬 1100m, 마을·도시·공단 12곳, 들어가서 계단으로 옥상까지 올라가는 건물(최고 22층 아파트)
- 3D 사격(위아래 조준·헤드샷·높이 엄폐), 점프, 근접 무기, 자기장 6단계
- 웹 브라우저와 휴대폰 홈 화면 앱(PWA) 모두 지원 — 모바일은 터치 조작
- 접속하면 로딩 화면 → 전장 그림 인트로 → 이름 입력 순서
- 버전 **v0.5** (2026-12-07) — 변경 이력은 [`docs/requirements/CHANGES.md`](docs/requirements/CHANGES.md)

## 🧠 AI 봇 — 직접 학습시킨 신경망

봇은 0.2초마다 상황을 숫자 35개로 바꿔 **직접 짠 신경망(MLP 35 → 32 → 32 → 10)** 에 넣고 행동 10가지 중 하나를 고른다. 추론은 라이브러리 없이 TypeScript 로 구현했고(판단 1회 약 1.2μs) 서버와 브라우저가 같은 코드를 쓴다. 학습 방법 세 가지를 같은 기준(처음 보는 경기에서 두뇌 봇 반·규칙 봇 반)으로 비교했다.

| 학습 방법 | 구현 | 결과 |
|---|---|---|
| **지도학습** (규칙 봇 따라 하기, 교차 엔트로피 + Adam) | 순수 TS 역전파 | ✅ **기본 두뇌**(균형형·생존형 봇 70%) — 처음 보는 24판: 점수 1.083 vs 규칙 봇 0.875, 평균 순위 24.4 vs 26.6, 판당 처치 0.98 vs 0.69 |
| **유전 알고리즘** (가우시안 변이·교차, 150세대) | Node 작업자 스레드 | ❌ 탈락 — 50명 경기의 운(잡음)이 점수 차이보다 커서 도망·돌격 쪽으로 흐름 |
| **강화학습 PPO** (GAE·클립·가치망) | Python + PyTorch ↔ Node 게임 규칙 다리 | ✅ **공격형 봇(30%) 두뇌로 채택** — 보상을 평가 점수와 같게 바꿔 300반복 학습. 처음 보는 48판: 점수 1.108 vs 기본 두뇌 0.991, 판당 처치 1.06 vs 0.86 (평균 순위는 26.9 vs 25.2, 같은 판 규칙 봇 24.1 보다도 나쁨 — 더 공격적이라 기본 두뇌로는 안 씀). 앞선 4번은 채택 안 함 |

- 점수 함정("보이면 도망" 77%), 평가 잡음, 함수 보존 확장(입력을 늘릴 때 가중치 0 열 덧붙이기) 등 실패와 원인 분석: **[`docs/ai_bots.md`](docs/ai_bots.md)**
- 게임 안에서 보기: 회원 메인 화면 → **🧠 AI 연구소** 탭 — 실제 경기 상황을 넣고 막대를 움직이면 봇의 행동 확률과 신경망 신호가 바로 바뀐다
- 직접 돌려 보기: `npm run bench:bots -- 24` (기본 두뇌 vs 규칙 봇) · `npm run train:bots` (지도학습 + 진화) · `python training/ppo/train.py` (PPO)

---

## 새 PC 에서 시작하기 (5분)

### 1. 필요한 것
| 도구 | 버전 | 확인 |
|---|---|---|
| **Node.js** | **24** (최소 22.18 — `.ts` 를 빌드 없이 직접 실행하기 때문) | `node -v` |
| Git | 아무 버전 | `git --version` |
| 브라우저 | Chrome / Edge 최신 (WebGL) | |

Node 는 https://nodejs.org 에서 24 LTS 를 설치한다. (`.node-version` 파일에 24 가 적혀 있어 nvm·fnm·Volta 도 자동으로 맞춘다)

### 2. 내려받고 실행
```bash
git clone https://github.com/psung616/Janky-Royale.git janky_royale
cd janky_royale
npm ci            # package-lock.json 그대로 설치 (npm install 도 됨)
npm run check     # 타입 검사 + 테스트 43개 — 전부 통과하면 준비 끝
npm run dev       # 게임 서버(8787) + Vite(5173) 동시 실행
```
브라우저로 **http://localhost:5173** → 닉네임 입력 → `준비` → 봇과 한 판.

> 폴더 이름은 `janky_royale` 로 맞추는 걸 권장(규칙: 소문자 + `_`). 다른 이름이어도 동작은 같다.

### 3. 배포용으로 실행 (한 포트로 화면 + 서버)
```bash
npm run build     # 타입 검사 + 클라이언트 빌드 → dist/
npm start         # http://localhost:8787 (서버가 dist/ 도 제공)
```
- 같은 와이파이의 다른 PC·휴대폰: `http://<이 PC의 IP>:8787` (Windows: `ipconfig` 의 IPv4). 처음 실행 때 Windows 방화벽 창이 뜨면 Node.js 를 허용한다.
- 인터넷 너머 친구와: Render 무료 배포 → [`docs/process/DEPLOY.md`](docs/process/DEPLOY.md)

---

## 명령어
| 명령 | 하는 일 |
|---|---|
| `npm run dev` | 개발 실행: 게임 서버(`--watch`, 8787) + Vite(5173). 클라이언트는 저장하면 바로 반영 |
| `npm run check` | 타입 검사 3종(클라·core·서버) + Vitest — **커밋 전 필수** |
| `npm run build` / `npm start` | 배포 빌드 / 배포 서버 (8787) |
| `npm run sim -- [시드] [인원]` | 봇만으로 한 판 시뮬레이션 (밸런스 측정, 예: `npm run sim -- 1 100`) |
| `npm run train:bots -- [--gens 150 --pop 16 --matches 6]` | 봇 MLP 두뇌 학습 → `data/bot_brain.json` (따라 하기 → 진화 → 처음 보는 맵에서 확인, 약 20분) |
| `npm run train:bots -- --type aggressive` | 봇 유형 하나만 학습(지금 게임 구성 상대) → `data/bot_type_brains.json`. 보통은 어드민 → 봇 유형·학습에서 GitHub Actions 로(무료) |
| `npm run bench:bots -- [판 수]` | 두뇌 봇 vs 규칙 봇 반반 대결로 실력 비교 + 판단 1회 계산 시간 |
| `node scripts/smoke.ts [포트]` | 실행 중인 서버에 접속 → 준비 → 강하 → 착지 → 점프까지 확인 |
| 어드민 화면 | `npm start` 후 http://localhost:8787/admin (개발 계정 admin / admin1234, 개발 서버는 :5173/admin.html). 배포는 Render 환경변수 필요 — `docs/process/DEPLOY.md` |

## 조작
| 입력 | 동작 |
|---|---|
| W A S D / Shift | 이동 / 달리기 |
| 마우스 | 조준 (좌우·위아래). 화면을 클릭하면 포인터 잠금 |
| 왼쪽 클릭 | 사격 · 근접 공격 |
| Space | 점프 · 수송기에서 뛰어내리기 · (죽은 뒤) 관전 대상 바꾸기 |
| F / H / R | 줍기 / 회복 / 장전 |
| Q / E | (3인칭) 왼쪽 / 오른쪽 어깨 시점 |
| 1·2·휠 / 3 | 총 칸 / 근접 칸 |
| V / M / Esc | 1·3인칭 전환 / 전체 지도 / 메뉴(나가기·마우스 감도) |

감도: 타이틀 화면이나 경기 중 Esc 메뉴의 슬라이더(0.20~3.00×). 휴대폰은 '터치 시점 감도'. 브라우저에 저장된다.

회원: 타이틀의 [회원가입] → 이메일 인증번호 → 아이디·비밀번호·닉네임. 아직 실제 메일 발송이 없어서 개발 중에는 인증번호가 서버 콘솔과 화면의 '테스트 모드' 상자에 나온다. 계정은 임시로 `.data/accounts.json` 에 저장된다(DB 는 나중에). 게스트로도 할 수 있다.

상점: 로그인하면 메인 화면 왼쪽 사이드바 — 맨 위 GAME START(경기 시작), 가운데 🛒 상점·🧍 캐릭터(얼굴 11종 무료)·🧠 AI 연구소, 아래 ⚙️ 설정·👤 내 계정. 경기가 끝나면 코인을 받고(참가·처치·순위, 90초 이상 버텨야), 그 코인(300)으로 랜덤 상자를 열어 옷을 모은다(중복이면 일부 돌려받음, 확률은 상점의 ? 에). 현금 결제는 없다.

### 휴대폰 (모바일 웹 · 홈 화면 앱)
- 휴대폰 브라우저로 같은 주소에 접속하면 터치 조작 화면이 뜬다 (가로 화면): 왼쪽 끌기 = 이동(끝까지 = 달리기), 오른쪽 끌기 = 시점, 버튼 = 사격·점프·줍기·장전·회복·무기·지도·시점
- **앱으로 설치**: Android Chrome 메뉴 → '홈 화면에 추가'/'앱 설치', iPhone Safari 공유 → '홈 화면에 추가'. 아이콘으로 열면 주소창 없는 전체 화면 앱으로 실행된다
- 설치는 HTTPS(Render 배포) 또는 localhost 에서만 된다. LAN 주소(`http://192.168...`)는 웹으로는 되지만 앱 설치는 안 된다
- 화면에서 누가 어떤 기기로 왔는지 보인다: 대기실·처치 알림·결과에 🖥️ 컴퓨터 / 📱 모바일 (대기실 이모지에 마우스를 올리면 웹/앱까지)
- 서버 로그에도 찍힌다: `[room] 접속: 이름 (앱·모바일)` / `(웹·PC)`

개발용 주소 옵션: `?mute` — 소리 끄기 (자동 테스트는 항상 이걸로) · `?touch` — PC 에서 터치 조작 화면 보기.

## 폴더 구조
```
data/          밸런스·콘텐츠 수치 JSON (코드에 숫자 금지)
src/core/      순수 게임 로직 — 서버와 브라우저가 같은 코드 (DOM·Node API 금지)
src/client/    브라우저: three.js 장면, HUD, 입력, 네트워크, 효과음
server/        Node WebSocket 서버 (방 하나, 30Hz 틱)
scripts/       dev 실행, 봇 시뮬·학습, 연기 테스트
training/ppo/  봇 PPO 강화학습 (Python + PyTorch, 개발 PC 도구)
tests/core/    Vitest
docs/          기획·설계·결정·작업·이력 문서 (아래)
```
자세한 코드 구조: [`docs/design/ARCHITECTURE.md`](docs/design/ARCHITECTURE.md)

## 문서
| 문서 | 내용 |
|---|---|
| [`CLAUDE.md`](CLAUDE.md) | Claude Code 작업 지침 (세션마다 자동 로드) |
| [`docs/process/HANDOFF.md`](docs/process/HANDOFF.md) | **이어서 작업할 때 먼저 읽기** — 현재 상태·다음 할 일·함정 |
| [`docs/ai_bots.md`](docs/ai_bots.md) | **AI 봇** — 신경망 구조, 지도학습·유전 알고리즘·PPO 비교, 실패와 원인 분석 |
| [`docs/game/GDD.md`](docs/game/GDD.md) | 게임 기획 |
| [`docs/governance/`](docs/governance/) | 절대 원칙(PRINCIPLES), 확정된 기술 결정(DECISIONS) |
| [`docs/requirements/`](docs/requirements/) | 작업 목록(TASKS), 변경 이력(CHANGES, `RC-NNN`) |
| [`docs/design/`](docs/design/) | 아키텍처, 밸런스 수치·측정 기록 |
| [`docs/qa/QA_PLAN.md`](docs/qa/QA_PLAN.md) | 테스트·플레이테스트 체크리스트 |
| 전체 지도 | [`docs/README.md`](docs/README.md) |

## 라이선스·콘텐츠
오리지널 콘텐츠만 쓴다. 모든 모델은 three.js 기본 도형으로 코드에서 만들고, 효과음은 WebAudio 합성. 외부 그림은 첫 화면 배경(`public/images/splash_battle.webp`, 사용자 제공) 하나뿐. 런타임 의존성은 `three`, `ws` 두 개뿐.
