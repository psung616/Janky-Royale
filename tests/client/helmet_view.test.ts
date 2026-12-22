import { describe, expect, it } from 'vitest';
import { DATA } from '../../src/core/data.ts';
import { HELMET_IDS, helmetGeometry } from '../../src/client/helmet_models.ts';
import { HELMET_POP, stepPop, type Pop } from '../../src/client/helmet_pop.ts';

/** 머리 위 헬멧 모양·튕겨 나가기 (G2c-2b, RC-159) */
describe('헬멧 모양', () => {
  it('gear.json 의 헬멧 특성마다 모양이 있다', () => {
    const ids = Object.keys(DATA.gear.traits).filter((k) => k.startsWith('helmet.'));
    expect([...HELMET_IDS].sort()).toEqual(ids.sort());
  });
  it('모르는 특성·null 은 기본 헬멧', () => {
    expect(helmetGeometry('helmet.없는것')).toBe(helmetGeometry('helmet.normal'));
    expect(helmetGeometry(null)).toBe(helmetGeometry('helmet.normal'));
  });
});

describe('튕겨 나가는 헬멧', () => {
  it('위로 떴다가 바닥을 뚫지 않고 내려앉고 정해진 시간에 끝난다', () => {
    const p: Pop = { x: 0, y: 1.7, z: 0, vx: 2, vy: HELMET_POP.up, vz: 0, spin: 10, t: 0 };
    let top = 0;
    let n = 0;
    while (stepPop(p, 1 / 60, 0)) {
      top = Math.max(top, p.y);
      expect(p.y).toBeGreaterThanOrEqual(HELMET_POP.lift);
      if (++n > 1000) throw new Error('끝나지 않음');
    }
    expect(top).toBeGreaterThan(2.2);
    expect(p.y).toBeLessThan(0.3);
    expect(p.x).toBeGreaterThan(0.5);
  });
});
