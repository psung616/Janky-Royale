/**
 * 병맛 장비 공통 구조 (RC-062, gear_design.md §1).
 * 장비 하나하나에 '특성(trait)' id 가 붙는다. 바닥에서는 종류만 보이고, 주운 사람만 특성을 안다.
 * - 정의(이름·등급·효과 수치)는 data/gear.json — 화면 번들에 들어가도 된다. 비밀은 "어느 바닥 아이템이 어떤 특성인지" 뿐
 * - 효과(effects)는 C 단계부터 적용. 여기서는 목록 검사만
 * DOM·Node 를 쓰지 않는다 (서버·화면 공용).
 */
import { weightedPick, type Rng } from './rng.ts';

/** 특성이 붙는 장비 종류 (헬멧·조끼·신발은 D 단계 RC-065, 회복·탄약은 E 단계 RC-069) */
export const GEAR_SLOTS = ['gun', 'melee', 'fist', 'helmet', 'vest', 'shoes', 'heal', 'ammo'] as const;
export type GearSlot = (typeof GEAR_SLOTS)[number];

/** alien = UFO 보급상자 전용 (RC-072, 무게 0 — 바닥 생성에선 안 나옴) */
export const RARITIES = ['normal', 'silly', 'rare', 'dud', 'alien'] as const;
export type Rarity = (typeof RARITIES)[number];

/** 효과 부품 (§4.4). 새 접두사가 이 조합이면 JSON 만 고치면 된다 */
export const EFFECT_PARTS = [
  'damageMul', 'fixedDamage', 'randomDamage', 'firstMagDamageMul', 'afterFirstMagDamageMul', 'intervalMul', 'magMul', 'reloadMul',
  'spreadMul', 'rangeMul', 'bloomPerShot', 'infiniteAmmo', 'jamEvery', 'jamFixSec', 'breakAfterMags', 'breakAfterHits', 'useDelaySec',
  'magDrainPerSec', 'refillOnKill', 'revealOnHitSec', 'loudMul', 'holdSpeedMul', 'knockbackM', 'swapOnHitChance', 'headAlways',
  'cannotFire', 'reverseFire', 'teleportOnPickup', 'soundOverride',
  // D 단계 (헬멧·조끼·신발, §5·§6)
  'headReduction', 'torsoReduction', 'armorBreakAfterHits', 'negateHits', 'torsoTakenMul', 'limbTakenMul', 'damageTakenMul', 'hitSound',
  'hearMul', 'glow', 'moveMul', 'jumpMul', 'burstMul', 'burstSec', 'burstCooldownSec', 'slideRate', 'burstTurnRate', 'footstepMul',
  'randomSpeed', 'healPer100m',
  // E 단계 (회복·탄약, §7 — RC-069)
  'healAmount', 'healMaxHp', 'useSec', 'buffMoveMul', 'buffSec', 'afterMoveMul', 'afterSec', 'stillOnly', 'tintScreen', 'hotPerSec', 'hotSec',
  'onlyBelowHp', 'misfireChance', 'tracer', 'ammoAmountMul', 'shotsPerFire', 'confetti', 'armorPierce',
] as const;
export type EffectPart = (typeof EFFECT_PARTS)[number];

export interface TraitDef {
  /** 접두사 (정상 총·근접은 '' → 원래 이름만) */
  name: string;
  rarity: Rarity;
  on: GearSlot;
  /** 붙는 장비 id 제한 (없으면 그 종류 전부) */
  refs?: string[];
  /** 같은 장비 안에서의 상대 무게 */
  weight: number;
  /** 봇이 주운 뒤 판단하는 값 −2~+2 (RC-073, §9.1): −2 = 바로 버림, 0 미만 = 더 나은 걸 찾음. 없으면 0 */
  botValue?: number;
  effects: Partial<Record<EffectPart, number | boolean | string | number[]>>;
  /** 한 줄 설명 */
  desc: string;
}

export interface GearConfig {
  rarities: Record<Rarity, { name: string; color: string }>;
  limits: {
    /** 장비 종류마다 정상 비율 최소 (§4.5: 50%) */
    minNormalShare: number;
    /** 꽝 비율 최대 (§1.3: 1% 미만) */
    maxDudShare: number;
  };
  loot: {
    /** 파밍 자리마다 덤 개수 0·1·2… 의 무게 (§1.8 제안 B '꾸러미') */
    bundleCountWeights: number[];
    /** 덤으로 나오는 아이템 ('종류:id' → 무게) */
    bundleWeights: Record<string, number>;
    /** 덤이 주 아이템에서 흩어지는 거리 (m) */
    bundleScatter: number;
    /** 총 옆 탄약 묶음 수 [최소, 최대] (§1.4) */
    ammoWithWeapon: [number, number];
    /** 총 옆 탄약이 놓이는 거리 (m) */
    ammoNearM: number;
    /** 총을 주우면 이 거리 안의 맞는 탄약도 같이 (m, §1.8 제안 A) */
    autoAmmoRange: number;
    /** 1인당 목표 (생성 직후 검사 — 어기면 서버 경고) */
    perPlayer: { weapon: number; heal: number; armor: number; helmet?: number; shoes?: number };
  };
  traits: Record<string, TraitDef>;
  /** 바닥 표시용 기본 장비 (헬멧·신발 — 조끼는 items.armor) */
  helmets: Record<string, { name: string; color: string }>;
  shoes: Record<string, { name: string; color: string }>;
}

/** 특성 뽑기 난수의 소금 — 매치 난수(m.rng)와 따로 둬서 아이템 위치·종류·봇 난수 순서를 바꾸지 않는다 (§1.5, bots B8) */
export const GEAR_RNG_SALT = 0x6ea7_5eed;

/** 아이템 종류·id → 특성이 붙는 장비 종류 (없으면 null = 특성 없음) */
export function gearSlotOf(kind: string, ref: string, fistsId: string): GearSlot | null {
  if (kind === 'weapon') return 'gun';
  if (kind === 'melee') return ref === fistsId ? 'fist' : 'melee';
  if (kind === 'armor') return 'vest';
  if (kind === 'helmet') return 'helmet';
  if (kind === 'shoes') return 'shoes';
  if (kind === 'heal') return 'heal';
  if (kind === 'ammo') return 'ammo';
  return null;
}

/** 이 장비에 붙을 수 있는 특성 [id, 정의] */
export function traitsFor(g: GearConfig, slot: GearSlot, ref: string): [string, TraitDef][] {
  return Object.entries(g.traits).filter(([, t]) => t.on === slot && t.weight > 0 && (!t.refs || t.refs.includes(ref)));
}

/** 정상 특성 id (그 종류에서 처음 나오는 normal) */
export function normalTrait(g: GearConfig, slot: GearSlot, ref: string): string | null {
  return traitsFor(g, slot, ref).find(([, t]) => t.rarity === 'normal')?.[0] ?? null;
}

/** 특성 하나 뽑기 */
export function pickTrait(rng: Rng, g: GearConfig, slot: GearSlot, ref: string): string | null {
  const list = traitsFor(g, slot, ref);
  if (list.length === 0) return null;
  return weightedPick(rng, Object.fromEntries(list.map(([id, t]) => [id, t.weight])));
}

/**
 * 보급상자용 특성 뽑기 (RC-072): 원하는 등급 중에서만. 무게가 0 인 전용 특성(외계)도 고른다(무게 0 → 1 로 셈). 없으면 null
 */
export function pickTraitOf(rng: Rng, g: GearConfig, slot: GearSlot, ref: string, rarities: readonly Rarity[]): string | null {
  const list = Object.entries(g.traits).filter(([, t]) => t.on === slot && rarities.includes(t.rarity) && (!t.refs || t.refs.includes(ref)));
  if (list.length === 0) return null;
  return weightedPick(rng, Object.fromEntries(list.map(([id, t]) => [id, t.weight > 0 ? t.weight : 1])));
}

/** 화면에 보일 이름: 접두사 + 원래 이름 (주먹 특성은 이름이 완성형 — 접두사가 '맨주먹'·'솜주먹') */
export function traitDisplayName(g: GearConfig, traitId: string | null | undefined, baseName: string): string {
  const t = traitId ? g.traits[traitId] : undefined;
  if (!t || !t.name) return baseName;
  // 총·근접은 접두사 + 원래 이름, 주먹·헬멧·조끼·신발은 이름이 완성형
  return t.on === 'gun' || t.on === 'melee' ? `${t.name} ${baseName}` : t.name;
}

/** 장비 종류·id 마다 [정상 비율, 꽝 비율] */
export function traitShares(g: GearConfig, slot: GearSlot, ref: string): { normal: number; dud: number } {
  const list = traitsFor(g, slot, ref);
  const sum = list.reduce((s, [, t]) => s + t.weight, 0);
  if (sum <= 0) return { normal: 1, dud: 0 };
  const by = (r: Rarity) => list.filter(([, t]) => t.rarity === r).reduce((s, [, t]) => s + t.weight, 0) / sum;
  return { normal: by('normal'), dud: by('dud') };
}

/** gear.json 검사. refsBySlot = 장비 종류마다 실제 있는 id, kinds = 바닥에 나올 수 있는 '종류:id' */
export function validateGear(g: GearConfig | undefined, refsBySlot: Record<GearSlot, string[]>, kinds: Record<string, Record<string, unknown>>): string[] {
  const e: string[] = [];
  if (!g) return ['gear.json 없음'];
  for (const r of RARITIES) if (!g.rarities?.[r] || !/^#[0-9a-f]{6}$/i.test(g.rarities[r].color)) e.push(`gear.rarities.${r}: 이름·색(#rrggbb) 필요`);
  const lim = g.limits;
  if (!lim || !(lim.minNormalShare >= 0 && lim.minNormalShare <= 1 && lim.maxDudShare >= 0 && lim.maxDudShare < 1)) e.push('gear.limits: 0~1');
  for (const [id, t] of Object.entries(g.traits ?? {})) {
    const where = `gear 특성 ${id}`;
    if (!(GEAR_SLOTS as readonly string[]).includes(t.on)) e.push(`${where}: 붙는 장비 ${t.on} 모름`);
    else if (!id.startsWith(`${t.on}.`)) e.push(`${where}: id 는 '${t.on}.' 로 시작`);
    if (!(RARITIES as readonly string[]).includes(t.rarity)) e.push(`${where}: 등급 ${t.rarity} 모름`);
    if (!(t.weight >= 0) || !Number.isFinite(t.weight)) e.push(`${where}: 무게는 0 이상`);
    if (t.botValue !== undefined && !(Number.isInteger(t.botValue) && t.botValue >= -2 && t.botValue <= 2)) e.push(`${where}: botValue 는 -2~2 정수`);
    if (typeof t.name !== 'string' || typeof t.desc !== 'string') e.push(`${where}: 이름·설명은 글자`);
    if (t.rarity !== 'normal' && !t.name) e.push(`${where}: 정상이 아니면 이름 필요`);
    for (const ref of t.refs ?? []) if (!refsBySlot[t.on]?.includes(ref)) e.push(`${where}: 붙는 장비 ${ref} 없음`);
    for (const [k, v] of Object.entries(t.effects ?? {})) {
      if (!(EFFECT_PARTS as readonly string[]).includes(k)) e.push(`${where}: 효과 부품 ${k} 모름`);
      else if (typeof v === 'number' && (!Number.isFinite(v) || v < 0)) e.push(`${where}: 효과 ${k} 는 0 이상`);
      else if ((k === 'headReduction' || k === 'torsoReduction') && typeof v === 'number' && v > 1) e.push(`${where}: 효과 ${k} 는 0~1`);
      else if (k === 'hitSound' && !['ding', 'party', 'ouch', 'pop'].includes(String(v))) e.push(`${where}: hitSound 는 ding·party·ouch·pop`);
      else if (Array.isArray(v) && !(v.length === 2 && v.every((x) => typeof x === 'number' && x >= 0) && v[0]! <= v[1]!)) e.push(`${where}: 효과 ${k} 는 [최소, 최대]`);
    }
  }
  // 장비마다 정상 50% 이상 · 꽝 1% 미만 · 정상 특성이 꼭 있음
  if (lim && g.traits) for (const slot of GEAR_SLOTS) for (const ref of refsBySlot[slot] ?? []) {
    if (!normalTrait(g, slot, ref)) {
      e.push(`gear: ${slot} ${ref} 에 정상 특성 없음`);
      continue;
    }
    const s = traitShares(g, slot, ref);
    if (s.normal < lim.minNormalShare) e.push(`gear: ${slot} ${ref} 정상 비율 ${(s.normal * 100).toFixed(1)}% < ${lim.minNormalShare * 100}%`);
    if (s.dud >= lim.maxDudShare) e.push(`gear: ${slot} ${ref} 꽝 비율 ${(s.dud * 100).toFixed(2)}% ≥ ${lim.maxDudShare * 100}%`);
  }
  for (const [k, list] of [['helmets', g.helmets], ['shoes', g.shoes]] as const) for (const [id, it] of Object.entries(list ?? {})) if (!it.name || !/^#[0-9a-f]{6}$/i.test(it.color)) e.push(`gear.${k}.${id}: 이름·색(#rrggbb) 필요`);
  const l = g.loot;
  if (!l) return [...e, 'gear.loot 없음'];
  if (!(l.bundleCountWeights?.length >= 1) || l.bundleCountWeights.some((w) => !(w >= 0)) || !l.bundleCountWeights.some((w) => w > 0)) e.push('gear.loot.bundleCountWeights: 0 이상, 하나는 양수');
  for (const key of Object.keys(l.bundleWeights ?? {})) {
    const [kind, ref] = key.split(':');
    if (!kind || !ref || !(kinds[kind]?.[ref] || (kind === 'helmet' && g.helmets?.[ref]) || (kind === 'shoes' && g.shoes?.[ref])) || kind === 'weapon') e.push(`gear.loot.bundleWeights: ${key} 는 덤이 될 수 없음(총 제외, 있는 아이템만)`);
  }
  const [a0, a1] = l.ammoWithWeapon ?? [];
  if (!(Number.isInteger(a0) && Number.isInteger(a1) && a0! >= 1 && a1! >= a0!)) e.push('gear.loot.ammoWithWeapon: [최소 1 이상, 최대] 정수');
  if (!(l.bundleScatter >= 0 && l.ammoNearM > 0 && l.autoAmmoRange > 0)) e.push('gear.loot: 거리 값은 양수');
  if (!l.perPlayer || !(l.perPlayer.weapon >= 0 && l.perPlayer.heal >= 0 && l.perPlayer.armor >= 0)) e.push('gear.loot.perPlayer: 0 이상');
  return e;
}

/** 효과를 바로 쓸 수 있게 기본값을 채운 모양 (C 단계, RC-064 — §4.4) */
export interface GearEffects {
  damageMul: number;
  /** 피해를 이 값으로 고정 (부위 배율·조끼 무시). null = 안 씀 */
  fixedDamage: number | null;
  /** 매 발(매 번) 피해 배율 [최소, 최대] */
  randomDamage: [number, number] | null;
  firstMagDamageMul: number;
  afterFirstMagDamageMul: number;
  intervalMul: number;
  magMul: number;
  reloadMul: number;
  spreadMul: number;
  rangeMul: number;
  /** 연사할수록 탄 퍼짐이 이만큼씩 커짐 (쉬면 줄어듦) */
  bloomPerShot: number;
  infiniteAmmo: boolean;
  /** [최소, 최대] 발마다 탄 걸림 */
  jamEvery: [number, number] | null;
  jamFixSec: number;
  /** [최소, 최대] 탄창을 쓰면 고장 */
  breakAfterMags: [number, number] | null;
  breakAfterHits: number;
  useDelaySec: number;
  magDrainPerSec: number;
  refillOnKill: boolean;
  revealOnHitSec: number;
  loudMul: number;
  holdSpeedMul: number;
  knockbackM: number;
  swapOnHitChance: number;
  headAlways: boolean;
  cannotFire: boolean;
  reverseFire: boolean;
  /** 주운 뒤 이 초가 지나면 자기장 안 안전한 땅으로 순간이동 (0 = 안 함) */
  teleportOnPickup: number;
  soundOverride: string | null;
  // D 단계
  headReduction: number;
  torsoReduction: number;
  armorBreakAfterHits: number;
  negateHits: number;
  torsoTakenMul: number;
  limbTakenMul: number;
  damageTakenMul: number;
  hitSound: string | null;
  hearMul: number;
  glow: boolean;
  moveMul: number;
  jumpMul: number;
  burstMul: number;
  burstSec: number;
  burstCooldownSec: number;
  slideRate: number;
  burstTurnRate: number;
  footstepMul: number;
  randomSpeed: [number, number] | null;
  healPer100m: number;
  // E 단계 (RC-069): 회복 — 회복량·최대 체력·쓰는 시간, 이동 버프(끝나면 반동), 가만히 있어야 함, 초록 화면, 시간당 회복, 체력 n 이하에서만
  healAmount: number;
  healMaxHp: number;
  useSec: number;
  buffMoveMul: number;
  buffSec: number;
  afterMoveMul: number;
  afterSec: number;
  stillOnly: boolean;
  tintScreen: boolean;
  hotPerSec: number;
  hotSec: number;
  onlyBelowHp: number;
  // 탄약 (다음 장전 탄창 1개에 붙음): 불발 확률·예광·묶음 탄 수 배율·한 번에 나가는 발 수·색종이·방어구 무시
  misfireChance: number;
  tracer: boolean;
  ammoAmountMul: number;
  shotsPerFire: number;
  confetti: boolean;
  armorPierce: boolean;
}

export const NO_EFFECTS: Readonly<GearEffects> = Object.freeze({
  damageMul: 1, fixedDamage: null, randomDamage: null, firstMagDamageMul: 1, afterFirstMagDamageMul: 1, intervalMul: 1, magMul: 1, reloadMul: 1,
  spreadMul: 1, rangeMul: 1, bloomPerShot: 0, infiniteAmmo: false, jamEvery: null, jamFixSec: 0, breakAfterMags: null, breakAfterHits: 0,
  useDelaySec: 0, magDrainPerSec: 0, refillOnKill: false, revealOnHitSec: 0, loudMul: 1, holdSpeedMul: 1, knockbackM: 0, swapOnHitChance: 0,
  headAlways: false, cannotFire: false, reverseFire: false, teleportOnPickup: 0, soundOverride: null,
  headReduction: 0, torsoReduction: 0, armorBreakAfterHits: 0, negateHits: 0, torsoTakenMul: 1, limbTakenMul: 1, damageTakenMul: 1, hitSound: null,
  hearMul: 1, glow: false, moveMul: 1, jumpMul: 1, burstMul: 1, burstSec: 0, burstCooldownSec: 0, slideRate: 0, burstTurnRate: 0, footstepMul: 1,
  randomSpeed: null, healPer100m: 0,
  healAmount: 0, healMaxHp: 100, useSec: 1, buffMoveMul: 1, buffSec: 0, afterMoveMul: 1, afterSec: 0, stillOnly: false, tintScreen: false,
  hotPerSec: 0, hotSec: 0, onlyBelowHp: 0, misfireChance: 0, tracer: false, ammoAmountMul: 1, shotsPerFire: 1, confetti: false, armorPierce: false,
});

const cache = new WeakMap<GearConfig, Map<string, GearEffects>>();

/** 특성의 효과 (특성이 없거나 모르면 효과 없음). 같은 설정이면 결과를 기억해 둔다 */
/** 봇 판단 값: 특성이 없거나(장비 스위치 꺼짐·정상) 값이 없으면 0 — 봇은 자기가 주운 장비의 특성만 넘길 것 (B15) */
export const botValueOf = (g: GearConfig | undefined, traitId: string | null | undefined): number => (traitId ? (g?.traits[traitId]?.botValue ?? 0) : 0);

export function effectsOf(g: GearConfig | undefined, traitId: string | null | undefined): Readonly<GearEffects> {
  if (!g || !traitId) return NO_EFFECTS;
  let m = cache.get(g);
  if (!m) cache.set(g, (m = new Map()));
  const hit = m.get(traitId);
  if (hit) return hit;
  const raw = g.traits[traitId]?.effects ?? {};
  const e: GearEffects = { ...NO_EFFECTS };
  const num = (k: keyof GearEffects): void => {
    const v = raw[k as EffectPart];
    if (typeof v === 'number') (e as unknown as Record<string, unknown>)[k] = v;
  };
  const range = (v: unknown): [number, number] | null => (Array.isArray(v) && v.length === 2 ? [Number(v[0]), Number(v[1])] : typeof v === 'number' ? [v, v] : null);
  for (const k of ['damageMul', 'firstMagDamageMul', 'afterFirstMagDamageMul', 'intervalMul', 'magMul', 'reloadMul', 'spreadMul', 'rangeMul', 'bloomPerShot', 'jamFixSec', 'breakAfterHits', 'useDelaySec', 'magDrainPerSec', 'revealOnHitSec', 'loudMul', 'holdSpeedMul', 'knockbackM', 'swapOnHitChance', 'teleportOnPickup',
    'headReduction', 'torsoReduction', 'armorBreakAfterHits', 'negateHits', 'torsoTakenMul', 'limbTakenMul', 'damageTakenMul', 'hearMul', 'moveMul', 'jumpMul',
    'burstMul', 'burstSec', 'burstCooldownSec', 'slideRate', 'burstTurnRate', 'footstepMul', 'healPer100m',
    'healAmount', 'healMaxHp', 'useSec', 'buffMoveMul', 'buffSec', 'afterMoveMul', 'afterSec', 'hotPerSec', 'hotSec', 'onlyBelowHp', 'misfireChance', 'ammoAmountMul', 'shotsPerFire'] as const) num(k);
  for (const k of ['stillOnly', 'tintScreen', 'tracer', 'confetti', 'armorPierce'] as const) e[k] = raw[k] === true;
  e.randomSpeed = range(raw.randomSpeed);
  if (typeof raw.hitSound === 'string') e.hitSound = raw.hitSound;
  e.glow = raw.glow === true;
  if (typeof raw.fixedDamage === 'number') e.fixedDamage = raw.fixedDamage;
  e.randomDamage = range(raw.randomDamage);
  e.jamEvery = range(raw.jamEvery);
  e.breakAfterMags = range(raw.breakAfterMags);
  for (const k of ['infiniteAmmo', 'refillOnKill', 'headAlways', 'cannotFire', 'reverseFire'] as const) e[k] = raw[k] === true;
  if (typeof raw.soundOverride === 'string') e.soundOverride = raw.soundOverride;
  m.set(traitId, e);
  return e;
}

/** 특성을 반영한 탄창 크기 (최소 1) */
export function magSizeOf(g: GearConfig | undefined, baseMag: number, traitId: string | null | undefined): number {
  return Math.max(1, Math.round(baseMag * effectsOf(g, traitId).magMul));
}

/** 이동에 영향을 주는 장비 (서버 stepPlayer 와 화면 예측이 같은 값을 쓴다, RC-065) */
export interface WornTraits {
  heldTrait?: string | null;
  helmetTrait?: string | null;
  armorTrait?: string | null;
  shoesTrait?: string | null;
  /** 즉흥형(P) 운동화: 주울 때 정해진 속도 배율 */
  shoeRoll?: number;
  /** 회복 아이템의 이동 버프·반동 배율 (RC-069 카페인 수혈 — 지금 걸려 있는 값) */
  buffMul?: number;
}

export interface MoveMods {
  speedMul: number;
  jumpMul: number;
  burst: { mul: number; sec: number; cooldownSec: number; turnRate: number } | null;
  /** 미끄러짐: 원하는 속도로 1초에 이만큼 따라감 (0 = 바로) */
  slideRate: number;
}

export function moveMods(g: GearConfig | undefined, w: WornTraits): MoveMods {
  const held = effectsOf(g, w.heldTrait);
  const h = effectsOf(g, w.helmetTrait);
  const v = effectsOf(g, w.armorTrait);
  const s = effectsOf(g, w.shoesTrait);
  return {
    speedMul: held.holdSpeedMul * h.moveMul * v.moveMul * s.moveMul * (s.randomSpeed ? (w.shoeRoll ?? 1) : 1) * (w.buffMul ?? 1),
    jumpMul: s.jumpMul,
    burst: s.burstMul > 1 && s.burstSec > 0 ? { mul: s.burstMul, sec: s.burstSec, cooldownSec: s.burstCooldownSec, turnRate: s.burstTurnRate } : null,
    slideRate: s.slideRate,
  };
}

/** 회복 아이템 하나의 실제 효과 (RC-069) — 가방의 칸 이름(key)이 기본 회복(items.heals 의 id)이거나 회복 특성 id */
export interface HealDef {
  /** 화면 이름 */
  name: string;
  heal: number;
  maxHp: number;
  time: number;
  fx: Readonly<GearEffects>;
  /** 정상(기본) 회복인가 */
  normal: boolean;
  rarity: Rarity;
}

export function healDefOf(g: GearConfig | undefined, heals: Record<string, { name: string; heal: number; maxHp: number; time: number }>, key: string): HealDef | null {
  const base = heals[key];
  if (base) return { name: base.name, heal: base.heal, maxHp: base.maxHp, time: base.time, fx: NO_EFFECTS, normal: true, rarity: 'normal' };
  const t = g?.traits[key];
  if (!t || t.on !== 'heal') return null;
  const fx = effectsOf(g, key);
  return { name: t.name, heal: fx.healAmount, maxHp: fx.healMaxHp, time: fx.useSec, fx, normal: false, rarity: t.rarity };
}
