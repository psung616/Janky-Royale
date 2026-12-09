import { describe, expect, it } from 'vitest';
import { DATA, validateData, type GameData } from '../../src/core/data.ts';
import { traitsFor } from '../../src/core/gear.ts';
import { groundHeight, isBlocked } from '../../src/core/map.ts';
import { createMatch, drainEvents, stepMatch, type Match, type Player } from '../../src/core/match.ts';

/** 병맛 장비 G 단계 (RC-072): UFO 보급상자 */
const dt = 1 / DATA.match.tickRate;

function data(supply: boolean, gear = true): GameData {
  const d = structuredClone(DATA) as GameData;
  d.match.features = { ...d.match.features, gear, supplyDrop: supply };
  return d;
}

function game(seed: number, supply = true, gear = true): { m: Match; a: Player; b: Player } {
  const m = createMatch(seed, [{ name: '가', bot: false }, { name: '나', bot: false }], data(supply, gear));
  const [a, b] = m.players as [Player, Player];
  for (const p of [a, b]) {
    p.life = 'ground';
    p.alt = 0;
    p.hp = 100;
    p.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false };
  }
  m.phase = 'playing';
  return { m, a, b };
}

/** 자기장을 빨리 감아 phaseIdx 단계의 기다림이 막 시작된 틱까지 (자기장 피해는 체력을 채워 무시) */
function advanceTo(m: Match, phaseIdx: number): void {
  for (let i = 0; i < 200 && !(m.zone.phase === phaseIdx && m.zone.stage === 'wait'); i++) {
    m.zone.timer = 1e-6;
    stepMatch(m, dt);
    for (const p of m.players) p.hp = 100;
  }
  expect(m.zone.phase).toBe(phaseIdx);
}

function stepUntil(m: Match, t: number): void {
  while (m.time < t) {
    stepMatch(m, dt);
    for (const p of m.players) p.hp = 100;
  }
}

describe('UFO 보급상자 (RC-072)', () => {
  it('스위치가 꺼지면 UFO 가 없다', () => {
    const { m } = game(11, false);
    advanceTo(m, 3);
    expect(m.ufos).toEqual([]);
    expect(drainEvents(m).some((e) => e.e === 'ufo')).toBe(false);
  });

  it('정한 단계(2·4) 기다림이 시작될 때 다음 안전 구역 안 빈 땅으로 온다', () => {
    const sd = DATA.match.supplyDrop!;
    const { m } = game(11);
    advanceTo(m, 1); // 2단계
    expect(m.ufos.length).toBe(1);
    const u = m.ufos[0]!;
    expect(drainEvents(m).filter((e) => e.e === 'ufo').length).toBe(1);
    expect(Math.hypot(u.x - m.zone.toX, u.z - m.zone.toZ)).toBeLessThanOrEqual(m.zone.toR * sd.landInsideK + 1e-6);
    expect(isBlocked(m.map, u.x, u.z, sd.clearM, 0)).toBe(false);
    expect(groundHeight(m.map, u.x, u.z, sd.clearM, 1000, 0)).toBeLessThanOrEqual(0.3);
    expect(u.t1 - u.t0).toBeCloseTo(sd.approachSec);
    expect(u.t2 - u.t1).toBeCloseTo(sd.heightM / sd.descendSpeed);
    // 하강은 그 단계 기다림 안에 끝난다
    expect(u.t2 - u.t0).toBeLessThan(DATA.match.zone.phases[1]!.waitSec);
    advanceTo(m, 2); // 3단계 — 안 옴
    expect(m.ufos.length).toBe(1);
    advanceTo(m, 3); // 4단계
    expect(m.ufos.length).toBe(2);
  });

  it('같은 시드면 같은 자리·시각', () => {
    const run = () => {
      const { m } = game(23);
      advanceTo(m, 1);
      return m.ufos.map((u) => ({ ...u }));
    };
    expect(run()).toEqual(run());
  });

  it('내린 상자: 희귀·외계 총 1 + 탄약 묶음 + 입을 것 + 회복, 모두 보급 표시', () => {
    const sd = DATA.match.supplyDrop!;
    const { m } = game(11);
    advanceTo(m, 1);
    const u = m.ufos[0]!;
    const before = new Set(m.items.map((i) => i.id));
    stepUntil(m, u.t2 + dt);
    expect(u.landed).toBe(true);
    const got = m.items.filter((i) => !before.has(i.id));
    expect(got.every((i) => i.supply === true)).toBe(true);
    const guns = got.filter((i) => i.kind === 'weapon');
    expect(guns.length).toBe(1);
    const gt = m.traits.get(guns[0]!.id);
    expect(gt && ['rare', 'alien']).toContain(DATA.gear.traits[gt!]!.rarity);
    // 정체는 바닥 아이템에 안 실린다 (주운 사람에게만)
    expect(guns[0]!.trait).toBeUndefined();
    const ammo = got.filter((i) => i.kind === 'ammo');
    expect(ammo.length).toBe(sd.ammoPacks);
    expect(ammo.every((i) => i.ref === DATA.items.weapons[guns[0]!.ref]!.ammo)).toBe(true);
    const wear = got.filter((i) => i.kind === 'armor' || i.kind === 'helmet' || i.kind === 'shoes');
    expect(wear.length).toBeGreaterThanOrEqual(sd.wearCount[0]);
    expect(wear.length).toBeLessThanOrEqual(sd.wearCount[1]);
    expect(got.filter((i) => i.kind === 'heal' && i.ref === sd.heal).length).toBe(1);
    for (const i of got) expect(Math.hypot(i.x - u.x, i.z - u.z)).toBeLessThanOrEqual(sd.scatterM + 1e-6);
  });

  it('외계 확률 1 이면 외계인이 개조한 총', () => {
    const { m } = game(11);
    m.data.match.supplyDrop!.alienChance = 1;
    advanceTo(m, 1);
    stepUntil(m, m.ufos[0]!.t2 + dt);
    const gun = m.items.find((i) => i.supply && i.kind === 'weapon')!;
    expect(m.traits.get(gun.id)).toBe('gun.alien');
  });

  it('장비 스위치가 꺼져 있으면 특성 없이 총·탄약·조끼·회복만', () => {
    const { m } = game(11, true, false);
    advanceTo(m, 1);
    stepUntil(m, m.ufos[0]!.t2 + dt);
    const got = m.items.filter((i) => i.supply);
    expect(got.some((i) => m.traits.has(i.id))).toBe(false);
    expect(got.some((i) => i.kind === 'helmet' || i.kind === 'shoes')).toBe(false);
  });

  it('상자 밑에 있던 사람은 옆으로 밀린다 (피해 없음)', () => {
    const sd = DATA.match.supplyDrop!;
    const { m, a } = game(11);
    advanceTo(m, 1);
    const u = m.ufos[0]!;
    stepUntil(m, u.t2 - dt * 2);
    a.x = u.x + 0.2;
    a.z = u.z;
    a.hp = 100;
    stepMatch(m, dt);
    stepMatch(m, dt);
    stepMatch(m, dt);
    expect(u.landed).toBe(true);
    expect(Math.hypot(a.x - u.x, a.z - u.z)).toBeGreaterThanOrEqual(sd.clearM * 0.6);
  });

  it('외계 특성은 보통 바닥 아이템에 안 나온다 (가중치 0)', () => {
    for (const ref of Object.keys(DATA.items.weapons)) expect(traitsFor(DATA.gear, 'gun', ref).some(([id]) => id === 'gun.alien')).toBe(false);
    const { m } = game(5);
    expect([...m.traits.values()]).not.toContain('gun.alien');
  });

  it('봇은 가까운 보급상자로 간다', () => {
    const m = createMatch(11, [{ name: '사람', bot: false }, { name: 'b', bot: true }], data(true));
    const [h, bot] = m.players as [Player, Player];
    for (const p of [h, bot]) {
      p.life = 'ground';
      p.alt = 0;
      p.hp = 100;
    }
    m.phase = 'playing';
    advanceTo(m, 1);
    const u = m.ufos[0]!;
    h.x = u.x + 300;
    h.z = u.z + 300;
    bot.x = u.x + 30;
    bot.z = u.z;
    let saw = false;
    for (let i = 0; i < 30 && !saw; i++) {
      stepMatch(m, dt);
      for (const p of m.players) p.hp = 100;
      if (Math.hypot(bot.brain!.tx - u.x, bot.brain!.tz - u.z) < 1) saw = true;
    }
    expect(saw).toBe(true);
  });

  it('데이터 검사: 1단계·없는 회복·하강이 너무 느림', () => {
    const d = structuredClone(DATA) as GameData;
    d.match.supplyDrop!.phases = [1];
    d.match.supplyDrop!.heal = 'nope';
    d.match.supplyDrop!.descendSpeed = 0.1;
    d.match.supplyDrop!.phases = [1, 2];
    const errs = validateData(d).join('\n');
    expect(errs).toMatch(/supplyDrop\.phases/);
    expect(errs).toMatch(/supplyDrop\.heal/);
    expect(errs).toMatch(/내려오지 못함/);
    expect(validateData(DATA)).toEqual([]);
  });
});
