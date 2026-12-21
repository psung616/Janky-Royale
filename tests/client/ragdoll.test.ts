import { describe, expect, it } from 'vitest';
import { RAGDOLL, startRagdoll, stepRagdoll } from '../../src/client/ragdoll.ts';

const run = (r: ReturnType<typeof startRagdoll>, sec = 5) => {
  for (let t = 0; t < sec && !r.rest; t += 1 / 60) stepRagdoll(r, 1 / 60, null);
};

describe('죽을 때 날아가기 (래그돌 S1, 화면만)', () => {
  it('밀린 방향으로 날아가 땅에 눕고 멈춘다', () => {
    const r = startRagdoll(0, RAGDOLL.centerY, 0, 1, 0, 6, RAGDOLL.gunUp, RAGDOLL.maxGun);
    run(r);
    expect(r.rest).toBe(true);
    expect(r.x).toBeGreaterThan(0.5);
    expect(Math.abs(r.z)).toBeLessThan(1e-6);
    expect(Math.abs(Math.abs(r.rx) - Math.PI / 2)).toBeLessThan(1e-6); // 누운 자세
    expect(r.y).toBeCloseTo(0.15, 1); // 누운 몸 가운데 높이
  });

  it('죽은 자리(소지품 자리)에서 상한보다 멀리 가지 않는다', () => {
    const r = startRagdoll(10, RAGDOLL.centerY, -5, 0, 1, 40, RAGDOLL.boomUp, RAGDOLL.maxBoom);
    run(r);
    expect(Math.hypot(r.x - 10, r.z + 5)).toBeLessThanOrEqual(RAGDOLL.maxBoom + 1e-6);
  });

  it('폭발이 총보다 멀리 날린다', () => {
    const gun = startRagdoll(0, RAGDOLL.centerY, 0, 1, 0, RAGDOLL.gunSpeed[1], RAGDOLL.gunUp, RAGDOLL.maxGun);
    const boom = startRagdoll(0, RAGDOLL.centerY, 0, 1, 0, RAGDOLL.boomSpeed, RAGDOLL.boomUp, RAGDOLL.maxBoom);
    run(gun);
    run(boom);
    expect(boom.x).toBeGreaterThan(gun.x);
  });
});
