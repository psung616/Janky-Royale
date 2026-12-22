import { describe, expect, it } from 'vitest';
import { DATA, validateData } from '../../src/core/data.ts';
import { boxOdds, boxRefund, drawBox, matchReward } from '../../src/core/economy.ts';

const eco = DATA.economy;

describe('경기 보상(코인)', () => {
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
  it('랜덤 상자는 참가만 해도 30판 안에, 보통(10위 안·2처치)이면 7판 안에 열 수 있다', () => {
    expect(eco.box.price / r.participation).toBeLessThanOrEqual(30);
    expect(eco.box.price / matchReward(eco, 10, 2).total).toBeLessThanOrEqual(7);
  });
});

describe('랜덤 상자 (RC-171)', () => {
  it('값 300 · 중복이면 100 · 일반 50 희귀 30 영웅 17 전설 3 (사용자 결정)', () => {
    expect(eco.box.price).toBe(300);
    expect(boxRefund(eco)).toBe(100);
    expect(boxOdds(eco).map((o) => [o.rarity, Math.round(o.chance * 100)])).toEqual([['common', 50], ['rare', 30], ['epic', 17], ['legendary', 3]]);
  });

  it('기본 스킨 말고 모두 나오고, 실제로 나오는 비율이 안내한 확률과 같다', () => {
    const N = 200;
    const seen = new Map<string, number>();
    for (let i = 0; i < N; i++) for (let j = 0; j < 60; j++) {
      const id = drawBox(eco, (i + 0.5) / N, (j + 0.5) / 60);
      seen.set(id, (seen.get(id) ?? 0) + 1);
    }
    expect([...seen.keys()].sort()).toEqual(Object.keys(eco.skins).filter((id) => id !== eco.defaultSkin).sort());
    for (const o of boxOdds(eco)) for (const id of o.skins) expect(seen.get(id)! / (N * 60)).toBeCloseTo(o.chance / o.skins.length, 5);
    // 끝값도 안전
    expect(eco.skins[drawBox(eco, 0, 0)]).toBeDefined();
    expect(eco.skins[drawBox(eco, 1 - 1e-12, 1 - 1e-12)]).toBeDefined();
  });

  it('스킨이 없는 등급의 몫은 나머지가 나눠 갖는다', () => {
    const e = structuredClone(eco);
    for (const [id, s] of Object.entries(e.skins)) if (s.rarity === 'legendary') delete e.skins[id];
    const odds = boxOdds(e);
    expect(odds.map((o) => o.rarity)).toEqual(['common', 'rare', 'epic']);
    expect(odds.reduce((s, o) => s + o.chance, 0)).toBeCloseTo(1, 9);
  });

  it('잘못된 설정은 검사에서 걸린다', () => {
    const bad = structuredClone(DATA);
    bad.economy.box = { price: 0, refundShare: 2, odds: { common: 0, rare: 0, epic: 0, legendary: 0 } };
    expect(validateData(bad).filter((e) => e.includes('economy.box')).length).toBe(3);
  });
});
