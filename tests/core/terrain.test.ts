import { describe, expect, it } from 'vitest';
import { DATA, type GameData } from '../../src/core/data.ts';
import { createMatch, stepMatch } from '../../src/core/match.ts';
import { generateMap, groundHeight, hasLineOfSight, raycast, terrainAt, terrainBlocks } from '../../src/core/map.ts';
import { stepBody, type Body } from '../../src/core/movement.ts';
import { uphillMul } from '../../src/core/heightmap.ts';

const cfg = DATA.match.player;
const dt = 1 / DATA.match.tickRate;
const on = (seed: number) => generateMap(seed, DATA.match.map, true);
const TERRAIN_DATA: GameData = { ...DATA, match: { ...DATA.match, features: { ...DATA.match.features, terrain: true } } };

describe('지형 높낮이 (RC-082, T1)', () => {
  it('스위치가 꺼져 있으면 섬이 예전과 똑같다 (높이맵 없음)', () => {
    const a = generateMap(7, DATA.match.map);
    const b = generateMap(7, DATA.match.map, false);
    expect(a.heights).toBeUndefined();
    expect(b).toEqual(a);
    expect(terrainAt(a, 100, 100)).toBe(0);
  });

  it('켜도 지도 난수 순서는 그대로 — 건물·장애물 자리는 같고 높이만 올라간다', () => {
    const flat = generateMap(7, DATA.match.map);
    const hill = on(7);
    expect(hill.towns).toEqual(flat.towns);
    expect(hill.buildings.map((b) => [b.x, b.z])).toEqual(flat.buildings.map((b) => [b.x, b.z]));
    flat.obstacles.forEach((o, i) => {
      const h = hill.obstacles[i]!;
      expect([h.x, h.z, h.shape]).toEqual([o.x, o.z, o.shape]);
      expect(h.h - h.y0).toBeCloseTo(o.h - o.y0, 4);
    });
  });

  it('같은 시드 = 같은 지형, 다른 시드 = 다른 지형', () => {
    expect(on(11).heights!.data).toEqual(on(11).heights!.data);
    expect(on(12).heights!.data).not.toEqual(on(11).heights!.data);
  });

  it('섬 가장자리는 해변 0m, 산은 언덕보다 높게, 마이너스 높이 없음', () => {
    const map = on(7);
    const g = map.heights!;
    let max = 0;
    for (const v of g.data) {
      expect(v).toBeGreaterThanOrEqual(0);
      max = Math.max(max, v);
    }
    expect(max).toBeGreaterThan(DATA.match.map.terrain!.mountainHeightM[0] * 0.6);
    expect(terrainAt(map, map.half - 1, 0)).toBeLessThan(0.5);
    expect(terrainAt(map, 0, -map.half + 1)).toBeLessThan(0.5);
  });

  it('아이템 자리는 땅·층 바닥 위 (땅에 묻히지 않음)', () => {
    for (const seed of [3, 7, 21]) {
      const map = on(seed);
      for (const p of map.lootPoints) {
        const floor = p.b !== undefined ? map.buildings[p.b]!.base ?? 0 : terrainAt(map, p.x, p.z);
        expect(p.y).toBeGreaterThanOrEqual(floor - 0.01);
      }
    }
  });

  it('건물은 받침대 위 — 1층 바닥이 발자국의 가장 높은 땅 이상', () => {
    const map = on(7);
    for (const b of map.buildings) {
      const base = b.base ?? 0;
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) expect(base).toBeGreaterThanOrEqual(terrainAt(map, b.x + sx! * b.hw, b.z + sz! * b.hd) - 0.01);
    }
  });

  it('문 바깥에서 걸어서 1층 안으로 들어간다 (문 앞 경사로)', () => {
    let tried = 0;
    let ok = 0;
    for (const seed of [7, 21]) {
      const map = on(seed);
      for (const b of map.buildings) {
        const d = b.doors[0];
        if (!d) continue;
        // 문 바깥 지점에서 경사로 끝보다 더 밖으로 물러나서 출발
        const ux = d.ox - d.ix;
        const uz = d.oz - d.iz;
        const l = Math.hypot(ux, uz);
        const back = ((b.base ?? 0) - terrainAt(map, d.ox, d.oz)) * 2.5 + 2;
        const sx = d.ox + (ux / l) * back;
        const sz = d.oz + (uz / l) * back;
        const body: Body = { life: 'ground', x: sx, z: sz, alt: groundHeight(map, sx, sz, cfg.radius, terrainAt(map, sx, sz) + 0.01, cfg.stepHeight), vy: 0 };
        tried++;
        for (let t = 0; t < 30 * 8; t++) {
          const mx = d.ix - body.x;
          const mz = d.iz - body.z;
          const len = Math.hypot(mx, mz);
          if (len < 0.4) break;
          stepBody(body, { mx: mx / len, mz: mz / len, sprint: false, healing: false }, map, cfg, dt);
        }
        if (Math.hypot(body.x - d.ix, body.z - d.iz) < 0.6 && Math.abs(body.alt - (b.base ?? 0)) < 0.3) ok++;
      }
    }
    // 문 앞에 상자·나무가 막는 드문 경우는 봐줌 (평지에서도 같은 일이 있다)
    expect(ok / tried).toBeGreaterThan(0.95);
  });

  it('낙하산으로 내려오면 그 자리 땅(또는 지붕) 위에 선다', () => {
    const map = on(7);
    for (const [x, z] of [[0, 0], [200, -150], [-400, 300], [500, 500]] as const) {
      const body: Body = { life: 'air', x, z, alt: 300 };
      for (let t = 0; t < 30 * 200 && body.life === 'air'; t++) stepBody(body, { mx: 0, mz: 0, sprint: false, healing: false }, map, cfg, dt);
      expect(body.life).toBe('ground');
      expect(body.alt).toBeGreaterThanOrEqual(terrainAt(map, body.x, body.z) - 1e-6);
    }
  });

  it('맨땅 오르막은 느리고 내리막은 그대로', () => {
    const map = on(7);
    const g = map.heights!;
    // 가장 가파른 곳 찾기
    let best = { x: 0, z: 0, dx: 1, dz: 0, grade: 0 };
    for (let x = -600; x <= 600; x += 25) {
      for (let z = -600; z <= 600; z += 25) {
        const gx = terrainAt(map, x + 1, z) - terrainAt(map, x, z);
        if (Math.abs(gx) > Math.abs(best.grade)) best = { x, z, dx: Math.sign(gx), dz: 0, grade: gx };
      }
    }
    expect(Math.abs(best.grade)).toBeGreaterThan(0.1);
    expect(uphillMul(g, best.x, best.z, best.dx, 0)).toBeLessThan(1);
    expect(uphillMul(g, best.x, best.z, -best.dx, 0)).toBe(1);
    expect(uphillMul(g, best.x, best.z, best.dx, 0)).toBeGreaterThanOrEqual(g.minUphillMul);
  });

  it('지형을 켠 경기가 봇만으로 1분 돈다 (모두 땅 위)', () => {
    const m = createMatch(5, Array.from({ length: 20 }, (_, i) => ({ name: `b${i}`, bot: true })), TERRAIN_DATA);
    expect(m.map.heights).toBeDefined();
    for (let t = 0; t < 30 * 60; t++) stepMatch(m, dt);
    for (const p of m.players) if (p.life === 'ground') expect(p.alt).toBeGreaterThanOrEqual(terrainAt(m.map, p.x, p.z) - 0.05);
    // 봇이 한 곳(예전 버그: 모두 0,0)에 몰리지 않고 섬에 흩어져 내린다
    const cells = new Set(m.players.filter((p) => p.life !== 'dead').map((p) => `${Math.floor(p.x / 100)},${Math.floor(p.z / 100)}`));
    expect(cells.size).toBeGreaterThan(5);
    expect(m.players.filter((p) => p.life !== 'dead').length).toBeGreaterThan(10);
    for (const it of m.items.values()) expect(it.y).toBeGreaterThanOrEqual(terrainAt(m.map, it.x, it.z) - 0.6);
  });
});

describe('지형 가림 (RC-083, T3)', () => {
  const map = on(7);
  const g = map.heights!;
  /** 아주 촘촘한 직접 계산 (5cm 걸음) */
  const brute = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number) => {
    for (let t = 0; t <= max; t += 0.05) if (oy + dy * t < terrainAt(map, ox + dx * t, oz + dz * t)) return t;
    return Infinity;
  };

  it('광선이 땅에 닿는 거리 = 촘촘한 직접 계산 (무작위 광선 300개, 오차 10cm)', async () => {
    const { rayTerrain } = await import('../../src/core/heightmap.ts');
    const { createRng } = await import('../../src/core/rng.ts');
    const rng = createRng(5);
    let hits = 0;
    for (let i = 0; i < 300; i++) {
      const ox = rng.range(-700, 700);
      const oz = rng.range(-700, 700);
      const oy = terrainAt(map, ox, oz) + rng.range(0.3, 20);
      const yaw = rng.range(0, Math.PI * 2);
      const pitch = rng.range(-0.3, 0.15);
      const dx = Math.sin(yaw) * Math.cos(pitch);
      const dz = Math.cos(yaw) * Math.cos(pitch);
      const dy = Math.sin(pitch);
      const a = rayTerrain(g, ox, oy, oz, dx, dy, dz, 300);
      const b = brute(ox, oy, oz, dx, dy, dz, 300);
      if (b === Infinity) expect(a).toBe(Infinity);
      else {
        hits++;
        expect(Math.abs(a - b)).toBeLessThan(0.1);
      }
    }
    expect(hits).toBeGreaterThan(30);
  });

  it('산 너머는 안 보이고 총알이 막힌다, 산 위로는 트였다', () => {
    // 가장 높은 곳을 사이에 두고 양쪽 산기슭
    let bi = 0;
    for (let i = 0; i < g.data.length; i++) if (g.data[i]! > g.data[bi]!) bi = i;
    const px = -g.half + (bi % g.n) * g.step;
    const pz = -g.half + Math.floor(bi / g.n) * g.step;
    const ax = px - 120;
    const bx = px + 120;
    const ay = terrainAt(map, ax, pz) + 1.6;
    const by = terrainAt(map, bx, pz) + 1.6;
    expect(terrainBlocks(map, ax, ay, pz, bx, by, pz)).toBe(true);
    expect(hasLineOfSight(map, ax, ay, pz, bx, by, pz)).toBe(false);
    expect(raycast(map, ax, ay, pz, 1, 0, 0, 240)).toBeLessThan(200);
    // 아주 높이 (산보다 위)
    expect(terrainBlocks(map, ax, g.maxH + 10, pz, bx, g.maxH + 10, pz)).toBe(false);
  });

  it('지형이 꺼진 섬은 광선 결과가 예전과 같다', () => {
    const flat = generateMap(7, DATA.match.map);
    expect(flat.heights).toBeUndefined();
    expect(terrainBlocks(flat, 0, 1, 0, 100, 1, 0)).toBe(false);
  });
});
