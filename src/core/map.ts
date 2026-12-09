/**
 * 섬 지도: 시드로 절차 생성한다. 서버와 클라이언트가 같은 시드로 같은 지도를 만든다 (PRINCIPLES 3).
 * 판정은 3D: 장애물은 바닥 y0 ~ 꼭대기 h 높이를 가진 상자·원기둥·경사로(계단)이다.
 * 좌표: x,z 는 -size/2 ~ +size/2 (그 바깥은 바다), y 는 위쪽(지면 0).
 */
import type { MatchConfig } from './data.ts';
import { createRng, type Rng } from './rng.ts';
import { addBuilding, stairFits } from './building.ts';

export type ObstacleType = 'building' | 'crate' | 'tree' | 'rock';
/** 건물 조각의 역할 (렌더링용) */
/** cap: 경사 지붕 속을 채우는 계단식 덮개(보이지 않음) · roofbox: 옥상 기계실·물탱크 */
export type PieceKind = 'wall' | 'slab' | 'roof' | 'parapet' | 'stair' | 'cap' | 'roofbox';

interface ObstacleBase {
  type: ObstacleType;
  x: number;
  z: number;
  /** 바닥 높이 */
  y0: number;
  /** 꼭대기 높이 (경사로는 높은 쪽 끝) */
  h: number;
  style: number;
  /** 건물 조각이면 건물 번호 */
  b?: number;
  part?: PieceKind;
}

export type Obstacle =
  | (ObstacleBase & { shape: 'box'; hw: number; hd: number })
  | (ObstacleBase & { shape: 'circle'; r: number })
  /** 경사로: axis 방향으로 up 쪽 끝이 h, 반대 끝이 y0. 총알은 막지 않는다 */
  | (ObstacleBase & { shape: 'ramp'; hw: number; hd: number; axis: 'x' | 'z'; up: 1 | -1 });

export type BuildingKind = 'house' | 'shop' | 'warehouse' | 'office' | 'apartment';
export type TownKind = 'village' | 'city' | 'industrial';

/** 건물 정보(모양·층수·문·계단). 판정은 obstacles 의 조각들이 맡는다 */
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
  /** 긴 축 (계단이 이 축을 따라 놓인다) */
  axis: 'x' | 'z';
  /** 문이 있는 면: 짧은 축의 + 또는 - 쪽 */
  front: 1 | -1;
  /** 계단이 있는가 */
  stairs: boolean;
  /** 계단 칸(긴 축 a0~a1, 짧은 축 c[0]~c[1], 건물 중심 기준) */
  stair: { a0: number; a1: number; c: [number, number] } | null;
  /** 문: 바깥 지점(o) · 안쪽 지점(i) */
  doors: { ox: number; oz: number; ix: number; iz: number }[];
}

export interface MapData {
  seed: number;
  size: number;
  half: number;
  obstacles: Obstacle[];
  buildings: Building[];
  towns: { x: number; z: number; name: string; kind: TownKind; r: number }[];
  /** 파밍 자리. b = 건물 번호(바깥 자리는 없음) — 장소마다 정상 총 보장에 씀 (RC-062) */
  lootPoints: { x: number; z: number; y: number; b?: number }[];
  cellSize: number;
  cols: number;
  cells: number[][];
}

/** 몸 치수 (판정용) */
export interface BodyDims {
  r: number;
  height: number;
  step: number;
}

const TOWN_NAMES = [
  '소금항', '풍차언덕', '붉은마을', '갈대습지', '폐광촌', '등대곶', '솔숲마을', '돌다리', '옛역전', '바람고개', '물레방아', '양떼목장', '은빛포구', '기와골', '느티나무골',
  '새벽시', '유리마루', '철길공단', '구름동', '달빛항', '벽돌골', '삼거리', '항구도시', '높은터', '모래언덕', '정유단지', '버들마을', '해오름시', '돌담골', '종탑거리',
  '별빛시', '푸른나루', '강변시', '한빛동', '하늘마루', '새솔시',
];
const CITY_NAMES = new Set(['새벽시', '유리마루', '구름동', '해오름시', '항구도시', '높은터', '별빛시', '푸른나루', '강변시', '한빛동', '하늘마루', '새솔시']);

// ---------- 공간 격자 ----------

function cellRange(map: MapData, minX: number, minZ: number, maxX: number, maxZ: number): [number, number, number, number] {
  const c = (v: number) => Math.min(map.cols - 1, Math.max(0, Math.floor((v + map.half) / map.cellSize)));
  return [c(minX), c(minZ), c(maxX), c(maxZ)];
}

function bbox(o: Obstacle): [number, number, number, number] {
  return o.shape === 'circle' ? [o.x - o.r, o.z - o.r, o.x + o.r, o.z + o.r] : [o.x - o.hw, o.z - o.hd, o.x + o.hw, o.z + o.hd];
}

function insert(map: MapData, o: Obstacle): void {
  const idx = map.obstacles.push(o) - 1;
  const [c0, r0, c1, r1] = cellRange(map, ...bbox(o));
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) map.cells[r * map.cols + c]!.push(idx);
}

/** 영역이 걸치는 격자 칸의 장애물 인덱스(중복 없음, 칸 단위라 넉넉하다). */
export function queryArea(map: MapData, minX: number, minZ: number, maxX: number, maxZ: number, out: Set<number> = new Set()): Set<number> {
  const [c0, r0, c1, r1] = cellRange(map, minX, minZ, maxX, maxZ);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) for (const i of map.cells[r * map.cols + c]!) out.add(i);
  return out;
}

// ---------- 조각 하나에 대한 기하 ----------

/** 경사로의 (x,z) 지점 높이 (발자국 안으로 잘라서) */
export function rampHeightAt(o: Extract<Obstacle, { shape: 'ramp' }>, x: number, z: number): number {
  const half = o.axis === 'x' ? o.hw : o.hd;
  const v = o.axis === 'x' ? x - o.x : z - o.z;
  const t = Math.max(0, Math.min(1, (v * o.up) / (2 * half) + 0.5));
  return o.y0 + (o.h - o.y0) * t;
}

/** 원(x,z,r)이 조각의 발자국과 겹치는가. 겹치면 가장 가까운 점까지 거리², 아니면 -1 */
function footprintDist2(o: Obstacle, x: number, z: number, r: number): number {
  if (o.shape === 'circle') {
    const d2 = (x - o.x) ** 2 + (z - o.z) ** 2;
    return d2 < (r + o.r) ** 2 ? d2 : -1;
  }
  const dx = Math.max(Math.abs(x - o.x) - o.hw, 0);
  const dz = Math.max(Math.abs(z - o.z) - o.hd, 0);
  const d2 = dx * dx + dz * dz;
  return d2 < r * r ? d2 : -1;
}

/** (x,z) 근처에서 조각의 윗면 높이 */
function topAt(o: Obstacle, x: number, z: number): number {
  return o.shape === 'ramp' ? rampHeightAt(o, x, z) : o.h;
}

// ---------- 몸 판정 ----------

/** 발 높이 feet 에서 딛고 설 수 있는 가장 높은 면 (계단 높이 step 까지 올라선다). 지면은 0 */
export function groundHeight(map: MapData, x: number, z: number, r: number, feet: number, step: number): number {
  let g = 0;
  for (const i of queryArea(map, x - r, z - r, x + r, z + r)) {
    const o = map.obstacles[i]!;
    if (footprintDist2(o, x, z, r * 0.7) < 0) continue;
    const t = topAt(o, x, z);
    if (t > g && t <= feet + step) g = t;
  }
  return g;
}

/** 몸(발 높이 feet)을 막는 조각에서 밀어낸 위치. 발밑 step 이하·머리 위 조각은 무시 */
export function resolveCollision(map: MapData, x: number, z: number, feet: number, d: BodyDims): { x: number; z: number } {
  const r = d.r;
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    for (const i of queryArea(map, x - r, z - r, x + r, z + r)) {
      const o = map.obstacles[i]!;
      if (o.y0 >= feet + d.height) continue;
      if (footprintDist2(o, x, z, r) < 0) continue;
      if (topAt(o, x, z) <= feet + d.step) continue;
      if (o.shape === 'circle') {
        const dx = x - o.x;
        const dz = z - o.z;
        const min = r + o.r;
        const dd = Math.sqrt(dx * dx + dz * dz) || 1e-6;
        x = o.x + ((dx || 1e-6) / dd) * min;
        z = o.z + (dz / dd) * min;
      } else {
        const cx = Math.max(o.x - o.hw, Math.min(x, o.x + o.hw));
        const cz = Math.max(o.z - o.hd, Math.min(z, o.z + o.hd));
        const dx = x - cx;
        const dz = z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 > 1e-9) {
          const dd = Math.sqrt(d2);
          x = cx + (dx / dd) * r;
          z = cz + (dz / dd) * r;
        } else {
          // 중심이 상자 안: 가장 가까운 면으로 밀어낸다.
          const px = o.hw - Math.abs(x - o.x);
          const pz = o.hd - Math.abs(z - o.z);
          if (px < pz) x = o.x + Math.sign(x - o.x || 1) * (o.hw + r);
          else z = o.z + Math.sign(z - o.z || 1) * (o.hd + r);
        }
      }
      moved = true;
    }
    if (!moved) break;
  }
  const lim = map.half - r;
  return { x: Math.max(-lim, Math.min(lim, x)), z: Math.max(-lim, Math.min(lim, z)) };
}

/** 원(x,z,r)을 발 높이 feet 에 세웠을 때 장애물이나 바다와 겹치는지. 생성·스폰 위치 검사용. */
export function isBlocked(map: MapData, x: number, z: number, r: number, feet = 0, height = 1.8): boolean {
  if (Math.abs(x) > map.half - r || Math.abs(z) > map.half - r) return true;
  for (const i of queryArea(map, x - r, z - r, x + r, z + r)) {
    const o = map.obstacles[i]!;
    if (o.y0 >= feet + height || topAt(o, x, z) <= feet + 0.05) continue;
    if (footprintDist2(o, x, z, r) >= 0) return true;
  }
  return false;
}

/** (x,z) 가 어느 건물 발자국 안인지 (건물 번호, 없으면 -1) */
export function buildingAt(map: MapData, x: number, z: number, margin = 0): number {
  for (const i of queryArea(map, x - margin, z - margin, x + margin, z + margin)) {
    const o = map.obstacles[i]!;
    if (o.b === undefined) continue;
    const b = map.buildings[o.b]!;
    if (Math.abs(x - b.x) < b.hw + margin && Math.abs(z - b.z) < b.hd + margin) return o.b;
  }
  return -1;
}

// ---------- 광선 ----------

/** 광선과 축 정렬 상자의 첫 교차 거리 (없으면 Infinity). 원점이 안이면 0 */
function rayAabb(o: Vec3, d: Vec3, lo: Vec3, hi: Vec3): number {
  let tmin = 0;
  let tmax = Infinity;
  for (const k of [0, 1, 2] as const) {
    const p = o[k];
    const dk = d[k];
    if (Math.abs(dk) < 1e-12) {
      if (p < lo[k] || p > hi[k]) return Infinity;
    } else {
      let t1 = (lo[k] - p) / dk;
      let t2 = (hi[k] - p) / dk;
      if (t1 > t2) [t1, t2] = [t2, t1];
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return Infinity;
    }
  }
  return tmin;
}

type Vec3 = [number, number, number];

/** 광선과 세로 원기둥(중심 cx,cz 반지름 r, 높이 y0~y1)의 첫 교차 거리 */
export function rayCylinder(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, cx: number, cz: number, r: number, y0: number, y1: number): number {
  // 수평면 원과의 교차 구간
  const fx = ox - cx;
  const fz = oz - cz;
  const a = dx * dx + dz * dz;
  const c = fx * fx + fz * fz - r * r;
  let tIn: number;
  let tOut: number;
  if (a < 1e-12) {
    if (c > 0) return Infinity;
    tIn = 0;
    tOut = Infinity;
  } else {
    const b = fx * dx + fz * dz;
    const disc = b * b - a * c;
    if (disc < 0) return Infinity;
    const sq = Math.sqrt(disc);
    tIn = (-b - sq) / a;
    tOut = (-b + sq) / a;
  }
  // 높이 구간
  let yIn = 0;
  let yOut = Infinity;
  if (Math.abs(dy) < 1e-12) {
    if (oy < y0 || oy > y1) return Infinity;
  } else {
    let t1 = (y0 - oy) / dy;
    let t2 = (y1 - oy) / dy;
    if (t1 > t2) [t1, t2] = [t2, t1];
    yIn = t1;
    yOut = t2;
  }
  const t0 = Math.max(tIn, yIn, 0);
  const t1 = Math.min(tOut, yOut);
  return t0 <= t1 ? t0 : Infinity;
}

/**
 * 3D 광선이 장애물에 막히는 거리(최대 maxDist). 수평 격자를 DDA 로 순회한다.
 * 방향 (dx,dy,dz) 는 단위벡터여야 한다. 경사로(계단)는 총알을 막지 않는다.
 */
export function raycast(map: MapData, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): number {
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
  const o: Vec3 = [ox, oy, oz];
  const d: Vec3 = [dx, dy, dz];
  // 지면(y=0) 아래로는 못 간다
  if (dy < -1e-9 && oy >= 0) best = Math.min(best, -oy / dy);
  let tCell = 0;
  while (tCell <= best) {
    if (cx >= 0 && cz >= 0 && cx < map.cols && cz < map.cols) {
      for (const i of map.cells[cz * map.cols + cx]!) {
        if (seen.has(i)) continue;
        seen.add(i);
        const ob = map.obstacles[i]!;
        let t = Infinity;
        if (ob.shape === 'box') t = rayAabb(o, d, [ob.x - ob.hw, ob.y0, ob.z - ob.hd], [ob.x + ob.hw, ob.h, ob.z + ob.hd]);
        else if (ob.shape === 'circle') t = rayCylinder(ox, oy, oz, dx, dy, dz, ob.x, ob.z, ob.r, ob.y0, ob.h);
        if (t < best) best = t;
      }
    } else if ((cx < 0 && stepX < 0) || (cz < 0 && stepZ < 0) || (cx >= map.cols && stepX > 0) || (cz >= map.cols && stepZ > 0)) {
      break;
    }
    if (tMaxX === Infinity && tMaxZ === Infinity) break;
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

/** 두 3D 점 사이 시야가 트였는지. */
export function hasLineOfSight(map: MapData, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const d = Math.hypot(dx, dy, dz);
  if (d < 1e-6) return true;
  return raycast(map, x0, y0, z0, dx / d, dy / d, dz / d, d) >= d - 1e-3;
}

// ---------- 생성 ----------

/** 격자 칸이 비어 있는 자리 찾기 (칸 단위라 넉넉하게 떨어진다) */
function findSpot(map: MapData, rng: Rng, cx: number, cz: number, spread: number, hw: number, hd: number, margin: number): { x: number; z: number } | null {
  for (let attempt = 0; attempt < 12; attempt++) {
    const x = cx + rng.range(-spread, spread);
    const z = cz + rng.range(-spread, spread);
    if (Math.abs(x) + hw > map.half - 4 || Math.abs(z) + hd > map.half - 4) continue;
    if (queryArea(map, x - hw - margin, z - hd - margin, x + hw + margin, z + hd + margin).size > 0) continue;
    return { x, z };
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
        const fit = names.filter((n) => CITY_NAMES.has(n) === (kind === 'city'));
        const pool = fit.length > 0 ? fit : names; // 종류에 맞는 이름이 떨어지면 남은 아무 이름
        const name = pool.length > 0 ? pool[rng.int(0, pool.length)]! : `마을${t + 1}`;
        names.splice(names.indexOf(name), 1);
        map.towns.push({ x, z, name, kind, r });
        break;
      }
    }
  }

  const placeBuilding = (cx: number, cz: number, spread: number, kind: BuildingKind) => {
    const k = cfg.buildingKinds[kind];
    let hw = rng.range(k.width[0], k.width[1]);
    let hd = rng.range(k.depth[0], k.depth[1]);
    if (rng.next() < 0.5) [hw, hd] = [hd, hw];
    let floors = rng.int(k.floors[0], k.floors[1] + 1);
    const axis = hw >= hd ? 'x' : 'z';
    const style = rng.int(0, 6);
    const front = rng.next() < 0.5 ? 1 : -1;
    const spot = findSpot(map, rng, cx, cz, spread, hw, hd, k.margin);
    if (!spot) return;
    const fits = kind !== 'warehouse' && stairFits(Math.max(hw, hd), Math.min(hw, hd), k.floorH);
    if (!fits) floors = 1;
    const b: Building = { kind, x: spot.x, z: spot.z, hw, hd, floors, floorH: k.floorH, h: floors * k.floorH, style, axis, front, stairs: fits, stair: null, doors: [] };
    const idx = map.buildings.push(b) - 1;
    for (const p of addBuilding(b, idx, (o) => insert(map, o), rng, cfg)) map.lootPoints.push({ ...p, b: idx });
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

  // 나무 상자: 마을 근처 엄폐물
  for (let i = 0; i < cfg.crates; i++) {
    const town = map.towns.length > 0 && rng.next() < 0.7 ? rng.pick(map.towns) : null;
    const s = rng.range(0.7, 1.1);
    const spot = findSpot(map, rng, town?.x ?? 0, town?.z ?? 0, town ? town.r : half * 0.9, s, s, 1.5);
    if (spot) insert(map, { shape: 'box', type: 'crate', x: spot.x, z: spot.z, hw: s, hd: s, y0: 0, h: s * 1.8, style: rng.int(0, 6) });
  }

  const placeCircle = (type: ObstacleType, r: number, h: number) => {
    for (let attempt = 0; attempt < 10; attempt++) {
      const x = rng.range(-half + 3, half - 3);
      const z = rng.range(-half + 3, half - 3);
      if (map.towns.some((t) => Math.hypot(t.x - x, t.z - z) < t.r * 0.8)) continue;
      if (isBlocked(map, x, z, r + 1.5) || buildingAt(map, x, z, r + 2) >= 0) continue;
      insert(map, { shape: 'circle', type, x, z, r, y0: 0, h, style: rng.int(0, 4) });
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
      if (!isBlocked(map, x, z, 1) && buildingAt(map, x, z, 1) < 0) {
        map.lootPoints.push({ x, z, y: 0 });
        break;
      }
    }
  }
  map.lootPoints = map.lootPoints.filter((p) => !isBlocked(map, p.x, p.z, 0.5, p.y));
  return map;
}
