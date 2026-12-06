# CLAUDE.md — janky_royale "Janky Royale" (브라우저 3D 온라인 배틀로얄)

수송기에서 섬으로 뛰어내려 무기를 줍고, 줄어드는 자기장 안에서 **최후의 1인**이 될 때까지 싸우는 오리지널 배틀로얄.
three.js 로우폴리 3D, 1·3인칭 시점, 서버 권위형 온라인 멀티플레이(최대 100명, 빈 자리는 봇 [BOT]n). 섬 1600m, 마을·도시·공단 24곳.

> 상태: **v0.3** (RC-004 로 장르 전환. 이전 게임 "붕붕 키우기"는 `../claude_game_bungbung/` 에 백업)
> 코드는 `docs/requirements/TASKS.md` 의 작업 ID 단위로 작성한다.

## 반드시 먼저 읽을 문서
문서 지도: `docs/README.md`. 아래 문서는 `@` import 로 매 세션 자동 로드된다.

@docs/governance/PRINCIPLES.md
@docs/governance/DECISIONS.md
@docs/process/HANDOFF.md

- `docs/game/GDD.md` — 기획·콘텐츠 · `docs/design/ARCHITECTURE.md` — 코드·네트워크 구조 · `docs/design/BALANCE.md` — 수치·튜닝 기록
- `docs/requirements/TASKS.md` — 작업 목록 · `docs/requirements/CHANGES.md` — 변경은 `RC-NNN` 등록 후 반영

## 절대 원칙 (요약 — 원문은 PRINCIPLES.md 가 우선)
1. 게임 로직(`src/core`)은 DOM·Node 에 의존하지 않는다 — 서버와 브라우저가 같은 코드를 쓴다
2. 밸런스 수치는 `data/*.json` 에만
3. 오리지널 콘텐츠만 — 다른 게임(특정 배틀로얄 포함)의 이름·맵·캐릭터·아트·UI·문구 복제 금지 (D-007)
4. 런타임 의존성 추가는 사람 승인 후에만 (현재: three, ws — D-008)
5. 게임 이름은 `src/branding.ts` 한 곳

## 명령어
```
npm install
npm run dev        # 게임 서버(8787) + Vite(5173) 동시 실행 → http://localhost:5173
npm run check      # 타입 검사(클라·core·서버) + 테스트 — 작업 완료 전 필수
npm run build      # 클라이언트 빌드 → dist/
npm start          # 서버가 dist/ 까지 제공 → http://localhost:8787 (배포용)
npm run sim        # 봇만으로 한 판 시뮬레이션 (밸런스 측정): npm run sim -- [시드] [인원]
node scripts/smoke.ts [포트]   # 실행 중인 서버에 접속해 착지까지 확인
```

배포: Render 무료 플랜 (`render.yaml`, 절차는 `docs/process/DEPLOY.md`)
