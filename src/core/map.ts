/**
 * 섬 지도: 시드로 절차 생성한다. 서버와 클라이언트가 같은 시드로 같은 지도를 만든다 (PRINCIPLES 3).
 * 게임 판정은 지면(XZ 평면) 2D 로 한다. 높이(h)는 렌더링용.
 * 좌표: -size/2 ~ +size/2. 그 바깥은 바다(이동 불가).
 */
import type { MatchConfig } from './data.ts';
import { createRng, type Rng } from './rng.ts';

export type ObstacleType = 'building' | 'crate' | 'tree' | 'rock';

export type Obstacle =
  | { shape: 'box'; type: ObstacleType; x: number; z: number; hw: number; hd: number; h: number; style: number }
  | { shape: 'circle'; type: ObstacleType; x: number; z: number; r: number; h: number; style: number };

export type BuildingKind = 'house' | 'shop' | 'warehouse' | 'office' | 'apartment';
export type TownKind = 'village' | 'city' | 'industrial';

/** 건물 정보(모양·층수). 충돌은 obstacles 의 상자가 맡는다 */
export interface Building {
  kind: BuildingKind;
  x: number;
  z: number;
  hw: number;
  hd: number;
  floors: number;
  floorH: number;
  /** 벽 높이(지붕 장식 제외) */
  h: number;
  style: number;
}

export interface MapData {
  seed: number;
  size: number;
  half: number;
  obstacles: Obstacle[];
  buildings: Building[];
  towns: { x: number; z: number; name: string; kind: TownKind; r: number }[];
  lootPoints: { x: number; z: number }[];
  cellSize: number;
  cols: number;
  cells: number[][];
}

const TOWN_NAMES = [
  '소금항', '풍차언덕', '붉은마을', '갈대습지', '폐광촌', '등대곶', '솔숲마을', '돌다리', '옛역전', '바람고개', '물레방아', '양떼목장', '은빛포구', '기와골', '느티나무골',
  '새벽시', '유리마루', '철길공단', '구름동', '달빛항', '벽돌골', '삼거리', '항구도시', '높은터', '모래언덕', '정유단지', '버들마을', '해오름시', '돌담골', '종탑거리',
];
const CITY_NAMES = new Set(['새벽시', '유리마루', '구름동', '해오름시', '항구도시', '높은터']);

function cellRange(map: MapData, minX: number, minZ: number, maxX: number, maxZ: number): [number, number, number, number] {
  const c = (v: number) => Math.min(map.cols - 1, Math.max(0, Math.floor((v + map.half) / map.cellSize)));
  return [c(minX), c(minZ), c(maxX), c(maxZ)];
}

function bbox(o: Obstacle): [number, number, number, number] {
  return o.shape === 'box' ? [o.x - o.hw, o.z - o.hd, o.x + o.hw, o.z + o.hd] : [o.x - o.r, o.z - o.r, o.x + o.r, o.z + o.r];
}

function insert(map: MapData, o: Obstacle): void {
  const idx = map.obstacles.push(o) - 1;
  const [c0, r0, c1, r1] = cellRange(map, ...bbox(o));
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) map.cells[r * map.cols + c]!.push(idx);
}

/** 영역 안에 걸치는 장애물 인덱스(중복 없음). */
export function queryArea(map: MapData, minX: number, minZ: number, maxX: number, maxZ: number, out: Set<number> = new Set()): Set<number> {
  const [c0, r0, c1, r1] = cellRange(map, minX, minZ, maxX, maxZ);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) for (const i of map.cells[r * map.cols + c]!) out.add(i);
  return out;
}

/** 원(x,z,r) 이 장애물이나 바다와 겹치는지. 생성·스폰 위치 검사용. */
export function isBlocked(map: MapData, x: number, z: number, r: number): boolean {
  if (Math.abs(x) > map.half - r || Math.abs(z) > map.half - r) return true;
  for (const i of queryArea(map, x - r, z - r, x + r, z + r)) {
    const o = map.obstacles[i]!;
    if (o.shape === 'box') {
      const dx = Math.max(Math.abs(x - o.x) - o.hw, 0);
      const dz = Math.max(Math.abs(z - o.z) - o.hd, 0);
      if (dx * dx + dz * dz < r * r) return true;
    } else if ((x - o.x) ** 2 + (z - o.z) ** 2 < (r + o.r) ** 2) return true;
  }
  return false;
}

/** 원을 장애물 밖으로 밀어낸 위치를 돌려준다. */
export function resolveCollision(map: MapData, x: number, z: number, r: number): { x: number; z: number } {
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    for (const i of queryArea(map, x - r, z - r, x + r, z + r)) {
      const o = map.obstacles[i]!;
      if (o.shape === 'box') {
        const cx = Math.max(o.x - o.hw, Math.min(x, o.x + o.hw));
        const cz = Math.max(o.z - o.hd, Math.min(z, o.z + o.hd));
        const dx = x - cx;
        const dz = z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        if (d2 > 1e-9) {
          const d = Math.sqrt(d2);
          x = cx + (dx / d) * r;
          z = cz + (dz / d) * r;
        } else {
          // 중심이 상자 안: 가장 가까운 면으로 밀어낸다.
          const px = o.hw - Math.abs(x - o.x);
          const pz = o.hd - Math.abs(z - o.z);
          if (px < pz) x = o.x + Math.sign(x - o.x || 1) * (o.hw + r);
          else z = o.z + Math.sign(z - o.z || 1) * (o.hd + r);
        }
        moved = true;
      } else {
        const dx = x - o.x;
        const dz = z - o.z;
        const min = r + o.r;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2) || 1e-6;
        x = o.x + ((dx || 1e-6) / d) * min;
        z = o.z + (dz / d) * min;
        moved = true;
      }
    }
    if (!moved) break;
  }
  const lim = map.half - r;
  return { x: Math.max(-lim, Math.min(lim, x)), z: Math.max(-lim, Math.min(lim, z)) };
}

function rayBox(ox: number, oz: number, dx: number, dz: number, o: { x: number; z: number; hw: number; hd: number }): number {
  let tmin = 0;
  let tmax = Infinity;
  for (const [p, d, lo, hi] of [
    [ox, dx, o.x - o.hw, o.x + o.hw],
    [oz, dz, o.z - o.hd, o.z + o.hd],
  ] as const) {
    if (Math.abs(d) < 1e-12) {
      if (p < lo || p > hi) return Infinity;
    } else {
      let t1 = (lo - p) / d;
      let t2 = (hi - p) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return Infinity;
    }
  }
  return tmin;
}

/** 광선(방향은 단위벡터)과 원의 첫 교차 거리. 없으면 Infinity. */
export function rayCircle(ox: number, oz: number, dx: number, dz: number, cx: number, cz: number, r: number): number {
  const fx = ox - cx;
  const fz = oz - cz;
  const b = fx * dx + fz * dz;
  const c = fx * fx + fz * fz - r * r;
  if (c <= 0) return 0;
  const disc = b * b - c;
  if (disc < 0) return Infinity;
  const t = -b - Math.sqrt(disc);
  return t >= 0 ? t : Infinity;
}

/**
 * 장애물에 막히는 거리(최대 maxDist). 그리드를 DDA 로 순회한다.
 * 방향 (dx,dz) 는 단위벡터여야 한다.
 */
export function raycastObstacles(map: MapData, ox: number, oz: number, dx: number, dz: number, maxDist: number): number {
  let best = maxDist;
  const seen = new Set<number>();
  const cs = map.cellSize;
  let cx = Math.floor((ox + map.half) / cs);
  let cz = Math.floor((oz + map.half) / cs);
  const stepX = dx > 0 ? 1 : -1;
  const stepZ = dz > 0 ? 1 : -1;
  const nextBoundary = (c: number, step: number) => (c + (step > 0 ? 1 : 0)) * cs - map.half;
  let tMaxX = Math.abs(dx) < 1e-12 ? Infinity : (nextBoundary(cx, stepX) - ox) / dx;
  let tMaxZ = Math.abs(dz) < 1e-12 ? Infinity : (nextBoundary(cz, stepZ) - oz) / dz;
  const tDeltaX = Math.abs(dx) < 1e-12 ? Infinity : cs / Math.abs(dx);
  const tDeltaZ = Math.abs(dz) < 1e-12 ? Infinity : cs / Math.abs(dz);
  let tCell = 0;
  while (tCell <= best) {
    if (cx >= 0 && cz >= 0 && cx < map.cols && cz < map.cols) {
      for (const i of map.cells[cz * map.cols + cx]!) {
        if (seen.has(i)) continue;
        seen.add(i);
        const o = map.obstacles[i]!;
        const t = o.shape === 'box' ? rayBox(ox, oz, dx, dz, o) : rayCircle(ox, oz, dx, dz, o.x, o.z, o.r);
        if (t < best) best = t;
      }
    } else if ((cx < 0 && stepX < 0) || (cz < 0 && stepZ < 0) || (cx >= map.cols && stepX > 0) || (cz >= map.cols && stepZ > 0)) {
      break;
    }
    if (tMaxX < tMaxZ) {
      tCell = tMaxX;
      tMaxX += tDeltaX;
      cx += stepX;
    } else {
      tCell = tMaxZ;
      tMaxZ += tDeltaZ;
      cz += stepZ;
    }
  }
  return best;
}

/** 두 점 사이 시야가 트였는지. */
export function hasLineOfSight(map: MapData, x0: number, z0: number, x1: number, z1: number): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const d = Math.hypot(dx, dz);
  if (d < 1e-6) return true;
  return raycastObstacles(map, x0, z0, dx / d, dz / d, d) >= d - 1e-6;
}

function tryPlaceBox(map: MapData, rng: Rng, type: ObstacleType, cx: number, cz: number, spread: number, hw: number, hd: number, h: number, margin: number): Obstacle | null {
  for (let attempt = 0; attempt < 12; attempt++) {
    const x = cx + rng.range(-spread, spread);
    const z = cz + rng.range(-spread, spread);
    if (Math.abs(x) + hw > map.half - 4 || Math.abs(z) + hd > map.half - 4) continue;
    if (queryArea(map, x - hw - margin, z - hd - margin, x + hw + margin, z + hd + margin).size > 0) continue;
    const o: Obstacle = { shape: 'box', type, x, z, hw, hd, h, style: rng.int(0, 6) };
    insert(map, o);
    return o;
  }
  return null;
}

export function generateMap(seed: number, cfg: MatchConfig['map']): MapData {
  const rng = createRng(seed ^ 0x9e3779b9);
  const half = cfg.size / 2;
  const cols = Math.ceil(cfg.size / cfg.cellSize);
  const map: MapData = {
    seed,
    size: cfg.size,
    half,
    obstacles: [],
    buildings: [],
    towns: [],
    lootPoints: [],
    cellSize: cfg.cellSize,
    cols,
    cells: Array.from({ length: cols * cols }, () => []),
  };

  // 마을 위치: 서로 떨어지게. 종류(도시·마을·공단)에 따라 크기와 건물 구성이 다르다
  const names = [...TOWN_NAMES];
  const kinds = cfg.townKinds;
  const kindTotal = Object.values(kinds).reduce((a, k) => a + k.weight, 0);
  const pickKind = (): TownKind => {
    let r = rng.next() * kindTotal;
    for (const [k, v] of Object.entries(kinds) as [TownKind, (typeof kinds)[TownKind]][]) if ((r -= v.weight) < 0) return k;
    return 'village';
  };
  for (let t = 0; t < cfg.towns; t++) {
    const kind = pickKind();
    const r = cfg.townRadius * kinds[kind].radiusScale;
    for (let attempt = 0; attempt < 60; attempt++) {
      const x = rng.range(-half * 0.8, half * 0.8);
      const z = rng.range(-half * 0.8, half * 0.8);
      if (map.towns.every((o) => Math.hypot(o.x - x, o.z - z) > (o.r + r) * 1.4)) {
        const pool = names.filter((n) => CITY_NAMES.has(n) === (kind === 'city'));
        const name = pool.length > 0 ? pool[rng.int(0, pool.length)]! : `마을${t + 1}`;
        names.splice(names.indexOf(name), 1);
        map.towns.push({ x, z, name, kind, r });
        break;
      }
    }
  }

  const buildings: Obstacle[] = [];
  const placeBuilding = (cx: number, cz: number, spread: number, kind: BuildingKind) => {
    const k = cfg.buildingKinds[kind];
    let hw = rng.range(k.width[0], k.width[1]);
    let hd = rng.range(k.depth[0], k.depth[1]);
    if (rng.next() < 0.5) [hw, hd] = [hd, hw];
    const floors = rng.int(k.floors[0], k.floors[1] + 1);
    const h = floors * k.floorH;
    const o = tryPlaceBox(map, rng, 'building', cx, cz, spread, hw, hd, h, k.margin);
    if (!o) return;
    buildings.push(o);
    map.buildings.push({ kind, x: o.x, z: o.z, hw, hd, floors, floorH: k.floorH, h, style: o.style });
  };
  const pickBuilding = (mix: Partial<Record<BuildingKind, number>>): BuildingKind => {
    const entries = Object.entries(mix) as [BuildingKind, number][];
    let r = rng.next() * entries.reduce((a, [, w]) => a + w, 0);
    for (const [k, w] of entries) if ((r -= w) < 0) return k;
    return entries[0]![0];
  };
  for (const town of map.towns) {
    const tk = kinds[town.kind];
    const n = rng.int(tk.buildings[0], tk.buildings[1] + 1);
    // 큰 건물부터 놓아야 자리를 잡는다
    const list = Array.from({ length: n }, () => pickBuilding(tk.mix)).sort((a, b) => cfg.buildingKinds[b].width[1] - cfg.buildingKinds[a].width[1]);
    for (const kind of list) placeBuilding(town.x, town.z, town.r, kind);
  }
  for (let i = 0; i < cfg.scatterBuildings; i++) placeBuilding(0, 0, half * 0.9, pickBuilding(cfg.scatterMix));

  // 건물 주변 루팅 지점 (건물 벽 바로 바깥). 큰 건물일수록 많다
  for (const b of buildings) {
    if (b.shape !== 'box') continue;
    const extra = Math.floor((b.hw * b.hd) / 60);
    const n = rng.int(cfg.lootPerBuilding[0], cfg.lootPerBuilding[1] + 1) + extra;
    for (let i = 0; i < n; i++) {
      const side = rng.int(0, 4);
      const along = rng.range(-0.8, 0.8);
      const off = 1.6;
      const x = side < 2 ? b.x + along * b.hw : b.x + (side === 2 ? 1 : -1) * (b.hw + off);
      const z = side < 2 ? b.z + (side === 0 ? 1 : -1) * (b.hd + off) : b.z + along * b.hd;
      map.lootPoints.push({ x, z });
    }
  }

  // 나무 상자: 마을 근처 엄폐물
  for (let i = 0; i < cfg.crates; i++) {
    const town = map.towns.length > 0 && rng.next() < 0.7 ? rng.pick(map.towns) : { x: 0, z: 0 };
    const spread = town.x === 0 && town.z === 0 ? half * 0.9 : (town as { r?: number }).r ?? cfg.townRadius;
    const s = rng.range(0.7, 1.1);
    tryPlaceBox(map, rng, 'crate', town.x, town.z, spread, s, s, s * 1.8, 1.5);
  }

  const placeCircle = (type: ObstacleType, r: number, h: number) => {
    for (let attempt = 0; attempt < 10; attempt++) {
      const x = rng.range(-half + 3, half - 3);
      const z = rng.range(-half + 3, half - 3);
      if (map.towns.some((t) => Math.hypot(t.x - x, t.z - z) < t.r * 0.8)) continue;
      if (isBlocked(map, x, z, r + 1.5)) continue;
      insert(map, { shape: 'circle', type, x, z, r, h, style: rng.int(0, 4) });
      return;
    }
  };
  for (let i = 0; i < cfg.trees; i++) placeCircle('tree', 0.45, rng.range(5, 9));
  for (let i = 0; i < cfg.rocks; i++) {
    const r = rng.range(0.8, 2.2);
    placeCircle('rock', r, r * rng.range(0.8, 1.3));
  }

  // 들판 루팅 지점
  for (let i = 0; i < cfg.lootScatter; i++) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const x = rng.range(-half + 6, half - 6);
      const z = rng.range(-half + 6, half - 6);
      if (!isBlocked(map, x, z, 1)) {
        map.lootPoints.push({ x, z });
        break;
      }
    }
  }
  map.lootPoints = map.lootPoints.filter((p) => !isBlocked(map, p.x, p.z, 0.6));
  return map;
}
