/**
 * 수송기·낙하 연출 계산 (RC-034). three·DOM 없이 숫자만 — 테스트할 수 있다.
 * 서버가 이미 보내 주는 것(수송기 경로·진행도, 내 고도, 생존 상태)만 쓴다.
 */

/** 낙하산이 다 펴지는 시간(초) */
export const CHUTE_OPEN_TIME = 0.6;
/** 착지 자세(무릎 굽힘) 시간(초) */
export const LAND_TIME = 0.35;

/** 수송기가 경로 끝까지 남은 시간(초). path = [x0,z0,x1,z1], t = 진행도 0~1 */
export function planeRemainingSec(path: readonly [number, number, number, number], t: number, speed: number): number {
  const len = Math.hypot(path[2] - path[0], path[3] - path[1]);
  return Math.max(0, (1 - Math.min(1, Math.max(0, t))) * (len / Math.max(1e-6, speed)));
}

/** 아직 수송기에 탄 사람 수 (life 0 = 수송기) */
export function countAboard(players: Iterable<{ life: number }>): number {
  let n = 0;
  for (const p of players) if (p.life === 0) n++;
  return n;
}

/** 고도 막대 채움 비율 0~1 (top = 수송기 고도) */
export function gaugeK(alt: number, top: number): number {
  return Math.max(0, Math.min(1, alt / Math.max(1, top)));
}

/** m/s → km/h (정수) */
export function kmh(ms: number): number {
  return Math.round(Math.max(0, ms) * 3.6);
}

/**
 * 낙하산 펴짐 정도: 0(접힘) → 1(다 펴짐). 끝에서 살짝 넘쳤다가 돌아온다('펑').
 * t = 펴기 시작한 뒤 지난 시간(초)
 */
export function chuteOpen(t: number): number {
  if (t <= 0) return 0.08;
  if (t >= CHUTE_OPEN_TIME) return 1;
  const k = t / CHUTE_OPEN_TIME;
  // ease-out-back: 1.08 근처까지 갔다가 1 로
  const c = 1.9;
  const e = 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2;
  return 0.08 + (1 - 0.08) * e;
}

/** 착지 자세 세기 0~1: 닿자마자 굽혔다가 펴진다 (t = 착지 뒤 지난 시간) */
export function landCrouch(t: number): number {
  if (t < 0 || t >= LAND_TIME) return 0;
  const k = t / LAND_TIME;
  return k < 0.25 ? k / 0.25 : 1 - (k - 0.25) / 0.75;
}

/** 수송기 엔진 소리 크기: 거리(m)에 따라 천천히 줄어든다(땅에서도 머리 위 비행기는 들린다) */
export function engineGain(dist: number): number {
  return 1 / (1 + dist * dist * 0.0002);
}

/** 바람 소리 크기 0~1: 낙하 속도(m/s)에 따라 (낙하산 속도쯤이면 아주 작게) */
export function windGain(speed: number): number {
  return Math.max(0, Math.min(1, (speed - 4) / 18));
}

/** 착지 먼지 색: 땅 종류별 (풀밭은 마른 흙빛, 마을 바닥은 모래빛, 단단한 바닥은 회색) */
export const DUST_COLOR: Record<'grass' | 'sand' | 'hard', number> = { grass: 0xa39472, sand: 0xc9b183, hard: 0xa9a59c };
