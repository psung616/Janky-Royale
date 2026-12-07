import { describe, expect, it } from 'vitest';
import { DATA } from '../../src/core/data.ts';
import { generateMap } from '../../src/core/map.ts';
import { cellItems, GroundMask, planProps, roadPaths, ROAD_HALF, treeJitter, treeKind } from '../../src/client/environment.ts';
import { presetSettings, qualityProfile } from '../../src/client/gfx_presets.ts';

const map = generateMap(7, DATA.match.map);
const roads = roadPaths(map);
const mask = new GroundMask(map, roads);

describe('맵 장식 배치 (RC-032)', () => {
  it('같은 시드면 길·풀·소품 자리가 늘 같다', () => {
    expect(roadPaths(map)).toEqual(roads);
    expect(cellItems(map.seed, 10, -5, 4, 2.6, mask, 1)).toEqual(cellItems(map.seed, 10, -5, 4, 2.6, mask, 1));
    expect(planProps(map, roads, 1)).toEqual(planProps(map, roads, 1));
    expect(treeJitter(12.3, -40.1)).toEqual(treeJitter(12.3, -40.1));
  });

  it('풀은 마을 바닥·건물·길·해변에 놓이지 않는다', () => {
    for (const t of map.towns) expect(mask.blocked(t.x, t.z)).toBe(true);
    for (const b of map.buildings) expect(mask.blocked(b.x, b.z)).toBe(true);
    const mid = roads[0]![Math.floor(roads[0]!.length / 2)]!;
    expect(mask.blocked(mid.x, mid.z)).toBe(true);
    expect(mask.blocked(map.half - 2, 0)).toBe(true);
    // 넓게 뿌려 봐도 놓인 풀은 길에서 ROAD_HALF 이상, 마을 원 밖
    const roadPts = roads.flat();
    let placed = 0;
    let minTown = Infinity;
    let minRoad = Infinity;
    for (let cz = -60; cz < 60; cz += 3) {
      for (let cx = -60; cx < 60; cx += 3) {
        for (const t of cellItems(map.seed, cx, cz, 4, 2.6, mask, 1)) {
          placed++;
          for (const town of map.towns) minTown = Math.min(minTown, Math.hypot(t.x - town.x, t.z - town.z) - town.r);
          for (const p of roadPts) minRoad = Math.min(minRoad, (t.x - p.x) ** 2 + (t.z - p.z) ** 2);
        }
      }
    }
    expect(minTown).toBeGreaterThan(0);
    expect(Math.sqrt(minRoad)).toBeGreaterThan(ROAD_HALF - 0.01);
    expect(placed).toBeGreaterThan(500);
  });

  it('소품: 울타리·전봇대·드럼통이 있고, 화질 낮음(밀도 0.5)이면 줄어든다', () => {
    const full = planProps(map, roads, 1);
    const half = planProps(map, roads, 0.5);
    expect(full.fences.length).toBeGreaterThan(20);
    expect(full.poles.length).toBeGreaterThan(10);
    expect(full.barrels.length + full.boxes.length).toBeGreaterThan(5);
    const n = (p: typeof full) => p.fences.length + p.poles.length + p.barrels.length + p.boxes.length;
    expect(n(half)).toBeLessThan(n(full) * 0.8);
    // 전봇대는 마을 안에 없다
    for (const p of full.poles) for (const t of map.towns) expect(Math.hypot(p.x - t.x, p.z - t.z)).toBeGreaterThan(t.r);
  });

  it('나무 모양 4종을 style 로 고른다, 크기 흔들림 ±10%', () => {
    expect([0, 1, 2, 3, 4, 5].map(treeKind)).toEqual([0, 1, 2, 3, 0, 1]);
    const kinds = new Set(map.obstacles.filter((o) => o.type === 'tree').map((o) => treeKind(o.style)));
    expect(kinds.size).toBe(4);
    for (let i = 0; i < 50; i++) {
      const j = treeJitter(i * 7.1, i * -3.3);
      expect(j.s).toBeGreaterThanOrEqual(0.9);
      expect(j.s).toBeLessThanOrEqual(1.1);
    }
  });

  it('화질별 풀·소품 밀도: 낮음 0.4·0.5, 중간·높음 1, 땅 텍스처는 높음 PC 만 4096', () => {
    const low = qualityProfile(presetSettings('low'), false);
    const mid = qualityProfile(presetSettings('medium'), false);
    const high = qualityProfile(presetSettings('high'), false);
    expect([low.foliage, low.props]).toEqual([0.4, 0.5]);
    expect([mid.foliage, mid.props, high.foliage]).toEqual([1, 1, 1]);
    expect([low.groundRes, mid.groundRes, high.groundRes]).toEqual([2048, 2048, 4096]);
    expect(qualityProfile(presetSettings('high'), true).groundRes).toBe(2048);
  });
});
