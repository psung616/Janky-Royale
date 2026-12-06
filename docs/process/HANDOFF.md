# 세션 인수인계

새 세션은 여기서 시작한다. 작업을 마치면 갱신한다.

## 현재 상태 (2026-12-06)
- **RC-007**: 정식 이름 **Janky Royale**, 폴더 `C:\github_project\janky_royale`, 저장소 https://github.com/psung616/Janky-Royale (origin/main)
- **RC-004 로 장르 전환**: "붕붕 키우기"(2D 서바이버라이크) → "Janky Royale"(구 가제 "라스트 드롭", 3D 온라인 배틀로얄). 이전 게임은 `../claude_game_bungbung/` 에 백업
- v0.3 구현 완료 (TASKS P5-01~09, P5-11~15: 섬 800m·32명, 1·3인칭 전환, 사람 캐릭터, 달리기 강화, 근접 무기·주먹)
- `npm run check`(타입 3종 + 테스트 25개), `npm run build` 통과
- 연기 테스트: 접속 → 매치(사람 1 + 봇 23) → 강하 → 착지, 스냅숏 약 1.2KB
- 브라우저 확인(Chrome, dev 서버): 타이틀 → 대기실 → 수송기 → 강하 → 착지 → 무기 줍기 → 사격(탄 감소) → 처치 기록·자기장 경고. 138fps, 콘솔 오류 없음
- 봇 시뮬(32명, 800m 섬): 한 판 5.4~9.1분, 틱당 약 0.01ms
- 결과 화면(end 메시지 → 순위표 → 대기실 복귀)은 브라우저에서 끝까지 확인 못 함 (자동화 탭이 중간에 닫힘). 탈락 화면·관전은 확인

## 다음 할 일
0. 배포: GitHub push 완료 → 👤 Render Blueprint 연결 (`docs/process/DEPLOY.md`, 서비스 이름 `janky-royale`)
1. P5-10 사람 플레이테스트 — 특히 마우스 조작감, 봇 난이도, **두 브라우저 동시 접속**
2. P6 중 우선순위 결정 (사람). 인터넷 너머 친구와 하려면 P6-01 지연 보상 + P6-02 배포가 필요

## 함정·주의
- 서버는 `node server/index.ts` 로 .ts 를 직접 실행한다(Node 24 타입 제거). import 에 `.ts` 확장자 필수, enum·parameter property 금지(`erasableSyntaxOnly` 가 잡아 줌)
- `data/*.json` 을 바꾸면 서버도 재시작해야 한다 (`npm run dev` 는 `--watch` 로 서버 코드 변경만 감지)
- 스냅숏의 '든 것' 번호는 `protocol.weaponIndex()` = 총 id 다음 근접 id 순서. `data/items.json` 의 순서를 바꾸면 클라이언트도 같이 배포해야 한다
- 지도는 네트워크로 보내지 않는다. `generateMap` 에 RNG 호출 순서를 바꾸면 서버·클라 모두 바뀌니 같이 배포
- `window.__game` 디버그 핸들은 개발 서버(5173)에서만 있다. 자동화 테스트는 이걸로 상태를 읽고 `KeyboardEvent` 를 dispatch 하면 된다
- 자동화 클릭으로는 포인터 잠금이 안 걸릴 수 있다. 그래서 사격은 잠금 없이도 되게 했다(시점 회전만 잠금 필요)
- 자동화로 연 Chrome 창이 뒤에 있으면 rAF 가 느려진다 (입력 전송도 rAF 에 묶여 있음)
- Windows 에서 `npm run dev` 를 강제 종료하면 자식 프로세스(서버·Vite)가 남아 포트를 잡고 있을 수 있다 → `netstat -ano | findstr 8787` 로 확인 후 종료
- 사람이 모두 나가면 진행 중인 매치는 즉시 끝나고 대기실로 돌아간다
