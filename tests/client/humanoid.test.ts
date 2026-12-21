import { describe, expect, it } from 'vitest';
import { DEATH_KNEEL, DEATH_TIME, gait, PROP } from '../../src/client/humanoid.ts';

describe('걸음새·쓰러짐 (RC-029)', () => {
  it('디딘 발 속도(다리 길이 × 흔드는 크기 × 각속도)가 이동 속도와 같다 → 발이 미끄러지지 않는다', () => {
    for (const sp of [2, 3, 4.5, 6, 8.5]) {
      const g = gait(sp);
      expect(0.9 * PROP.leg * g.amp * g.omega).toBeCloseTo(sp, 1);
    }
  });

  it('빠를수록 다리를 크게 흔들고, 서 있으면 멈춘다', () => {
    expect(gait(8.5).amp).toBeGreaterThan(gait(4.5).amp);
    expect(gait(8.5).run).toBe(1);
    expect(gait(0).omega).toBe(0);
  });

  it('쓰러짐: 주저앉은 뒤 눕는다, 0.8초에 끝', () => {
    expect(DEATH_KNEEL).toBeLessThan(DEATH_TIME);
    expect(DEATH_TIME).toBeCloseTo(0.8);
  });
});
