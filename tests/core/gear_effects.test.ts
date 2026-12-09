import { describe, expect, it } from 'vitest';
import { DATA, FISTS, type GameData } from '../../src/core/data.ts';
import { effectsOf, magSizeOf, NO_EFFECTS } from '../../src/core/gear.ts';
import { createMatch, drainEvents, stepMatch, type GameEvent, type Match, type Player } from '../../src/core/match.ts';

const dt = 1 / DATA.match.tickRate;
const cfg = DATA.match.player;
/** 장비 켬 + 탄 퍼짐 0 (명중이 난수에 흔들리지 않게) */
function gearData(): GameData {
  const d = structuredClone(DATA) as GameData;
  d.match.features = { ...d.match.features, gear: true };
  for (const w of Object.values(d.items.weapons)) w.spread = 0;
  return d;
}

function arena(): { m: Match; me: Player; foe: Player } {
  const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], gearData());
  const [me, foe] = m.players as [Player, Player];
  for (const p of [me, foe]) {
    p.life = 'ground';
    p.alt = 0;
    p.x = 0;
    p.hp = 100;
  }
  me.z = 0;
  foe.z = 10;
  foe.x = 0.1;
  foe.yaw = Math.PI;
  m.phase = 'playing';
  m.items = [];
  m.traits.clear();
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  m.zone.x = 0;
  m.zone.z = 0;
  m.zone.r = 200;
  me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: Math.atan2(1.2 - cfg.eyeHeight, 10), fire: false, sprint: false };
  foe.input = { seq: 1, mx: 0, mz: 0, yaw: Math.PI, pitch: 0, fire: false, sprint: false };
  return { m, me, foe };
}

/** 총 쥐여 주기 (줍기와 같은 특성 준비를 거치게 바닥에 놓고 줍는다) */
function give(m: Match, p: Player, id: string, trait: string, mag?: number): void {
  const item = { id: 5000 + m.nextItemId++, kind: 'weapon' as const, ref: id, amount: mag ?? magSizeOf(m.data.gear, m.data.items.weapons[id]!.mag, trait), x: p.x, z: p.z, y: p.alt };
  m.items.push(item);
  m.traits.set(item.id, trait);
  p.actions.push('pickup');
  for (let i = 0; i < 20; i++) stepMatch(m, dt);
  p.drawnId = id;
  p.cooldown = 0;
  drainEvents(m);
}

/** 방아쇠를 n 번 당긴다 (한 발씩 쏘는 총도 되게 눌렀다 뗐다) */
function pull(m: Match, p: Player, ticks: number): GameEvent[] {
  const ev: GameEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    p.input.fire = i % 2 === 0;
    stepMatch(m, dt);
    ev.push(...drainEvents(m));
  }
  p.input.fire = false;
  return ev;
}

describe('효과 부품 읽기 (RC-064)', () => {
  it('없는 특성은 효과 없음, 범위·숫자·참거짓을 읽는다', () => {
    expect(effectsOf(DATA.gear, undefined)).toBe(NO_EFFECTS);
    expect(effectsOf(DATA.gear, 'gun.normal')).toMatchObject({ damageMul: 1, jamEvery: null, cannotFire: false });
    expect(effectsOf(DATA.gear, 'gun.defense_scandal')).toMatchObject({ jamEvery: [2, 5], jamFixSec: 1.5, damageMul: 1.15 });
    expect(effectsOf(DATA.gear, 'gun.kingbat')).toMatchObject({ fixedDamage: 1, infiniteAmmo: true, soundOverride: 'boing' });
    expect(magSizeOf(DATA.gear, 30, 'gun.budget')).toBe(45);
    expect(magSizeOf(DATA.gear, 30, undefined)).toBe(30);
  });
});

describe('총 접두사 (RC-064)', () => {
  it('정상 총은 예전과 같은 피해', () => {
    const { m, me, foe } = arena();
    give(m, me, 'rifle', 'gun.normal');
    pull(m, me, 2);
    expect(foe.hp).toBeCloseTo(100 - DATA.items.weapons.rifle!.headDamage * 0.5, 5);
  });

  it('킹받는: 피해 1 · 탄약 줄지 않음 · 뿅', () => {
    const { m, me, foe } = arena();
    give(m, me, 'rifle', 'gun.kingbat');
    const before = me.weapons[0]!.mag;
    const ev = pull(m, me, 2);
    expect(foe.hp).toBe(99);
    expect(me.weapons[0]!.mag).toBe(before);
    expect(ev.find((e) => e.e === 'shot')).toMatchObject({ fx: 'boing' });
  });

  it('방산비리: 몇 발마다 탄 걸림(철컥) → 1.5초 못 쏨, 맞으면 +15%', () => {
    const { m, me, foe } = arena();
    foe.hp = 10_000;
    give(m, me, 'rifle', 'gun.defense_scandal');
    const ev = pull(m, me, 60);
    const jam = ev.findIndex((e) => e.e === 'gearFx' && e.fx === 'jam');
    expect(jam).toBeGreaterThanOrEqual(0);
    const shots = ev.filter((e) => e.e === 'shot').length;
    expect(shots).toBeGreaterThan(0);
    expect(10_000 - foe.hp).toBeCloseTo(shots * DATA.items.weapons.rifle!.headDamage * 0.5 * 1.15, 3);
  });

  it('전시용은 안 나가고, 통관 대기 중은 3초 뒤부터 나간다', () => {
    const a = arena();
    give(a.m, a.me, 'pistol', 'gun.display');
    const ev = pull(a.m, a.me, 10);
    expect(ev.some((e) => e.e === 'shot')).toBe(false);
    expect(ev.some((e) => e.e === 'gearFx' && e.fx === 'dry')).toBe(true);
    const b = arena();
    give(b.m, b.me, 'pistol', 'gun.customs');
    expect(pull(b.m, b.me, 20).some((e) => e.e === 'shot')).toBe(false);
    for (let i = 0; i < 90; i++) stepMatch(b.m, dt);
    drainEvents(b.m);
    expect(pull(b.m, b.me, 4).some((e) => e.e === 'shot')).toBe(true);
  });

  it('알잘딱깔센: 몸통을 맞혀도 머리 판정 (피해 −40%)', () => {
    const { m, me, foe } = arena();
    give(m, me, 'rifle', 'gun.alzal');
    const ev = pull(m, me, 2);
    expect(ev.find((e) => e.e === 'shot')).toMatchObject({ head: true, part: 0 });
    expect(foe.hp).toBeCloseTo(100 - DATA.items.weapons.rifle!.headDamage * 0.6, 5);
  });

  it('거꾸로 조립된: 총알이 뒤로 — 뒤에 있는 적이 맞는다', () => {
    const { m, me, foe } = arena();
    foe.z = -10;
    me.input.pitch = Math.atan2(1.2 - cfg.eyeHeight, 10) * -1; // 뒤로 나갈 땐 위아래도 뒤집힘
    give(m, me, 'rifle', 'gun.backwards');
    pull(m, me, 2);
    expect(foe.hp).toBeLessThan(100);
  });

  it('가성비: 탄창 1.5배 — 바닥에도, 장전해도', () => {
    const { m, me } = arena();
    give(m, me, 'smg', 'gun.budget', 1);
    me.ammo.light = 999;
    me.actions.push('reload');
    for (let i = 0; i < 120; i++) stepMatch(m, dt);
    expect(me.weapons[0]!.mag).toBe(Math.round(DATA.items.weapons.smg!.mag * 1.5));
  });

  it('반품 들어온: 정해진 탄창을 다 쓰면 다음 장전 때 고장', () => {
    const { m, me } = arena();
    give(m, me, 'pistol', 'gun.returned', 0);
    me.weapons[0]!.breakAt = 1;
    me.ammo.light = 99;
    me.actions.push('reload');
    stepMatch(m, dt);
    expect(me.weapons[0]).toBeNull();
    expect(drainEvents(m).some((e) => e.e === 'gearFx' && e.fx === 'break')).toBe(true);
  });

  it('1초당 −1발: 들고만 있어도 탄창이 샌다', () => {
    const { m, me } = arena();
    give(m, me, 'rifle', 'gun.leaky');
    const before = me.weapons[0]!.mag;
    for (let i = 0; i < 90; i++) stepMatch(m, dt);
    expect(me.weapons[0]!.mag).toBe(before - 3);
  });

  it('킬하면 장전끝: 처치하면 탄창 가득 · 처치 사건에 무기 이름(특성)', () => {
    const { m, me, foe } = arena();
    foe.hp = 1;
    give(m, me, 'rifle', 'gun.kill_reload', 5);
    const ev = pull(m, me, 2);
    expect(ev.find((e) => e.e === 'kill')).toMatchObject({ weapon: 'rifle', trait: 'gun.kill_reload' });
    expect(me.weapons[0]!.mag).toBe(DATA.items.weapons.rifle!.mag);
  });

  it('물렁: 맞은 상대가 1m 밀려남', () => {
    const { m, me, foe } = arena();
    give(m, me, 'pistol', 'gun.squishy');
    pull(m, me, 2);
    expect(foe.z).toBeCloseTo(11, 1);
  });

  it('형님: 들고 있으면 이동 −5%', () => {
    const { m, me } = arena();
    give(m, me, 'rifle', 'gun.big_bro');
    me.input.mz = 1;
    const z0 = me.z;
    for (let i = 0; i < 30; i++) stepMatch(m, dt);
    expect(me.z - z0).toBeCloseTo(cfg.walkSpeed * 0.95, 1);
  });

  it('자기장 안내견: 주우면 3초 뒤 자기장 안 다른 곳으로', () => {
    const { m, me } = arena();
    give(m, me, 'pistol', 'gun.zone_guide');
    const [x0, z0] = [me.x, me.z];
    for (let i = 0; i < 100; i++) stepMatch(m, dt);
    expect(Math.hypot(me.x - x0, me.z - z0)).toBeGreaterThan(1);
    expect(Math.hypot(me.x - m.zone.x, me.z - m.zone.z)).toBeLessThan(m.zone.r);
    expect(me.teleportAt).toBe(0);
  });
});

describe('근접·주먹 접두사 (RC-064)', () => {
  function melee(trait: string | null, id: string): { m: Match; me: Player; foe: Player } {
    const a = arena();
    a.foe.z = 1;
    a.foe.x = 0;
    if (id === FISTS) a.me.fistTrait = trait;
    else {
      a.me.melee = id;
      a.me.meleeTrait = trait;
    }
    a.me.slot = 2;
    return a;
  }

  it('킹받는 근접: 피해 1', () => {
    const { m, me, foe } = melee('melee.kingbat', 'bat');
    me.actions.push('attack');
    stepMatch(m, dt);
    expect(foe.hp).toBe(99);
  });

  it('핵주먹: 피해 2배', () => {
    const { m, me, foe } = melee('fist.nuke', FISTS);
    me.actions.push('attack');
    stepMatch(m, dt);
    expect(100 - foe.hp).toBeCloseTo(DATA.items.melee[FISTS]!.damage * 2 * (1 - 0), 5);
  });

  it('반품 들어온 근접: 10번 맞히면 부러져 주먹으로', () => {
    const { m, me, foe } = melee('melee.returned', 'pipe');
    foe.hp = 10_000;
    for (let i = 0; i < 400 && me.melee; i++) {
      me.actions.push('attack');
      stepMatch(m, dt);
    }
    expect(me.melee).toBeNull();
    expect(me.meleeHits).toBe(0);
  });
});

describe('검증에서 고친 것 (RC-064)', () => {
  it('물렁 산탄총: 알갱이가 여러 개 맞아도 한 번만 밀림', () => {
    const { m, me, foe } = arena();
    foe.z = 4;
    me.input.pitch = Math.atan2(1.2 - cfg.eyeHeight, 4);
    give(m, me, 'shotgun', 'gun.squishy');
    pull(m, me, 2);
    expect(foe.z).toBeCloseTo(5, 1);
  });

  it('같은 종류 총이 두 자루면 처치 사건·장전끝은 지금 든 총 기준', () => {
    const { m, me, foe } = arena();
    foe.hp = 1;
    me.weapons = [{ id: 'pistol', mag: 3, trait: 'gun.kill_reload' }, { id: 'pistol', mag: 3, trait: 'gun.normal' }];
    me.slot = 1;
    me.drawnId = 'pistol';
    const ev = pull(m, me, 2);
    expect(ev.find((e) => e.e === 'kill')).toMatchObject({ trait: 'gun.normal' });
    expect(me.weapons[0]!.mag).toBe(3);
  });

  it('반품: 남은 탄이 있어도 정해진 번째 장전에서 고장 · 버렸다 주워도 상태가 이어짐', () => {
    const { m, me } = arena();
    give(m, me, 'pistol', 'gun.returned', 5);
    me.weapons[0]!.breakAt = 2;
    me.weapons[0]!.magsUsed = 1;
    // 버렸다 다시 줍기
    const w = me.weapons[0]!;
    me.weapons[0] = null;
    const item = { id: 7777, kind: 'weapon' as const, ref: 'pistol', amount: w.mag, x: me.x, z: me.z, y: 0 };
    m.items.push(item);
    m.traits.set(item.id, w.trait!);
    m.gunStates.set(item.id, { ...w });
    me.actions.push('pickup');
    for (let i = 0; i < 20; i++) stepMatch(m, dt);
    expect(me.weapons[0]).toMatchObject({ breakAt: 2, magsUsed: 1 });
    me.ammo.light = 99;
    me.actions.push('reload');
    stepMatch(m, dt);
    expect(me.weapons[0]).toBeNull();
  });

  it('바닥 규칙이 정상으로 바꾼 총은 탄창도 정상 크기', () => {
    for (const seed of [1, 2]) {
      const m = createMatch(seed, Array.from({ length: 50 }, (_, i) => ({ name: `b${i}`, bot: true })), gearData());
      for (const it of m.items.filter((x) => x.kind === 'weapon')) {
        expect(it.amount).toBe(magSizeOf(m.data.gear, m.data.items.weapons[it.ref]!.mag, m.traits.get(it.id)));
      }
    }
  });

  it('자기장 안내견을 3초 안에 버리면 순간이동 안 함', () => {
    const { m, me } = arena();
    give(m, me, 'pistol', 'gun.zone_guide');
    me.weapons[0] = null;
    const [x0, z0] = [me.x, me.z];
    for (let i = 0; i < 100; i++) stepMatch(m, dt);
    expect([me.x, me.z]).toEqual([x0, z0]);
  });
});
