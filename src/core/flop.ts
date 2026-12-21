/**
 * 스스로 쓰러지기 (RC-146 2a) 타이머 규칙 — 서버(match.ts stepFlop)와 화면 예측(main.ts sendInput)이 같이 쓴다.
 * 한쪽만 바꾸면 내 화면의 '누워 있음'이 서버와 어긋난다
 */
export interface FlopConfig {
  /** 최대 누워 있는 초 (지나면 저절로 일어남) */
  maxSec: number;
  /** 일어난 뒤 다시 쓸 수 있을 때까지 초 */
  cooldownSec: number;
  /** 일어나며 사격 못 하는 초 */
  standSec: number;
}

/** left: 남은 누워 있는 초(0 = 서 있음) · ready: 다시 쓸 수 있을 때까지 남은 초 */
export interface FlopState {
  left: number;
  ready: number;
}

/**
 * 한 틱. key = 이번 틱에 G 를 눌렀나, allowed = 스위치 켬 + 땅 위(점프·낙하 중 포함) + 차 밖.
 * 누워 있으면: 다시 누르거나·시간이 다 되거나·허용이 끝나면 일어남(stood). 서 있으면: 누르고 다시 쓰기가 끝났으면 누움(started)
 */
export function flopTick(s: FlopState, key: boolean, allowed: boolean, fc: FlopConfig | undefined, dt: number): { flopping: boolean; started: boolean; stood: boolean } {
  if (s.left > 0) {
    s.left -= dt;
    if (!fc || !allowed || key || s.left <= 1e-9) {
      s.left = 0;
      s.ready = fc?.cooldownSec ?? 0;
      return { flopping: false, started: false, stood: true };
    }
    return { flopping: true, started: false, stood: false };
  }
  s.ready = Math.max(0, s.ready - dt);
  if (!key || !fc || !allowed || s.ready > 1e-9) return { flopping: false, started: false, stood: false };
  s.left = fc.maxSec;
  return { flopping: true, started: true, stood: false };
}
