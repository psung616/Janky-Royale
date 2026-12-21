import { describe, expect, it } from 'vitest';
import { BRAIN_ACTIONS, BRAIN_INPUTS, type BrainNet } from '../../src/core/bot_brain.ts';
import { observe, setBotNet } from '../../src/core/bots.ts';
import { DATA } from '../../src/core/data.ts';
import { createMatch, stepMatch, type Match, type Player } from '../../src/core/match.ts';

/** 봇 기억 (RC-108, playtest_fix_plan §1): 숨으면 다른 데로 가 버리고 나오면 달려오던 반복 고치기 */
const dt = 1 / DATA.match.tickRate;

function arena(): { m: Match; bot: Player; foe: Player } {
  // 초반 느슨함(RC-126)은 끈다 — 이 테스트는 기억만 본다
  const D = structuredClone(DATA);
  delete D.bots.earlyCalm;
  const m = createMatch(9, [{ name: 'b', bot: true }, { name: '사람', bot: false }], D);
  const [bot, foe] = m.players as [Player, Player];
  for (const p of [bot, foe]) {
    p.life = 'ground';
    p.alt = 0;
    p.hp = 100;
  }
  bot.x = 0;
  bot.z = 0;
  foe.x = 20;
  foe.z = 0;
  m.phase = 'playing';
  m.items = [];
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  m.zone.r = m.zone.toR = 2000;
  m.zone.x = m.zone.z = m.zone.toX = m.zone.toZ = 0;
  return { m, bot, foe };
}

function fixedNet(action: (typeof BRAIN_ACTIONS)[number]): BrainNet {
  const b = BRAIN_ACTIONS.map((a) => (a === action ? 10 : 0));
  return { version: 1, inputs: [...BRAIN_INPUTS], actions: [...BRAIN_ACTIONS], layers: [{ inSize: BRAIN_INPUTS.length, outSize: BRAIN_ACTIONS.length, w: new Array(BRAIN_INPUTS.length * BRAIN_ACTIONS.length).fill(0), b }] };
}

function think(m: Match, p: Player): void {
  p.brain!.thinkLeft = 0;
  stepMatch(m, dt);
}

describe('봇 기억 (RC-108)', () => {
  it('보던 적이 사라지면 마지막 본 자리로 가고, chaseMemorySec 가 지나면 잊는다', () => {
    const { m, bot, foe } = arena();
    setBotNet(m, bot, fixedNet('roam'));
    bot.hp = 1000; // 맞아도 안 죽게
    bot.weapons[0] = { id: 'rifle', mag: 30 }; // 쏠 총이 있어야 쫓아감
    think(m, bot);
    expect(bot.brain!.mem).toMatchObject({ id: foe.id, x: 20, z: 0 });
    // 시야 밖으로 (숨은 것과 같음)
    foe.x = 300;
    foe.z = 300;
    think(m, bot);
    expect(bot.brain!.enemy).toBeNull();
    expect([bot.brain!.tx, bot.brain!.tz]).toEqual([20, 0]);
    // 기억 입력: 거리·지난 시간이 0~1
    const obs = observe(m, bot, bot.brain!, null);
    const memDist = obs[BRAIN_INPUTS.indexOf('memDist')]!;
    const memAge = obs[BRAIN_INPUTS.indexOf('memAge')]!;
    expect(memDist).toBeGreaterThan(0);
    expect(memDist).toBeLessThan(1);
    expect(memAge).toBeLessThan(0.5);
    // 시간이 지나면 잊는다
    bot.brain!.mem!.t = m.time - DATA.bots.chaseMemorySec! - 1;
    think(m, bot);
    expect(bot.brain!.mem).toBeNull();
    expect(observe(m, bot, bot.brain!, null)[BRAIN_INPUTS.indexOf('memAge')]).toBe(1);
  });

  it('총이 없으면 쫓아가지 않는다 (맨손으로 가서 마주치면 도망치는 반대 반복 방지)', () => {
    const { m, bot, foe } = arena();
    setBotNet(m, bot, fixedNet('roam'));
    bot.hp = 1000;
    think(m, bot);
    foe.x = 300;
    think(m, bot);
    expect(bot.brain!.mem).not.toBeNull();
    expect([bot.brain!.tx, bot.brain!.tz]).not.toEqual([20, 0]);
  });

  it('도망·회복을 고른 봇은 기억보다 그 행동이 먼저', () => {
    const { m, bot, foe } = arena();
    setBotNet(m, bot, fixedNet('flee'));
    bot.hp = 1000;
    bot.weapons[0] = { id: 'rifle', mag: 30 };
    think(m, bot);
    foe.x = 300;
    think(m, bot);
    expect(bot.brain!.mem).not.toBeNull();
    expect([bot.brain!.tx, bot.brain!.tz]).not.toEqual([20, 0]);
  });
});
