/**
 * 봇 AI. 매치 RNG 만 써서 결정론을 유지한다.
 * 생각(thinkInterval 마다): 목표 지점·적 선택. 매 틱: 이동·조준·사격 입력을 만든다.
 */
import type { AmmoType } from './data.ts';
import { buildingAt, hasLineOfSight, type MapData } from './map.ts';
import type { Item, Match, Player } from './match.ts';
import { currentWeapon, heldMelee, nearestItem, usableHeal } from './match.ts';

export interface BotBrain {
  thinkLeft: number;
  jumpAt: number;
  landX: number;
  landZ: number;
  tx: number;
  tz: number;
  enemy: number | null;
  seenFor: number;
  aimErr: number;
  strafe: number;
  lastX: number;
  lastZ: number;
  stuckFor: number;
  /** 목표까지 거쳐 갈 지점 (건물 문) */
  path: { x: number; z: number }[];
}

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

export function createBrain(m: Match, _p: Player): BotBrain {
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
  return {
    thinkLeft: m.rng.range(0, m.data.bots.thinkInterval),
    jumpAt: jumpK * pl.duration,
    landX: land.x,
    landZ: land.z,
    tx: land.x,
    tz: land.z,
    enemy: null,
    seenFor: 0,
    aimErr: 0,
    strafe: 1,
    lastX: 0,
    lastZ: 0,
    stuckFor: 0,
    path: [],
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
      return (items.armor[it.ref]?.level ?? 0) > (p.armor ? items.armor[p.armor]!.level : 0);
    case 'heal':
      return (p.heals[it.ref] ?? 0) < 3;
    case 'melee':
      return !p.melee;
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
    const eye = m.data.match.player.eyeHeight;
    if (d < bestD && hasLineOfSight(m.map, p.x, p.alt + eye, p.z, o.x, o.alt + eye * 0.8, o.z)) {
      best = o;
      bestD = d;
    }
  }
  return best;
}

function think(m: Match, p: Player, b: BotBrain): void {
  const cfg = m.data.bots;
  const rng = m.rng;
  const z = m.zone;

  const moved = Math.hypot(p.x - b.lastX, p.z - b.lastZ);
  b.stuckFor = moved < 0.2 ? b.stuckFor + cfg.thinkInterval : 0;
  b.lastX = p.x;
  b.lastZ = p.z;

  const enemy = findEnemy(m, p, cfg.viewRange);
  if (enemy) {
    if (b.enemy !== enemy.id) b.seenFor = 0;
    b.enemy = enemy.id;
  } else {
    b.enemy = null;
    b.seenFor = 0;
  }
  b.aimErr = (rng.next() * 2 - 1) * cfg.aimErrorRad;
  if (rng.next() < 0.25) b.strafe = -b.strafe;

  const w = currentWeapon(p);
  const wDef = w ? m.data.items.weapons[w.id]! : null;

  // 장전·회복·줍기·무기 교체
  if (w && wDef && (w.mag === 0 || (!enemy && w.mag < wDef.mag / 2))) p.actions.push('reload');
  if (!enemy && p.hp < cfg.healBelowHp && usableHeal(m, p)) p.actions.push('heal');
  if (nearestItem(m, p, m.data.match.player.pickupRange, (it) => wantsItem(m, p, it))) p.actions.push('pickup');
  // 쓸 수 있는 총으로, 없으면 근접 칸으로 바꾼다
  const gunSlot = usableGunSlot(m, p);
  if (gunSlot !== null && gunSlot !== p.slot) p.actions.push(gunSlot === 0 ? 'slot1' : 'slot2');
  if (gunSlot === null && p.slot !== 2) p.actions.push('slot3');

  // 이동 목표
  const distTo = (x: number, zz: number, cx: number, cz: number) => Math.hypot(x - cx, zz - cz);
  const outsideNow = distTo(p.x, p.z, z.x, z.z) > z.r * 0.92;
  const shouldMoveToNext = (z.stage === 'shrink' || (z.stage === 'wait' && z.timer < 30)) && distTo(p.x, p.z, z.toX, z.toZ) > z.toR * 0.85;
  const hasTarget = distTo(p.x, p.z, b.tx, b.tz) > 1.5;

  const pickInside = (cx: number, cz: number, r: number) => {
    const a = rng.range(0, Math.PI * 2);
    const d = Math.sqrt(rng.next()) * r * 0.7;
    b.tx = cx + Math.cos(a) * d;
    b.tz = cz + Math.sin(a) * d;
  };

  if (outsideNow) {
    pickInside(z.x, z.z, Math.max(z.r * 0.5, 1));
  } else if (shouldMoveToNext) {
    if (distTo(b.tx, b.tz, z.toX, z.toZ) > z.toR * 0.8) pickInside(z.toX, z.toZ, Math.max(z.toR, 1));
  } else if (enemy && w) {
    // 교전: 거리 유지하며 옆으로 움직인다
    const dx = enemy.x - p.x;
    const dz = enemy.z - p.z;
    const d = Math.hypot(dx, dz) || 1;
    const ideal = wDef!.range * 0.5;
    const toward = d > ideal ? 1 : -0.6;
    b.tx = p.x + (dx / d) * toward * 4 + (-dz / d) * b.strafe * 4;
    b.tz = p.z + (dz / d) * toward * 4 + (dx / d) * b.strafe * 4;
  } else if (enemy && !w && Math.hypot(enemy.x - p.x, enemy.z - p.z) < CHARGE_RANGE) {
    // 총이 없으면 가까운 적에게 주먹·근접 무기로 덤빈다
    b.tx = enemy.x;
    b.tz = enemy.z;
  } else if (enemy && !w) {
    // 무기 없음: 도망
    const dx = p.x - enemy.x;
    const dz = p.z - enemy.z;
    const d = Math.hypot(dx, dz) || 1;
    b.tx = p.x + (dx / d) * 10;
    b.tz = p.z + (dz / d) * 10;
  } else {
    const loot = nearestItem(m, p, cfg.lootSearchRange, (it) => wantsItem(m, p, it));
    if (loot) {
      b.tx = loot.x;
      b.tz = loot.z;
    } else if (!hasTarget) {
      pickInside(z.toX, z.toZ, Math.max(Math.min(z.toR, z.r), 8));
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
      inp.fire = d < def.range + m.data.match.player.radius && b.seenFor >= m.data.bots.reactionSec;
    }
  } else if (enemy && enemy.life === 'ground' && w) {
    b.seenFor += dt;
    const ex = enemy.x - p.x;
    const ez = enemy.z - p.z;
    inp.yaw = Math.atan2(ex, ez) + b.aimErr;
    // 위아래 조준: 상대 가슴 높이
    const eye = m.data.match.player.eyeHeight;
    inp.pitch = Math.atan2(enemy.alt + eye * 0.8 - (p.alt + eye), Math.hypot(ex, ez)) + b.aimErr * 0.5;
    const def = m.data.items.weapons[w.id]!;
    const inRange = Math.hypot(ex, ez) < def.range * 0.9;
    if (inRange && b.seenFor >= m.data.bots.reactionSec) inp.fire = def.auto ? true : !p.prevFire;
  } else {
    inp.sprint = d > 6;
  }
}
