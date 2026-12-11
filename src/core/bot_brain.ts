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
  // RC-073 (H 단계, gear_design §9.5·§12): 내 장비 정보(주운 장비만 — 봇도 줍기 전엔 모름)·자세
  'helmet',
  'myDamage',
  'gunRisk',
  'moveSpeed',
  'myPose',
  'enemyPose',
  // RC-108: 마지막으로 본 적의 기억 (숨은 적 찾아가기)
  'memDist',
  'memAge',
] as const;

/** 출력(행동) 순서. 실행은 bots.ts 가 맡는다 */
export const BRAIN_ACTIONS = ['fight', 'charge', 'flee', 'loot', 'zone', 'heal', 'reload', 'roam', 'crouch', 'prone'] as const;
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

/**
 * 학습 없이 행동 성향을 조정하는 손잡이 (data/bots.json 의 brainTuning, 어드민 화면에서 조정 — RC-037).
 * 두뇌 출력(행동별 점수)에 더한 뒤 가장 큰 행동을 고른다. 점수 차이는 보통 5 안팎이라 ±5 면 꽤 바뀐다.
 * 새 손잡이를 더할 땐 이 인터페이스 + applyTuning + data.ts 검사 + 어드민 화면 설명(src/admin/schema.ts)에 넣는다.
 */
export interface BrainTuning {
  /** 행동별 점수 더하기 (+ = 더 자주 고름) */
  actionBias: Partial<Record<BrainAction, number>>;
  /** 성격이 행동에 주는 영향 세기 (0 = 두뇌가 배운 그대로) */
  personaStrength: { aggression: number; caution: number };
}

/** 성격 1단위(-1~1)가 행동 점수에 주는 방향. 세기는 personaStrength 가 곱해진다 */
export const PERSONA_EFFECTS: Record<keyof BrainTuning['personaStrength'], Partial<Record<BrainAction, number>>> = {
  aggression: { fight: 1, charge: 1, flee: -1 },
  caution: { flee: 1, heal: 1, fight: -1 },
};

/** 행동 점수에 손잡이를 적용한다 (제자리 수정) */
export function applyTuning(logits: number[], tuning: BrainTuning | undefined, persona: Persona): number[] {
  if (!tuning) return logits;
  for (const [a, v] of Object.entries(tuning.actionBias)) {
    const i = BRAIN_ACTIONS.indexOf(a as BrainAction);
    if (i >= 0 && v) logits[i]! += v;
  }
  for (const [trait, strength] of Object.entries(tuning.personaStrength) as [keyof BrainTuning['personaStrength'], number][]) {
    if (!strength) continue;
    const centered = (persona[trait] - 0.5) * 2; // -1 ~ 1
    for (const [a, dir] of Object.entries(PERSONA_EFFECTS[trait])) logits[BRAIN_ACTIONS.indexOf(a as BrainAction)]! += strength * centered * dir!;
  }
  return logits;
}

/** 손잡이까지 적용한 행동 고르기 (게임에서 쓰는 것) */
export function decideTuned(net: BrainNet, input: readonly number[], tuning: BrainTuning | undefined, persona: Persona): number {
  return argmax(applyTuning(forward(net, input), tuning, persona));
}

/** 손잡이 값 검사 */
export function validateTuning(t: BrainTuning | undefined): string[] {
  if (!t) return [];
  const errors: string[] = [];
  for (const [a, v] of Object.entries(t.actionBias ?? {})) {
    if (!BRAIN_ACTIONS.includes(a as BrainAction)) errors.push(`bots.brainTuning.actionBias: 모르는 행동 ${a}`);
    if (!Number.isFinite(v) || Math.abs(v) > 50) errors.push(`bots.brainTuning.actionBias.${a}: -50~50 숫자여야 함`);
  }
  for (const [k, v] of Object.entries(t.personaStrength ?? {})) {
    if (!(k in PERSONA_EFFECTS)) errors.push(`bots.brainTuning.personaStrength: 모르는 성격 ${k}`);
    if (!Number.isFinite(v) || v < 0 || v > 50) errors.push(`bots.brainTuning.personaStrength.${k}: 0~50 숫자여야 함`);
  }
  return errors;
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

// ---------------- 봇 유형 (RC-039) ----------------

/** 유형별 학습 목표: 학습 점수의 무게. 어드민에서 정하고 GitHub Actions 학습이 쓴다 */
export interface TrainGoal {
  /** 순위(최후의 1인 = 1) 무게 */
  placement: number;
  /** 처치 1번 무게 */
  kills: number;
  /** 딜 1점 무게 (100딜 = 무게 × 100) */
  damage: number;
  /** 자기장에 죽으면 빼는 점수 */
  zoneDeath: number;
  /** 적이 보일 때 교전(fight·charge) 최소 비율 — 이보다 적게 싸우는 두뇌는 고르지 않는다 */
  minEngage: number;
}

/** 유형이 전체 손잡이에 더하는 값 (일부만 줘도 됨) */
export interface TuningPatch {
  actionBias?: Partial<Record<BrainAction, number>>;
  personaStrength?: Partial<BrainTuning['personaStrength']>;
}

export interface BotType {
  /** 영문 소문자 id (유형별 두뇌 파일의 키) */
  id: string;
  name: string;
  /** 두뇌 봇 중 이 유형 비율 (유형끼리 상대 비율) */
  share: number;
  /** 전체 손잡이에 더하는 이 유형의 손잡이 */
  tuning?: TuningPatch;
  goal: TrainGoal;
}

export interface TrainingConfig {
  gens: number;
  pop: number;
  matches: number;
}

/** 0~1 값으로 유형 하나 고르기 (비율대로) */
export function pickType(types: readonly BotType[] | undefined, r: number): BotType | null {
  if (!types || types.length === 0) return null;
  const total = types.reduce((s, t) => s + Math.max(0, t.share), 0);
  if (total <= 0) return null;
  let acc = 0;
  for (const t of types) {
    acc += Math.max(0, t.share) / total;
    if (r < acc) return t;
  }
  return types[types.length - 1]!;
}

/** 전체 손잡이 + 유형 손잡이 (행동 점수·성격 세기를 더한다) */
export function combineTuning(base: BrainTuning | undefined, extra: TuningPatch | undefined): BrainTuning | undefined {
  if (!extra) return base;
  const bias: Partial<Record<BrainAction, number>> = { ...(base?.actionBias ?? {}) };
  for (const [a, v] of Object.entries(extra.actionBias ?? {})) bias[a as BrainAction] = (bias[a as BrainAction] ?? 0) + (v ?? 0);
  const ps = { aggression: base?.personaStrength.aggression ?? 0, caution: base?.personaStrength.caution ?? 0 };
  for (const [k, v] of Object.entries(extra.personaStrength ?? {})) ps[k as keyof typeof ps] += v ?? 0;
  return { actionBias: bias, personaStrength: ps };
}

export function validateTypes(types: readonly BotType[] | undefined, typeBrains: Record<string, BrainNet>): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const [i, t] of (types ?? []).entries()) {
    const at = `bots.types[${i}]`;
    if (!/^[a-z][a-z0-9_]{0,23}$/.test(t.id ?? '')) errors.push(`${at}.id 는 영문 소문자로 시작 (영문·숫자·_ 24자까지)`);
    if (ids.has(t.id)) errors.push(`${at}.id ${t.id} 가 겹침`);
    ids.add(t.id);
    if (!t.name) errors.push(`${at}.name 이 비어 있음`);
    if (!(t.share >= 0)) errors.push(`${at}.share 는 0 이상`);
    const g = t.goal;
    if (!g) errors.push(`${at}.goal 이 없음`);
    else {
      for (const k of ['placement', 'kills', 'damage', 'zoneDeath'] as const) if (!(g[k] >= 0 && g[k] <= 10)) errors.push(`${at}.goal.${k} 는 0~10`);
      if (!(g.minEngage >= 0 && g.minEngage <= 1)) errors.push(`${at}.goal.minEngage 는 0~1`);
    }
    if (t.tuning) errors.push(...validateTuning({ actionBias: t.tuning.actionBias ?? {}, personaStrength: { aggression: 0, caution: 0, ...(t.tuning.personaStrength ?? {}) } }).map((e) => `${at}.${e.replace('bots.brainTuning.', 'tuning.')}`));
  }
  if (types && types.length > 0 && types.every((t) => !(t.share > 0))) errors.push('bots.types: 비율이 0 보다 큰 유형이 하나는 있어야 함');
  for (const [id, net] of Object.entries(typeBrains)) {
    if (!ids.has(id)) errors.push(`bot_type_brains: ${id} 유형이 bots.types 에 없음`);
    errors.push(...validateNet(net).map((e) => `bot_type_brains.${id}: ${e}`));
  }
  return errors;
}
