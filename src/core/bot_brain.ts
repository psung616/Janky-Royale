/**
 * 봇 두뇌: 작은 MLP(다층 퍼셉트론). 상황 숫자 → 행동 하나.
 * 게임 코드에 의존하지 않는 순수 계산이라 서버·브라우저·학습 스크립트가 함께 쓴다.
 * 결정론(PRINCIPLES 3): 곱셈·덧셈·ReLU·argmax 만 쓰고 난수를 쓰지 않는다.
 * 가중치는 data/bot_brain.json (학습: scripts/train_bots.ts).
 */

/** 입력 순서. 바꾸면 학습을 다시 해야 한다 (가중치 파일의 inputs 와 같아야 로드됨) */
export const BRAIN_INPUTS = [
  'hp',
  'armor',
  'hasGun',
  'gunRange',
  'ammo',
  'mag',
  'hasMelee',
  'heals',
  'canHeal',
  'enemySeen',
  'enemyDist',
  'enemyRangeRatio',
  'enemyHasGun',
  'enemyHp',
  'nearbyEnemies',
  'hurt',
  'outsideZone',
  'outsideNextZone',
  'zoneUrgency',
  'zoneDps',
  'aliveRatio',
  'lootNear',
  'busy',
  'indoor',
  'aggression',
  'caution',
  'skill',
] as const;

/** 출력(행동) 순서. 실행은 bots.ts 가 맡는다 */
export const BRAIN_ACTIONS = ['fight', 'charge', 'flee', 'loot', 'zone', 'heal', 'reload', 'roam'] as const;
export type BrainAction = (typeof BRAIN_ACTIONS)[number];

export interface BrainLayer {
  inSize: number;
  outSize: number;
  /** 행 우선 out × in */
  w: number[];
  b: number[];
}

export interface BrainNet {
  version: number;
  inputs: readonly string[];
  actions: readonly string[];
  layers: BrainLayer[];
  /** 학습 기록(사람이 보는 용도) */
  note?: string;
}

/** 봇마다 다른 성격 (0~1). 같은 두뇌라도 성격 입력에 따라 다르게 행동한다 */
export interface Persona {
  aggression: number;
  caution: number;
  skill: number;
}

/** (시드, 번호, 종류) → [0,1). 매치 RNG 를 소모하지 않는 고정 해시 */
export function hash01(seed: number, id: number, k: number): number {
  let x = (Math.imul(seed >>> 0, 0x9e3779b1) ^ Math.imul(id + 1, 0x85ebca77) ^ Math.imul(k + 1, 0xc2b2ae3d)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/** 시드·봇 번호로 정해지는 성격. 매치 RNG 를 소모하지 않아 기존 난수 순서가 그대로다 */
export function personaFor(seed: number, id: number): Persona {
  return { aggression: hash01(seed, id, 0), caution: hash01(seed, id, 1), skill: hash01(seed, id, 2) };
}

/** 층별 출력을 담아 둔다 (학습 역전파용). 추론만 하면 logits 만 쓴다 */
export function forwardAll(net: BrainNet, input: readonly number[]): number[][] {
  const outs: number[][] = [];
  let x: readonly number[] = input;
  for (let li = 0; li < net.layers.length; li++) {
    const L = net.layers[li]!;
    const y = new Array<number>(L.outSize);
    const last = li === net.layers.length - 1;
    for (let o = 0; o < L.outSize; o++) {
      let s = L.b[o]!;
      const row = o * L.inSize;
      for (let i = 0; i < L.inSize; i++) s += L.w[row + i]! * x[i]!;
      y[o] = last || s > 0 ? s : 0;
    }
    outs.push(y);
    x = y;
  }
  return outs;
}

export function forward(net: BrainNet, input: readonly number[]): number[] {
  const all = forwardAll(net, input);
  return all[all.length - 1]!;
}

/** 가장 점수가 높은 행동 번호. 같으면 앞 번호 */
export function argmax(v: readonly number[]): number {
  let best = 0;
  for (let i = 1; i < v.length; i++) if (v[i]! > v[best]!) best = i;
  return best;
}

export function decide(net: BrainNet, input: readonly number[]): number {
  return argmax(forward(net, input));
}

/** 가중치 파일 검사. 문제 목록을 돌려준다 (빈 배열 = 정상) */
export function validateNet(net: BrainNet): string[] {
  const errors: string[] = [];
  if (net.inputs.length !== BRAIN_INPUTS.length || net.inputs.some((n, i) => n !== BRAIN_INPUTS[i])) errors.push('bot_brain: 입력 목록이 코드(BRAIN_INPUTS)와 다름 — 다시 학습 필요');
  if (net.actions.length !== BRAIN_ACTIONS.length || net.actions.some((n, i) => n !== BRAIN_ACTIONS[i])) errors.push('bot_brain: 행동 목록이 코드(BRAIN_ACTIONS)와 다름 — 다시 학습 필요');
  let prev: number = BRAIN_INPUTS.length;
  for (const [i, L] of net.layers.entries()) {
    if (L.inSize !== prev) errors.push(`bot_brain: ${i}층 입력 크기 ${L.inSize} ≠ ${prev}`);
    if (L.w.length !== L.inSize * L.outSize || L.b.length !== L.outSize) errors.push(`bot_brain: ${i}층 가중치 개수 오류`);
    if (L.w.some((v) => !Number.isFinite(v)) || L.b.some((v) => !Number.isFinite(v))) errors.push(`bot_brain: ${i}층에 숫자가 아닌 값`);
    prev = L.outSize;
  }
  if (net.layers.length > 0 && prev !== BRAIN_ACTIONS.length) errors.push(`bot_brain: 출력 크기 ${prev} ≠ 행동 ${BRAIN_ACTIONS.length}`);
  return errors;
}

/** 학습되지 않은(층이 없는) 가중치 파일이면 null → 규칙 봇 */
export function loadNet(json: unknown): BrainNet | null {
  const net = json as BrainNet;
  if (!net || !Array.isArray(net.layers) || net.layers.length === 0) return null;
  return net;
}

/** 무작위 초기화 (학습 시작용). rand 는 [0,1) */
export function createNet(hidden: readonly number[], rand: () => number): BrainNet {
  const sizes = [BRAIN_INPUTS.length, ...hidden, BRAIN_ACTIONS.length];
  const layers: BrainLayer[] = [];
  for (let i = 0; i + 1 < sizes.length; i++) {
    const inSize = sizes[i]!;
    const outSize = sizes[i + 1]!;
    const scale = Math.sqrt(2 / inSize);
    const w = Array.from({ length: inSize * outSize }, () => (rand() * 2 - 1) * scale);
    layers.push({ inSize, outSize, w, b: new Array<number>(outSize).fill(0) });
  }
  return { version: 1, inputs: [...BRAIN_INPUTS], actions: [...BRAIN_ACTIONS], layers };
}

export const paramCount = (net: BrainNet): number => net.layers.reduce((n, L) => n + L.w.length + L.b.length, 0);

/** 모든 가중치를 한 줄 배열로 (진화 학습용) */
export function flatten(net: BrainNet): number[] {
  const out: number[] = [];
  for (const L of net.layers) out.push(...L.w, ...L.b);
  return out;
}

export function unflatten(shape: BrainNet, flat: readonly number[]): BrainNet {
  let k = 0;
  const layers = shape.layers.map((L) => {
    const w = flat.slice(k, k + L.w.length);
    k += L.w.length;
    const b = flat.slice(k, k + L.b.length);
    k += L.b.length;
    return { inSize: L.inSize, outSize: L.outSize, w, b };
  });
  return { version: shape.version, inputs: shape.inputs, actions: shape.actions, layers };
}
