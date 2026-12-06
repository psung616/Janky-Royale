import { describe, expect, it } from 'vitest';
import { DATA, validateData } from '../../src/core/data.ts';
import { generateMap, groundHeight, hasLineOfSight, isBlocked, raycast, resolveCollision, type MapData, type Obstacle } from '../../src/core/map.ts';
import { createRng } from '../../src/core/rng.ts';

describe('데이터', () => {
  it('data/*.json 에 오류가 없다', () => {
    expect(validateData(DATA)).toEqual([]);
  });
});

describe('RNG', () => {
  it('같은 시드는 같은 수열', () => {
    const a = createRng(42);
    const b = createRng(42);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });
});

describe('지도 생성', () => {
  const map = generateMap(7, DATA.match.map);

  it('같은 시드면 같은 지도 (서버·클라이언트 일치)', () => {
    const again = generateMap(7, DATA.match.map);
    expect(again.obstacles).toEqual(map.obstacles);
    expect(again.lootPoints).toEqual(map.lootPoints);
    expect(generateMap(8, DATA.match.map).obstacles).not.toEqual(map.obstacles);
  });

  it('마을·건물·루팅 지점이 충분히 생긴다', () => {
    expect(map.towns.length).toBe(DATA.match.map.towns);
    expect(map.buildings.length).toBeGreaterThan(100);
    expect(map.buildings.some((b) => b.kind === 'apartment' && b.floors >= 12)).toBe(true);
    expect(map.lootPoints.length).toBeGreaterThan(80);
  });

  it('루팅 지점은 장애물 안에 있지 않다', () => {
    for (const p of map.lootPoints) expect(isBlocked(map, p.x, p.z, 0.5, p.y)).toBe(false);
  });
});

const DIMS = { r: 0.5, height: 1.8, step: 0.5 };

/** 주어진 조각만 있는 작은 지도 */
function testMap(pieces: Obstacle[]): MapData {
  const map = generateMap(1, { ...DATA.match.map, towns: 0, scatterBuildings: 0, trees: 0, rocks: 0, crates: 0, lootScatter: 0 });
  map.obstacles.length = 0;
  for (const c of map.cells) c.length = 0;
  const cs = map.cellSize;
  pieces.forEach((o, i) => {
    map.obstacles.push(o);
    const hw = o.shape === 'circle' ? o.r : o.hw;
    const hd = o.shape === 'circle' ? o.r : o.hd;
    for (let r = 0; r < map.cols; r++)
      for (let c = 0; c < map.cols; c++) {
        const x0 = c * cs - map.half;
        const z0 = r * cs - map.half;
        if (x0 <= o.x + hw && x0 + cs >= o.x - hw && z0 <= o.z + hd && z0 + cs >= o.z - hd) map.cells[r * map.cols + c]!.push(i);
      }
  });
  return map;
}

const wall: Obstacle = { shape: 'box', type: 'building', x: 0, z: 0, hw: 2, hd: 2, y0: 0, h: 4, style: 0 };

describe('충돌·광선', () => {
  const map = testMap([wall]);

  it('벽 안으로 파고들면 밖으로 밀려난다', () => {
    const p = resolveCollision(map, 1.9, 0, 0, DIMS);
    expect(p.x).toBeCloseTo(2.5);
    const q = resolveCollision(map, 0.2, 0.1, 0, DIMS);
    expect(Math.abs(q.x) >= 2.5 || Math.abs(q.z) >= 2.5).toBe(true);
  });

  it('지도 밖으로 나갈 수 없다', () => {
    const p = resolveCollision(map, 9999, -9999, 0, DIMS);
    expect(p.x).toBeCloseTo(map.half - 0.5);
    expect(p.z).toBeCloseTo(-map.half + 0.5);
  });

  it('광선은 벽에서 멈추고, 벽 위로는 지나간다', () => {
    expect(raycast(map, -10, 1, 0, 1, 0, 0, 100)).toBeCloseTo(8);
    expect(raycast(map, -10, 1, 5, 1, 0, 0, 100)).toBe(100);
    expect(raycast(map, -10, 5, 0, 1, 0, 0, 100)).toBe(100); // 4m 벽 위
    expect(hasLineOfSight(map, -10, 1, 0, 10, 1, 0)).toBe(false);
    expect(hasLineOfSight(map, -10, 1, 3, 10, 1, 3)).toBe(true);
    expect(hasLineOfSight(map, -10, 6, 0, 10, 6, 0)).toBe(true);
  });

  it('아래로 쏘면 땅에 맞는다', () => {
    const d = Math.SQRT1_2;
    expect(raycast(map, -20, 2, 0, -d, -d, 0, 100)).toBeCloseTo(2 * Math.SQRT2);
  });

  it('여러 칸을 지나는 대각선 광선도 맞힌다', () => {
    const d = Math.SQRT1_2;
    expect(raycast(map, -40, 1, -40, d, 0, d, 200)).toBeCloseTo(Math.hypot(38, 38));
  });
});

describe('높이: 바닥·계단·낙하', () => {
  const slab: Obstacle = { shape: 'box', type: 'building', x: 10, z: 0, hw: 3, hd: 3, y0: 2.75, h: 3, style: 0 };
  const ramp: Obstacle = { shape: 'ramp', type: 'building', x: 4, z: 0, hw: 2.5, hd: 0.6, axis: 'x', up: 1, y0: 0, h: 3, style: 0 };
  const map = testMap([slab, ramp]);

  it('바닥판 아래는 지나갈 수 있고(머리 위), 바닥판 위에 서 있을 수 있다', () => {
    expect(resolveCollision(map, 10, 0, 0, DIMS)).toEqual({ x: 10, z: 0 });
    expect(groundHeight(map, 10, 0, 0.5, 0, 0.5)).toBe(0);
    expect(groundHeight(map, 10, 0, 0.5, 3, 0.5)).toBe(3);
  });

  it('경사로는 높이를 따라 올라간다', () => {
    expect(groundHeight(map, 1.5, 0, 0.5, 0, 0.5)).toBeCloseTo(0);
    expect(groundHeight(map, 4, 0, 0.5, 1.4, 0.5)).toBeCloseTo(1.5);
    // 경사로 옆구리(높은 쪽)로는 걸어 들어갈 수 없다
    const p = resolveCollision(map, 6, 0.9, 0, DIMS);
    expect(Math.abs(p.z)).toBeGreaterThanOrEqual(1.1 - 1e-6);
  });
});

describe('마을 이름', () => {
  it('여러 시드에서 마을 이름이 모두 다르고 번호 이름(마을N)이 없다', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const names = generateMap(seed, DATA.match.map).towns.map((t) => t.name);
      expect(new Set(names).size).toBe(names.length);
      expect(names.some((n) => /^마을\d+$/.test(n))).toBe(false);
    }
  });
});
