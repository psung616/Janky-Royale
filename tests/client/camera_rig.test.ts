import { describe, expect, it } from 'vitest';
import { aimAt, blend, cameraPosition, clampVerticalFov, forward, solveShoulder, type RayFn } from '../../src/client/camera_rig.ts';
import { generateMap, raycast, rayCylinder } from '../../src/core/map.ts';
import { DATA } from '../../src/core/data.ts';

const open: RayFn = () => Infinity;
const base = { pivot: { x: 0, y: 1.65, z: 0 }, yaw: 0, pitch: 0, distance: 2.6, shoulder: 0.6, ray: open, margin: 0.2, probe: 0.2, minDistance: 0.35, groundClearance: 0.2 };

describe('숄더뷰 카메라', () => {
  it('막힌 곳이 없으면 오른쪽 어깨 0.6m · 뒤 2.6m · 머리 높이', () => {
    const r = solveShoulder(base);
    expect(r).toEqual({ side: 0.6, distance: 2.6 });
    const c = cameraPosition(base.pivot, 0, 0, r.side, r.distance, 0.2);
    // yaw 0 = 앞 +z, 오른쪽 = −x
    expect(c.x).toBeCloseTo(-0.6);
    expect(c.y).toBeCloseTo(1.65);
    expect(c.z).toBeCloseTo(-2.6);
  });

  it('뒤에 벽이 있으면 벽 앞(여유 0.2m)까지 당기고, 너무 가까우면 최소 거리', () => {
    const wallBehind: RayFn = (_ox, _oy, _oz, _dx, _dy, dz) => (dz < -0.5 ? 1.5 : Infinity);
    expect(solveShoulder({ ...base, ray: wallBehind }).distance).toBeCloseTo(1.3);
    const touching: RayFn = (_ox, _oy, _oz, _dx, _dy, dz) => (dz < -0.5 ? 0.1 : Infinity);
    expect(solveShoulder({ ...base, ray: touching }).distance).toBe(0.35);
  });

  it('오른쪽 벽이 가까우면 어깨 오프셋을 줄이고, 왼쪽 어깨는 부호가 반대', () => {
    const wallRight: RayFn = (_ox, _oy, _oz, dx) => (dx < -0.5 ? 0.5 : Infinity);
    expect(solveShoulder({ ...base, ray: wallRight }).side).toBeCloseTo(0.3);
    expect(solveShoulder({ ...base, shoulder: -0.6 }).side).toBeCloseTo(-0.6);
  });

  it('위를 올려다봐도 카메라가 땅 아래로 내려가지 않는다', () => {
    const r = solveShoulder({ ...base, pitch: 1.3 });
    const c = cameraPosition(base.pivot, 0, 1.3, r.side, r.distance, 0.2);
    expect(c.y).toBeGreaterThanOrEqual(0.2 - 1e-9);
  });

  it('세로 화면(RC-047): 가로 하한까지 세로 fov 를 넓히되 상한 90°, 가로 화면은 그대로', () => {
    expect(clampVerticalFov(55, 16 / 9, 100, 60, 90)).toBe(55);
    const v = clampVerticalFov(55, 0.75, 100, 60, 90); // 3:4 — 가로 60° 가 되는 세로 fov
    expect(v).toBeGreaterThan(55);
    expect(2 * Math.atan(Math.tan((v * Math.PI) / 360) * 0.75) * (180 / Math.PI)).toBeCloseTo(60, 3);
    expect(clampVerticalFov(55, 0.46, 100, 60, 90)).toBe(90); // 아주 긴 세로 화면
  });

  it('가로 시야각 상한: 16:9 에서 세로 55° 는 그대로, 아주 긴 화면에선 줄어든다', () => {
    expect(clampVerticalFov(55, 16 / 9, 100)).toBe(55);
    const v = clampVerticalFov(55, 3, 100);
    expect(v).toBeLessThan(55);
    const h = (2 * Math.atan(Math.tan((v * Math.PI) / 360) * 3) * 180) / Math.PI;
    expect(h).toBeCloseTo(100, 5);
  });

  it('보간은 프레임 수와 상관없다: 1/60초 60번 = 1/30초 30번', () => {
    let a = 0;
    let b = 0;
    for (let i = 0; i < 60; i++) a += (1 - a) * blend(10, 1 / 60);
    for (let i = 0; i < 30; i++) b += (1 - b) * blend(10, 1 / 30);
    expect(a).toBeCloseTo(b, 10);
  });

  it('조준 보정: 눈에서 구한 yaw·pitch 로 서버처럼 쏜 광선이 조준 지점을 1cm 안으로 지난다', () => {
    const eye = { x: 3, y: 1.55, z: -2 };
    for (const target of [{ x: 10, y: 2.5, z: 40 }, { x: -6, y: 0.2, z: 1 }, { x: 3.4, y: 1.4, z: -1.2 }]) {
      const a = aimAt(eye, target);
      const f = forward(a.yaw, a.pitch);
      const d = Math.hypot(target.x - eye.x, target.y - eye.y, target.z - eye.z);
      expect(Math.hypot(eye.x + f.x * d - target.x, eye.y + f.y * d - target.y, eye.z + f.z * d - target.z)).toBeLessThan(0.01);
    }
  });

  it('어깨 너머 조준: 카메라 중앙 광선이 맞은 플레이어를 눈에서 쏴도 맞힌다 (실제 섬)', () => {
    const map = generateMap(7, DATA.match.map);
    const pl = DATA.match.player;
    const ray: RayFn = (ox, oy, oz, dx, dy, dz, max) => raycast(map, ox, oy, oz, dx, dy, dz, max);
    // 앞뒤 30m 가 트인 땅을 찾는다 (같은 시드면 항상 같은 곳)
    let me = { x: 0, z: 0, alt: 0 };
    search: for (let x = -600; x <= 600; x += 37) {
      for (let z = -600; z <= 600; z += 41) {
        if (ray(x, 1, z, 0, 0, 1, 32) >= 32 && ray(x, 1, z, 0, 0, -1, 4) >= 4 && ray(x - 1, 1, z, 0, 0, 1, 32) >= 32) {
          me = { x, z, alt: 0 };
          break search;
        }
      }
    }
    const target = { x: me.x, z: me.z + 25, alt: 0 };
    const pivot = { x: me.x, y: me.alt + 1.65, z: me.z };
    const yaw = 0.02;
    const pitch = -0.01;
    const s = solveShoulder({ ...base, pivot, yaw, pitch, ray });
    const cam = cameraPosition(pivot, yaw, pitch, s.side, s.distance, 0.2);
    const f = forward(yaw, pitch);
    const t = rayCylinder(cam.x, cam.y, cam.z, f.x, f.y, f.z, target.x, target.z, pl.radius, target.alt, target.alt + pl.height);
    expect(Number.isFinite(t)).toBe(true);
    const hit = { x: cam.x + f.x * t, y: cam.y + f.y * t, z: cam.z + f.z * t };
    const eye = { x: me.x, y: me.alt + pl.eyeHeight, z: me.z };
    const a = aimAt(eye, hit);
    const g = forward(a.yaw, a.pitch);
    const t2 = rayCylinder(eye.x, eye.y, eye.z, g.x, g.y, g.z, target.x, target.z, pl.radius, target.alt, target.alt + pl.height);
    expect(Number.isFinite(t2)).toBe(true);
  });
});
