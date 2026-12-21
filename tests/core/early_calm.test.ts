import { describe, expect, it } from 'vitest';
import { DATA, validateData, botName } from '../../src/core/data.ts';
import { calmK, enemyRange } from '../../src/core/bots.ts';
import { createMatch, stepMatch } from '../../src/core/match.ts';
import { scopeOf } from '../../src/core/settings_scope.ts';

describe('초반 봇 공격성 낮추기 (RC-126)', () => {
  const roster = [1, 2].map((i) => ({ name: botName(DATA, i), bot: true }));

  it('마지막 rampSec 동안 세기가 1 → 0 으로 서서히 (RC-127)', () => {
    const ec = DATA.bots.earlyCalm!;
    const m = createMatch(3, roster, DATA);
    m.time = 10;
    expect(calmK(m)).toBe(1);
    m.time = ec.untilSec - ec.rampSec! / 2;
    expect(calmK(m)).toBeCloseTo(0.5);
    const p = m.players[0]!;
    p.weapons = [{ id: 'pistol', mag: 10 }, null];
    expect(enemyRange(m, p)).toBeCloseTo(DATA.bots.viewRange * (1 + ec.viewRangeMul) / 2);
    m.time = ec.untilSec;
    expect(calmK(m)).toBe(0);
  });

  it('초반에도 나를 맞힌 사람은 멀리 있어도 노린다 (RC-127 반격)', () => {
    const D = structuredClone(DATA);
    const m = createMatch(4, [{ name: botName(D, 1), bot: true }, { name: '사람', bot: false }], D);
    const [bot, man] = m.players as [typeof m.players[0], typeof m.players[0]];
    for (const p of [bot, man]) { p.life = 'ground'; p.alt = 0; }
    m.phase = 'playing';
    m.items = [];
    m.map.obstacles.length = 0;
    for (const c of m.map.cells) c.length = 0;
    bot.x = 0; bot.z = 0; man.x = 0; man.z = 30; // 14m 밖 · 55m 안
    bot.weapons = [{ id: 'pistol', mag: 10 }, null];
    m.time = 60;
    for (let i = 0; i < 12; i++) stepMatch(m, 1 / D.match.tickRate);
    expect(bot.brain!.enemy).toBe(null);
    bot.hurtBy = man.id;
    bot.hurtAt = m.time;
    for (let i = 0; i < 12; i++) stepMatch(m, 1 / D.match.tickRate);
    expect(bot.brain!.enemy).toBe(man.id);
  });

  it('초반엔 시야 × 배율, 총이 없으면 맨손 거리, 시간이 지나면 원래 시야', () => {
    const ec = DATA.bots.earlyCalm!;
    expect(ec.untilSec).toBe(300);
    const m = createMatch(3, roster, DATA);
    const p = m.players[0]!;
    m.time = 100;
    p.weapons = [null, null];
    expect(enemyRange(m, p)).toBe(Math.min(DATA.bots.viewRange * ec.viewRangeMul, ec.unarmedRangeM!));
    p.weapons = [{ id: 'pistol', mag: 10 }, null];
    expect(enemyRange(m, p)).toBeCloseTo(DATA.bots.viewRange * ec.viewRangeMul);
    m.time = ec.untilSec + 1;
    expect(enemyRange(m, p)).toBe(DATA.bots.viewRange);
  });

  it('설정이 없으면 언제나 원래 시야', () => {
    const D = structuredClone(DATA);
    delete D.bots.earlyCalm;
    const m = createMatch(3, roster, D);
    m.time = 10;
    expect(enemyRange(m, m.players[0]!)).toBe(D.bots.viewRange);
  });

  it('데이터 검사 · 서버만 쓰는 값', () => {
    const bad = structuredClone(DATA);
    bad.bots.earlyCalm = { untilSec: 100, viewRangeMul: 2 };
    expect(validateData(bad).some((e) => e.includes('earlyCalm'))).toBe(true);
    // 끄기(untilSec 0)는 풀리는 시간이 남아 있어도 저장된다 — 세기 0
    const off = structuredClone(DATA);
    off.bots.earlyCalm = { ...off.bots.earlyCalm!, untilSec: 0 };
    expect(validateData(off)).toEqual([]);
    const mo = createMatch(3, roster, off);
    expect(calmK(mo)).toBe(0);
    bad.bots.earlyCalm = { untilSec: 100, viewRangeMul: 0.5, rampSec: -1 };
    expect(validateData(bad).some((e) => e.includes('earlyCalm'))).toBe(true);
    expect(scopeOf('bots', ['earlyCalm', 'untilSec'])).toBe('live');
  });
});
