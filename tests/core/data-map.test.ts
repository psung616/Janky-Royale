import { describe, expect, it } from 'vitest';
import { DATA, validateData } from '../../src/core/data.ts';
import { generateMap, hasLineOfSight, isBlocked, raycastObstacles, resolveCollision, type MapData } from '../../src/core/map.ts';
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
    expect(map.obstacles.filter((o) => o.type === 'building').length).toBeGreaterThan(30);
    expect(map.lootPoints.length).toBeGreaterThan(80);
  });

  it('루팅 지점은 장애물 안에 있지 않다', () => {
    for (const p of map.lootPoints) expect(isBlocked(map, p.x, p.z, 0.5)).toBe(false);
  });
});

function testMap(): MapData {
  // 장애물 하나짜리 작은 지도
  const map = generateMap(1, { ...DATA.match.map, towns: 0, scatterBuildings: 0, trees: 0, rocks: 0, crates: 0, lootScatter: 0 });
  const o = { shape: 'box' as const, type: 'building' as const, x: 0, z: 0, hw: 2, hd: 2, h: 4, style: 0 };
  map.obstacles.push(o);
  for (const c of map.cells) c.length = 0;
  const cs = map.cellSize;
  for (let r = 0; r < map.cols; r++)
    for (let c = 0; c < map.cols; c++) {
      const x0 = c * cs - map.half;
      const z0 = r * cs - map.half;
      if (x0 <= 2 && x0 + cs >= -2 && z0 <= 2 && z0 + cs >= -2) map.cells[r * map.cols + c]!.push(0);
    }
  return map;
}

describe('충돌·광선', () => {
  const map = testMap();

  it('벽 안으로 파고들면 밖으로 밀려난다', () => {
    const p = resolveCollision(map, 1.9, 0, 0.5);
    expect(p.x).toBeCloseTo(2.5);
    const q = resolveCollision(map, 0.2, 0.1, 0.5);
    expect(Math.abs(q.x) >= 2.5 || Math.abs(q.z) >= 2.5).toBe(true);
  });

  it('지도 밖으로 나갈 수 없다', () => {
    const p = resolveCollision(map, 9999, -9999, 0.5);
    expect(p.x).toBeCloseTo(map.half - 0.5);
    expect(p.z).toBeCloseTo(-map.half + 0.5);
  });

  it('광선은 벽에서 멈춘다', () => {
    expect(raycastObstacles(map, -10, 0, 1, 0, 100)).toBeCloseTo(8);
    expect(raycastObstacles(map, -10, 5, 1, 0, 100)).toBe(100);
    expect(hasLineOfSight(map, -10, 0, 10, 0)).toBe(false);
    expect(hasLineOfSight(map, -10, 3, 10, 3)).toBe(true);
  });

  it('여러 칸을 지나는 대각선 광선도 맞힌다', () => {
    const d = Math.SQRT1_2;
    expect(raycastObstacles(map, -40, -40, d, d, 200)).toBeCloseTo(Math.hypot(38, 38));
  });
});
