# 문서 지도

처음이면: 루트 `README.md`(설치·실행) → `process/HANDOFF.md`(현재 상태·다음 할 일) → `../CLAUDE.md`(작업 규칙).

| 폴더 | 역할 | 문서 |
|---|---|---|
| `governance/` | 바뀌지 않는 원칙과 확정된 결정 | `PRINCIPLES.md`, `DECISIONS.md` |
| `game/` | 무엇을 만드는가 (기획·콘텐츠) | `GDD.md` |
| `design/` | 어떻게 만드는가 (코드·네트워크·수치) + 사용자 개선 계획 | `ARCHITECTURE.md`, `BALANCE.md`, `database.md`(DB 명명 규칙·표 구조), `title_screen_plan.md`(첫 화면 완성도 작업 요청, RC-051), `gear_design.md`(병맛 장비 설계서 — 섹션별 확인 중, RC-053), `quality_plan.md`(1~13단계 진행 중), `visual_contract.md`(**시각 계약** — 색·빛·안개·외곽선·예산 숫자, 그림을 바꾸기 전에 볼 것, RC-179), `visual_overhaul_brief.md`(**비주얼 대개편 지시서** — 사용자 작성 원문, M1~M3, RC-176~) |
| `requirements/` | 작업과 변경 관리 | `TASKS.md`, `CHANGES.md` |
| `process/` | 세션 운영·배포·작업 절차 | `HANDOFF.md`, `DEPLOY.md`, `orchestration.md`(브리핑·독립 검증 절차, RC-052) |
| `areas/` | 영역별 지식(이력·성능 기록·현재 상태·알려진 이슈·검증 방법) — 작업 전 필독 | `bots.md`(봇 두뇌·학습), `admin.md`(어드민) |
| `qa/` | 품질 | `QA_PLAN.md` |
| (맨 위) | 소개용 기술 문서 | `ai_bots.md`(AI 봇 — 신경망·학습 방법 3가지 비교·실패 분석, RC-110) |
| (맨 위) | 개발 이야기 | `dev_log.md`(개발일지 — 날짜순, 실패와 시도까지. 단계마다 이어 씀) |
| `presentation/` | 발표 자료 | `janky_royale_report_full.pptx`(기술 보고서·포트폴리오 126장 — 실패와 시도의 기록, 수치 출처·부록 포함) · `janky_royale_story.pptx`(짧은 발표용 15장). 발표자 노트에 설명·출처, 2026-12-22 |
| `/data` (루트) | 밸런스·콘텐츠 수치 JSON | `data/README.md` |

## 문서 우선순위 (충돌 시)
PRINCIPLES > DECISIONS > GDD > ARCHITECTURE / BALANCE > TASKS > HANDOFF

## 변경 절차
1. 기획·요구사항을 바꾸는 요청 → `requirements/CHANGES.md` 에 `RC-NNN` 등록
2. 사람 승인 → 영향받는 문서 갱신 → 상태: 반영
3. 기술 결정은 `governance/DECISIONS.md` 에 `D-NNN` 으로 기록
