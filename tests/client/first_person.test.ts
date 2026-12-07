import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FOREARM, UPPER_ARM, reach } from '../../src/client/ik.ts';
import { stepSway, type Sway } from '../../src/client/first_person.ts';

/** humanoid 와 같은 뼈대: 어깨 → (0,-위팔) 팔꿈치 → (0,-아래팔) 손 */
function arm(at: THREE.Vector3) {
  const parent = new THREE.Group();
  const a = new THREE.Group();
  const e = new THREE.Group();
  const hand = new THREE.Object3D();
  a.position.copy(at);
  e.position.y = -UPPER_ARM;
  hand.position.y = -FOREARM;
  e.add(hand);
  a.add(e);
  parent.add(a);
  return { parent, a, e, hand };
}

describe('팔 IK', () => {
  it('닿는 곳이면 손이 목표에 1mm 안으로 간다 (여러 방향·팔꿈치 방향)', () => {
    const poles = [new THREE.Vector3(0, 0.25, 1).normalize(), new THREE.Vector3(0.45, 0.55, 0.7).normalize()];
    const targets = [new THREE.Vector3(-0.15, -0.2, 0.33), new THREE.Vector3(0.05, -0.05, 0.35), new THREE.Vector3(-0.3, -0.35, 0.1)];
    for (const pole of poles) {
      for (const t of targets) {
        const r = arm(new THREE.Vector3(-0.17, -0.27, -0.06));
        reach(r.a, r.e, t, pole);
        r.parent.updateMatrixWorld(true);
        const p = r.hand.getWorldPosition(new THREE.Vector3());
        expect(p.distanceTo(t)).toBeLessThan(0.001);
      }
    }
  });

  it('닿지 않으면 그 방향으로 쭉 편다', () => {
    const r = arm(new THREE.Vector3(0, 0, 0));
    const t = new THREE.Vector3(0, 0, 2);
    reach(r.a, r.e, t, new THREE.Vector3(0, 1, 0));
    r.parent.updateMatrixWorld(true);
    const p = r.hand.getWorldPosition(new THREE.Vector3());
    expect(p.length()).toBeCloseTo(UPPER_ARM + FOREARM, 2);
    expect(p.z).toBeGreaterThan(0.58);
  });
});

describe('1인칭 시점 흔들림(sway)', () => {
  const run = (fps: number, seconds: number, turnPerSec: number) => {
    const s: Sway = { yaw: 0, pitch: 0 };
    const dt = 1 / fps;
    for (let i = 0; i < fps * seconds; i++) stepSway(s, turnPerSec * dt, 0, dt);
    return s;
  };

  it('돌리는 반대쪽으로 밀리고, 최대 각을 넘지 않는다', () => {
    expect(run(60, 0.2, 1).yaw).toBeLessThan(0);
    expect(Math.abs(run(60, 1, 50).yaw)).toBeLessThanOrEqual(0.09 + 1e-9);
  });

  it('멈추면 0 으로 돌아온다', () => {
    const s = run(60, 0.3, 2);
    for (let i = 0; i < 120; i++) stepSway(s, 0, 0, 1 / 60);
    expect(Math.abs(s.yaw)).toBeLessThan(1e-4);
  });

  it('프레임 수와 거의 상관없다 (30fps 와 144fps)', () => {
    const a = run(30, 0.5, 1.5).yaw;
    const b = run(144, 0.5, 1.5).yaw;
    expect(Math.abs(a - b) / Math.abs(b)).toBeLessThan(0.15);
  });

  it('한 바퀴(±π) 넘어가는 yaw 도 작은 각으로 본다', () => {
    const s: Sway = { yaw: 0, pitch: 0 };
    stepSway(s, Math.PI * 2 - 0.01, 0, 1 / 60);
    expect(Math.abs(s.yaw)).toBeLessThan(0.01);
  });
});
