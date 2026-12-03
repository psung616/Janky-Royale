/**
 * 시드 기반 난수 (mulberry32). 게임 로직에서는 Math.random() 대신 이것만 쓴다 (PRINCIPLES 3).
 */
export interface Rng {
  /** [0, 1) */
  next(): number;
  /** [min, max) */
  range(min: number, max: number): number;
  /** [min, maxExclusive) 정수 */
  int(min: number, maxExclusive: number): number;
  pick<T>(list: readonly T[]): T;
}

export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, maxExclusive: number): number => min + Math.floor((maxExclusive - min) * next());
  return {
    next,
    range: (min, max) => min + (max - min) * next(),
    int,
    pick: <T>(list: readonly T[]): T => {
      if (list.length === 0) throw new Error('pick from empty list');
      return list[int(0, list.length)] as T;
    },
  };
}

/** 가중치 표에서 키 하나를 뽑는다. */
export function weightedPick(rng: Rng, weights: Readonly<Record<string, number>>): string {
  const entries = Object.entries(weights);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let roll = rng.next() * total;
  for (const [key, w] of entries) {
    roll -= w;
    if (roll < 0) return key;
  }
  return entries[entries.length - 1]![0];
}
