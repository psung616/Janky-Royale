import { describe, expect, it } from 'vitest';
import { DATA } from '../../src/core/data.ts';
import { matchReward } from '../../src/core/economy.ts';

describe('경기 보상(코인)', () => {
  const eco = DATA.economy;
  const r = eco.rewards;
  it('참가 + 처치 + 순위 보너스(가장 좋은 구간 하나)', () => {
    expect(matchReward(eco, 1, 3)).toEqual({ total: r.participation + 3 * r.perKill + 100, participation: r.participation, kills: 3 * r.perKill, placement: 100 });
    expect(matchReward(eco, 2, 0).placement).toBe(50);
    expect(matchReward(eco, 10, 0).placement).toBe(25);
    expect(matchReward(eco, 26, 0)).toMatchObject({ total: r.participation, placement: 0 });
  });
  it('너무 빨리 나가면(최소 생존 시간 전) 보상이 없다. 우승은 예외', () => {
    expect(matchReward(eco, 100, 0, r.minSurviveSec - 1).total).toBe(0);
    expect(matchReward(eco, 40, 1, r.minSurviveSec).total).toBe(r.participation + r.perKill);
    expect(matchReward(eco, 1, 0, 5).total).toBeGreaterThan(0);
  });

  it('처치 보상은 최대 처치 수까지만', () => {
    expect(matchReward(eco, 50, 999).kills).toBe(r.maxKills * r.perKill);
    expect(matchReward(eco, 50, -3).kills).toBe(0);
  });
  it('상점의 가장 싼 유료 스킨은 몇 판 만에 살 수 있다 (참가만 해도 20판 이내)', () => {
    const cheapest = Math.min(...Object.values(eco.skins).filter((s) => s.price > 0).map((s) => s.price));
    expect(cheapest / r.participation).toBeLessThanOrEqual(20);
  });
});
