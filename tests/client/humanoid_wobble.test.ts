import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Humanoid } from '../../src/client/humanoid.ts';

// 옷감 텍스처가 canvas 를 쓰므로 node 에서 흉내만 (그림은 확인하지 않음)
const ctx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} };
(globalThis as { document?: unknown }).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }) };

const DT = 1 / 60;
/** 관절은 private — 테스트에서만 들여다봄 */
const J = (h: Humanoid, k: 'armL' | 'elbowL' | 'elbowR') => (h as unknown as Record<string, { rotation: { x: number } }>)[k]!.rotation.x;
function run(h: Humanoid, frames: number, speed: number, turn = 0): number[] {
  const arm: number[] = [];
  for (let i = 0; i < frames; i++) {
    h.root.rotation.y += turn * DT;
    h.animate(DT, speed * DT, 'ground');
    arm.push(J(h, 'armL'));
  }
  return arm;
}

describe('흐물 팔다리 (RC-145 캐릭터 C3)', () => {
  it('달리다 멈추면 팔이 앞으로 출렁이고 1.5초 안에 잦아든다 · 팔꿈치는 반대로 안 꺾임', () => {
    const floppy = new Humanoid(0, 0x5a8fd0);
    const stiff = new Humanoid(0, 0x5a8fd0);
    stiff.floppy = 0;
    for (const h of [floppy, stiff]) run(h, 90, 8.5);
    const elbows: number[] = [];
    const a: number[] = [];
    const b = run(stiff, 90, 0);
    for (let i = 0; i < 90; i++) {
      floppy.animate(DT, 0, 'ground');
      a.push(J(floppy, 'armL'));
      elbows.push(J(floppy, 'elbowL'), J(floppy, 'elbowR'));
    }
    const diff = a.map((v, i) => Math.abs(v - b[i]!));
    expect(Math.max(...diff.slice(0, 20))).toBeGreaterThan(0.15);
    expect(diff[89]!).toBeLessThan(0.06);
    expect(Math.max(...elbows)).toBeLessThanOrEqual(1e-9);
  });

  it('제자리에서 가만히 있으면 덜렁임 없음', () => {
    const floppy = new Humanoid(0, 0x5a8fd0);
    const stiff = new Humanoid(0, 0x5a8fd0);
    stiff.floppy = 0;
    const a = run(floppy, 120, 0);
    const b = run(stiff, 120, 0);
    expect(Math.abs(a[119]! - b[119]!)).toBeLessThan(1e-6);
  });

  it('카트 손잡이를 쥐면 팔은 덜렁이지 않는다 (손 IK 유지)', () => {
    const floppy = new Humanoid(0, 0x5a8fd0);
    const stiff = new Humanoid(0, 0x5a8fd0);
    stiff.floppy = 0;
    for (const h of [floppy, stiff]) h.grip = [new THREE.Vector3(-0.2, 0.9, 0.4), new THREE.Vector3(0.2, 0.9, 0.4)];
    const a = [...run(floppy, 90, 8.5, 2), ...run(floppy, 60, 0)];
    const b = [...run(stiff, 90, 8.5, 2), ...run(stiff, 60, 0)];
    expect(Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))).toBeLessThan(1e-6);
  });

  it('래그돌로 날아가면 덜렁임을 더하지 않는다', () => {
    const floppy = new Humanoid(0, 0x5a8fd0);
    const stiff = new Humanoid(0, 0x5a8fd0);
    stiff.floppy = 0;
    for (const h of [floppy, stiff]) run(h, 60, 8.5);
    for (const h of [floppy, stiff]) for (let i = 0; i < 30; i++) h.animate(DT, 0, 'ragdoll');
    expect(Math.abs(J(floppy, 'armL') - J(stiff, 'armL'))).toBeLessThan(1e-6);
  });
});
