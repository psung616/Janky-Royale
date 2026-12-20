import { describe, expect, it } from 'vitest';
import { aimAssistStep, cleanAimAssist, pickAimTarget, validateAimAssist, type AimAssistConfig, type AimCandidate } from '../../src/core/aim_assist.ts';
import { DATA, validateData } from '../../src/core/data.ts';
import { scopeOf } from '../../src/core/settings_scope.ts';

const CFG: AimAssistConfig = { enabled: true, pullRate: 4, radiusDeg: 4, maxRangeM: 120, slowdown: 0.45, slowRadiusM: 0.45, adsMul: 1.5, mobileMul: 1.6 };
const FROM = { x: 0, y: 1.5, z: 0 };
const all = () => true;
/** 앞(+z)으로 dist m, 옆으로 side m 에 선 적 */
const at = (id: number, dist: number, side = 0, up = 0): AimCandidate => ({ id, x: side, y: 1.5 + up, z: dist });

describe('조준 보조 (RC-114)', () => {
  it('데이터 기본값이 검사를 통과하고, 범위 밖 값은 잡는다', () => {
    expect(validateData(DATA)).toEqual([]);
    expect(cleanAimAssist(DATA.match.player.aimAssist)).not.toBeNull();
    expect(validateAimAssist({ ...CFG, slowdown: 0.95 })).toHaveLength(1);
    expect(validateAimAssist({ ...CFG, enabled: 'yes' })).toHaveLength(1);
    expect(cleanAimAssist(null)).toBeNull();
  });

  it('어드민 값은 재배포 없이 적용(live) — 화면이 /api/status 로 받는다', () => {
    expect(scopeOf('match', ['player', 'aimAssist', 'pullRate'])).toBe('live');
    expect(scopeOf('match', ['player', 'aimModes', 'adsSpread'])).toBe('deploy');
  });

  it('범위 각 밖·사거리 밖·안 보이는 적은 고르지 않는다', () => {
    // 20m 앞, 옆 3m ≈ 8.5° — 범위 4° 밖
    expect(pickAimTarget(CFG, FROM, 0, 0, [at(1, 20, 3)], all)).toBeNull();
    expect(pickAimTarget(CFG, FROM, 0, 0, [at(1, 200, 0.5)], all)).toBeNull();
    expect(pickAimTarget(CFG, FROM, 0, 0, [at(1, 20, 0.5)], () => false)).toBeNull();
    expect(pickAimTarget({ ...CFG, enabled: false }, FROM, 0, 0, [at(1, 20, 0.5)], all)).toBeNull();
  });

  it('조준 방향과 각이 가장 작은 보이는 적을 고른다 (벽 뒤 적은 건너뜀)', () => {
    const c = [at(1, 20, 1), at(2, 20, 0.3), at(3, 20, 0.6)];
    expect(pickAimTarget(CFG, FROM, 0, 0, c, all)?.id).toBe(2);
    expect(pickAimTarget(CFG, FROM, 0, 0, c, (x) => x.id !== 2)?.id).toBe(3);
  });

  it('끌림: 적 쪽으로 각이 줄고, 넘어가지 않는다 · 세기 0 이면 그대로', () => {
    const pick = pickAimTarget(CFG, FROM, 0, 0, [at(1, 20, 0.8, 0.3)], all)!;
    const r = aimAssistStep(CFG, pick, 0, 0, 1, 1 / 60);
    expect(r.yaw).toBeGreaterThan(0);
    expect(r.yaw).toBeLessThan(pick.yaw);
    expect(r.pitch).toBeGreaterThan(0);
    expect(r.pitch).toBeLessThan(pick.pitch);
    expect(aimAssistStep(CFG, pick, 0, 0, 0, 1 / 60)).toEqual({ yaw: 0, pitch: 0, lookMul: 1 });
    expect(aimAssistStep(CFG, null, 0.1, 0.2, 1, 1 / 60)).toEqual({ yaw: 0.1, pitch: 0.2, lookMul: 1 });
  });

  it('끌림은 프레임 속도와 무관하다 (60fps 1초 ≈ 30fps 1초)', () => {
    const target = at(1, 20, 0.8);
    const run = (fps: number) => {
      let yaw = 0;
      for (let i = 0; i < fps; i++) yaw = aimAssistStep(CFG, pickAimTarget(CFG, FROM, yaw, 0, [target], all), yaw, 0, 1, 1 / fps).yaw;
      return yaw;
    };
    expect(Math.abs(run(60) - run(30))).toBeLessThan(0.002);
  });

  it('범위 가장자리에선 거의 안 끌고, 가까울수록 세게 끈다', () => {
    const near = pickAimTarget(CFG, FROM, 0, 0, [at(1, 20, 0.4)], all)!;
    const edge = pickAimTarget(CFG, FROM, 0, 0, [at(1, 20, 1.35)], all)!;
    const kNear = aimAssistStep(CFG, near, 0, 0, 1, 1 / 60).yaw / near.yaw;
    const kEdge = aimAssistStep(CFG, edge, 0, 0, 1, 1 / 60).yaw / edge.yaw;
    expect(kNear).toBeGreaterThan(kEdge * 3);
  });

  it('감속: 몸 위를 겨눌 때만, 최소 0.2배까지', () => {
    const on = pickAimTarget(CFG, FROM, 0, 0, [at(1, 20, 0.2)], all)!;
    const off = pickAimTarget(CFG, FROM, 0, 0, [at(1, 20, 1)], all)!;
    expect(aimAssistStep(CFG, on, 0, 0, 1, 1 / 60).lookMul).toBeCloseTo(0.55);
    expect(aimAssistStep(CFG, off, 0, 0, 1, 1 / 60).lookMul).toBe(1);
    expect(aimAssistStep({ ...CFG, slowdown: 0.8 }, on, 0, 0, 3, 1 / 60).lookMul).toBeCloseTo(0.2);
  });

  it('yaw 가 ±π 를 넘는 쪽에서도 짧은 쪽으로 끈다', () => {
    const yaw0 = Math.PI - 0.01;
    // 뒤쪽(−z) 조금 오른쪽 = yaw ≈ −π + 0.02
    const pick = pickAimTarget(CFG, FROM, yaw0, 0, [{ id: 1, x: 20 * Math.sin(-Math.PI + 0.02), y: 1.5, z: 20 * Math.cos(-Math.PI + 0.02) }], all)!;
    const r = aimAssistStep(CFG, pick, yaw0, 0, 1, 1 / 60);
    expect(r.yaw).toBeGreaterThan(yaw0);
    expect(r.yaw - yaw0).toBeLessThan(0.03);
  });
});
