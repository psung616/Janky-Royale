# 아키텍처

```
data/            밸런스 JSON (match·items·bots)
src/core/        순수 게임 로직 — 서버·클라이언트 공유 (DOM·Node 금지)
  data.ts        JSON 로드 + 타입 + 검증
  rng.ts         시드 RNG
  map.ts         섬 생성, 공간 격자, 충돌 밀어내기, 광선(DDA)·시야
  movement.ts    stepBody — 걷기·달리기·낙하. 서버와 클라 예측이 같이 쓴다
  zone.ts        자기장 단계·축소
  match.ts       매치 상태·1틱 진행(stepMatch)·사격·피해·줍기·회복·사망·승패
  bots.ts        봇 AI (매치 RNG 사용 → 결정론)
  protocol.ts    메시지 타입, 스냅숏 생성, 클라이언트 메시지 검증
server/          Node (ws)
  index.ts       HTTP(dist/ 정적 제공) + WebSocket /ws
  room.ts        로비 → 매치 → 결과 순환, 30Hz 틱, 15Hz 스냅숏, 입력 큐
src/client/      브라우저
  main.ts        화면 전환, 입력 전송, 예측·보정, 보간, 이벤트 처리
  world.ts       three.js 장면 (지형·건물·플레이어·아이템·자기장·궤적), 3인칭(벽 충돌)·1인칭 카메라, 1인칭 손·총
  humanoid.ts    관절 사람 모델 + 자세 애니메이션
  hud.ts         DOM HUD, 미니맵·전체 지도
  input.ts       키보드·마우스·포인터 잠금
  net.ts / sound.ts
scripts/         dev.mjs(서버+Vite), sim.ts(봇 시뮬), smoke.ts(접속 테스트)
tests/core/      Vitest
```

## 좌표·방향
- 지면 XZ, 위 Y. 섬은 -400 ~ +400. 앞 방향 = `(sin yaw, cos yaw)`.
- 미니맵: 오른쪽 = +x, 아래 = +z (지형 텍스처와 같음).

## 한 틱 (`stepMatch`)
수송기 이동 → 봇 생각(입력 채움) → 플레이어별: 액션(줍기·장전·회복·교체) → 이동 → 타이머 → 사격 → 자기장 진행·피해 → 생존자 1명 이하면 종료.
이벤트(`shot`·`hit`·`kill`·`itemAdd/Del`·`zone`…)는 `m.events` 에 쌓이고 서버가 스냅숏마다 꺼낸다.

## 네트워크 (D-009)
- C→S: `hello{v,name}`, `start`, `input{seq,mx,mz,yaw,fire,sprint,act?}` (30Hz)
- S→C: `welcome`, `lobby`, `start{seed,roster,items,you,plane}`, `snap{time,phase,alive,plane,zone,p[],ev[],me?}`, `end{winner,results}`
- 지도는 보내지 않는다: 양쪽이 `generateMap(seed)` 로 같은 섬을 만든다 (테스트로 보장).
- 아이템은 `start` 에 전체, 이후 `itemAdd/itemDel` 이벤트로 변경분 (WebSocket 은 순서·전달 보장).
- 서버는 사람마다 입력 큐에서 틱당 1개 소비, 비면 직전 입력 유지. 큐 6개 초과 시 오래된 것 버림(액션은 보존).
- 클라: 예측 → 스냅숏 `me.ack` 이후 입력 재적용 → 2m 이내 오차는 화면에서 부드럽게 흡수.

## 성능 (2026-12-03 측정)
- 서버 시뮬: 24명 기준 틱당 약 0.01~0.015ms
- 스냅숏 약 1.2KB × 15Hz × 접속자 수
- 클라이언트: 138fps (개발 PC, Chrome), 빌드 JS 590KB(gzip 153KB, 대부분 three.js)
