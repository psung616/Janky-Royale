import { describe, expect, it } from 'vitest';
import { DATA, validateData, botName } from '../../src/core/data.ts';
import { enemyRange } from '../../src/core/bots.ts';
import { createMatch } from '../../src/core/match.ts';
import { scopeOf } from '../../src/core/settings_scope.ts';

describe('초반 봇 공격성 낮추기 (RC-126)', () => {
  const roster = [1, 2].map((i) => ({ name: botName(DATA, i), bot: true }));

  it('초반엔 시야 × 배율, 총이 없으면 맨손 거리, 시간이 지나면 원래 시야', () => {
    const ec = DATA.bots.earlyCalm!;
    expect(ec.untilSec).toBe(240);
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
    expect(scopeOf('bots', ['earlyCalm', 'untilSec'])).toBe('live');
  });
});
