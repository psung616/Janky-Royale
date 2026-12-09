/**
 * 봇 AI. 매치 RNG 만 써서 결정론을 유지한다.
 * 생각(thinkInterval 마다): 무엇을 할지(행동)·목표 지점·적 선택. 매 틱: 이동·조준·사격 입력을 만든다.
 * 행동 고르기는 두 가지 (RC-036):
 *  - 두뇌 봇: 상황 숫자(observe) → MLP(bot_brain.ts, data/bot_brain.json) → 행동 8종 중 하나
 *  - 규칙 봇: 아래 ruleThink 의 if 문 (두뇌 파일이 비었거나 brainShare 밖인 봇, 학습의 출발점)
 * 이동·조준·사격·길찾기는 두 방식이 같은 코드를 쓴다.
 */
import { BRAIN_ACTIONS, combineTuning, decideTuned, hash01, personaFor, pickType, type BrainAction, type BrainNet, type BrainTuning, type Persona } from './bot_brain.ts';
import type { AmmoType } from './data.ts';
import { buildingAt, hasLineOfSight, type MapData } from './map.ts';
import type { Item, Match, Player } from './match.ts';
import { poseDims } from './posture.ts';
import { aliveCount, currentWeapon, heldMelee, nearestItem, usableHeal } from './match.ts';

export interface BotBrain {
  thinkLeft: number;
  jumpAt: number;
  landX: number;
  landZ: number;
  tx: number;
  tz: number;
  enemy: number | null;
  seenFor: number;
  /** 조준이 자리 잡은 시간(초): 총을 새로 들거나 새 적을 보면 0 부터 (RC-058) */
  settleT: number;
  /** 마지막으로 든 총 id (바뀌면 settleT = 0) */
  settleGun: string | null;
  aimErr: number;
  strafe: number;
  lastX: number;
  lastZ: number;
  stuckFor: number;
  /** 목표까지 거쳐 갈 지점 (건물 문) */
  path: { x: number; z: number }[];
  /** MLP 두뇌 (null = 규칙 봇) */
  net: BrainNet | null;
  /** 두뇌 봇 유형 id (RC-039, 유형이 없으면 null) */
  typeId: string | null;
  /** 이 봇이 쓰는 손잡이 = 전체 + 유형 */
  tuning: BrainTuning | undefined;
  persona: Persona;
  /** 조준 오차·반응 시간 배율 (규칙 봇 1) */
  aimScale: number;
  reactScale: number;
  /** 회복 중엔 쏘지 않는다 (쏘면 회복이 끊김) */
  holdFire: boolean;
  /** 지난 생각 때 체력 (방금 맞았는지) */
  lastHp: number;
  /** 지난 생각 때 고른 행동 번호 (규칙 봇은 규칙이 고른 것) */
  lastAction: number;
  /** 학습 스크립트용: 생각할 때마다 (상황, 고른 행동)을 넘긴다. 게임에선 null */
  trace: ((obs: number[], action: number) => void) | null;
}

const ACT = Object.fromEntries(BRAIN_ACTIONS.map((a, i) => [a, i])) as Record<BrainAction, number>;

/** 건물 안팎을 오갈 때는 문을 거친다 (봇은 1층만 다닌다) */
function planPath(map: MapData, x: number, z: number, tx: number, tz: number): { x: number; z: number }[] {
  const from = buildingAt(map, x, z);
  const to = buildingAt(map, tx, tz);
  if (from === to) return [];
  const pts: { x: number; z: number }[] = [];
  const fd = from >= 0 ? map.buildings[from]!.doors[0] : undefined;
  const td = to >= 0 ? map.buildings[to]!.doors[0] : undefined;
  if (fd) pts.push({ x: fd.ix, z: fd.iz }, { x: fd.ox, z: fd.oz });
  if (td) pts.push({ x: td.ox, z: td.oz }, { x: td.ix, z: td.iz });
  return pts;
}

/** 이 봇이 두뇌를 쓰는가: 두뇌 파일이 있고, 시드·번호 해시가 brainShare 안 */
export function usesBrain(m: Match, p: Player): boolean {
  return m.data.brain !== null && hash01(m.seed, p.id, 7) < m.data.bots.brainShare;
}

/** 실력이 높을수록 조준이 정확하고 빨리 반응한다. 평균 ×1 이라 규칙 봇과 평균 난이도가 같다 */
function skillScaleFor(m: Match, persona: Persona, net: BrainNet | null): number {
  return net ? 1 + m.data.bots.skillAimSpread * (1 - 2 * persona.skill) : 1;
}

/** 유형에 맞는 두뇌·손잡이 (유형 두뇌가 없으면 기본 두뇌) */
function brainForType(m: Match, typeId: string | null): { net: BrainNet | null; tuning: BrainTuning | undefined } {
  const type = typeId ? m.data.bots.types?.find((t) => t.id === typeId) : undefined;
  return { net: (type && m.data.typeBrains[type.id]) || m.data.brain, tuning: combineTuning(m.data.bots.brainTuning, type?.tuning) };
}

/** 봇의 두뇌를 바꿔 끼운다 (학습·비교 스크립트용. null = 규칙 봇). typeId 를 주면 그 유형의 손잡이를 쓴다 */
export function setBotNet(m: Match, p: Player, net: BrainNet | null, typeId?: string | null): void {
  const b = p.brain;
  if (!b) return;
  b.net = net;
  if (typeId !== undefined) {
    b.typeId = typeId;
    b.tuning = brainForType(m, typeId).tuning;
  }
  b.aimScale = b.reactScale = skillScaleFor(m, b.persona, net);
}

export function createBrain(m: Match, p: Player): BotBrain {
  // 바깥 땅의 루팅 지점에 내린다 (지붕에 내리면 내려올 줄 모른다)
  const pts = m.map.lootPoints.filter((q) => q.y === 0 && buildingAt(m.map, q.x, q.z, 2) < 0);
  const land = pts.length > 0 ? m.rng.pick(pts) : { x: 0, z: 0 };
  // 착륙 지점에 가장 가까운 비행 시점에 뛰어내린다
  const pl = m.plane;
  const vx = pl.x1 - pl.x0;
  const vz = pl.z1 - pl.z0;
  const k = ((land.x - pl.x0) * vx + (land.z - pl.z0) * vz) / (vx * vx + vz * vz);
  const [lo, hi] = m.data.bots.jumpWindow;
  const jumpK = Math.max(lo, Math.min(hi, k + m.rng.range(-0.05, 0.05)));
  const persona = personaFor(m.seed, p.id);
  const brain = usesBrain(m, p);
  const typeId = brain ? (pickType(m.data.bots.types, hash01(m.seed, p.id, 8))?.id ?? null) : null;
  const chosen = brainForType(m, typeId);
  const net = brain ? chosen.net : null;
  const skillScale = skillScaleFor(m, persona, net);
  return {
    thinkLeft: m.rng.range(0, m.data.bots.thinkInterval),
    jumpAt: jumpK * pl.duration,
    landX: land.x,
    landZ: land.z,
    tx: land.x,
    tz: land.z,
    enemy: null,
    seenFor: 0,
    settleT: 0,
    settleGun: null,
    aimErr: 0,
    strafe: 1,
    lastX: 0,
    lastZ: 0,
    stuckFor: 0,
    path: [],
    net,
    typeId,
    tuning: chosen.tuning,
    persona,
    aimScale: skillScale,
    reactScale: skillScale,
    holdFire: false,
    lastHp: p.hp,
    lastAction: ACT.roam,
    trace: null,
  };
}

function wantsItem(m: Match, p: Player, it: Item): boolean {
  if (Math.abs(it.y - p.alt) > 0.5) return false; // 다른 층 아이템은 못 간다
  const items = m.data.items;
  switch (it.kind) {
    case 'weapon':
      return !p.weapons[0] || !p.weapons[1];
    case 'ammo':
      return p.weapons.some((w) => w && items.weapons[w.id]!.ammo === it.ref && p.ammo[it.ref as AmmoType] < items.weapons[w.id]!.mag * 3);
    case 'armor':
      if (m.data.match.features?.gear) return !p.armor; // 장비 스위치를 켜면 정체를 모르므로 빈 칸일 때만
      return (items.armor[it.ref]?.level ?? 0) > (p.armor ? items.armor[p.armor]!.level : 0);
    case 'heal':
      return (p.heals[it.ref] ?? 0) < 3;
    case 'melee':
      return !p.melee;
    // 장비 스위치를 켰을 때만 나온다 — 정체는 모르니 빈 칸이면 줍는다 (판단은 H 단계)
    case 'helmet':
      return !p.helmet;
    case 'shoes':
      return !p.shoes;
  }
}

/** 탄이 남은 총 칸 (없으면 null) */
function usableGunSlot(m: Match, p: Player): 0 | 1 | null {
  for (const s of [p.slot === 1 ? 1 : 0, p.slot === 1 ? 0 : 1] as const) {
    const w = p.weapons[s];
    if (w && (w.mag > 0 || p.ammo[m.data.items.weapons[w.id]!.ammo] > 0)) return s;
  }
  return null;
}

/** 맨손·근접 무기로 덤벼드는 거리 */
const CHARGE_RANGE = 14;

function findEnemy(m: Match, p: Player, range: number): Player | null {
  let best: Player | null = null;
  let bestD = range * range;
  for (const o of m.players) {
    if (o === p || o.life !== 'ground') continue;
    const d = (o.x - p.x) ** 2 + (o.z - p.z) ** 2;
    const pc = m.data.match.player;
    // 상대 자세에 맞는 가슴 높이 (엎드린 사람도 보고 겨눈다 — RC-054)
    if (d < bestD && hasLineOfSight(m.map, p.x, p.alt + poseDims(pc, p.pose).eye, p.z, o.x, o.alt + poseDims(pc, o.pose).eye * 0.8, o.z)) {
      best = o;
      bestD = d;
    }
  }
  return best;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const dist = (x: number, z: number, cx: number, cz: number): number => Math.hypot(x - cx, z - cz);

/** 데이터에서 한 번만 계산하는 정규화 기준값 */
const normCache = new WeakMap<object, { maxArmor: number; maxRange: number; maxDps: number }>();
function norms(m: Match): { maxArmor: number; maxRange: number; maxDps: number } {
  let n = normCache.get(m.data);
  if (!n) {
    n = {
      maxArmor: Math.max(1, ...Object.values(m.data.items.armor).map((a) => a.level)),
      maxRange: Math.max(1, ...Object.values(m.data.items.weapons).map((w) => w.range)),
      maxDps: Math.max(1e-6, ...m.data.match.zone.phases.map((ph) => ph.dps)),
    };
    normCache.set(m.data, n);
  }
  return n;
}

/**
 * 두뇌 입력: 봇이 아는 상황을 0~1(일부 -1~1) 숫자로. 순서 = BRAIN_INPUTS.
 * 사람이 화면에서 알 수 있는 것만 쓴다 (보이는 적, 내 상태, 자기장).
 */
export function observe(m: Match, p: Player, b: BotBrain, enemy: Player | null): number[] {
  const cfg = m.data.bots;
  const items = m.data.items;
  const nm = norms(m);
  const z = m.zone;
  const gunSlot = usableGunSlot(m, p);
  const gun = gunSlot !== null ? p.weapons[gunSlot]! : null;
  const gunDef = gun ? items.weapons[gun.id]! : null;
  const cur = currentWeapon(p);
  const curDef = cur ? items.weapons[cur.id]! : null;
  const healCount = Object.values(p.heals).reduce((s, n) => s + n, 0);
  const ed = enemy ? dist(enemy.x, enemy.z, p.x, p.z) : Infinity;
  let near = 0;
  const vr2 = cfg.viewRange * cfg.viewRange;
  for (const o of m.players) if (o !== p && o.life === 'ground' && (o.x - p.x) ** 2 + (o.z - p.z) ** 2 < vr2) near++;
  const loot = nearestItem(m, p, cfg.lootSearchRange, (it) => wantsItem(m, p, it));
  const urgency = z.stage === 'wait' ? clamp(1 - z.timer / 60, 0, 1) : 1;
  return [
    p.hp / 100,
    p.armor ? (items.armor[p.armor]?.level ?? 0) / nm.maxArmor : 0,
    gun ? 1 : 0,
    gunDef ? gunDef.range / nm.maxRange : 0,
    gun && gunDef ? clamp((gun.mag + p.ammo[gunDef.ammo]) / (gunDef.mag * 4), 0, 1) : 0,
    cur && curDef ? cur.mag / curDef.mag : 0,
    p.melee ? 1 : 0,
    clamp(healCount / 4, 0, 1),
    usableHeal(m, p) ? 1 : 0,
    enemy ? 1 : 0,
    enemy ? clamp(ed / cfg.viewRange, 0, 1) : 1,
    enemy && gunDef ? clamp(ed / gunDef.range, 0, 2) / 2 : 1,
    enemy && enemy.weapons.some((w) => w !== null) ? 1 : 0,
    enemy ? enemy.hp / 100 : 0,
    clamp(near / 6, 0, 1),
    p.hp < b.lastHp ? 1 : 0,
    clamp((dist(p.x, p.z, z.x, z.z) - z.r) / Math.max(z.r, 1), -1, 1),
    clamp((dist(p.x, p.z, z.toX, z.toZ) - z.toR) / Math.max(z.toR, 1), -1, 1),
    urgency,
    z.dps / nm.maxDps,
    aliveCount(m) / Math.max(1, m.players.length),
    loot ? 1 - clamp(dist(loot.x, loot.z, p.x, p.z) / cfg.lootSearchRange, 0, 1) : 0,
    p.reloadLeft > 0 || p.healLeft > 0 ? 1 : 0,
    buildingAt(m.map, p.x, p.z) >= 0 ? 1 : 0,
    b.persona.aggression,
    b.persona.caution,
    b.persona.skill,
  ];
}

/** 원 안(반경 r 의 70%)의 무작위 지점을 목표로 */
function pickInside(m: Match, b: BotBrain, cx: number, cz: number, r: number): void {
  const a = m.rng.range(0, Math.PI * 2);
  const d = Math.sqrt(m.rng.next()) * r * 0.7;
  b.tx = cx + Math.cos(a) * d;
  b.tz = cz + Math.sin(a) * d;
}

/** 교전: 무기 사거리 절반을 유지하며 옆으로 움직인다 */
function fightMove(p: Player, b: BotBrain, enemy: Player, range: number): void {
  const dx = enemy.x - p.x;
  const dz = enemy.z - p.z;
  const d = Math.hypot(dx, dz) || 1;
  const toward = d > range * 0.5 ? 1 : -0.6;
  b.tx = p.x + (dx / d) * toward * 4 + (-dz / d) * b.strafe * 4;
  b.tz = p.z + (dz / d) * toward * 4 + (dx / d) * b.strafe * 4;
}

function fleeMove(p: Player, b: BotBrain, enemy: Player): void {
  const dx = p.x - enemy.x;
  const dz = p.z - enemy.z;
  const d = Math.hypot(dx, dz) || 1;
  b.tx = p.x + (dx / d) * 10;
  b.tz = p.z + (dz / d) * 10;
}

/** 목표가 없거나 닿았으면 다음 안전 구역 안을 돌아다닌다 */
function roamMove(m: Match, p: Player, b: BotBrain): void {
  const z = m.zone;
  if (dist(p.x, p.z, b.tx, b.tz) <= 1.5) pickInside(m, b, z.toX, z.toZ, Math.max(Math.min(z.toR, z.r), 8));
}

/** 규칙 봇: 기존 if 문 판단. 고른 행동 번호를 돌려준다 (학습의 정답 표시용) */
function ruleThink(m: Match, p: Player, b: BotBrain, enemy: Player | null): number {
  const cfg = m.data.bots;
  const z = m.zone;
  const w = currentWeapon(p);
  const wDef = w ? m.data.items.weapons[w.id]! : null;

  // 장전·회복·줍기·무기 교체
  let healed = false;
  if (w && wDef && (w.mag === 0 || (!enemy && w.mag < wDef.mag / 2))) p.actions.push('reload');
  if (!enemy && p.hp < cfg.healBelowHp && usableHeal(m, p)) {
    p.actions.push('heal');
    healed = true;
  }
  if (nearestItem(m, p, m.data.match.player.pickupRange, (it) => wantsItem(m, p, it))) p.actions.push('pickup');
  // 쓸 수 있는 총으로, 없으면 근접 칸으로 바꾼다
  const gunSlot = usableGunSlot(m, p);
  if (gunSlot !== null && gunSlot !== p.slot) p.actions.push(gunSlot === 0 ? 'slot1' : 'slot2');
  if (gunSlot === null && p.slot !== 2) p.actions.push('slot3');

  // 이동 목표
  const outsideNow = dist(p.x, p.z, z.x, z.z) > z.r * 0.92;
  const shouldMoveToNext = (z.stage === 'shrink' || (z.stage === 'wait' && z.timer < 30)) && dist(p.x, p.z, z.toX, z.toZ) > z.toR * 0.85;
  let act: number;
  if (outsideNow) {
    pickInside(m, b, z.x, z.z, Math.max(z.r * 0.5, 1));
    act = ACT.zone;
  } else if (shouldMoveToNext) {
    if (dist(b.tx, b.tz, z.toX, z.toZ) > z.toR * 0.8) pickInside(m, b, z.toX, z.toZ, Math.max(z.toR, 1));
    act = ACT.zone;
  } else if (enemy && w) {
    fightMove(p, b, enemy, wDef!.range);
    act = ACT.fight;
  } else if (enemy && !w && Math.hypot(enemy.x - p.x, enemy.z - p.z) < CHARGE_RANGE) {
    // 총이 없으면 가까운 적에게 주먹·근접 무기로 덤빈다
    b.tx = enemy.x;
    b.tz = enemy.z;
    act = ACT.charge;
  } else if (enemy && !w) {
    fleeMove(p, b, enemy); // 무기 없음: 도망
    act = ACT.flee;
  } else {
    const loot = nearestItem(m, p, cfg.lootSearchRange, (it) => wantsItem(m, p, it));
    if (loot) {
      b.tx = loot.x;
      b.tz = loot.z;
      act = ACT.loot;
    } else {
      roamMove(m, p, b);
      act = ACT.roam;
    }
  }
  return healed ? ACT.heal : act;
}

/**
 * 두뇌 봇: 기본 습관(줍기·무기 교체·빈 탄창 장전·안전할 때 회복·자기장 밖이면 안으로)은 늘 하고, 나머지는 고른 행동대로.
 * heal 행동 = 위험해도(적이 보여도) 회복, reload 행동 = 탄창이 덜 비어도 장전. 실제로 한 행동 번호를 돌려준다.
 */
function brainThink(m: Match, p: Player, b: BotBrain, enemy: Player | null, act: number): number {
  const cfg = m.data.bots;
  const z = m.zone;
  if (nearestItem(m, p, m.data.match.player.pickupRange, (it) => wantsItem(m, p, it))) p.actions.push('pickup');
  const gunSlot = usableGunSlot(m, p);
  if (gunSlot !== null && gunSlot !== p.slot) p.actions.push(gunSlot === 0 ? 'slot1' : 'slot2');
  if (gunSlot === null && p.slot !== 2) p.actions.push('slot3');
  const w = currentWeapon(p);
  const wDef = w ? m.data.items.weapons[w.id]! : null;
  if (w && w.mag === 0) p.actions.push('reload');
  if (!enemy && p.hp < cfg.healBelowHp && usableHeal(m, p)) p.actions.push('heal');
  // 생존 본능: 지금 자기장 밖이면 무엇을 골랐든 안으로 (두뇌만 두면 적을 피해 도망치다 자기장에 많이 죽었다)
  if (dist(p.x, p.z, z.x, z.z) > z.r * 0.92) act = ACT.zone;

  const loot = (): boolean => {
    const it = nearestItem(m, p, cfg.lootSearchRange, (x) => wantsItem(m, p, x));
    if (!it) return false;
    b.tx = it.x;
    b.tz = it.z;
    return true;
  };

  switch (BRAIN_ACTIONS[act]) {
    case 'fight':
      if (enemy && w) fightMove(p, b, enemy, wDef!.range);
      else if (enemy) {
        b.tx = enemy.x;
        b.tz = enemy.z;
      } else roamMove(m, p, b);
      break;
    case 'charge':
      if (enemy) {
        b.tx = enemy.x;
        b.tz = enemy.z;
      } else roamMove(m, p, b);
      break;
    case 'flee':
      if (enemy) fleeMove(p, b, enemy);
      else if (dist(b.tx, b.tz, z.toX, z.toZ) > z.toR * 0.5) pickInside(m, b, z.toX, z.toZ, Math.max(z.toR * 0.5, 1));
      break;
    case 'loot':
      if (!loot()) roamMove(m, p, b);
      break;
    case 'zone':
      if (dist(p.x, p.z, z.x, z.z) > z.r * 0.92) {
        if (dist(b.tx, b.tz, z.x, z.z) > z.r * 0.5) pickInside(m, b, z.x, z.z, Math.max(z.r * 0.5, 1));
      } else if (dist(b.tx, b.tz, z.toX, z.toZ) > z.toR * 0.8) pickInside(m, b, z.toX, z.toZ, Math.max(z.toR, 1));
      break;
    case 'heal':
      if (usableHeal(m, p)) {
        p.actions.push('heal');
        b.holdFire = true;
        if (enemy) fleeMove(p, b, enemy);
        else {
          b.tx = p.x;
          b.tz = p.z;
        }
      } else if (!loot()) roamMove(m, p, b);
      break;
    case 'reload':
      if (w && wDef && w.mag < wDef.mag) {
        p.actions.push('reload');
        // 제자리에서 좌우로만 움직이며 장전
        b.tx = p.x + b.strafe * 2;
        b.tz = p.z;
      } else roamMove(m, p, b);
      break;
    default:
      roamMove(m, p, b);
  }
  return act;
}

function think(m: Match, p: Player, b: BotBrain): void {
  const cfg = m.data.bots;
  const rng = m.rng;

  const moved = Math.hypot(p.x - b.lastX, p.z - b.lastZ);
  b.stuckFor = moved < 0.2 ? b.stuckFor + cfg.thinkInterval : 0;
  b.lastX = p.x;
  b.lastZ = p.z;

  const enemy = findEnemy(m, p, cfg.viewRange);
  if (enemy) {
    if (b.enemy !== enemy.id) {
      b.seenFor = 0;
      b.settleT = 0;
    }
    b.enemy = enemy.id;
  } else {
    b.enemy = null;
    b.seenFor = 0;
  }
  b.aimErr = (rng.next() * 2 - 1) * cfg.aimErrorRad * b.aimScale;
  if (rng.next() < 0.25) b.strafe = -b.strafe;
  b.holdFire = false;

  if (b.net) {
    const obs = observe(m, p, b, enemy);
    const act = decideTuned(b.net, obs, b.tuning, b.persona);
    b.trace?.(obs, act);
    b.lastAction = brainThink(m, p, b, enemy, act);
  } else {
    const obs = b.trace ? observe(m, p, b, enemy) : null;
    const act = ruleThink(m, p, b, enemy);
    if (obs) b.trace!(obs, act);
    b.lastAction = act;
  }
  b.lastHp = p.hp;
  // UFO 보급상자 (RC-072 §11.4): 적이 없고 줍거나 돌아다니는 중이면, 가깝고(botRange) 체력이 넉넉할 때(botMinHp) 착지 지점으로
  if (!enemy && (b.lastAction === ACT.loot || b.lastAction === ACT.roam)) {
    const u = ufoGoal(m, p);
    if (u) {
      b.tx = u.x;
      b.tz = u.z;
    }
  }

  if (b.stuckFor > cfg.stuckSec) {
    const a = rng.range(0, Math.PI * 2);
    b.tx = p.x + Math.cos(a) * 8;
    b.tz = p.z + Math.sin(a) * 8;
    b.stuckFor = 0;
  }
  b.path = planPath(m.map, p.x, p.z, b.tx, b.tz);
}

/** 봇이 갈 보급상자: 아직 안 내렸거나 내린 지 20초 안, 거리·체력 조건 (스위치가 꺼지면 m.ufos 가 비어 늘 null) */
function ufoGoal(m: Match, p: Player): { x: number; z: number } | null {
  const sd = m.data.match.supplyDrop;
  if (!sd) return null;
  for (const u of m.ufos) {
    if (m.time > u.t2 + 20 || p.hp < sd.botMinHp) continue;
    if (Math.hypot(u.x - p.x, u.z - p.z) <= sd.botRange) return u;
  }
  return null;
}

export function thinkBot(m: Match, p: Player, dt: number): void {
  const b = p.brain;
  if (!b) return;
  const inp = p.input;
  inp.fire = false;
  inp.sprint = false;
  inp.mx = 0;
  inp.pitch = 0;
  inp.mz = 0;

  if (p.life === 'plane') {
    if (m.plane.t >= b.jumpAt) p.actions.push('jump');
    return;
  }
  if (p.life === 'air') {
    const dx = b.landX - p.x;
    const dz = b.landZ - p.z;
    const d = Math.hypot(dx, dz);
    if (d > 1) {
      inp.mx = dx / d;
      inp.mz = dz / d;
      inp.yaw = Math.atan2(dx, dz);
    }
    return;
  }

  b.thinkLeft -= dt;
  if (b.thinkLeft <= 0) {
    b.thinkLeft += m.data.bots.thinkInterval;
    think(m, p, b);
  }

  while (b.path.length > 0 && Math.hypot(b.path[0]!.x - p.x, b.path[0]!.z - p.z) < 1) b.path.shift();
  const goal = b.path[0] ?? { x: b.tx, z: b.tz };
  const dx = goal.x - p.x;
  const dz = goal.z - p.z;
  const d = Math.hypot(dx, dz);
  if (d > 0.8) {
    inp.mx = dx / d;
    inp.mz = dz / d;
    inp.yaw = Math.atan2(dx, dz);
  }

  const reaction = m.data.bots.reactionSec * b.reactScale;
  const enemy = b.enemy !== null ? m.players[b.enemy - 1] : undefined;
  const w = currentWeapon(p);
  const melee = heldMelee(p);
  if (enemy && enemy.life === 'ground' && melee && !w) {
    const ex = enemy.x - p.x;
    const ez = enemy.z - p.z;
    const d = Math.hypot(ex, ez);
    if (d < CHARGE_RANGE) {
      inp.yaw = Math.atan2(ex, ez);
      inp.sprint = d > 3;
      b.seenFor += dt;
      const def = m.data.items.melee[melee]!;
      inp.fire = !b.holdFire && d < def.range + m.data.match.player.radius && b.seenFor >= reaction;
    }
  } else if (enemy && enemy.life === 'ground' && w) {
    b.seenFor += dt;
    // 조준 자리 잡기 (RC-058): 총을 새로 들었거나 새 적이면 오차가 settleAimMul 배에서 시작해 settleSec 동안 줄어든다 (난수는 그대로)
    if (b.settleGun !== w.id) {
      b.settleGun = w.id;
      b.settleT = 0;
    }
    b.settleT += dt;
    const bc = m.data.bots;
    const settle = 1 + ((bc.settleAimMul ?? 1) - 1) * Math.max(0, 1 - b.settleT / (bc.settleSec ?? 1));
    const err = b.aimErr * settle;
    const ex = enemy.x - p.x;
    const ez = enemy.z - p.z;
    inp.yaw = Math.atan2(ex, ez) + err;
    // 위아래 조준: 상대 가슴 높이
    const pc = m.data.match.player;
    inp.pitch = Math.atan2(enemy.alt + poseDims(pc, enemy.pose).eye * 0.8 - (p.alt + poseDims(pc, p.pose).eye), Math.hypot(ex, ez)) + err * 0.5;
    const def = m.data.items.weapons[w.id]!;
    const inRange = Math.hypot(ex, ez) < def.range * 0.9;
    if (inRange && !b.holdFire && b.seenFor >= reaction) inp.fire = def.auto ? true : !p.prevFire;
  } else {
    inp.sprint = d > 6;
  }
}
