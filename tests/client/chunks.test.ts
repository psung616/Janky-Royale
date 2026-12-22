import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { addBuildings } from '../../src/client/buildings.ts';
import { ChunkSet, PieceWriter, splitGrid } from '../../src/client/chunks.ts';
import { DECOR_TRIS, faceOut, faceRight, frontFace, MAX_LOW_DEPTH, planDecor, REACH, settleDecor } from '../../src/client/decor.ts';
import { planStops, roadPaths } from '../../src/client/environment.ts';
import { DATA } from '../../src/core/data.ts';
import { generateMap, terrainAt } from '../../src/core/map.ts';

const maps = [1, 7, 42].map((s) => generateMap(s, DATA.match.map));

describe('칸 나누기 (RC-180)', () => {
  it('상자 여섯 면은 모두 바깥을 본다', () => {
    const w = new PieceWriter();
    w.box(-1, 0, -2, 1, 3, 2, 0xffffff);
    expect(w.triangles).toBe(12);
    const c = new THREE.Vector3(0, 1.5, 0);
    for (let i = 0; i < w.idx.length; i += 3) {
      const [a, b, d] = [0, 1, 2].map((k) => new THREE.Vector3().fromArray(w.pos, w.idx[i + k]! * 3)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      const n = b.clone().sub(a).cross(d.clone().sub(a));
      expect(n.dot(a.clone().sub(c))).toBeGreaterThan(0);
    }
  });

  it('땅을 나눠도 삼각형이 그대로이고 정점은 한 벌을 같이 쓴다', () => {
    const geo = new THREE.PlaneGeometry(100, 100, 25, 25);
    const parts = splitGrid(geo, 25, 4);
    expect(parts.length).toBe(16);
    expect(parts.reduce((s, g) => s + g.getIndex()!.count, 0)).toBe(geo.getIndex()!.count);
    for (const g of parts) expect(g.getAttribute('position')).toBe(geo.getAttribute('position'));
  });

  it('건물은 제 칸에만 들어가고, 칸 메시의 색·위치에 이상한 값이 없다', () => {
    const map = maps[0]!;
    const set = new ChunkSet(map.half);
    addBuildings(map, set);
    expect(set.list.length).toBeGreaterThan(8);
    for (const w of set.list) {
      expect(w.pos.every(Number.isFinite) && w.col.every((v) => v >= 0 && v <= 1.0001) && w.tex.every(Number.isFinite)).toBe(true);
      const g = w.toGeometry();
      expect(g.boundingSphere!.radius).toBeLessThan(220);
    }
  });
});

describe('벽 장식 배치 (RC-180, 시각 계약 6장)', () => {
  const all = maps.flatMap((m) => m.buildings.map((b) => ({ b, list: planDecor(b, 0, 0) })));

  it('같은 건물이면 늘 같다', () => {
    for (const { b, list } of all) expect(planDecor(b, 0, 0)).toEqual(list);
  });

  it('건물당 300삼각형 이하 (지붕·굴뚝·문틀 60 포함)', () => {
    for (const { list } of all) expect(list.length * DECOR_TRIS + 60).toBeLessThanOrEqual(300);
  });

  it('사람 키 안의 장식은 벽에서 0.3m 안 — 뒤나 속에 숨을 수 없다', () => {
    for (const { list } of all) for (const d of list) if (d.y0 < REACH) expect(d.o1, d.name).toBeLessThanOrEqual(MAX_LOW_DEPTH);
  });

  it('벽면 폭을 벗어나지 않고 옥상 난간 위로 올라오지 않는다', () => {
    for (const { b, list } of all) {
      for (const d of list) {
        const half = d.face === 4 || d.face === 5 ? b.hw : b.hd;
        expect(Math.max(Math.abs(d.u0), Math.abs(d.u1)), `${b.kind} ${d.name}`).toBeLessThanOrEqual(half + 0.06);
        expect(d.y1, `${b.kind} ${d.name}`).toBeLessThanOrEqual(b.h + 1.1);
      }
    }
  });

  it('문을 가리지 않는다', () => {
    const doorW = { house: 1.4, shop: 2.2, warehouse: 5, office: 2.6, apartment: 2.4 };
    const doorH = { house: 2.3, shop: 2.5, warehouse: 4.6, office: 2.8, apartment: 2.7 };
    for (const { b, list } of all) {
      const f = frontFace(b);
      const [rx, rz] = faceRight(f);
      const [nx, nz] = faceOut(f);
      const door = b.doors[0];
      if (!door) continue;
      expect((door.ox - door.ix) * nx + (door.oz - door.iz) * nz).toBeGreaterThan(0); // 정면이 맞다
      const u = ((door.ox + door.ix) / 2 - b.x) * rx + ((door.oz + door.iz) / 2 - b.z) * rz;
      for (const d of list) {
        if (d.face !== f || d.y0 >= doorH[b.kind] - 0.01) continue;
        const gap = Math.max(d.u0 - (u + doorW[b.kind] / 2), u - doorW[b.kind] / 2 - d.u1);
        expect(gap, `${b.kind} ${d.name}`).toBeGreaterThanOrEqual(-0.001);
      }
    }
  });

  it('비탈에 선 건물: 자판기·화분은 뜨면 빠지고 홈통은 땅까지 닿는다', () => {
    let gone = 0;
    let feet = 0;
    for (const m of maps) {
      // 테스트는 평지가 기본 → 정면 쪽이 2m 낮은 땅을 흉내 낸다
      for (const b of m.buildings) {
        const list = planDecor(b, 0, 0);
        expect(settleDecor(b, list, (x, z) => terrainAt(m, x, z)).length).toBe(list.length);
        const low = settleDecor(b, list, () => (b.base ?? 0) - 2);
        gone += list.length - low.length;
        expect(low.some((d) => ['자판기', '화분', '화분 잎', '경고 줄'].includes(d.name))).toBe(false);
        for (const d of low) if (d.name === '홈통') { feet++; expect(d.y0).toBeLessThanOrEqual(-2); }
      }
    }
    expect(gone).toBeGreaterThan(50);
    expect(feet).toBeGreaterThan(50);
  });

  it('버스정류장은 건물·장애물과 겹치지 않는다', () => {
    let n = 0;
    for (const m of maps) {
      for (const s of planStops(m, roadPaths(m))) {
        n++;
        for (const o of m.obstacles) {
          const d = o.shape === 'circle' ? Math.hypot(o.x - s.x, o.z - s.z) - o.r : Math.hypot(Math.max(0, Math.abs(o.x - s.x) - o.hw), Math.max(0, Math.abs(o.z - s.z) - o.hd));
          expect(d).toBeGreaterThan(1.6);
        }
      }
    }
    expect(n).toBeGreaterThan(10);
  });
});
