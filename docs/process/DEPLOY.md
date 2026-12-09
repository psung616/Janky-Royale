# 인터넷에 올리기 (무료 호스팅)

## 왜 Vercel 은 안 되나
Vercel·Netlify 는 요청이 올 때만 잠깐 실행되는 서버리스 방식이라 **계속 떠 있어야 하는 WebSocket 게임 서버**를 돌릴 수 없다.
(화면 파일만 올리는 건 되지만, 그러면 게임 서버를 다른 곳에 또 올려야 한다.)

## 현재 배포 (2026-12-08, RC-033)
- 주소: **https://janky-royale.onrender.com** (상태 확인 `/healthz` → `ok`, 게임 접속 `wss://…/ws`)
- Render Blueprint 로 사람이 연결함. `main` 에 push 하면 자동 재배포(진행 중인 판은 끊김)
- 회원 계정 파일(`.data/accounts.json`)은 서버 디스크에 있어 **재배포·잠들기 때 사라진다** (DB 붙이기 전까지)
- 회원 DB: Render 에 `DATABASE_URL` 연결 완료(2026-12-08, 마이그레이션 001·002 적용 확인)
- 메일: 아래 '메일 발송 켜기' 의 환경변수를 넣기 전에는 가입 인증번호가 Render **Logs** 에 `[mail] … 인증번호` 로만 찍힌다. 게스트 접속은 바로 된다

## 추천: Render 무료 플랜 (서버 + 화면을 한 곳에)
| 항목 | 내용 |
|---|---|
| 가격 | 무료 (카드 등록 불필요) |
| 주소 | `https://janky-royale.onrender.com` (이름이 이미 쓰였으면 Render 가 뒤에 글자를 붙임) (HTTPS·wss 자동) |
| 제약 | **15분 동안 접속이 없으면 잠든다** → 다음 첫 접속 때 깨어나는 데 약 30~60초 |
| 제약 | 월 750시간 무료 실행, 메모리 512MB — 이 게임엔 충분 |
| 지역 | Singapore 를 고르면 한국에서 가장 빠르다 (핑 약 70~100ms) |

### 절차
1. **GitHub 저장소** — https://github.com/psung616/Janky-Royale (push 완료)
2. **Render 가입** — render.com → GitHub 계정으로 가입
3. **배포** — 대시보드 → **New → Blueprint** → 저장소 선택 → `render.yaml` 을 읽어 자동 설정 → Apply
   - 수동으로 할 때: New → Web Service → 저장소 선택 →
     Runtime `Node` · Build `npm ci && npm run build` · Start `npm start` · Instance `Free` · Region `Singapore` ·
     Health Check Path `/healthz` · 환경변수 `NODE_VERSION=24`
4. 빌드가 끝나면(2~3분) 주소가 나온다. 친구에게 그 주소를 보내면 같이 플레이.
5. 이후엔 `git push` 할 때마다 자동으로 다시 배포된다.

### 잠들지 않게 하려면 (선택)
무료 모니터링 서비스(예: UptimeRobot)로 `https://<주소>/healthz` 를 10분마다 호출하면 깨어 있다.
단, 월 750시간 한도 안에서만 무료(한 달 내내 켜 두면 약 744시간 — 서비스 하나면 맞음).

## 어드민 화면 켜기 (RC-037)
주소: **https://janky-royale.onrender.com/admin** — 게임과 별도 로그인. 아래 환경변수가 없으면 임시 계정 `admin` 으로 켜진다(RC-075 — 비밀번호가 짧아 안전하지 않고 저장은 메모리뿐, 아래 값을 넣으면 자동으로 꺼짐). Render 대시보드 → 서비스 → **Environment** 에 아래를 넣고 저장(자동 재배포)한다. 값은 사람만 넣는다(비밀).

| 변수 | 값 | 없으면 |
|---|---|---|
| `ADMIN_ID` | 관리자 아이디 (예: `boss`) | 어드민 로그인 불가 |
| `ADMIN_PASSWORD` | 10자 이상 비밀번호 | 어드민 로그인 불가 |
| `GITHUB_TOKEN` | GitHub 토큰 (아래) | 설정이 서버 메모리에만 — 재시작하면 사라짐, 재배포 값은 저장 불가, 봇 학습 불가 |
| `GITHUB_REPO` | `psung616/Janky-Royale` | 위와 같음 |
| `GITHUB_BRANCH` | (선택) 기본 `main` | |

GitHub 토큰 만들기: GitHub → Settings → Developer settings → **Fine-grained tokens** → Generate new token → Repository access: *Only select repositories* → `Janky-Royale` → Permissions: **Contents: Read and write** + **Actions: Read and write**(봇 학습 실행, RC-039) — 나머지는 없음 → 만료일 지정 → 만든 토큰을 `GITHUB_TOKEN` 에 붙여 넣기. 만료되면 어드민 현황에 '저장소 보관 실패'가 뜬다 → 새 토큰으로 바꾼다.

저장하면 어떻게 되나:
- **다음 경기** 표시 값(봇·두뇌·무기 피해·자기장 단계·보상 등 서버만 쓰는 값): 다음 경기부터 바로. 커밋 메시지에 `[skip render]` 를 붙여 재배포하지 않는다. 서버가 다시 켜질 때(잠들기·재배포) 저장소 최신 파일을 가져와 이어 쓴다
- **재배포** 표시 값(이동·지도·이름·색·장전 시간·스킨 등 게임 화면에도 들어 있는 값): 진행 중인 경기가 끝난 뒤 커밋 → Render 재배포(서버 1~2분 재시작, 접속자는 다시 들어와야 함)
- 커밋 작성자는 'Janky Royale 어드민', 메시지는 `RC-037 어드민: …`. 되돌리려면 GitHub 에서 그 커밋을 revert

### 봇 학습 (GitHub Actions, RC-039)
- 어드민 → 봇 유형·학습 → 학습 시작 → GitHub Actions 의 `봇 두뇌 학습` 워크플로가 유형마다 돈다. 공개 저장소라 무료. 결과는 `training-results` 브랜치에 쌓이고 main 은 그대로(재배포 없음) → 어드민에서 비교 후 적용
- 워크플로 파일이 **main 에 있어야** 실행된다(PR 을 합친 뒤부터). 토큰에 Actions 권한이 없으면 '실행 권한이 없습니다'가 뜬다
- 손으로 돌리기: GitHub → Actions → 봇 두뇌 학습 → Run workflow (요청 번호는 아무 영문·숫자)

## 회원 DB 연결 — Neon 무료 Postgres (RC-041)
`DATABASE_URL` 이 없으면 회원·기록은 서버의 임시 파일에 저장되고 **Render 가 다시 켜질 때(재배포·잠들기) 사라진다.** 아래를 한 번 하면 DB 에 남는다.
1. https://neon.com 가입 (GitHub 계정으로, 카드 없음) → **New project**
   - 이름 아무거나(예: `janky-royale`), Postgres 버전 기본값
   - **Region: AWS US West 2 (Oregon)** — Render 서비스 지역(render.yaml 에 지정 안 함 = 기본 Oregon)과 같은 곳이 빠르다. Render 지역을 바꿨다면 그 근처로
2. 만든 뒤 **Connect** 버튼 → 연결 문자열(`postgresql://…neon.tech/neondb?sslmode=require…`)을 복사. Pooled(‑pooler 붙은 주소)·Direct 어느 쪽이든 된다
3. Render → janky-royale → **Environment** → `DATABASE_URL` 에 붙여 넣고 저장 → 자동 재배포
4. 확인: Render **Logs** 에 `[db] 회원 계정 DB(Postgres) 연결 — N명`. 어드민 → 회원 탭 안내가 'DB(Postgres)에 저장됩니다' 로 바뀜
- 표(`jr_accounts`·`jr_sessions`)는 서버가 처음 켜질 때 스스로 만든다. Neon 콘솔 → Tables 에서 볼 수 있다(계정 내용은 `data` 칸 jsonb, 비밀번호는 해시만)
- 무료 한도(2026-12): 프로젝트당 저장 1GB(회원 한 명 몇 KB → 수만 명), 컴퓨트 월 100 CU-시간, 5분 안 쓰면 잠들고 다음 요청에 깸(서버는 연결 실패 시 다시 시도). 넘으면 쓰기가 막힐 뿐 요금은 안 나간다
- 서버는 DB 에 연결하기 전에는 열리지 않는다(약 40초 동안 6번 시도 → 실패하면 종료, Render 가 다시 띄움). 주소가 틀리면 Logs 에 `[db] DB 에 연결하지 못했습니다`
- 연결 문자열은 비밀번호가 들어 있다 — 저장소·채팅에 붙이지 말고 Render Environment 에만

### 지금 연결된 Neon 프로젝트 (RC-042, 2026-12-08)
- 사용자 Neon 계정의 프로젝트 `steep-leaf-02615757`(AWS us-west-2 Oregon, Postgres 18), 브랜치 `production`. Neon CLI(`npm i -g neon`)로 이 폴더에 연결함(`.neon` — git 제외)
- `neon deploy`(또는 `neon env pull`)가 연결 정보를 **`.env.local`**(git 제외)에 받는다: DATABASE_URL(pooled — Render 에 넣을 값)·DATABASE_URL_UNPOOLED·NEON_BRANCH 등
- `neon.ts`(저장소에 있음)는 Neon 쪽 설정 파일: `auth: true`(Neon Auth 켜짐 — **게임은 쓰지 않는다**, 회원은 자체 `/api/auth`), 새 개발 브랜치는 7일 뒤 자동 삭제. 바꾼 뒤 `neon config plan` → `neon deploy`
- 👤 남은 일: `.env.local` 의 `DATABASE_URL` 값을 Render → Environment → `DATABASE_URL` 에 붙여 넣기
- 이 PC 에서 운영 DB 로 서버를 띄워 보려면: `ACCOUNTS_FILE=없는경로 node --env-file=.env.local server/index.ts` — **ACCOUNTS_FILE 을 꼭 바꿀 것**(안 바꾸면 DB 가 비어 있을 때 이 PC 의 `.data/accounts.json` 테스트 계정이 운영 DB 로 옮겨진다). 평소 `npm run dev` 는 `.env.local` 을 읽지 않아 파일 저장 그대로

## 메일 발송 켜기 (RC-046, D-021)
환경변수 3개가 다 있으면 실제 메일을 보낸다(없으면 콘솔에만 찍히고, 배포에서는 가입이 막힘).

| 키 | 값 |
|---|---|
| `MAIL_PROVIDER` | `brevo` 또는 `resend` |
| `MAIL_API_KEY` | 서비스에서 만든 API 키 |
| `MAIL_FROM` | 서비스에서 인증한 보내는 주소 |
| `MAIL_FROM_NAME` | (선택) 받은편지함에 보이는 이름. 없으면 게임 이름 |

- **Brevo**(무료 하루 300통): 도메인 없이 **내 이메일 하나를 보내는 주소로 인증**하면 아무에게나 보낼 수 있다. 1) brevo.com 가입 2) Settings → Senders, Domains & Dedicated IPs → Senders → Add a sender(내 이메일, 받은 확인 메일 클릭) 3) SMTP & API → API Keys → Generate 4) Render Environment 에 `MAIL_PROVIDER=brevo`·`MAIL_API_KEY`·`MAIL_FROM=인증한 이메일`. Gmail 주소로 보내면 받는 쪽에서 스팸함에 갈 수 있다(도메인 인증이 없어서)
- **Resend**(무료 하루 100통): **도메인이 없으면 가입한 내 이메일로만** 보낼 수 있다(테스트용). 친구에게 보내려면 도메인을 사서 DNS 인증 필요
- 확인: Render Logs 에 `[mail] brevo 로 메일 발송`, 가입 화면에서 인증번호가 메일로 오면 끝. 실패하면 Logs 에 `[mail] 메일 발송 실패 (brevo 401 …)`

## 다른 무료 선택지
| 서비스 | 특징 |
|---|---|
| Koyeb | 무료 인스턴스 1개, WebSocket 지원, 잠들기 있음. Docker 없이 Node 빌드 가능 |
| Fly.io | 가까운 도쿄 지역, 성능 좋음. 카드 등록 필요, 소액 과금 가능성 |
| Railway | 체험 크레딧 후 유료 |

## 알아둘 것
- **방은 하나**다. 접속한 사람 전원이 같은 대기실·같은 판에 들어간다 (TASKS P6-09).
- 인터넷 너머에서는 지연이 생긴다. 사격 판정은 서버 현재 위치 기준이라, 움직이는 적은 핑만큼 앞을 겨눠야 맞는다 (지연 보상: TASKS P6-01).
- 서버가 재시작·재배포되면 진행 중인 판은 끊긴다(접속한 사람은 타이틀로).
- 서버는 `PORT` 환경변수를 따르고 `/healthz` 로 상태를 알려 준다. 정적 파일은 gzip 압축(JS 590KB → 약 156KB).
