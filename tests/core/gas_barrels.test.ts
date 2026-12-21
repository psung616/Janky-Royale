import { describe, expect, it } from 'vitest';
import { DATA, validateData } from '../../src/core/data.ts';
import { createMatch, stepMatch, type Match } from '../../src/core/match.ts';
import { addObstacle, generateMap, hasLineOfSight, isBlocked } from '../../src/core/map.ts';
import { spawnBarrels, type Barrel } from '../../src/core/gas_barrels.ts';
import { scopeOf } from '../../src/core/settings_scope.ts';
import { barrelTarget, createBrain } from '../../src/core/bots.ts';

const dt = 1 / DATA.match.tickRate;
type P = Match['players'][0];

function dataWith(on: boolean) {
  const D = structuredClone(DATA);
  D.match.features = { ...D.match.features, barrels: on };
  return D;
}

// 평지에 나(me)·적(foe), 그 사이 또는 옆에 통을 직접 놓는다
function setup(): { m: Match; me: P; foe: P; put: (x: number, z: number) => Barrel } {
  const D = dataWith(false);
  for (const w of Object.values(D.items.weapons)) w.spread = 0;
  const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], D);
  const [me, foe] = m.players as [P, P];
  for (const p of [me, foe]) { p.life = 'ground'; p.alt = 0; }
  m.phase = 'playing';
  m.items = [];
  m.vehicles = [];
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  me.x = 0; me.z = 0; foe.x = 30; foe.z = 30; foe.slot = 2;
  const bc = D.match.barrels!;
  const put = (x: number, z: number): Barrel => {
    const id = m.barrels.length;
    const obs = addObstacle(m.map, { type: 'barrel', shape: 'circle', x, z, r: bc.r, y0: 0, h: bc.h, style: 0, barrel: id });
    const b = { id, x, z, y: 0, hp: bc.hp, obs, alive: true };
    m.barrels.push(b);
    return b;
  };
  return { m, me, foe, put };
}

/** 통 가운데(높이 0.5)를 겨눠 한 발 — 사건을 돌려준다 */
function shootAt(m: Match, p: P, x: number, z: number, gun = 'pistol'): Match['events'] {
  p.weapons[0] = { id: gun, mag: 30 };
  p.drawnId = gun;
  p.slot = 0;
  p.cooldown = 0;
  p.prevFire = false;
  const d = Math.hypot(x - p.x, z - p.z);
  p.input = { seq: p.input.seq + 1, mx: 0, mz: 0, yaw: Math.atan2(x - p.x, z - p.z), pitch: Math.atan2(0.5 - m.data.match.player.eyeHeight, d), fire: true, sprint: false };
  stepMatch(m, dt);
  const ev = [...m.events];
  p.input = { ...p.input, fire: false };
  stepMatch(m, dt);
  return ev;
}

describe('터지는 가스통 (S2)', () => {
  it('스위치를 끄면 통이 없고 지도도 그대로', () => {
    const m = createMatch(5, [{ name: 'a', bot: false }], dataWith(false));
    expect(m.barrels.length).toBe(0);
    expect(m.map.obstacles.length).toBe(generateMap(5, DATA.match.map, DATA.match.features?.terrain === true).obstacles.length);
    expect(m.map.obstacles.some((o) => o.type === 'barrel')).toBe(false);
  });

  it('켜면 시드로 놓이고, 화면이 같은 시드로 놓은 것과 똑같다 (빈 땅에)', () => {
    const D = dataWith(true);
    const m = createMatch(5, [{ name: 'a', bot: false }], D);
    expect(m.barrels.length).toBeGreaterThan(D.match.barrels!.count * 0.5);
    const map = generateMap(5, D.match.map, D.match.features?.terrain === true);
    const client = spawnBarrels(map, D.match.barrels!, 5);
    expect(client.map((b) => [b.x, b.z, b.y])).toEqual(m.barrels.map((b) => [b.x, b.z, b.y]));
    for (const b of m.barrels) expect(m.map.obstacles[b.obs]!.barrel).toBe(b.id);
    // 건물 안·문 앞·아이템 자리는 피한다
    for (const b of m.barrels) {
      expect(m.map.buildings.some((bd) => Math.abs(b.x - bd.x) < bd.hw && Math.abs(b.z - bd.z) < bd.hd)).toBe(false);
      expect(m.map.lootPoints.some((p) => Math.hypot(p.x - b.x, p.z - b.z) < 1.4)).toBe(false);
    }
  });

  it('값은 재배포 범위 (화면도 같은 시드로 배치)', () => {
    expect(scopeOf('match', ['barrels', 'count'])).toBe('deploy');
    expect(scopeOf('match', ['features', 'barrels'])).toBe('deploy');
    expect(scopeOf('match', ['player', 'launchFriction'])).toBe('deploy'); // 화면 이동 예측도 씀
    expect(validateData(dataWith(true))).toEqual([]);
  });

  it('몸을 막고, 총알을 막는다', () => {
    const { m, me, put } = setup();
    put(0, 5);
    expect(isBlocked(m.map, 0, 5, m.data.match.player.radius)).toBe(true);
    expect(hasLineOfSight(m.map, 0, 0.5, 0, 0, 0.5, 10)).toBe(false);
    expect(me.hp).toBe(100);
  });

  it('몇 발 맞히면 터지고, 터지면 더 이상 막지 않는다', () => {
    const { m, me, put } = setup();
    const b = put(0, 8);
    let boom = false;
    let shots = 0;
    while (!boom && shots < 20) {
      shots++;
      boom = shootAt(m, me, 0, 8).some((e) => e.e === 'barrelBoom');
    }
    expect(boom).toBe(true);
    // 권총(머리 피해 40 × 0.5 = 20) → 체력 80 이면 4발
    expect(shots).toBe(Math.ceil(m.data.match.barrels!.hp / (m.data.items.weapons.pistol!.headDamage * m.data.match.barrels!.bulletMul)));
    expect(b.alive).toBe(false);
    expect(isBlocked(m.map, 0, 8, 0.3)).toBe(false);
    expect(hasLineOfSight(m.map, 0, 0.5, 0, 0, 0.5, 16)).toBe(true);
  });

  it('폭발은 반경 안 사람을 다치게 하고 처치는 쏜 사람 몫, 벽 뒤는 안전', () => {
    const { m, me, foe, put } = setup();
    const b = put(0, 10);
    foe.x = 1.5; foe.z = 11;
    b.hp = 1;
    const ev = shootAt(m, me, 0, 10);
    expect(ev.some((e) => e.e === 'barrelBoom')).toBe(true);
    expect(foe.hp).toBeLessThan(100);
    const hit = ev.find((e) => e.e === 'hit' && e.id === foe.id);
    expect(hit && hit.e === 'hit' ? hit.by : null).toBe(me.id);

    const s = setup();
    const b2 = s.put(0, 10);
    s.foe.x = 0; s.foe.z = 13;
    addObstacle(s.m.map, { type: 'building', shape: 'box', x: 0, z: 11.5, hw: 2, hd: 0.2, y0: 0, h: 3, style: 0 });
    b2.hp = 1;
    shootAt(s.m, s.me, 0, 10);
    expect(b2.alive).toBe(false);
    expect(s.foe.hp).toBe(100);
  });

  it('죽으면 킬로그 무기는 barrel, 처치자는 쏜 사람', () => {
    const { m, me, foe, put } = setup();
    const b = put(0, 10);
    foe.x = 0.8; foe.z = 10.5; foe.hp = 5;
    b.hp = 1;
    const ev = shootAt(m, me, 0, 10);
    const k = ev.find((e) => e.e === 'kill');
    expect(k && k.e === 'kill' ? [k.killer, k.weapon] : null).toEqual([me.id, 'barrel']);
    expect(me.kills).toBe(1);
  });

  it('붙어 있는 통은 연쇄로 터지고, 순서는 늘 같다', () => {
    const run = () => {
      const { m, me, put } = setup();
      const a = put(0, 10);
      put(1, 10.5);
      put(2, 11);
      put(20, 20); // 멀리 있는 통은 그대로
      a.hp = 1;
      const ev = shootAt(m, me, 0, 10);
      return { ids: ev.filter((e) => e.e === 'barrelBoom').map((e) => (e.e === 'barrelBoom' ? e.id : -1)), far: m.barrels[3]!.alive };
    };
    const r1 = run();
    expect(r1.ids).toEqual([0, 1, 2]);
    expect(r1.far).toBe(true);
    expect(run()).toEqual(r1);
  });

  it('착지 보호 중이면 폭발 피해가 없다', () => {
    const { m, me, foe, put } = setup();
    const b = put(0, 10);
    foe.x = 1; foe.z = 11;
    foe.protectUntil = m.time + 5;
    b.hp = 1;
    shootAt(m, me, 0, 10);
    expect(foe.hp).toBe(100);
  });
});

describe('크게 날리기 (S3)', () => {
  const step = (m: Match, n: number) => { for (let i = 0; i < n; i++) stepMatch(m, dt); };

  it('폭발 가까이 있던 사람은 반대쪽으로 높이 날아가 멀리 떨어진다', () => {
    const { m, me, foe, put } = setup();
    const b = put(0, 10);
    foe.x = 0; foe.z = 11.5; foe.hp = 1000;
    b.hp = 1;
    shootAt(m, me, 0, 10);
    expect(foe.vy).toBeGreaterThan(5);
    expect(foe.kvz).toBeGreaterThan(5);
    let top = 0;
    for (let i = 0; i < 120; i++) { stepMatch(m, dt); top = Math.max(top, foe.alt); }
    expect(top).toBeGreaterThan(2);
    expect(foe.z - 11.5).toBeGreaterThan(8);
    expect(foe.alt).toBe(0);
    expect(foe.kvx ?? 0).toBe(0);
    expect(foe.kvz ?? 0).toBe(0);
  });

  it('통 쪽으로 달리던 사람도 날아간다 (걷는 입력이 날림을 지우지 않음)', () => {
    const { m, me, foe, put } = setup();
    const b = put(0, 10);
    foe.x = 0; foe.z = 11.5; foe.hp = 1000; foe.slot = 2;
    foe.input = { seq: 1, mx: 0, mz: -1, yaw: Math.PI, pitch: 0, fire: false, sprint: true };
    b.hp = 1;
    shootAt(m, me, 0, 10);
    expect(foe.kvz).toBeGreaterThan(5);
    let far = 0;
    for (let i = 0; i < 90; i++) { stepMatch(m, dt); far = Math.max(far, foe.z - 11.5); }
    expect(far).toBeGreaterThan(10); // 달리는 반대 입력이 있어도 (공중 조작 ×0.3)
  });

  it('벽을 뚫지 않는다', () => {
    const { m, me, foe, put } = setup();
    const b = put(0, 10);
    foe.x = 0; foe.z = 11.5; foe.hp = 1000;
    addObstacle(m.map, { type: 'building', shape: 'box', x: 0, z: 14, hw: 5, hd: 0.2, y0: 0, h: 30, style: 0 });
    b.hp = 1;
    shootAt(m, me, 0, 10);
    step(m, 120);
    expect(foe.z).toBeLessThan(14 - 0.2);
  });

  it('착지 보호 중이거나 반경 밖이면 안 날아간다', () => {
    const { m, me, foe, put } = setup();
    const b = put(0, 10);
    foe.x = 0; foe.z = 11.5;
    foe.protectUntil = m.time + 5;
    b.hp = 1;
    shootAt(m, me, 0, 10);
    expect(foe.kvz ?? 0).toBe(0);
    const s = setup();
    const b2 = s.put(0, 10);
    s.foe.x = 0; s.foe.z = 10 + s.m.data.match.barrels!.radius + 1;
    b2.hp = 1;
    shootAt(s.m, s.me, 0, 10);
    expect(s.foe.kvz ?? 0).toBe(0);
  });
});

describe('봇이 가스통을 노림 (S5)', () => {
  it('적이 통 옆이고 내가 멀면 통을, 아니면 null', () => {
    const { m, me, foe, put } = setup();
    put(0, 15);
    foe.x = 1; foe.z = 16;
    expect(barrelTarget(m, me, foe, 100)).toMatchObject({ x: 0, z: 15 });
    // 적이 통에서 멀다
    foe.x = 10;
    expect(barrelTarget(m, me, foe, 100)).toBeNull();
    // 내가 통에 너무 가깝다 (폭발에 휘말림)
    foe.x = 1; me.z = 12;
    expect(barrelTarget(m, me, foe, 100)).toBeNull();
    // 사거리 밖
    me.z = 0;
    expect(barrelTarget(m, me, foe, 10)).toBeNull();
  });

  it('벽 너머 통은 안 노리고, 터진 통도 안 노린다', () => {
    const { m, me, foe, put } = setup();
    const b = put(0, 15);
    foe.x = 1; foe.z = 16;
    addObstacle(m.map, { type: 'building', shape: 'box', x: 0, z: 10, hw: 3, hd: 0.2, y0: 0, h: 3, style: 0 });
    expect(barrelTarget(m, me, foe, 100)).toBeNull();
    const s = setup();
    const b2 = s.put(0, 15);
    s.foe.x = 1; s.foe.z = 16;
    b2.alive = false;
    expect(barrelTarget(s.m, s.me, s.foe, 100)).toBeNull();
    expect(b.alive).toBe(true);
  });

  it('봇은 통을 쏴서 터뜨린다', () => {
    const { m, me, foe, put } = setup();
    const b = put(0, 15);
    foe.x = 1.2; foe.z = 16; foe.hp = 1000;
    me.bot = true;
    me.brain = createBrain(m, me);
    m.data.bots.earlyCalm = undefined;
    me.weapons[0] = { id: 'rifle', mag: 30 };
    me.drawnId = 'rifle';
    me.slot = 0;
    for (let i = 0; i < 300 && b.alive; i++) {
      me.brain!.enemy = foe.id;
      me.brain!.holdFire = false;
      me.brain!.thinkLeft = 1;
      stepMatch(m, dt);
    }
    expect(b.alive).toBe(false);
  });
});

describe('봇 가스통 판단 보완 (RC-137)', () => {
  it('적이 위층(높이 차)이거나 통과 적 사이에 벽이 있으면 안 노린다', () => {
    const { m, me, foe, put } = setup();
    put(0, 15);
    foe.x = 1; foe.z = 16; foe.alt = 6;
    expect(barrelTarget(m, me, foe, 100)).toBeNull();
    foe.alt = 0;
    expect(barrelTarget(m, me, foe, 100)).not.toBeNull();
    addObstacle(m.map, { type: 'building', shape: 'box', x: 0.6, z: 15.6, hw: 0.05, hd: 2, y0: 0, h: 3, style: 0 });
    foe.x = 2; foe.z = 15;
    expect(barrelTarget(m, me, foe, 100)).toBeNull();
  });

  it('연쇄로 같이 터질 옆 통이 나에게 가까우면 안 노린다', () => {
    const { m, me, foe, put } = setup();
    put(0, 15);
    put(1.5, 13); // 2.5m 옆 — 연쇄 거리(약 2.57m) 안, 나에게서 보는 선은 안 가림
    foe.x = 1; foe.z = 16;
    expect(barrelTarget(m, me, foe, 100)).not.toBeNull();
    me.z = 6; // 옆 통까지 7.16m < safeM 7.5 (노릴 통까지는 9m)
    expect(barrelTarget(m, me, foe, 100)).toBeNull();
  });
});

it('무더기: 켜면 연쇄 거리 안 통 짝이 생긴다 (RC-137 배치 버그)', () => {
  const D = dataWith(true);
  const m = createMatch(1, [{ name: 'a', bot: true }], D);
  const bc = D.match.barrels!;
  const chainR = bc.radius * (1 - bc.hp / (bc.damage * bc.chainMul));
  let pairs = 0;
  for (const a of m.barrels) for (const b of m.barrels) if (a.id < b.id && Math.hypot(a.x - b.x, a.z - b.z) < chainR) pairs++;
  expect(pairs).toBeGreaterThan(10);
});
