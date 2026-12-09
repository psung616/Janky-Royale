# 작업 오케스트레이션 — 맥락 파악 · 독립 검증 절차

> 사용자 지시(2026-12-09): "다른 세션이 이전 봇 학습 성능과 어드민 이슈를 제대로 파악하지 못한다. 작업 검증 때 내가 요청한 작업에 대해 그런 내용을 모두 꼼꼼히 파악하게."
> **모든 작업**(코드·데이터·설정 변경, 사용자 요청 하나 단위)은 이 절차를 따른다. 문서만 고치는 작은 작업은 §2 브리핑을 짧게 써도 되지만 건너뛰지는 않는다.

## 0. 한눈에
```
요청 ─▶ ① 브리핑(영역 판별 → 영역 문서 읽기 → 알려진 이슈 대조 → 교차 영향)
      ─▶ ② 계획 → 사용자 승인 (기존 규칙. 큰 기능은 그 전에 구현 방법 2~4가지를 선택지로 물어 고르게 — CLAUDE.md 규칙 8)
      ─▶ ③ 구현
      ─▶ ④ 자체 확인 (npm run check + 영역 문서의 '검증 방법')
      ─▶ ⑤ 독립 검증 (task-verifier 에이전트 — 구현을 안 본 새 맥락)
      ─▶ ⑥ 영역 문서 갱신 (새 수치·이슈·상태를 덧붙임)
      ─▶ ⑦ 커밋·push + 사용자 보고(검증표 요약 포함)
```

## 1. 영역 지도 — 이 작업이 어디에 닿나
요청 문장·바꿀 파일이 아래 중 하나라도 걸리면 그 영역 문서를 **끝까지** 읽는다.

| 영역 | 걸리는 말·파일 | 반드시 읽을 문서 |
|---|---|---|
| **봇 두뇌** | 봇·AI·두뇌·MLP·학습·강화학습·난이도·유형 / `src/core/bots.ts`·`bot_brain.ts`·`data/bots.json`·`bot_brain.json`·`bot_type_brains.json`·`scripts/*bot*`·`train_bots.yml` | `docs/areas/bots.md` · D-016·D-018 |
| **어드민** | 어드민·관리자·설정 화면·저장·학습 시작·회원 관리 / `src/admin/**`·`server/admin/**`·`settings_scope.ts`·`admin.html` | `docs/areas/admin.md` · D-017·D-018 |
| **회원·DB** | 회원·가입·로그인·기록·DB·Neon·메일 / `server/auth/**`·`server/db/**` | `docs/design/database.md` · D-013·D-019·D-020·D-021 · `docs/areas/admin.md` §3 회원 |
| **경기 규칙·밸런스** | 인원·자기장·무기·아이템·지도 / `data/match.json`·`items.json`·`src/core/match.ts` | `docs/design/BALANCE.md` · **`docs/areas/bots.md` B1·B7**(봇이 학습한 상황이 바뀜) |
| **첫 화면·메뉴 UI** | 첫 화면·타이틀·로고·인트로 / `src/client/main.ts`·`splash.ts`·`home.ts`·`auth.ts`·`style.css` | `docs/design/title_screen_plan.md` · RC-047~049 |
| **경기 화면·그래픽** | HUD·카메라·캐릭터·효과 | `docs/design/quality_plan.md` |
| **네트워크·서버** | 프로토콜·틱·방 / `src/core/protocol.ts`·`server/room.ts` | `docs/design/ARCHITECTURE.md` · D-009 |

영역 문서(`docs/areas/*.md`)가 아직 없는 영역은 기존 문서와 HANDOFF '함정·주의'를 읽는다. 같은 영역에서 두 번 이상 맥락을 놓쳤다면 그 영역 문서를 새로 만든다(TASKS 에 등록).

## 2. 작업 브리핑 (계획의 맨 앞에 반드시)
사용자에게 계획을 보여 줄 때 아래 칸을 **모두** 채워 맨 앞에 붙인다. 빈칸은 "없음 — 이유"로 쓴다. (`context-scout` 에이전트에게 맡겨도 된다 — §4)

```markdown
## 작업 브리핑
- 요청 원문: (사용자 말 그대로 붙임)
- 요청 항목 쪼개기 (검증 때 이 목록으로 하나씩 판정):
  - [ ] R1 …
  - [ ] R2 …
- 닿는 영역: (§1 기준) + 교차 영향(§3)으로 늘어난 영역
- 읽은 문서: (경로 나열)
- 관련 이력: RC-xxx — 무엇을 했고 무엇이 남았나 (CHANGES 에서 영역 이름으로 찾음)
- 해당하는 알려진 이슈: (영역 문서 이슈 번호 — 예: bots B1·B2, admin A3·A5) / 각 이슈가 이번 작업에 어떤 영향인지 한 줄
- 지켜야 할 불변식: (PRINCIPLES·영역 문서의 '규칙'·'불변식')
- 기준 수치: (영역 문서 성능 기록의 최신 줄 — 이번 작업 후 비교할 값)
- 검증 계획: (명령·화면·비교 기준)
- 사람에게 확인할 것: (승인·선택이 필요한 것)
```

## 3. 교차 영향표 — 여기를 바꾸면 저기도 본다
RC-050(인원 100→50)에서 봇 두뇌 재학습·학습 설정 영향을 놓친 것 같은 일을 막는 표다.

| 바꾸는 것 | 함께 확인할 것 |
|---|---|
| `data/match.json` 의 `maxPlayers`·`map`·`zone` | 봇: 학습 때와 상황 분포가 달라짐(bots B1·B7) → `bench:bots`·`sim` 다시 재서 `bots.md` §5 에 기록, 학습 기본값 적정성(B2·admin A5) · 화면: 이 값을 화면이 읽는지(admin A4) |
| `data/items.json` (무기 수치·순서) | 봇 B7 · 스냅숏 무기 번호(`weaponIndex`) 순서 → 클라이언트 같이 배포 · 어드민 범위 |
| `data/bots.json` 구조 | 어드민 `schema.ts`·유형 탭 · `validateData` · 학습 스크립트 |
| `src/core/bot_brain.ts` 입력·행동 / `bots.ts` `observe` | **재학습 필수**(bots B5) · 어드민 라벨(`schema.ts` INPUT_LABELS·ACTION_LABELS)·노드 그래프 · `data/bot_brain.json` 검사 |
| `src/core/bots.ts` 규칙 봇 | 결정론(bots B8) · 따라 하기 데이터가 바뀜 → 두뇌 성능 다시 측정 |
| `src/client/**` 가 `DATA.*` 를 새로 읽음 | `settings_scope.ts` 에서 그 경로를 deploy 로 (admin A4) |
| `src/core/settings_scope.ts` | 어드민 저장 흐름·커밋 종류(`[skip render]` 여부) · 테스트 '설정 적용 범위' |
| `server/admin/**` 저장·GitHub | admin A3(main 커밋) · `admin.test.ts` 'GitHub 커밋' |
| `server/auth/store.ts`·`pg_store.ts`·`server/db/**` | `accountChanged`/`sessionsChanged` 호출 · `docs/design/database.md` 먼저 고침(D-020) · 마이그레이션은 새 번호로 |
| 회원 계정 필드 | `normalizeData` 기본값 · `listUsers`/`userDetail` 에 해시 금지(admin A9) · DB 열 대응표 |
| `src/core/protocol.ts` | `PROTOCOL_VERSION` 올림 · `scripts/smoke.ts` hello 버전 |
| `server/rooms.ts` 방 고르기·방 닫기 | 어드민 합친 통계·`matchRunning`(admin A20) · 같은 계정 끊기 · 접속 번호 겹침 · `tests/server/rooms.test.ts` |
| `room.ts` 경기 시작·끝 | 어드민 설정 적용 시점 · 경기 끝 커밋 · 회원 기록·보상 · 두뇌 표본 |
| 환경변수 추가 | `render.yaml`(sync: false) · `docs/process/DEPLOY.md` · 비밀은 커밋 금지 |

## 4. 에이전트 (Claude Code)
`.claude/agents/` 에 있다. 오케스트레이터(작업하는 세션)가 부른다.

| 에이전트 | 언제 | 하는 일 | 못 하는 일 |
|---|---|---|---|
| `context-scout` | ① 브리핑 | 요청 원문을 받아 §1·§3 으로 영역을 정하고, 영역 문서·CHANGES·DECISIONS·코드를 읽어 §2 브리핑 초안을 돌려준다. 문서와 코드가 다르면 그것도 보고 | 파일 수정 |
| `task-verifier` | ⑤ 독립 검증 | 요청 원문 + 브리핑 + `git diff` 를 받아, **구현 과정을 모르는 상태로** 영역 문서를 직접 읽고 요청 항목·알려진 이슈·불변식·기준 수치·문서 갱신을 하나씩 판정한다. 필요하면 `npm run check`·`bench:bots`·`sim` 을 직접 돌린다 | 파일 수정(판정만) |

부르는 법(오케스트레이터가): "context-scout 에이전트로 이 요청의 브리핑을 만들어: <요청 원문>" / "task-verifier 에이전트로 검증해: 요청 원문 · 브리핑 · 바뀐 파일".
슬래시 명령도 있다: `/brief <요청>` · `/verify` (`.claude/commands/`).

에이전트를 못 쓰는 환경이면 같은 순서를 직접 하되, ⑤는 **구현을 끝낸 뒤 영역 문서를 처음부터 다시 읽고** 판정표를 채운다.

## 5. 검증 보고 형식 (⑤의 결과, 사용자 보고에 요약)
```markdown
## 검증 결과 — RC-xxx
| 구분 | 항목 | 판정 | 근거 |
|---|---|---|---|
| 요청 | R1 … | ✅ / ❌ / ⚠️ | 파일:줄 · 명령 출력 · 캡처 |
| 알려진 이슈 | bots B1 … | 영향 없음 / 악화 / 해결 | |
| 불변식 | 결정론 · src/core 순수성 · 해시 비노출 … | ✅ / ❌ | |
| 기준 수치 | bench 두뇌 순위 23.6 → ? | 유지 / 회귀 | 명령 출력 |
| 문서 | CHANGES · HANDOFF · 영역 문서 갱신 | ✅ / ❌ | |
판정: 통과 / 고쳐야 함(❌ 목록)
```
❌ 가 하나라도 있으면 고치고 ⑤를 다시 한다. ⚠️(사람 판단 필요)는 사용자에게 그대로 묻는다.

## 6. 지식 쌓기 규칙 (⑥)
- 새로 잰 수치는 영역 문서 '성능 기록'에 **새 줄로**(날짜·RC·조건). 옛 줄은 지우지 않는다
- 새로 발견한 문제는 '알려진 이슈'에 새 번호로. 해결되면 상태만 바꾼다(`해결 RC-xxx`)
- 영역 문서와 코드가 다르면 **코드가 진실** — 문서를 고치고 CHANGES 에 한 줄
- 영역 문서 머리의 '마지막 갱신'을 고친다
- 사용자가 지적한 "파악 못 한 것"은 해당 영역 문서 이슈 표와 이 문서 §3 에 반영해 다음 세션이 같은 실수를 하지 않게 한다
