/**
 * 한 판(매치)의 권위 시뮬레이션. 서버에서 고정 dt 로 돌린다 (PRINCIPLES 3·4).
 * 흐름: 수송기 탑승 → 강하 → 파밍·전투 → 자기장 축소 → 최후의 1인.
 * 사람 플레이어의 입력은 서버가 player.input / player.actions 에 넣고, 봇은 bots.ts 가 채운다.
 */
import { FISTS, type AmmoType, type GameData } from './data.ts';
import { generateMap, raycast, rayCylinder, isBlocked, hasLineOfSight, groundHeight, type MapData } from './map.ts';
import { stepBody, type LifeState } from './movement.ts';
import { bodyCapsules, BROAD_HEIGHT, BROAD_RADIUS, hitboxConfig, PART_HEAD, PART_KEYS, PART_TORSO, rayBody, type Capsule, type Part } from './hitbox.ts';
import { poseChangeSec, poseDims, posturesOn, resolvePose, POSE_STAND, type Pose } from './posture.ts';
import { createRng, weightedPick, type Rng } from './rng.ts';
import { createZone, isOutsideZone, stepZone, type ZoneState } from './zone.ts';
import { createBrain, thinkBot, type BotBrain } from './bots.ts';

export type { LifeState } from './movement.ts';

export type ItemKind = 'weapon' | 'ammo' | 'armor' | 'heal' | 'melee';
/** attack = 클릭 한 번 (RC-055: 근접·주먹은 클릭마다 한 번씩 휘두른다 — 30Hz 입력 사이의 짧은 클릭도 놓치지 않게 행동으로 보냄) */
export type Action = 'jump' | 'pickup' | 'reload' | 'heal' | 'slot1' | 'slot2' | 'slot3' | 'attack';
export const ACTIONS: readonly Action[] = ['jump', 'pickup', 'reload', 'heal', 'slot1', 'slot2', 'slot3', 'attack'];

export interface PlayerInput {
  seq: number;
  mx: number;
  mz: number;
  /** 바라보는 방향. 앞 = (sin yaw, cos yaw) */
  yaw: number;
  /** 조준 상하 각(라디안, 위 +). 총알 방향 = (sin yaw·cos pitch, sin pitch, cos yaw·cos pitch) */
  pitch: number;
  fire: boolean;
  sprint: boolean;
  /** 원하는 자세 (RC-054) — 서버가 resolvePose 로 정한다 */
  pose?: number;
  /** 이 입력을 보낼 때 화면이 다른 사람을 그리던 경기 시각 (지연 보정, RC-059). 봇·옛 화면은 없음 */
  vt?: number;
}

export interface WeaponSlot {
  id: string;
  mag: number;
}

export interface Item {
  id: number;
  kind: ItemKind;
  ref: string;
  amount: number;
  x: number;
  z: number;
  /** 놓인 높이 (층 바닥) */
  y: number;
}

export interface Player {
  id: number;
  name: string;
  bot: boolean;
  color: number;
  life: LifeState;
  x: number;
  z: number;
  alt: number;
  /** 세로 속도 (점프·낙하) */
  vy: number;
  yaw: number;
  /** 조준 상하 각 */
  pitch: number;
  hp: number;
  armor: string | null;
  /** 지금 자세 (RC-054): 0 서기 · 1 앉기 · 2 엎드리기 */
  pose: Pose;
  weapons: [WeaponSlot | null, WeaponSlot | null];
  /** 근접 무기 칸 (null = 맨손) */
  melee: string | null;
  /** 0·1 = 총 칸, 2 = 근접 칸 */
  slot: 0 | 1 | 2;
  ammo: Record<AmmoType, number>;
  heals: Record<string, number>;
  cooldown: number;
  /** 클릭했지만 아직 간격이 안 돼 기다리는 휘두르기 (0 또는 1 — 1방까지만 저장, RC-055) */
  tapPending: number;
  /** 클릭으로 휘두른 뒤 '누르고 있기' 자동 휘두르기를 다시 시작하기까지 남은 시간 */
  holdWait: number;
  /** 다음 클릭 휘두르기가 가능한 경기 시각 — 틱(1/30초)에 맞춰 반올림돼도 평균 간격이 tapInterval 이 되게 */
  tapReadyAt: number;
  reloadLeft: number;
  healLeft: number;
  /** 줍는 중: 남은 시간(초)과 줍는 아이템 id (RC-058, 없으면 −1) */
  pickLeft: number;
  pickItem: number;
  /** 마지막으로 꺼내 든 총 id — 바뀌면 그 총의 drawSec 동안 못 쏨 (RC-058) */
  drawnId: string | null;
  /** 서버가 잰 왕복 지연(초, RC-059) — 지연 보정 상한. 봇은 0 */
  rtt: number;
  healRef: string | null;
  prevFire: boolean;
  kills: number;
  damageDealt: number;
  placement: number;
  /** 탈락(또는 경기 끝) 시각 — 경기 시작부터 초. 살아 있으면 0 (보상 최소 생존 시간 판정용) */
  outAt: number;
  input: PlayerInput;
  actions: Action[];
  brain: BotBrain | null;
}

export type GameEvent =
  /** part = 맞은 부위 (0 머리 · 1 몸통 · 2 팔 · 3 다리, RC-056), 빗나가면 −1 */
  | { e: 'shot'; id: number; w: string; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; hit: boolean; head: boolean; part: number }
  | { e: 'melee'; id: number; w: string; hit: boolean }
  | { e: 'hit'; id: number; by: number; dmg: number }
  | { e: 'kill'; victim: number; killer: number | null; weapon: string | null; head?: boolean }
  | { e: 'itemAdd'; item: Item }
  | { e: 'itemDel'; id: number }
  | { e: 'jump'; id: number }
  | { e: 'land'; id: number }
  | { e: 'pickup'; id: number; kind: ItemKind; ref: string }
  | { e: 'reload'; id: number }
  | { e: 'heal'; id: number; ref: string }
  | { e: 'zone'; phase: number; stage: ZoneState['stage'] }
  | { e: 'end'; winner: number | null; reason: EndReason };

/** last = 최후의 1인, humansOut = 사람이 모두 탈락 */
export type EndReason = 'last' | 'humansOut';

export interface PlaneState {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  duration: number;
  t: number;
  x: number;
  z: number;
}

export interface Match {
  data: GameData;
  seed: number;
  rng: Rng;
  map: MapData;
  phase: 'plane' | 'playing' | 'ended';
  time: number;
  /** 지연 보정용 최근 위치 기록 (RC-059): 틱마다 한 칸, historySec 만큼 */
  hist: HistFrame[];
  plane: PlaneState;
  zone: ZoneState;
  players: Player[];
  items: Item[];
  nextItemId: number;
  events: GameEvent[];
  winner: number | null;
  endReason: EndReason | null;
  /** 시작할 때 사람이 있었는가 (봇만의 시뮬레이션에서는 사람 탈락 종료를 쓰지 않는다) */
  hadHumans: boolean;
}

export interface RosterEntry {
  name: string;
  bot: boolean;
}

export const forward = (yaw: number): [number, number] => [Math.sin(yaw), Math.cos(yaw)];

function playerColor(i: number): number {
  // 황금각으로 색상을 고르게 분산
  const h = (i * 137.508) % 360;
  const s = 0.65;
  const l = 0.55;
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return (Math.round(f(0) * 255) << 16) | (Math.round(f(8) * 255) << 8) | Math.round(f(4) * 255);
}

function addItem(m: Match, kind: ItemKind, ref: string, amount: number, x: number, z: number, y: number, emit: boolean): Item {
  const item: Item = { id: m.nextItemId++, kind, ref, amount, x, z, y };
  m.items.push(item);
  if (emit) m.events.push({ e: 'itemAdd', item });
  return item;
}

function removeItem(m: Match, id: number): void {
  const i = m.items.findIndex((it) => it.id === id);
  if (i >= 0) {
    m.items.splice(i, 1);
    m.events.push({ e: 'itemDel', id });
  }
}

/** 아이템 종류별 기본 수량 */
function defaultAmount(m: Match, kind: ItemKind, ref: string): number {
  const it = m.data.items;
  if (kind === 'weapon') return it.weapons[ref]?.mag ?? 0;
  if (kind === 'ammo') return it.ammo[ref as AmmoType]?.pickup ?? 0;
  if (kind === 'melee') return 1;
  return 1;
}

function spawnLoot(m: Match): void {
  const it = m.data.items;
  for (const p of m.map.lootPoints) {
    const [kind, ref] = weightedPick(m.rng, it.spawnWeights).split(':') as [ItemKind, string];
    addItem(m, kind, ref, defaultAmount(m, kind, ref), p.x, p.z, p.y, false);
    if (kind === 'weapon') {
      const ammo = it.weapons[ref]!.ammo;
      for (let i = 0; i < it.ammoWithWeapon; i++) {
        addItem(m, 'ammo', ammo, it.ammo[ammo].pickup, p.x + m.rng.range(-0.5, 0.5), p.z + m.rng.range(-0.5, 0.5), p.y, false);
      }
    }
  }
}

export function createMatch(seed: number, roster: RosterEntry[], data: GameData): Match {
  const rng = createRng(seed);
  const map = generateMap(seed, data.match.map);
  const half = map.half;
  // 수송기 경로: 섬 중앙 근처를 지나는 직선
  const ang = rng.range(0, Math.PI * 2);
  const offAng = rng.range(0, Math.PI * 2);
  const off = rng.range(0, half * 0.3);
  const cx = Math.cos(offAng) * off;
  const cz = Math.sin(offAng) * off;
  const len = half + data.match.plane.edgeMargin;
  const dx = Math.cos(ang);
  const dz = Math.sin(ang);
  const plane: PlaneState = {
    x0: cx - dx * len,
    z0: cz - dz * len,
    x1: cx + dx * len,
    z1: cz + dz * len,
    duration: (len * 2) / data.match.plane.speed,
    t: 0,
    x: cx - dx * len,
    z: cz - dz * len,
  };
  const m: Match = {
    data,
    seed,
    rng,
    map,
    phase: 'plane',
    time: 0,
    hist: [],
    plane,
    zone: createZone(data.match.zone, rng, half),
    players: [],
    items: [],
    nextItemId: 1,
    events: [],
    winner: null,
    endReason: null,
    hadHumans: roster.some((r) => !r.bot),
  };
  spawnLoot(m);
  roster.forEach((r, i) => {
    const heals: Record<string, number> = {};
    for (const k of Object.keys(data.items.heals)) heals[k] = 0;
    const p: Player = {
      id: i + 1,
      name: r.name,
      bot: r.bot,
      color: playerColor(i),
      life: 'plane',
      x: plane.x,
      z: plane.z,
      alt: data.match.plane.altitude,
      vy: 0,
      yaw: ang,
      pitch: 0,
      hp: data.match.player.maxHp,
      armor: null,
      pose: POSE_STAND,
      weapons: [null, null],
      melee: null,
      slot: 0,
      ammo: { light: 0, heavy: 0, shell: 0 },
      heals,
      cooldown: 0,
      tapPending: 0,
      holdWait: 0,
      tapReadyAt: 0,
      reloadLeft: 0,
      healLeft: 0,
      pickLeft: 0,
      pickItem: -1,
      drawnId: null,
      rtt: 0,
      healRef: null,
      prevFire: false,
      kills: 0,
      damageDealt: 0,
      placement: 0,
      outAt: 0,
      input: { seq: 0, mx: 0, mz: 0, yaw: ang, pitch: 0, fire: false, sprint: false },
      actions: [],
      brain: null,
    };
    if (r.bot) p.brain = createBrain(m, p);
    m.players.push(p);
  });
  return m;
}

export const aliveCount = (m: Match): number => m.players.reduce((n, p) => n + (p.life !== 'dead' ? 1 : 0), 0);
/** 손에 든 총 (근접 칸이거나 빈 칸이면 null) */
export const currentWeapon = (p: Player): WeaponSlot | null => (p.slot === 2 ? null : p.weapons[p.slot]);

/** 손에 든 근접 무기 id. 총을 들었으면 null, 빈 총 칸이면 주먹 */
export function heldMelee(p: Player): string | null {
  if (p.slot === 2) return p.melee ?? FISTS;
  return p.weapons[p.slot] ? null : FISTS;
}

/** 손에 든 것의 id (총 또는 근접 무기) */
export const heldId = (p: Player): string => currentWeapon(p)?.id ?? heldMelee(p) ?? FISTS;

export function nearestItem(m: Match, p: Player, range: number, filter?: (it: Item) => boolean): Item | null {
  let best: Item | null = null;
  let bestD = range * range;
  const reachY = m.data.match.player.pickupHeight;
  for (const it of m.items) {
    const d = (it.x - p.x) ** 2 + (it.z - p.z) ** 2;
    if (d <= bestD && Math.abs(it.y - p.alt) <= reachY && (!filter || filter(it))) {
      best = it;
      bestD = d;
    }
  }
  return best;
}

function dropNear(m: Match, p: Player, kind: ItemKind, ref: string, amount: number): void {
  const s = m.data.match.player.dropScatter;
  for (let attempt = 0; attempt < 6; attempt++) {
    const x = p.x + m.rng.range(-s, s);
    const z = p.z + m.rng.range(-s, s);
    if (!isBlocked(m.map, x, z, 0.3, p.alt) || attempt === 5) {
      const y = attempt === 5 ? p.alt : groundHeight(m.map, x, z, 0.2, p.alt, 0.3);
      addItem(m, kind, ref, amount, attempt === 5 ? p.x : x, attempt === 5 ? p.z : z, y, true);
      return;
    }
  }
}

/**
 * 줍기 시작 (RC-058): 가장 가까운 아이템을 pickupSec 동안 줍는다(그동안 느림, 멀어지면 취소). 0 이면 바로.
 * 못 쓰는 것(더 낮은 방어구)은 시작하지 않는다
 */
function startPickup(m: Match, p: Player): void {
  if (p.pickLeft > 0) return;
  const it = nearestItem(m, p, m.data.match.player.pickupRange);
  if (!it) return;
  if (it.kind === 'armor') {
    const cur = p.armor ? m.data.items.armor[p.armor]!.level : 0;
    if ((m.data.items.armor[it.ref]?.level ?? 0) <= cur) return;
  }
  const sec = m.data.match.player.pickupSec ?? 0;
  if (sec <= 0) {
    takeItem(m, p, it);
    return;
  }
  p.pickLeft = sec;
  p.pickItem = it.id;
}

/** 줍는 중: 아이템이 없어지거나 손이 닿지 않게 멀어지거나 회복을 시작하면 취소, 시간이 다 되면 줍는다 */
function stepPickup(m: Match, p: Player, dt: number): void {
  if (p.pickLeft <= 0) return;
  const cfg = m.data.match.player;
  const it = m.items.find((i) => i.id === p.pickItem);
  const reach = cfg.pickupRange + 0.6; // 줍는 동안 조금 움직여도 되게 여유
  if (!it || p.healLeft > 0 || (it.x - p.x) ** 2 + (it.z - p.z) ** 2 > reach * reach || Math.abs(it.y - p.alt) > cfg.pickupHeight) {
    p.pickLeft = 0;
    p.pickItem = -1;
    return;
  }
  p.pickLeft -= dt;
  if (p.pickLeft > 1e-9) return;
  p.pickLeft = 0;
  p.pickItem = -1;
  takeItem(m, p, it);
}

function takeItem(m: Match, p: Player, it: Item): void {
  const items = m.data.items;
  switch (it.kind) {
    case 'weapon': {
      const cur = p.slot === 2 ? null : p.slot;
      const slotIdx: 0 | 1 = cur !== null && !p.weapons[cur] ? cur : !p.weapons[0] ? 0 : !p.weapons[1] ? 1 : (cur ?? 0);
      const old = p.weapons[slotIdx];
      if (old) dropNear(m, p, 'weapon', old.id, old.mag);
      p.weapons[slotIdx] = { id: it.ref, mag: it.amount };
      p.slot = slotIdx;
      p.reloadLeft = 0;
      break;
    }
    case 'ammo':
      p.ammo[it.ref as AmmoType] += it.amount;
      break;
    case 'armor': {
      const cur = p.armor ? items.armor[p.armor]!.level : 0;
      if ((items.armor[it.ref]?.level ?? 0) <= cur) return;
      if (p.armor) dropNear(m, p, 'armor', p.armor, 1);
      p.armor = it.ref;
      break;
    }
    case 'heal':
      p.heals[it.ref] = (p.heals[it.ref] ?? 0) + it.amount;
      break;
    case 'melee':
      if (p.melee) dropNear(m, p, 'melee', p.melee, 1);
      p.melee = it.ref;
      p.slot = 2;
      p.reloadLeft = 0;
      break;
  }
  removeItem(m, it.id);
  m.events.push({ e: 'pickup', id: p.id, kind: it.kind, ref: it.ref });
}

function startReload(m: Match, p: Player): void {
  const w = currentWeapon(p);
  if (!w || p.reloadLeft > 0 || p.healLeft > 0) return;
  const def = m.data.items.weapons[w.id]!;
  if (w.mag >= def.mag || p.ammo[def.ammo] <= 0) return;
  p.reloadLeft = def.reload;
  m.events.push({ e: 'reload', id: p.id });
}

/** 지금 쓸 수 있는 회복 아이템 (효과가 큰 것 우선) */
export function usableHeal(m: Match, p: Player): string | null {
  let best: string | null = null;
  let bestHeal = 0;
  for (const [ref, def] of Object.entries(m.data.items.heals)) {
    if ((p.heals[ref] ?? 0) <= 0 || p.hp >= def.maxHp) continue;
    const gain = Math.min(def.maxHp, p.hp + def.heal) - p.hp;
    if (gain > bestHeal) {
      best = ref;
      bestHeal = gain;
    }
  }
  return best;
}

function startHeal(m: Match, p: Player): void {
  if (p.healLeft > 0) return;
  const ref = usableHeal(m, p);
  if (!ref) return;
  p.healRef = ref;
  p.healLeft = m.data.items.heals[ref]!.time;
  p.reloadLeft = 0;
  m.events.push({ e: 'heal', id: p.id, ref });
}

/** 사람이 경기 도중 나감: 그 자리에서 탈락 처리(소지품은 떨어뜨림). 이미 탈락했으면 아무것도 안 한다 */
export function forfeitPlayer(m: Match, p: Player): void {
  if (m.phase === 'ended' || p.life === 'dead') return;
  killPlayer(m, p, null, LEAVE_WEAPON);
}

/** kill 이벤트의 weapon 값: 나가기로 인한 탈락 */
export const LEAVE_WEAPON = 'leave';

function killPlayer(m: Match, victim: Player, killer: Player | null, weapon: string | null, head = false): void {
  victim.life = 'dead';
  victim.hp = 0;
  victim.placement = aliveCount(m) + 1;
  victim.outAt = m.time;
  victim.healLeft = 0;
  victim.pickLeft = 0;
  victim.pickItem = -1;
  victim.reloadLeft = 0;
  if (killer && killer !== victim) killer.kills++;
  m.events.push({ e: 'kill', victim: victim.id, killer: killer?.id ?? null, weapon, ...(head ? { head: true } : {}) });
  // 소지품을 그 자리에 떨어뜨린다
  for (const w of victim.weapons) if (w) dropNear(m, victim, 'weapon', w.id, w.mag);
  for (const [ammo, n] of Object.entries(victim.ammo)) if (n > 0) dropNear(m, victim, 'ammo', ammo, n);
  for (const [ref, n] of Object.entries(victim.heals)) if (n > 0) dropNear(m, victim, 'heal', ref, n);
  if (victim.armor) dropNear(m, victim, 'armor', victim.armor, 1);
  if (victim.melee) dropNear(m, victim, 'melee', victim.melee, 1);
  victim.weapons = [null, null];
  victim.melee = null;
  victim.armor = null;
}

/** armorApplies = 조끼가 막는 피격인가 (몸통·근접). head = 머리 명중(처치되면 킬로그에 표시) */
function applyDamage(m: Match, victim: Player, raw: number, by: Player | null, weapon: string | null, armorApplies: boolean, head = false): void {
  if (victim.life === 'dead') return;
  const red = armorApplies && victim.armor ? m.data.items.armor[victim.armor]!.reduction : 0;
  const dmg = raw * (1 - red);
  victim.hp -= dmg;
  if (by) {
    by.damageDealt += dmg;
    m.events.push({ e: 'hit', id: victim.id, by: by.id, dmg: Math.round(dmg) });
  }
  if (victim.hp <= 0) killPlayer(m, victim, by, weapon, head);
}

// ---- 지연 보정 (RC-059, gear_design §2.4) ----
/** 한 틱의 위치 기록: 사람마다 HIST_FIELDS 칸 (x, z, alt, yaw, pitch, pose, 총 듦, 땅 위) */
export interface HistFrame {
  t: number;
  s: Float32Array;
}
const HIST_FIELDS = 8;

/** 틱 끝에 모든 사람의 위치를 기록 (오래된 것은 버림) */
function recordHistory(m: Match): void {
  const lc = m.data.match.lagComp;
  if (!lc) return;
  const n = m.players.length;
  const keep = Math.ceil(lc.historySec * m.data.match.tickRate) + 2;
  const old = m.hist.length >= keep ? m.hist.shift()! : null;
  const s = old && old.s.length === n * HIST_FIELDS ? old.s : new Float32Array(n * HIST_FIELDS);
  for (let i = 0; i < n; i++) {
    const p = m.players[i]!;
    const o = i * HIST_FIELDS;
    s[o] = p.x;
    s[o + 1] = p.z;
    s[o + 2] = p.alt;
    s[o + 3] = p.yaw;
    s[o + 4] = p.pitch;
    s[o + 5] = p.pose;
    s[o + 6] = currentWeapon(p) ? 1 : 0;
    s[o + 7] = p.life === 'ground' ? 1 : 0;
  }
  m.hist.push({ t: m.time, s });
}

/**
 * 이 사람이 쏠 때 되돌릴 시간(초): 경기 시각 − 화면이 보던 시각(vt).
 * 상한 = min(maxRewindSec, 잰 왕복 지연 + 보간 시간 + 여유) — 일부러 vt 를 옛날로 보내는 꼼수를 막는다. 봇·vt 없음 = 0
 */
export function rewindFor(m: Match, p: Player): number {
  const lc = m.data.match.lagComp;
  const vt = p.input.vt;
  if (!lc || p.bot || vt === undefined || !Number.isFinite(vt)) return 0;
  const cap = Math.min(lc.maxRewindSec, p.rtt + lc.interpSec + lc.slackSec);
  return Math.max(0, Math.min(cap, m.time - vt));
}

interface PastState {
  x: number;
  z: number;
  alt: number;
  yaw: number;
  pitch: number;
  pose: number;
  gun: boolean;
}
const PAST: PastState = { x: 0, z: 0, alt: 0, yaw: 0, pitch: 0, pose: 0, gun: false };

/** rewind 초 전의 위치(기록 두 칸 사이를 이어서). 그때 땅 위가 아니었으면 null. 되돌림 0 이거나 기록이 없으면 지금 */
function rewound(m: Match, o: Player, rewind: number): PastState | null {
  const now = (): PastState => {
    PAST.x = o.x;
    PAST.z = o.z;
    PAST.alt = o.alt;
    PAST.yaw = o.yaw;
    PAST.pitch = o.pitch;
    PAST.pose = o.pose;
    PAST.gun = !!currentWeapon(o);
    return PAST;
  };
  const h = m.hist;
  if (rewind <= 0 || h.length === 0) return now();
  const t = m.time - rewind;
  // 이번 틱의 기록은 아직 없다 — 가장 새 기록보다 뒤면 그 기록과 지금 사이
  let a: HistFrame | undefined;
  let b: HistFrame | undefined;
  for (let i = h.length - 1; i >= 0; i--) {
    if (h[i]!.t <= t) {
      a = h[i];
      b = h[i + 1];
      break;
    }
  }
  if (!a) a = h[0]!; // 기록보다 더 옛날 → 가장 오래된 기록
  const i = (o.id - 1) * HIST_FIELDS;
  if (i + HIST_FIELDS > a.s.length) return now();
  if (a.s[i + 7] !== 1) return null;
  if (!b) {
    // a 와 지금 사이
    const k = m.time > a.t ? Math.max(0, Math.min(1, (t - a.t) / (m.time - a.t))) : 1;
    const cur = { ...now() };
    PAST.x = a.s[i]! + (cur.x - a.s[i]!) * k;
    PAST.z = a.s[i + 1]! + (cur.z - a.s[i + 1]!) * k;
    PAST.alt = a.s[i + 2]! + (cur.alt - a.s[i + 2]!) * k;
    PAST.yaw = lerpAngle(a.s[i + 3]!, cur.yaw, k);
    PAST.pitch = a.s[i + 4]! + (cur.pitch - a.s[i + 4]!) * k;
    PAST.pose = k < 0.5 ? a.s[i + 5]! : cur.pose;
    PAST.gun = k < 0.5 ? a.s[i + 6] === 1 : cur.gun;
    return PAST;
  }
  if (b.s[i + 7] !== 1) return null;
  const k = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0;
  PAST.x = a.s[i]! + (b.s[i]! - a.s[i]!) * k;
  PAST.z = a.s[i + 1]! + (b.s[i + 1]! - a.s[i + 1]!) * k;
  PAST.alt = a.s[i + 2]! + (b.s[i + 2]! - a.s[i + 2]!) * k;
  PAST.yaw = lerpAngle(a.s[i + 3]!, b.s[i + 3]!, k);
  PAST.pitch = a.s[i + 4]! + (b.s[i + 4]! - a.s[i + 4]!) * k;
  PAST.pose = (k < 0.5 ? a : b).s[i + 5]!;
  PAST.gun = (k < 0.5 ? a : b).s[i + 6] === 1;
  return PAST;
}

const lerpAngle = (a: number, b: number, k: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;

/** 부위 판정에 쓰는 캡슐 (매번 새로 만들지 않게 하나를 다시 씀) */
const CAPS: Capsule[] = [];

/**
 * 부위별 피해 (RC-056, gear_design §2.2): 머리 피해 × 부위 배율 → (머리 한 방 처치면 끝) → 방어구(조끼 = 몸통만, 헬멧 = 머리만 — 헬멧은 D 단계) → 체력
 */
function hitPart(m: Match, victim: Player, headDamage: number, headshotKill: boolean, part: Part, by: Player, weapon: string): void {
  const zones = hitboxConfig(m.data.match.player).zones;
  const raw = headDamage * zones[PART_KEYS[part]];
  const helmet = false; // 헬멧은 D 단계(§6)에서 — 쓰고 있으면 한 방 처치 없이 보통 계산
  if (part === PART_HEAD && headshotKill && !helmet) {
    applyDamage(m, victim, Math.max(raw, victim.hp), by, weapon, false, true);
    return;
  }
  applyDamage(m, victim, raw, by, weapon, part === PART_TORSO, part === PART_HEAD);
}

function fire(m: Match, p: Player): void {
  const w = currentWeapon(p)!;
  const def = m.data.items.weapons[w.id]!;
  w.mag--;
  p.cooldown = def.interval;
  const cfg = m.data.match.player;
  const ox = p.x;
  const myPose = poseDims(cfg, p.pose);
  const oy = p.alt + myPose.eye;
  const oz = p.z;
  const spread = def.spread * myPose.spreadMul; // 앉으면 ×0.8, 엎드리면 ×0.6 (RC-054)
  const hb = hitboxConfig(cfg);
  const rewind = rewindFor(m, p);
  for (let k = 0; k < def.pellets; k++) {
    const yaw = p.yaw + (m.rng.next() * 2 - 1) * spread;
    const pitch = p.pitch + (m.rng.next() * 2 - 1) * spread * 0.6;
    const cp = Math.cos(pitch);
    const dx = Math.sin(yaw) * cp;
    const dy = Math.sin(pitch);
    const dz = Math.cos(yaw) * cp;
    // 벽·건물이 먼저면 피해 없음. 사람은 부위 캡슐(hitbox.ts)로 — 넓은 원기둥으로 먼저 거른 뒤 정밀하게 (RC-056)
    let best = raycast(m.map, ox, oy, oz, dx, dy, dz, def.range);
    let target: Player | null = null;
    let part: Part = PART_TORSO;
    for (const o of m.players) {
      if (o === p || o.life !== 'ground') continue;
      // 지연 보정 (RC-059): 쏜 사람이 보던 시점의 위치·자세 (기록이 없거나 되돌림 0 이면 지금)
      const s = rewound(m, o, rewind);
      if (!s) continue;
      if (rayCylinder(ox, oy, oz, dx, dy, dz, s.x, s.z, BROAD_RADIUS, s.alt, s.alt + BROAD_HEIGHT) >= best) continue;
      const hit = rayBody(ox, oy, oz, dx, dy, dz, bodyCapsules(CAPS, s.x, s.z, s.alt, s.yaw, s.pitch, s.pose, s.gun ? 'gun' : 'other', hb));
      if (hit.t < best) {
        best = hit.t;
        target = o;
        part = hit.part;
      }
    }
    const hy = oy + dy * best;
    const head = !!target && part === PART_HEAD;
    m.events.push({ e: 'shot', id: p.id, w: w.id, x0: ox, y0: oy, z0: oz, x1: ox + dx * best, y1: hy, z1: oz + dz * best, hit: !!target, head, part: target ? part : -1 });
    if (target) hitPart(m, target, def.headDamage, def.headshotKill === true, part, p, w.id);
  }
}

/** 근접 공격: 정면 부채꼴(arc) 안, 사거리 안에서 가장 가까운 적 하나. 벽 너머는 못 친다 */
function swing(m: Match, p: Player, id: string): void {
  const def = m.data.items.melee[id]!;
  p.cooldown = def.interval;
  const reach = def.range + m.data.match.player.radius;
  let target: Player | null = null;
  let best = reach;
  for (const o of m.players) {
    if (o === p || o.life !== 'ground') continue;
    const dx = o.x - p.x;
    const dz = o.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d > best) continue;
    let da = Math.atan2(dx, dz) - p.yaw;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    if (Math.abs(da) > def.arc / 2 && d > m.data.match.player.radius * 2) continue;
    if (Math.abs(o.alt - p.alt) > m.data.match.player.meleeHeight) continue;
    const pc = m.data.match.player;
    if (!hasLineOfSight(m.map, p.x, p.alt + poseDims(pc, p.pose).eye, p.z, o.x, o.alt + poseDims(pc, o.pose).eye, o.z)) continue;
    target = o;
    best = d;
  }
  m.events.push({ e: 'melee', id: p.id, w: id, hit: !!target });
  if (target) applyDamage(m, target, def.damage, p, id, true);
}

function stepPlayer(m: Match, p: Player, dt: number): void {
  const cfg = m.data.match.player;
  const items = m.data.items;
  const actions = p.actions;
  p.actions = [];
  if (p.life === 'dead') return;
  const inp = p.input;
  p.yaw = inp.yaw;
  p.pitch = inp.pitch;

  if (p.life === 'plane') {
    p.x = m.plane.x;
    p.z = m.plane.z;
    if (actions.includes('jump') || m.plane.t >= m.plane.duration) {
      p.life = 'air';
      p.alt = m.data.match.plane.altitude;
      m.events.push({ e: 'jump', id: p.id });
    }
    return;
  }

  const healing = p.healLeft > 0;
  // 자세 (RC-054): 땅에 서 있을 때만. 달리기·점프를 누르면 일어선다 (점프는 그 틱엔 일어서기만)
  const jumpKey = actions.includes('jump');
  const wasDown = p.pose !== POSE_STAND;
  const pose = resolvePose(p.pose, inp.pose ?? POSE_STAND, { enabled: posturesOn(m.data.match), onGround: p.life === 'ground' && (p.vy ?? 0) === 0, sprint: inp.sprint, jump: jumpKey });
  if (pose !== p.pose) {
    p.cooldown = Math.max(p.cooldown, poseChangeSec(cfg, p.pose, pose)); // 바꾸는 동안 사격 불가
    p.pose = pose;
  }
  const jump = jumpKey && pose === POSE_STAND && !wasDown;
  const landed = stepBody(p, { mx: inp.mx, mz: inp.mz, sprint: inp.sprint, healing, jump, pose, yaw: inp.yaw, picking: p.pickLeft > 0 }, m.map, cfg, dt);
  if (landed) m.events.push({ e: 'land', id: p.id });
  if (p.life !== 'ground') return;

  for (const a of actions) {
    if (a === 'pickup') startPickup(m, p);
    else if (a === 'reload') startReload(m, p);
    else if (a === 'heal') startHeal(m, p);
    else if (a === 'slot1' || a === 'slot2' || a === 'slot3') {
      const s = a === 'slot1' ? 0 : a === 'slot2' ? 1 : 2;
      if (s !== p.slot) {
        p.slot = s;
        p.reloadLeft = 0;
        p.cooldown = Math.max(p.cooldown, 0.3);
      }
    }
  }

  stepPickup(m, p, dt);
  // 꺼내는 시간 (RC-058): 손에 든 총이 바뀌면(줍기·칸 바꾸기) 그 총의 drawSec 동안 못 쏜다
  const gunNow = currentWeapon(p)?.id ?? null;
  if (gunNow !== p.drawnId) {
    p.drawnId = gunNow;
    if (gunNow) p.cooldown = Math.max(p.cooldown, items.weapons[gunNow]!.drawSec ?? 0);
  }
  p.cooldown = Math.max(0, p.cooldown - dt);
  p.holdWait = Math.max(0, p.holdWait - dt);
  if (p.healLeft > 0) {
    p.healLeft -= dt;
    if (p.healLeft <= 0 && p.healRef) {
      const def = items.heals[p.healRef]!;
      if ((p.heals[p.healRef] ?? 0) > 0) {
        p.heals[p.healRef]!--;
        p.hp = Math.max(p.hp, Math.min(def.maxHp, p.hp + def.heal));
      }
      p.healLeft = 0;
      p.healRef = null;
    }
  }
  const w = currentWeapon(p);
  if (p.reloadLeft > 0 && w) {
    p.reloadLeft -= dt;
    if (p.reloadLeft <= 0) {
      const def = items.weapons[w.id]!;
      const n = Math.min(def.mag - w.mag, p.ammo[def.ammo]);
      w.mag += n;
      p.ammo[def.ammo] -= n;
      p.reloadLeft = 0;
    }
  }
  const melee = heldMelee(p);
  // 근접 (RC-055): 클릭(attack)마다 한 번 — 간격(tapInterval) 안이면 1방까지 저장했다가 간격이 끝나면 나간다.
  // 누르고 있으면 예전처럼 interval 마다 자동(봇은 이 길만 씀 → 봇 동작·난수 순서 그대로)
  const taps = melee ? actions.filter((a) => a === 'attack').length : 0;
  if (!melee) p.tapPending = 0;
  if (melee && p.healLeft <= 0) {
    const mdef = m.data.items.melee[melee]!;
    let pending = p.tapPending + taps;
    if (pending > 0 && p.cooldown <= 1e-6) {
      swing(m, p, melee);
      // 연타 중이면 앞 간격에서 이어서 잰다(남은 자투리를 한 틱까지만 넘김) → 0.15초는 4·5틱이 섞여 평균 0.15초
      const base = p.tapReadyAt > m.time - dt ? p.tapReadyAt : m.time; // 쉬다가 처음 누른 것이면 지금부터
      const next = base + (mdef.tapInterval ?? mdef.interval);
      p.tapReadyAt = next;
      p.cooldown = Math.max(0, next - m.time);
      p.holdWait = mdef.interval;
      pending--;
    }
    p.tapPending = Math.min(1, pending);
    if (inp.fire && taps === 0 && p.tapPending === 0 && p.cooldown <= 0 && p.holdWait <= 0) swing(m, p, melee);
  }
  if (inp.fire && w && p.healLeft <= 0 && p.reloadLeft <= 0) {
    const def = items.weapons[w.id]!;
    const trigger = def.auto || !p.prevFire;
    if (w.mag <= 0) {
      if (trigger) startReload(m, p);
    } else if (trigger && p.cooldown <= 0) {
      fire(m, p);
    }
  }
  p.prevFire = inp.fire;
}

/** 시뮬레이션 1틱 */
export function stepMatch(m: Match, dt: number): void {
  if (m.phase === 'ended') return;
  m.time += dt;

  const pl = m.plane;
  if (pl.t < pl.duration) {
    pl.t = Math.min(pl.duration, pl.t + dt);
    const k = pl.t / pl.duration;
    pl.x = pl.x0 + (pl.x1 - pl.x0) * k;
    pl.z = pl.z0 + (pl.z1 - pl.z0) * k;
  }

  for (const p of m.players) if (p.brain && p.life !== 'dead') thinkBot(m, p, dt);
  for (const p of m.players) stepPlayer(m, p, dt);

  if (m.phase === 'plane' && m.players.every((p) => p.life !== 'plane')) m.phase = 'playing';
  recordHistory(m);

  const z = m.zone;
  const before = `${z.phase}:${z.stage}`;
  stepZone(z, m.data.match.zone, m.rng, m.map.half, dt);
  if (`${z.phase}:${z.stage}` !== before) m.events.push({ e: 'zone', phase: z.phase, stage: z.stage });
  for (const p of m.players) {
    if ((p.life === 'ground' || p.life === 'air') && isOutsideZone(z, p.x, p.z)) applyDamage(m, p, z.dps * dt, null, null, false);
  }

  const humansOut = m.data.match.endWhenHumansOut && m.hadHumans && !m.players.some((p) => !p.bot && p.life !== 'dead');
  if (aliveCount(m) <= 1 || humansOut) {
    const alive = m.players.filter((p) => p.life !== 'dead');
    // 사람이 모두 탈락해 끝나면 남은 봇은 공동 1위(생존)로 둔다
    for (const p of alive) {
      p.placement = 1;
      p.outAt = m.time;
    }
    m.winner = alive.length === 1 ? alive[0]!.id : null;
    m.endReason = alive.length <= 1 ? 'last' : 'humansOut';
    m.phase = 'ended';
    m.events.push({ e: 'end', winner: m.winner, reason: m.endReason });
  }
}

/** 쌓인 이벤트를 꺼내고 비운다 (서버가 스냅숏마다 호출) */
export function drainEvents(m: Match): GameEvent[] {
  const ev = m.events;
  m.events = [];
  return ev;
}
