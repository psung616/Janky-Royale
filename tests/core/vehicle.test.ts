import { describe, expect, it } from 'vitest';
import { DATA, validateData, type GameData } from '../../src/core/data.ts';
import { generateMap, groundHeight, isBlocked, terrainAt, type MapData } from '../../src/core/map.ts';
import { dodgeVehicle, thinkBot } from '../../src/core/bots.ts';
import { createMatch, drainEvents, stepMatch, type Match, type Player, type Vehicle } from '../../src/core/match.ts';
import { rayVehicle, seatPos, stepVehicle, type VehicleBody } from '../../src/core/vehicle.ts';
import { buildSnapshot, selfState, VEH_FIELDS, vehicleList } from '../../src/core/protocol.ts';

/** 병맛 차량 V1a (RC-085, terrain_vehicle_plan §5) */
const dt = 1 / DATA.match.tickRate;
const VC = DATA.match.vehicles!;
const CART = VC.kinds.cart!;

function data(on: boolean, terrain = false): GameData {
  const d = structuredClone(DATA) as GameData;
  d.match.features = { ...d.match.features, vehicles: on, terrain };
  return d;
}

/** 둘레 r 이 비어 있는 평평한 땅 (지형 꺼짐 기준) */
function openSpot(map: MapData, r: number): { x: number; z: number } {
  for (let x = -map.half + 100; x < map.half - 100; x += 37) {
    for (let z = -map.half + 100; z < map.half - 100; z += 41) {
      if (!isBlocked(map, x, z, r, 0) && groundHeight(map, x, z, r, 1000, 0) <= 0.01) return { x, z };
    }
  }
  throw new Error('빈 땅 없음');
}

function game(n = 3, seed = 11): { m: Match; ps: Player[]; v: Vehicle; spot: { x: number; z: number } } {
  // 구경꾼 2명을 더 둔다 (한 명만 살아 있으면 경기가 끝나서)
  const roster = Array.from({ length: n + 2 }, (_, i) => ({ name: `p${i}`, bot: false }));
  const m = createMatch(seed, roster, data(true));
  const spot = openSpot(m.map, 25);
  const ps = m.players.slice(0, n);
  m.players.forEach((p, i) => {
    p.life = 'ground';
    p.alt = 0;
    p.vy = 0;
    p.hp = 100;
    p.x = spot.x - 8 - i * 1.5;
    p.z = spot.z - 8;
    p.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false };
  });
  for (const p of m.players.slice(n)) p.x = spot.x + 80;
  m.phase = 'playing';
  // 차 하나만 남기고 빈 땅 가운데로
  const v = m.vehicles.find((o) => o.kind === 'cart')!;
  m.vehicles = [v];
  Object.assign(v, { x: spot.x, z: spot.z, y: 0, yaw: 0, speed: 0 });
  // 빈 땅 근처 아이템은 치워 줍기와 섞이지 않게
  m.items = m.items.filter((it) => Math.hypot(it.x - spot.x, it.z - spot.z) > 30);
  return { m, ps, v, spot };
}

function tick(m: Match, n = 1): void {
  for (let i = 0; i < n; i++) {
    stepMatch(m, dt);
    for (const p of m.players) if (p.life !== 'dead') p.hp = Math.max(p.hp, 1); // 자기장 등은 무시하지 않음 — 죽지만 않게
  }
}

function enter(m: Match, p: Player, v: Vehicle): void {
  p.x = v.x + 1.2;
  p.z = v.z;
  p.actions.push('pickup');
  tick(m);
}

describe('병맛 차량 배치 (RC-085)', () => {
  it('스위치가 꺼지면 차가 없고, 다른 난수 순서는 그대로', () => {
    const off = createMatch(5, [{ name: 'a', bot: true }], data(false));
    const on = createMatch(5, [{ name: 'a', bot: true }], data(true));
    expect(off.vehicles).toEqual([]);
    expect(on.vehicles.length).toBeGreaterThan(0);
    // 차는 vehRng 만 쓴다 → 아이템·자기장·수송기는 같다
    expect(on.items).toEqual(off.items);
    expect(on.rng.next()).toBe(off.rng.next());
    expect(on.plane).toEqual(off.plane);
  });

  it('켜면 count 대(가깝게 실패하면 조금 덜) — 빈 땅·마을 둘레·서로 4m 이상', () => {
    const m = createMatch(7, [{ name: 'a', bot: true }], data(true));
    expect(m.vehicles.length).toBeGreaterThanOrEqual(VC.count * 0.8);
    expect(m.vehicles.length).toBeLessThanOrEqual(VC.count);
    expect(new Set(m.vehicles.map((v) => v.kind))).toEqual(new Set(['cart', 'chair']));
    for (const v of m.vehicles) {
      const k = VC.kinds[v.kind]!;
      expect(isBlocked(m.map, v.x, v.z, k.radius, v.y)).toBe(false);
      expect(v.hp).toBe(k.hp);
      expect(v.seats).toEqual(new Array(k.seats).fill(null));
      expect(v.fuel).toBe(k.rocket?.fuelSec);
      // 의자는 도시·공단 둘레에만 (RC-088)
      const near = m.map.towns.some((t) => (!k.towns || k.towns.includes(t.kind)) && Math.hypot(t.x - v.x, t.z - v.z) <= t.r * VC.spawnRing[1] + 1e-6);
      expect(near).toBe(true);
      for (const o of m.vehicles) if (o !== v) expect(Math.hypot(o.x - v.x, o.z - v.z)).toBeGreaterThanOrEqual(4);
    }
  });

  it('같은 시드 = 같은 자리', () => {
    const a = createMatch(9, [], data(true)).vehicles.map((v) => [v.x, v.z, v.yaw, v.kind]);
    const b = createMatch(9, [], data(true)).vehicles.map((v) => [v.x, v.z, v.yaw, v.kind]);
    expect(a).toEqual(b);
  });

  it('지형을 켜면 땅 높이에 놓인다', () => {
    const m = createMatch(7, [], data(true, true));
    for (const v of m.vehicles) expect(v.y).toBeCloseTo(terrainAt(m.map, v.x, v.z), 5);
  });

  it('봇만의 경기 = 스위치를 꺼도 차 설정이 없을 때와 같다', () => {
    const run = (d: GameData) => {
      const m = createMatch(3, Array.from({ length: 12 }, (_, i) => ({ name: `b${i}`, bot: true })), d);
      for (let i = 0; i < 30 * 40; i++) stepMatch(m, dt);
      return m.players.map((p) => [p.x, p.z, p.hp, p.kills, p.life]);
    };
    const noCfg = structuredClone(DATA) as GameData;
    delete noCfg.match.vehicles;
    expect(run(data(false))).toEqual(run(noCfg));
  });
});

describe('타기·내리기 (RC-085)', () => {
  it('F: 가까운 차에 운전석부터, 다음 사람은 동승석, 자리가 없으면 못 탄다', () => {
    const { m, ps, v } = game();
    enter(m, ps[0]!, v);
    expect(ps[0]!.vehicle).toBe(v.id);
    expect(ps[0]!.seat).toBe(0);
    expect(drainEvents(m).some((e) => e.e === 'vehEnter' && e.id === ps[0]!.id && e.seat === 0)).toBe(true);
    enter(m, ps[1]!, v);
    expect(ps[1]!.seat).toBe(1);
    expect(v.seats).toEqual([ps[0]!.id, ps[1]!.id]);
    enter(m, ps[2]!, v);
    expect(ps[2]!.vehicle).toBeNull();
    // 탄 사람은 자리 위치·자세
    const q = seatPos(v, CART, 1);
    expect(ps[1]!.x).toBeCloseTo(q.x, 5);
    expect(ps[1]!.alt).toBeCloseTo(q.alt, 5);
    expect(ps[1]!.pose).toBe(CART.seatsAt[1]!.pose);
  });

  it('차보다 아이템이 더 가까우면 아이템을 줍는다', () => {
    const { m, ps, v } = game(1);
    const p = ps[0]!;
    p.x = v.x + 2;
    p.z = v.z;
    m.items.push({ id: 9999, kind: 'ammo', ref: 'light', amount: 10, x: p.x + 0.3, z: p.z, y: 0 });
    p.actions.push('pickup');
    tick(m);
    expect(p.vehicle).toBeNull();
  });

  it('다시 F: 차 옆 빈 땅에 내린다', () => {
    const { m, ps, v } = game(1);
    const p = ps[0]!;
    enter(m, p, v);
    p.actions.push('pickup');
    tick(m);
    expect(p.vehicle).toBeNull();
    expect(v.seats[0]).toBeNull();
    expect(Math.hypot(p.x - v.x, p.z - v.z)).toBeLessThan(2.5);
    expect(isBlocked(m.map, p.x, p.z, DATA.match.player.radius, p.alt)).toBe(false);
    expect(p.pose).toBe(0);
  });

  it('죽으면 자리가 빈다', () => {
    const { m, ps, v } = game(2);
    enter(m, ps[1]!, v);
    ps[1]!.hp = 0.001;
    m.zone.dps = 1000;
    m.zone.r = 0.01;
    m.zone.x = 1e5;
    tick(m);
    expect(ps[1]!.life).toBe('dead');
    expect(v.seats[0]).toBeNull();
    expect(ps[1]!.vehicle).toBeNull();
  });
});

describe('운전 (RC-085)', () => {
  it('운전자가 앞으로 → 가속, 최고 속도 넘지 않음, 탄 사람이 따라온다', () => {
    const { m, ps, v } = game(2);
    enter(m, ps[0]!, v);
    enter(m, ps[1]!, v);
    const z0 = v.z;
    ps[0]!.input.mz = 1;
    tick(m, 30 * 4);
    expect(v.speed).toBeGreaterThan(CART.maxSpeed * 0.9);
    expect(v.speed).toBeLessThanOrEqual(CART.maxSpeed + 1e-9);
    expect(v.z - z0).toBeGreaterThan(15);
    const q = seatPos(v, CART, 1);
    expect(ps[1]!.x).toBeCloseTo(q.x, 5);
    expect(ps[1]!.z).toBeCloseTo(q.z, 5);
  });

  it('손을 떼면 굴러가다 멈추고, 반대 방향이면 감속 후 후진', () => {
    const { m, ps, v } = game(1);
    enter(m, ps[0]!, v);
    ps[0]!.input.mz = 1;
    tick(m, 30 * 2);
    ps[0]!.input.mz = 0;
    tick(m, 30 * 6);
    expect(v.speed).toBe(0);
    ps[0]!.input.mz = -1;
    tick(m, 30 * 3);
    expect(v.speed).toBeLessThan(0);
    expect(v.speed).toBeGreaterThanOrEqual(-CART.reverseSpeed - 1e-9);
  });

  it('옆으로 가고 싶으면 그쪽으로 돈다 (회전 한도 안)', () => {
    const { m, ps, v } = game(1);
    enter(m, ps[0]!, v);
    ps[0]!.input.mx = 1; // 오른쪽(+x) = yaw π/2
    tick(m, 30 * 3);
    expect(v.yaw).toBeCloseTo(Math.PI / 2, 1);
    expect(v.x).toBeGreaterThan(m.vehicles[0]!.x - 100); // 움직였고 NaN 아님
  });

  it('벽에 빠르게 박으면 차 체력이 준다', () => {
    const map = generateMap(11, DATA.match.map);
    const b = map.buildings.find((q) => q.hw > 5 && q.hd > 5)!;
    const v: VehicleBody = { x: b.x, z: b.z - b.hd - 6, y: 0, yaw: 0, speed: CART.maxSpeed };
    let crash = 0;
    for (let i = 0; i < 60 && !crash; i++) crash = stepVehicle(v, 0, 1, map, CART, dt).crash;
    expect(crash).toBeGreaterThan(CART.crashMinSpeed);
    expect(Math.abs(v.speed)).toBeLessThan(CART.maxSpeed * 0.3);
  });

  it('맨땅 내리막은 손을 떼도 밀려 내려가고, 오르막은 힘이 딸린다', () => {
    const map = generateMap(7, DATA.match.map, true);
    // 경사가 큰 맨땅 찾기
    let best = { x: 0, z: 0, yaw: 0, g: 0 };
    for (let x = -600; x < 600; x += 13) {
      for (let z = -600; z < 600; z += 13) {
        if (isBlocked(map, x, z, 3)) continue;
        const gx = terrainAt(map, x + 1, z) - terrainAt(map, x - 1, z);
        const gz = terrainAt(map, x, z + 1) - terrainAt(map, x, z - 1);
        const g = Math.hypot(gx, gz) / 2;
        if (g > best.g && g < 0.4) best = { x, z, yaw: Math.atan2(-gx, -gz), g }; // 내리막 방향
      }
    }
    expect(best.g).toBeGreaterThan(0.1);
    const down: VehicleBody = { x: best.x, z: best.z, y: terrainAt(map, best.x, best.z), yaw: best.yaw, speed: 0 };
    stepVehicle(down, 0, 0, map, CART, dt);
    expect(down.speed).toBeGreaterThan(0);
    const up: VehicleBody = { x: best.x, z: best.z, y: terrainAt(map, best.x, best.z), yaw: best.yaw + Math.PI, speed: 5 };
    stepVehicle(up, 0, 0, map, CART, dt);
    expect(up.speed).toBeLessThan(5 - CART.rollDrag * dt);
  });

  it('같은 입력 = 같은 결과 (결정론)', () => {
    const run = () => {
      const { m, ps, v } = game(1);
      enter(m, ps[0]!, v);
      for (let i = 0; i < 200; i++) {
        ps[0]!.input.mx = Math.sin(i / 20);
        ps[0]!.input.mz = Math.cos(i / 30);
        tick(m);
      }
      return [v.x, v.z, v.yaw, v.speed, v.hp];
    };
    expect(run()).toEqual(run());
  });
});

describe('사격·치임·폭발 (RC-085)', () => {
  function arm(p: Player, gun: string): void {
    p.weapons[0] = { id: gun, mag: DATA.items.weapons[gun]!.mag };
    p.slot = 0;
    p.drawnId = gun;
    p.cooldown = 0;
  }

  it('운전자는 못 쏘고, 동승자는 passengerGuns 만 쏜다', () => {
    const { m, ps, v } = game(2);
    enter(m, ps[0]!, v);
    enter(m, ps[1]!, v);
    const other = Object.keys(DATA.items.weapons).find((g) => !VC.passengerGuns.includes(g))!;
    arm(ps[0]!, VC.passengerGuns[0]!);
    arm(ps[1]!, other);
    drainEvents(m);
    ps[0]!.input.fire = true;
    ps[1]!.input.fire = true;
    tick(m, 5);
    expect(drainEvents(m).some((e) => e.e === 'shot')).toBe(false);
    arm(ps[1]!, VC.passengerGuns[0]!);
    ps[1]!.prevFire = false;
    ps[1]!.input.fire = false;
    tick(m);
    ps[1]!.input.fire = true;
    tick(m, 2);
    expect(drainEvents(m).some((e) => e.e === 'shot' && e.id === ps[1]!.id)).toBe(true);
  });

  it('탄 사람은 근접 공격을 못 한다', () => {
    const { m, ps, v } = game(1);
    enter(m, ps[0]!, v);
    ps[0]!.slot = 2;
    drainEvents(m);
    ps[0]!.actions.push('attack');
    ps[0]!.input.fire = true;
    tick(m, 10);
    expect(drainEvents(m).some((e) => e.e === 'melee')).toBe(false);
  });

  it('차 몸체가 총알을 막는다 — 차 체력이 깎이고 뒤 사람은 안 맞음', () => {
    const { m, ps, v } = game(2);
    const [s, t] = ps as [Player, Player];
    s.x = v.x;
    s.z = v.z - 6;
    t.x = v.x;
    t.z = v.z + 3;
    t.pose = 1; // 앉아서 카트 뒤에 숨음
    t.input.pose = 1;
    arm(s, 'rifle');
    s.input.pitch = -0.15;
    s.input.fire = true;
    tick(m);
    const ev = drainEvents(m);
    expect(v.hp).toBeLessThan(CART.hp);
    expect(v.lastHitBy).toBe(s.id);
    expect(ev.some((e) => e.e === 'vehHit' && e.veh === v.id)).toBe(true);
    expect(ev.some((e) => e.e === 'hit' && e.id === t.id)).toBe(false);
    expect(CART.hp - v.hp).toBeCloseTo(DATA.items.weapons.rifle!.headDamage * VC.bulletMul, 5);
  });

  it('달리는 차에 치이면 피해·밀려남, 짧은 시간 안에 두 번 안 맞음', () => {
    const { m, ps, v } = game(2);
    const [d, w] = ps as [Player, Player];
    enter(m, d, v);
    w.x = v.x;
    w.z = v.z + 12;
    d.input.mz = 1;
    let hitAt = -1;
    for (let i = 0; i < 30 * 5 && hitAt < 0; i++) {
      tick(m);
      if (w.hp < 100) hitAt = m.time;
    }
    expect(hitAt).toBeGreaterThan(0);
    const dmg = 100 - w.hp;
    expect(dmg).toBeGreaterThan(0);
    expect(dmg).toBeLessThanOrEqual((CART.maxSpeed - CART.ramMinSpeed) * CART.ramDamagePerMs + 1e-6);
    expect(w.z).toBeGreaterThan(v.z - 1); // 앞으로 밀림
    const hp = w.hp;
    w.x = v.x + Math.sin(v.yaw) * 1;
    w.z = v.z + Math.cos(v.yaw) * 1;
    v.speed = CART.maxSpeed;
    tick(m);
    expect(w.hp).toBe(hp); // 쿨다운 안
  });

  it('느리면 안 다친다', () => {
    const { m, ps, v } = game(1);
    const w = ps[0]!;
    v.speed = CART.ramMinSpeed * 0.9;
    w.x = v.x;
    w.z = v.z + 1.2;
    tick(m);
    expect(w.hp).toBe(100);
  });

  it('체력이 다하면 폭발: 탄 사람·주변 피해, 마지막으로 맞힌 사람 처치 기록, 차는 사라짐', () => {
    const { m, ps, v } = game(3);
    const [s, r, far] = ps as [Player, Player, Player];
    enter(m, r, v);
    far.x = v.x + 30;
    far.z = v.z;
    s.x = v.x;
    s.z = v.z + 8; // 앞에서 (운전자는 뒤에 서 있다)
    arm(s, 'rifle');
    v.hp = 1;
    r.hp = 50;
    s.input.yaw = Math.PI;
    s.input.pitch = -0.14;
    s.input.fire = true;
    stepMatch(m, dt);
    const ev = drainEvents(m);
    expect(ev.some((e) => e.e === 'vehBoom' && e.veh === v.id)).toBe(true);
    expect(m.vehicles).toEqual([]);
    expect(r.vehicle).toBeNull();
    expect(r.life).toBe('dead');
    expect(ev.some((e) => e.e === 'kill' && e.victim === r.id && e.killer === s.id && e.weapon === 'cart')).toBe(true);
    expect(far.hp).toBe(100);
    // 폭발 거리만큼 줄어든 피해: 8m 떨어진 쏜 사람은 반경 밖
    expect(s.hp).toBe(100);
  });

  it('총알 판정: 상자 밖 광선은 안 맞고, 안에서 시작하면 0', () => {
    const v: VehicleBody = { x: 0, z: 0, y: 0, yaw: 0.7, speed: 0 };
    expect(rayVehicle(v, CART, 0, 0.5, -5, 0, 0, 1)).toBeLessThan(5);
    expect(rayVehicle(v, CART, 0, 2, -5, 0, 0, 1)).toBe(Infinity);
    expect(rayVehicle(v, CART, 0, 0.5, 0, 0, 0, 1)).toBe(0);
  });
});

describe('벽 (RC-085 검증에서 찾음)', () => {
  /** 1층 바깥벽 하나를 사이에 두고 사람 자리(벽 안쪽 바로 옆)와 차 자리(바깥 0.8m) */
  function acrossWall(m: Match, vDist = 0.8): { px: number; pz: number; vx: number; vz: number; nx: number; nz: number; wx: number; wz: number; half: number } {
    const pr = DATA.match.player.radius;
    for (const w of m.map.obstacles) {
      if (w.part !== 'wall' || w.shape !== 'box' || w.y0 > 0.01 || w.h <= 2) continue;
      const thinX = w.hw < w.hd;
      for (const sgn of [1, -1]) {
        const nx = thinX ? sgn : 0;
        const nz = thinX ? 0 : sgn;
        const half = thinX ? w.hw : w.hd;
        const px = w.x - nx * (half + pr + 0.05);
        const pz = w.z - nz * (half + pr + 0.05);
        const vx = w.x + nx * (half + vDist);
        const vz = w.z + nz * (half + vDist);
        if (isBlocked(m.map, px, pz, pr, 0) || isBlocked(m.map, vx, vz, CART.radius, 0)) continue;
        if (groundHeight(m.map, px, pz, pr, 1, 0) > 0.01) continue;
        return { px, pz, vx, vz, nx, nz, wx: w.x, wz: w.z, half };
      }
    }
    throw new Error('벽 없음');
  }

  it('벽 너머 차에는 못 탄다', () => {
    const { m, ps, v } = game(1);
    const s = acrossWall(m);
    Object.assign(v, { x: s.vx, z: s.vz });
    const p = ps[0]!;
    p.x = s.px;
    p.z = s.pz;
    p.actions.push('pickup');
    tick(m);
    expect(p.vehicle).toBeNull();
    expect(Math.hypot(p.x - s.px, p.z - s.pz)).toBeLessThan(0.5);
  });

  it('카트를 후진해 벽에 붙여도 미는 사람 몸이 벽을 뚫지 않는다 (RC-088)', () => {
    const { m, ps, v } = game(1);
    const s = acrossWall(m, 1.3);
    // 뒤(운전석)가 벽 쪽을 보게 놓고 벽 쪽으로 후진
    Object.assign(v, { x: s.vx, z: s.vz, yaw: Math.atan2(s.nx, s.nz), speed: 0 });
    const p = ps[0]!;
    enter(m, p, v);
    expect(p.seat).toBe(0);
    p.input.mx = -s.nx;
    p.input.mz = -s.nz;
    tick(m, 30 * 3);
    const side = (p.x - s.wx) * s.nx + (p.z - s.wz) * s.nz;
    expect(side).toBeGreaterThanOrEqual(s.half + CART.seatRadius! - 0.02);
    // 차는 벽 쪽으로 조금은 움직였다 (처음 자리보다 가까움)
    expect((v.x - s.wx) * s.nx + (v.z - s.wz) * s.nz).toBeLessThan(s.half + 1.3);
  });

  it('폭발은 벽 뒤 사람에게 닿지 않는다', () => {
    const { m, ps, v } = game(2);
    const s = acrossWall(m);
    Object.assign(v, { x: s.vx, z: s.vz });
    const [hidden, shooter] = ps as [Player, Player];
    hidden.x = s.px;
    hidden.z = s.pz;
    // 체력 1 인 차를 벽 바깥 멀리서 쏴서 터뜨린다
    v.hp = 1;
    shooter.x = s.vx + (s.vx - s.px) * 4;
    shooter.z = s.vz + (s.vz - s.pz) * 4;
    shooter.weapons[0] = { id: 'rifle', mag: 30 };
    shooter.slot = 0;
    shooter.drawnId = 'rifle';
    const dist = Math.hypot(shooter.x - v.x, shooter.z - v.z);
    shooter.input.yaw = Math.atan2(v.x - shooter.x, v.z - shooter.z);
    shooter.input.pitch = -Math.atan2(1.6 - 0.5, dist);
    shooter.input.fire = true;
    tick(m, 3);
    expect(m.vehicles).toEqual([]);
    expect(hidden.hp).toBe(100);
  });
});

describe('통신·예측 (RC-085 V1b)', () => {
  it('시작 메시지엔 차 전부, 스냅숏엔 바뀐 차만', () => {
    const { m, ps, v } = game(1);
    expect(vehicleList(m).length).toBe(m.vehicles.length * VEH_FIELDS);
    const first = buildSnapshot(m, []);
    expect(first.v?.length).toBe(m.vehicles.length * VEH_FIELDS);
    expect(buildSnapshot(m, []).v).toBeUndefined(); // 그대로면 안 보냄
    enter(m, ps[0]!, v);
    const s = buildSnapshot(m, []);
    expect(s.v?.length).toBe(VEH_FIELDS); // 자리가 바뀐 그 차만
    expect(s.v![0]).toBe(v.id);
    expect(s.v![8]).toBe(ps[0]!.id);
  });

  it('스위치가 꺼지면 스냅숏·내 상태에 차가 없다', () => {
    const m = createMatch(3, [{ name: 'a', bot: false }], data(false));
    expect(buildSnapshot(m, []).v).toBeUndefined();
    expect(selfState(m.players[0]!, 0, m).veh).toBeUndefined();
  });

  it('운전자 화면 예측 = 서버: 내 상태의 차에서 같은 입력을 stepVehicle 로 다시 몰면 같은 자리', () => {
    const { m, ps, v } = game(1);
    const p = ps[0]!;
    enter(m, p, v);
    const me = selfState(p, 0, m).veh!;
    expect(me[0]).toBe(v.id);
    expect(me[1]).toBe(0);
    const pred: VehicleBody = { x: me[2], z: me[3], y: me[4], yaw: me[5], speed: me[6] };
    for (let i = 0; i < 90; i++) {
      p.input.mx = Math.sin(i / 15);
      p.input.mz = Math.cos(i / 25);
      stepMatch(m, dt);
      stepVehicle(pred, p.input.mx, p.input.mz, m.map, CART, dt);
    }
    expect(pred).toEqual({ x: v.x, z: v.z, y: v.y, yaw: v.yaw, speed: v.speed });
    const q = seatPos(pred, CART, 0);
    expect(p.x).toBeCloseTo(q.x, 9);
  });
});

describe('데이터 검사 (RC-085)', () => {
  it('자리 수·없는 총·음수', () => {
    const d = structuredClone(DATA) as GameData;
    const k = d.match.vehicles!.kinds.cart!;
    k.seats = 3;
    d.match.vehicles!.passengerGuns = ['nope'];
    d.match.vehicles!.bulletMul = -1;
    const errs = validateData(d).join('\n');
    expect(errs).toContain('seatsAt');
    expect(errs).toContain('없는 총 nope');
    expect(errs).toContain('bulletMul');
    expect(validateData(DATA)).toEqual([]);
  });
});

describe('봇·마무리 (RC-087 V1c)', () => {
  it('봇은 달려오는 차의 길 위에 있으면 길 밖 옆으로 피한다', () => {
    const { m, ps, v } = game(1);
    const p = ps[0]!;
    v.speed = 8;
    v.yaw = 0; // 앞 = +z
    p.x = v.x + 0.3;
    p.z = v.z + 5;
    expect(dodgeVehicle(m, p)).toEqual({ x: 1, z: -0 });
    p.x = v.x - 0.3;
    expect(dodgeVehicle(m, p)!.x).toBe(-1);
    p.z = v.z - 5; // 뒤
    expect(dodgeVehicle(m, p)).toBeNull();
    p.z = v.z + 5;
    p.x = v.x + 3; // 길 밖 (0.75 + 반지름 + 1 보다 멂)
    expect(dodgeVehicle(m, p)).toBeNull();
    p.x = v.x;
    p.z = v.z + 15; // 너무 멂
    expect(dodgeVehicle(m, p)).toBeNull();
    p.z = v.z + 5;
    v.speed = 2; // 느림
    expect(dodgeVehicle(m, p)).toBeNull();
    v.speed = -4; // 후진 중이면 뒤가 앞
    p.z = v.z - 3;
    expect(dodgeVehicle(m, p)).not.toBeNull();
  });

  it('thinkBot 이 피하는 방향으로 달린다', () => {
    const roster = [{ name: 'b', bot: true }, { name: 'x', bot: false }, { name: 'y', bot: false }];
    const m = createMatch(5, roster, data(true));
    const p = m.players[0]!;
    const spot = openSpot(m.map, 25);
    Object.assign(p, { life: 'ground', alt: 0, vy: 0, x: spot.x + 0.2, z: spot.z + 4 });
    const v = m.vehicles.find((o) => o.kind === "cart")!;
    m.vehicles = [v];
    Object.assign(v, { x: spot.x, z: spot.z, y: 0, yaw: 0, speed: 8 });
    m.phase = 'playing';
    thinkBot(m, p, dt);
    expect(p.input.mx).toBeCloseTo(1, 9);
    expect(p.input.mz).toBeCloseTo(0, 9);
    expect(p.input.sprint).toBe(true);
  });

  it('탄 채로 끊겨 봇이 이어받으면 내린다', () => {
    const { m, ps, v } = game(1);
    const p = ps[0]!;
    enter(m, p, v);
    expect(p.vehicle).toBe(v.id);
    p.bot = true;
    tick(m);
    expect(p.vehicle).toBeNull();
    expect(v.seats.every((s) => s === null)).toBe(true);
  });

  it('봇 차 피하기 설정 검사', () => {
    const d = structuredClone(DATA) as GameData;
    d.bots.vehicleDodge = { range: -1, minSpeed: 4, margin: 1 };
    expect(validateData(d).join('\n')).toContain('bots.vehicleDodge');
  });
});

describe('로켓 사무실 의자 (RC-088 V2)', () => {
  const CHAIR = VC.kinds.chair!;
  const RK = CHAIR.rocket!;
  function chairGame(): { m: Match; p: Player; v: Vehicle } {
    const { m, ps, v } = game(1);
    Object.assign(v, { kind: 'chair', hp: CHAIR.hp, seats: [null], fuel: RK.fuelSec });
    return { m, p: ps[0]!, v };
  }

  it('앞으로 누르면 연료를 태워 걷기보다 훨씬 빨라지고, 다 쓰면 천천히 굴러가며 줄어든다', () => {
    const { m, p, v } = chairGame();
    enter(m, p, v);
    expect(p.vehicle).toBe(v.id);
    p.input.mz = 1;
    tick(m, 30 * 3);
    expect(v.speed).toBeGreaterThan(CHAIR.maxSpeed * 3);
    expect(v.speed).toBeLessThanOrEqual(RK.maxSpeed + 1e-9);
    expect(v.fuel!).toBeCloseTo(RK.fuelSec - 3 - dt, 1);
    expect(vehicleList(m)[VEH_FIELDS - 1]).toBe(1); // 뿜는 중 칸 (화면 불꽃·소리)
    // 연료를 다 쓰게 한 틱: 속도가 뚝 떨어지지 않음
    v.fuel = 0;
    const before = v.speed;
    tick(m);
    expect(v.speed).toBeGreaterThan(before - 1);
    expect(v.fuel).toBe(0); // 타고 있으면 안 차오름
  });

  it('후진·브레이크는 연료를 안 쓴다', () => {
    const { m, p, v } = chairGame();
    enter(m, p, v);
    p.input.mz = -1;
    tick(m, 30);
    expect(v.speed).toBeLessThan(0);
    expect(v.fuel).toBe(RK.fuelSec);
  });

  it('아무도 안 타면 refillSec 에 가득 찬다', () => {
    const { m, v } = chairGame();
    v.fuel = 0;
    tick(m, Math.round(RK.refillSec / 2 / dt));
    expect(v.fuel!).toBeCloseTo(RK.fuelSec / 2, 1);
    tick(m, Math.round(RK.refillSec / dt));
    expect(v.fuel).toBe(RK.fuelSec);
  });

  it('운전자 예측 = 서버 (연료 포함)', () => {
    const { m, p, v } = chairGame();
    enter(m, p, v);
    const me = selfState(p, 0, m).veh!;
    expect(me[7]).toBe(v.fuel);
    const pred: VehicleBody = { x: me[2], z: me[3], y: me[4], yaw: me[5], speed: me[6], fuel: me[7] };
    for (let i = 0; i < 120; i++) {
      p.input.mx = Math.sin(i / 20) * 0.5;
      p.input.mz = 1;
      stepMatch(m, dt);
      stepVehicle(pred, p.input.mx, p.input.mz, m.map, CHAIR, dt);
    }
    expect(pred).toEqual({ x: v.x, z: v.z, y: v.y, yaw: v.yaw, speed: v.speed, fuel: v.fuel });
  });

  it('스냅숏 줄에 연료 (0.1 단위), 카트는 0', () => {
    const { m, v } = chairGame();
    v.fuel = 3.14159;
    const row = vehicleList(m);
    expect(row.length).toBe(VEH_FIELDS);
    expect(row[VEH_FIELDS - 2]).toBe(3.1);
    expect(row[VEH_FIELDS - 1]).toBe(0); // 안 뿜음
    const { m: m2 } = game(1);
    expect(vehicleList(m2)[VEH_FIELDS - 2]).toBe(0);
  });

  it('로켓 설정 검사', () => {
    const d = structuredClone(DATA) as GameData;
    d.match.vehicles!.kinds.chair!.rocket!.maxSpeed = 1;
    d.match.vehicles!.kinds.chair!.towns = ['moon' as never];
    const errs = validateData(d).join('\n');
    expect(errs).toContain('rocket');
    expect(errs).toContain('towns');
  });
});
