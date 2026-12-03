# 인터넷에 올리기 (무료 호스팅)

## 왜 Vercel 은 안 되나
Vercel·Netlify 는 요청이 올 때만 잠깐 실행되는 서버리스 방식이라 **계속 떠 있어야 하는 WebSocket 게임 서버**를 돌릴 수 없다.
(화면 파일만 올리는 건 되지만, 그러면 게임 서버를 다른 곳에 또 올려야 한다.)

## 추천: Render 무료 플랜 (서버 + 화면을 한 곳에)
| 항목 | 내용 |
|---|---|
| 가격 | 무료 (카드 등록 불필요) |
| 주소 | `https://<서비스이름>.onrender.com` (HTTPS·wss 자동) |
| 제약 | **15분 동안 접속이 없으면 잠든다** → 다음 첫 접속 때 깨어나는 데 약 30~60초 |
| 제약 | 월 750시간 무료 실행, 메모리 512MB — 이 게임엔 충분 |
| 지역 | Singapore 를 고르면 한국에서 가장 빠르다 (핑 약 70~100ms) |

### 절차
1. **GitHub 저장소 만들기** — github.com → New repository (Private 도 됨) → 이 폴더를 push
   ```
   git remote add origin https://github.com/<아이디>/<저장소>.git
   git push -u origin main
   ```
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
