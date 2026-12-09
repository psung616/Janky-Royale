import { describe, expect, it } from 'vitest';
import { BRAIN_ACTIONS, BRAIN_INPUTS, type BrainNet } from '../../src/core/bot_brain.ts';
import { observe, setBotNet, thinkBot } from '../../src/core/bots.ts';
import { DATA, type GameData } from '../../src/core/data.ts';
import { createMatch, stepMatch, type Match, type Player } from '../../src/core/match.ts';
import { POSE_PRONE, POSE_STAND } from '../../src/core/posture.ts';

/** 병맛 장비 H 단계 (RC-073): 봇의 장비 판단 · 자세 행동 · 근접 연타 */
const dt = 1 / DATA.match.tickRate;

function gearData(on = true): GameData {
  const d = structuredClone(DATA) as GameData;
  d.match.features = { ...d.match.features, gear: on, postures: true };
  return d;
}

/** 봇 하나 + 멀리 있는 사람 하나 (빈 땅) */
function arena(on = true): { m: Match; bot: Player; far: Player } {
  const m = createMatch(9, [{ name: 'b', bot: true }, { name: '사람', bot: false }], gearData(on));
  const [bot, far] = m.players as [Player, Player];
  for (const p of [bot, far]) {
    p.life = 'ground';
    p.alt = 0;
    p.hp = 100;
  }
  bot.x = 0;
  bot.z = 0;
  far.x = 300;
  far.z = 300;
  m.phase = 'playing';
  m.items = [];
  m.traits.clear();
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  m.zone.r = m.zone.toR = 2000;
  m.zone.x = m.zone.z = m.zone.toX = m.zone.toZ = 0;
  return { m, bot, far };
}

/** 정해진 행동만 고르는 두뇌 (층 하나, 편향만) */
function fixedNet(action: (typeof BRAIN_ACTIONS)[number]): BrainNet {
  const b = BRAIN_ACTIONS.map((a) => (a === action ? 10 : 0));
  return { version: 1, inputs: [...BRAIN_INPUTS], actions: [...BRAIN_ACTIONS], layers: [{ inSize: BRAIN_INPUTS.length, outSize: BRAIN_ACTIONS.length, w: new Array(BRAIN_INPUTS.length * BRAIN_ACTIONS.length).fill(0), b }] };
}

function think(m: Match, p: Player, n = 1): void {
  for (let i = 0; i < n; i++) {
    p.brain!.thinkLeft = 0;
    stepMatch(m, dt);
  }
}

describe('봇 장비 판단 (RC-073 §9.1)', () => {
  it('꽝 총(전시용)은 바로 버리고, 버린 걸 다시 줍지 않는다', () => {
    const { m, bot } = arena();
    setBotNet(m, bot, fixedNet('loot'));
    bot.weapons[0] = { id: 'rifle', mag: 30, trait: 'gun.display' };
    bot.slot = 0;
    think(m, bot);
    expect(bot.weapons[0]).toBeNull();
    const dropped = m.items.find((i) => i.kind === 'weapon')!;
    expect(dropped).toBeDefined();
    expect(bot.brain!.rejected.has(dropped.id)).toBe(true);
    for (let i = 0; i < 60; i++) think(m, bot);
    expect(bot.weapons.every((w) => w === null)).toBe(true);
  });

  it('나쁜 총(−1)은 다른 총이 괜찮고 적이 없을 때만 버린다', () => {
    const { m, bot } = arena();
    setBotNet(m, bot, fixedNet('roam'));
    bot.weapons[0] = { id: 'rifle', mag: 30, trait: 'gun.squishy' }; // −2
    bot.weapons[1] = { id: 'pistol', mag: 12, trait: 'gun.wont_hit' }; // −1
    think(m, bot);
    expect(bot.weapons[0]).toBeNull(); // −2 먼저
    think(m, bot);
    expect(bot.weapons[1]?.trait).toBe('gun.wont_hit'); // 다른 총이 없으면 −1 은 들고 있음
  });

  it('꽝 조끼·빈 약통·공포탄은 버린다', () => {
    const { m, bot } = arena();
    setBotNet(m, bot, fixedNet('roam'));
    bot.armor = Object.keys(DATA.items.armor)[0]!;
    bot.armorTrait = 'vest.mesh';
    bot.heals['heal.empty'] = 2;
    bot.ammo.light = 30;
    bot.ammoQ.light = ['ammo.blank'];
    think(m, bot, 3);
    expect(bot.armor).toBeNull();
    expect(bot.heals['heal.empty']).toBe(0);
    expect(bot.ammoQ.light.length).toBe(0);
  });

  it('입은 헬멧이 나쁘면(−1) 바닥 헬멧으로 바꿔 입는다', () => {
    const { m, bot } = arena();
    setBotNet(m, bot, fixedNet('loot'));
    bot.helmet = Object.keys(DATA.gear.helmets)[0]!;
    bot.helmetTrait = 'helmet.headset';
    const before = m.nextItemId;
    // 발밑에 헬멧 하나 (정체 모름 — 서버만 앎)
    m.items.push({ id: m.nextItemId++, kind: 'helmet', ref: bot.helmet, amount: 1, x: 0.3, z: 0, y: 0 });
    m.traits.set(before, 'helmet.golden');
    for (let i = 0; i < 40 && bot.helmetTrait === 'helmet.headset'; i++) think(m, bot);
    expect(bot.helmetTrait).toBe('helmet.golden');
  });

  it('나쁜 헬멧 두 개를 번갈아 바꿔 입지 않는다 (바꾸며 내려놓은 것은 다시 안 주움)', () => {
    const { m, bot } = arena();
    setBotNet(m, bot, fixedNet('loot'));
    bot.helmet = Object.keys(DATA.gear.helmets)[0]!;
    bot.helmetTrait = 'helmet.headset';
    const id = m.nextItemId++;
    m.items.push({ id, kind: 'helmet', ref: bot.helmet, amount: 1, x: 0.3, z: 0, y: 0 });
    m.traits.set(id, 'helmet.party_hat'); // −2 → 입으면 버림
    let swaps = 0;
    let last = bot.helmetTrait;
    for (let i = 0; i < 120; i++) {
      think(m, bot);
      if (bot.helmetTrait !== last) swaps++;
      last = bot.helmetTrait;
    }
    expect(swaps).toBeLessThanOrEqual(3);
  });

  it('1초당 -1발 총은 적이 없으면 집어넣는다', () => {
    const { m, bot } = arena();
    setBotNet(m, bot, fixedNet('roam'));
    bot.weapons[0] = { id: 'rifle', mag: 30, trait: 'gun.leaky' };
    bot.slot = 0;
    think(m, bot, 3);
    expect(bot.slot).toBe(2);
  });

  it('장비 스위치가 꺼지면 아무것도 버리지 않는다', () => {
    const { m, bot } = arena(false);
    setBotNet(m, bot, fixedNet('roam'));
    bot.weapons[0] = { id: 'rifle', mag: 30 };
    think(m, bot, 5);
    expect(bot.weapons[0]?.id).toBe('rifle');
  });
});

describe('두뇌 입력·자세 행동 (RC-073 §9.5·§12)', () => {
  it('입력 수 = BRAIN_INPUTS, 장비 입력은 내 칸의 특성만 본다', () => {
    const { m, bot, far } = arena();
    bot.weapons[0] = { id: 'rifle', mag: 30, trait: 'gun.alien' };
    bot.slot = 0;
    const o = observe(m, bot, bot.brain!, null);
    expect(o.length).toBe(BRAIN_INPUTS.length);
    const at = (k: string) => o[BRAIN_INPUTS.indexOf(k as (typeof BRAIN_INPUTS)[number])]!;
    expect(at('myDamage')).toBeCloseTo(1.25 / 2);
    expect(at('gunRisk')).toBe(0);
    bot.weapons[0] = { id: 'rifle', mag: 30, trait: 'gun.display' };
    expect(observe(m, bot, bot.brain!, null)[BRAIN_INPUTS.indexOf('gunRisk')]).toBe(1);
    far.pose = POSE_PRONE;
    expect(observe(m, bot, bot.brain!, far)[BRAIN_INPUTS.indexOf('enemyPose')]).toBe(1);
    for (const v of o) expect(Number.isFinite(v)).toBe(true);
  });

  it('prone 행동이면 엎드리고, 다른 행동이면 일어선다', () => {
    const { m, bot } = arena();
    setBotNet(m, bot, fixedNet('prone'));
    think(m, bot, 30);
    expect(bot.pose).toBe(POSE_PRONE);
    setBotNet(m, bot, fixedNet('roam'));
    think(m, bot, 30);
    expect(bot.pose).toBe(POSE_STAND);
  });

  it('주먹은 누르고 있기 대신 클릭 연타(meleeTapSec)', () => {
    const { m, bot, far } = arena();
    setBotNet(m, bot, fixedNet('charge'));
    far.x = 1;
    far.z = 0;
    bot.slot = 2;
    bot.brain!.enemy = far.id;
    bot.brain!.seenFor = 10;
    let taps = 0;
    for (let i = 0; i < 30; i++) {
      thinkBot(m, bot, dt);
      taps += bot.actions.filter((a) => a === 'attack').length;
      expect(bot.input.fire).toBe(false);
      bot.actions.length = 0;
      m.time += dt;
    }
    // 1초에 1/(0.25 × 반응 배율) 번 안팎
    expect(taps).toBeGreaterThanOrEqual(2);
    expect(taps).toBeLessThanOrEqual(8);
  });
});
