import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GroundMask, roadPaths, treeJitter } from '../../src/client/environment.ts';
import { Foliage, GRASS, GRASS_FADE, REFILL_DIST } from '../../src/client/foliage.ts';
import { Trees } from '../../src/client/trees.ts';
import { DATA } from '../../src/core/data.ts';
import { generateMap, type Obstacle } from '../../src/core/map.ts';

const map = generateMap(7, DATA.match.map);
const mask = new GroundMask(map, roadPaths(map));
const meshes = (f: Foliage) => f.root.children as THREE.InstancedMesh[];

describe('풀·들꽃 (RC-181)', () => {
  it('풀과 꽃은 가장 큰 배율에서도 0.5m 이하 — 엎드린 사람을 가리지 않는다', () => {
    for (const m of meshes(new Foliage(7, mask, 1)).slice(0, 2)) {
      m.geometry.computeBoundingBox();
      expect(m.geometry.boundingBox!.max.y * 1.2).toBeLessThanOrEqual(0.5);
    }
  });

  it('나눠 채워도 한 번에 채운 것과 같다', () => {
    const a = new Foliage(7, mask, 1);
    a.update(100, 60);
    a.update(100 + REFILL_DIST + 1, 60);
    for (let i = 0; i < 500; i++) a.update(100 + REFILL_DIST + 1, 60);
    const b = new Foliage(7, mask, 1);
    b.update(100 + REFILL_DIST + 1, 60);
    expect(a.counts).toEqual(b.counts);
    expect(a.counts.grass).toBeGreaterThan(3000);
    const [ma, mb] = [meshes(a)[0]!, meshes(b)[0]!];
    expect([...ma.instanceMatrix.array.slice(0, 1600)]).toEqual([...mb.instanceMatrix.array.slice(0, 1600)]);
  });

  it('풀은 채운 반경 안쪽에서 다 사라진다 (다시 채울 때 갑자기 돋지 않게)', () => {
    expect(GRASS_FADE[1] + REFILL_DIST).toBeLessThanOrEqual(GRASS.radius);
  });
});

describe('나무 (RC-180)', () => {
  const list = map.obstacles.filter((o) => o.type === 'tree') as Extract<Obstacle, { shape: 'circle' }>[];

  it('카메라와 사람 사이의 잎은 숨었다가 그대로 돌아온다', () => {
    const trees = new Trees(list, map.half);
    const parts = () => trees.root.children.filter((c) => (c as THREE.Mesh).castShadow) as THREE.Mesh[];
    const before = parts().map((m) => (m.geometry.getAttribute('position').array as Float32Array).slice());
    const t = list[0]!;
    const h = (t.h - t.y0) * treeJitter(t.x, t.z).s;
    const cam = { x: t.x, y: t.y0 + h * 0.55, z: t.z };
    trees.fade(cam, { x: t.x + 3, y: t.y0 + 1.6, z: t.z });
    const changed = parts().filter((m, i) => (m.geometry.getAttribute('position').array as Float32Array).some((v, k) => v !== before[i]![k]));
    expect(changed.length).toBe(1);
    expect(trees.root.children.filter((c) => !(c as THREE.Mesh).castShadow && c.visible).length).toBeGreaterThan(0);
    trees.fade(null, null);
    parts().forEach((m, i) => expect(m.geometry.getAttribute('position').array).toEqual(before[i]));
  });

  it('나무 한 그루는 평균 160삼각형 이하, 낮음은 65 이하', () => {
    const avg = (t: Trees) => t.root.children.reduce((s, m) => s + (m as THREE.Mesh).geometry.getAttribute('position').count / 3, 0) / list.length;
    expect(avg(new Trees(list, map.half))).toBeLessThanOrEqual(160);
    expect(avg(new Trees(list, map.half, 3, true))).toBeLessThanOrEqual(65);
  });
});
