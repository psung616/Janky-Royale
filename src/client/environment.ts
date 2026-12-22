/**
 * 맵 장식 배치 (RC-032): 판정 없는 장식(길 모양·풀·덤불·울타리·전봇대·드럼통·상자·나무 모양)을 지도 시드로 정한다.
 * three·DOM 없이 숫자만 다뤄 테스트할 수 있다. 서버는 이걸 모른다 — 모든 사람에게 같은 자리에 보이도록 시드만 쓴다.
 * 지도·판정(src/core)은 그대로다.
 */
import type { Building, MapData } from '../core/map.ts';
import { sampleHeight, type HeightGrid } from '../core/heightmap.ts';
import { createRng, type Rng } from '../core/rng.ts';

/** 이보다 가파르면(높이/거리) 바위 비탈 — 땅 색이 바위로, 풀숲 없음 (지형 — RC-084) */
export const ROCK_SLOPE = 0.6;

/** (x,z) 경사 (높이/수평 거리, 2m 중심 차분) */
export function slopeAt(g: HeightGrid, x: number, z: number): number {
  const d = 2;
  const gx = (sampleHeight(g, x + d, z) - sampleHeight(g, x - d, z)) / (2 * d);
  const gz = (sampleHeight(g, x, z + d) - sampleHeight(g, x, z - d)) / (2 * d);
  return Math.hypot(gx, gz);
}

export interface Pt {
  x: number;
  z: number;
}

/** 길 폭(m): 가운데 진한 흙길 / 풀이 안 나는 범위 */
export const ROAD_HALF = 3.5;

/** 마을끼리 잇는 흙길: 이웃한 번호의 마을을 휘어진 곡선으로 잇고 4m 간격 점으로 */
export function roadPaths(map: Pick<MapData, 'seed' | 'towns'>): Pt[][] {
  const rng = createRng((map.seed ^ 0x5eed1234) >>> 0);
  const towns = map.towns;
  const out: Pt[][] = [];
  for (let i = 0; i < towns.length; i++) {
    const a = towns[i]!;
    const b = towns[(i + 1) % towns.length]!;
    const cx = (a.x + b.x) / 2 + rng.range(-30, 30);
    const cz = (a.z + b.z) / 2 + rng.range(-30, 30);
    const n = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 4));
    const pts: Pt[] = [];
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const u = 1 - t;
      pts.push({ x: u * u * a.x + 2 * u * t * cx + t * t * b.x, z: u * u * a.z + 2 * u * t * cz + t * t * b.z });
    }
    out.push(pts);
  }
  return out;
}

/** 칸(x,z)마다 늘 같은 난수: 칸 번호와 시드를 섞는다 */
export function cellRng(seed: number, cx: number, cz: number, salt: number): Rng {
  let h = (seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ Math.imul(cx | 0, 0x85ebca6b), 0xc2b2ae35) >>> 0;
  h = Math.imul(h ^ Math.imul(cz | 0, 0x27d4eb2f), 0x165667b1) >>> 0;
  return createRng((h ^ (h >>> 15)) >>> 0);
}

/**
 * 풀이 안 나는 곳: 마을 바닥·건물(+1m)·길(±ROAD_HALF)·섬 가장자리 모래(6m). 4m 칸 격자에 미리 찍어 둔다.
 */
export class GroundMask {
  readonly cell = 4;
  private readonly n: number;
  private readonly half: number;
  private readonly data: Uint8Array;

  /** 지형 높이맵 (RC-082) — 풀숲을 땅 높이에 놓는다 */
  private readonly heights: HeightGrid | undefined;

  constructor(map: Pick<MapData, 'half' | 'towns' | 'buildings' | 'heights'>, roads: Pt[][]) {
    this.heights = map.heights;
    this.half = map.half;
    this.n = Math.ceil((map.half * 2) / this.cell);
    this.data = new Uint8Array(this.n * this.n);
    for (const t of map.towns) this.stampCircle(t.x, t.z, t.r + 2);
    for (const b of map.buildings) this.stampRect(b.x - b.hw - 1, b.z - b.hd - 1, b.x + b.hw + 1, b.z + b.hd + 1);
    for (const r of roads) for (const p of r) this.stampCircle(p.x, p.z, ROAD_HALF);
    // 가파른 비탈(바위 색)엔 풀·덤불 없음 (지형 — RC-084)
    if (map.heights) {
      for (let j = 0; j < this.n; j++) {
        for (let i = 0; i < this.n; i++) {
          const x = -this.half + (i + 0.5) * this.cell;
          const z = -this.half + (j + 0.5) * this.cell;
          if (slopeAt(map.heights, x, z) > ROCK_SLOPE) this.data[j * this.n + i] = 1;
        }
      }
    }
  }

  /** (x,z) 땅 높이 (지형이 꺼져 있으면 0) */
  heightAt(x: number, z: number): number {
    return sampleHeight(this.heights, x, z);
  }

  private idx(x: number, z: number): number {
    const i = Math.floor((x + this.half) / this.cell);
    const j = Math.floor((z + this.half) / this.cell);
    return i < 0 || j < 0 || i >= this.n || j >= this.n ? -1 : j * this.n + i;
  }

  private stampRect(x0: number, z0: number, x1: number, z1: number): void {
    for (let z = z0; z <= z1 + this.cell; z += this.cell) {
      for (let x = x0; x <= x1 + this.cell; x += this.cell) {
        const k = this.idx(Math.min(x, x1), Math.min(z, z1));
        if (k >= 0) this.data[k] = 1;
      }
    }
  }

  private stampCircle(cx: number, cz: number, r: number): void {
    const c = this.cell;
    for (let z = cz - r; z <= cz + r + c; z += c) {
      for (let x = cx - r; x <= cx + r + c; x += c) {
        const px = Math.max(cx - r, Math.min(cx + r, x));
        const pz = Math.max(cz - r, Math.min(cz + r, z));
        // 칸의 어느 점이라도 원 안이면 막는다 — 가운데 기준(+칸 반)이면 칸 모서리가 원 안에 남음 (RC-106, 1100m 지도에서 풀이 길 위에 나옴)
        const gx = (Math.floor((px + this.half) / c) + 0.5) * c - this.half;
        const gz = (Math.floor((pz + this.half) / c) + 0.5) * c - this.half;
        if ((gx - cx) ** 2 + (gz - cz) ** 2 <= (r + c * Math.SQRT1_2) ** 2) {
          const k = this.idx(px, pz);
          if (k >= 0) this.data[k] = 1;
        }
      }
    }
  }

  /** 여기에 풀·덤불을 놓으면 안 되나 */
  blocked(x: number, z: number): boolean {
    if (Math.abs(x) > this.half - 6 || Math.abs(z) > this.half - 6) return true;
    const k = this.idx(x, z);
    return k < 0 || this.data[k] === 1;
  }
}

/** 풀·덤불 하나: 위치·크기·회전·색 밝기(−1~1) */
export interface Tuft {
  x: number;
  z: number;
  s: number;
  rot: number;
  shade: number;
}

/** 한 칸(cell m)에 놓을 풀·덤불: 평균 perCell 개, 막힌 곳은 뺀다. 같은 시드·칸이면 늘 같다 */
export function cellItems(seed: number, cx: number, cz: number, cell: number, perCell: number, mask: GroundMask, salt: number): Tuft[] {
  const r = cellRng(seed, cx, cz, salt);
  const count = Math.floor(perCell + r.next());
  const out: Tuft[] = [];
  for (let i = 0; i < count; i++) {
    const x = (cx + r.next()) * cell;
    const z = (cz + r.next()) * cell;
    const s = 0.75 + r.next() * 0.45;
    const rot = r.next() * Math.PI * 2;
    const shade = r.next() * 2 - 1;
    if (!mask.blocked(x, z)) out.push({ x, z, s, rot, shade });
  }
  return out;
}

/** 나무 모양 4종: 0 원뿔 침엽수 · 1 3단 침엽수 · 2 둥근 활엽수 · 3 덩어리 활엽수 (서버가 주는 style 로) */
export const TREE_KINDS = 4;
export function treeKind(style: number): number {
  return ((style % TREE_KINDS) + TREE_KINDS) % TREE_KINDS;
}

/** 나무마다 크기(±10%)·회전·색 밝기 — 위치로 정해 늘 같다 */
export function treeJitter(x: number, z: number): { s: number; rot: number; shade: number } {
  const r = cellRng(0x7e3e, Math.round(x * 10), Math.round(z * 10), 9);
  return { s: 0.9 + r.next() * 0.2, rot: r.next() * Math.PI * 2, shade: r.next() * 2 - 1 };
}

/** 장식 소품 배치 */
export interface PropPlan {
  /** 울타리 한 칸(2m), rot 0 = x 축을 따라 */
  fences: { x: number; z: number; rot: number }[];
  /** 전봇대, rot = 가로대 방향 */
  poles: { x: number; z: number; rot: number }[];
  barrels: { x: number; z: number; color: number }[];
  boxes: { x: number; z: number; rot: number; s: number }[];
  /** 버스정류장 (RC-180): 지붕 앞이 길을 본다 */
  stops: { x: number; z: number; rot: number }[];
}

export const FENCE_LEN = 2;
const POLE_EVERY = 10; // 길 점 10개(40m)마다
const POLE_OFFSET = 5;

/** 축 A(긴 축)/B 좌표 → 월드 */
function ab(b: Building, a: number, c: number): Pt {
  return b.axis === 'x' ? { x: b.x + a, z: b.z + c } : { x: b.x + c, z: b.z + a };
}

function insideAnyBuilding(buildings: readonly Building[], x: number, z: number, pad: number, skip: Building | null): boolean {
  for (const o of buildings) {
    if (o === skip) continue;
    if (Math.abs(x - o.x) < o.hw + pad && Math.abs(z - o.z) < o.hd + pad) return true;
  }
  return false;
}

/**
 * 장식 소품을 섬 전체에 한 번 놓는다 (density 0~1: 화질 낮음이면 줄임).
 * - 울타리: 주택 일부의 뒤쪽과 한 옆 (문 쪽은 비움), 다른 건물과 겹치면 그 칸은 뺀다
 * - 전봇대: 마을 사이 흙길 옆 40m 간격 (마을 안은 뺀다)
 * - 드럼통·상자: 창고 양 끝벽에 바짝 붙여 몇 개씩
 */
export function planProps(map: Pick<MapData, 'seed' | 'towns' | 'buildings'> & { obstacles?: MapData['obstacles']; heights?: MapData['heights'] }, roads: Pt[][], density: number): PropPlan {
  const rng = createRng((map.seed ^ 0x9a0b5) >>> 0);
  const plan: PropPlan = { fences: [], poles: [], barrels: [], boxes: [], stops: [] };
  const bs = map.buildings;
  for (const b of bs) {
    const keep = rng.next();
    const hA = b.axis === 'x' ? b.hw : b.hd;
    const hB = b.axis === 'x' ? b.hd : b.hw;
    const rotA = b.axis === 'x' ? 0 : Math.PI / 2;
    const rotB = b.axis === 'x' ? Math.PI / 2 : 0;
    if (b.kind === 'house' && keep < 0.6 * density) {
      const off = 1.6;
      const back = -b.front * (hB + off);
      const n = Math.max(1, Math.round(((hA + off) * 2) / FENCE_LEN));
      const step = ((hA + off) * 2) / n;
      for (let k = 0; k < n; k++) {
        const p = ab(b, -(hA + off) + step * (k + 0.5), back);
        if (!insideAnyBuilding(bs, p.x, p.z, 0.4, b)) plan.fences.push({ x: p.x, z: p.z, rot: rotA });
      }
      // 한 옆: 뒤 모서리에서 문 쪽으로 절반만
      const side = rng.next() < 0.5 ? -1 : 1;
      const m = Math.max(1, Math.round((hB + off) / FENCE_LEN));
      for (let k = 0; k < m; k++) {
        const c = back + b.front * FENCE_LEN * (k + 0.5);
        const p = ab(b, side * (hA + off), c);
        if (!insideAnyBuilding(bs, p.x, p.z, 0.4, b)) plan.fences.push({ x: p.x, z: p.z, rot: rotB });
      }
    }
    if (b.kind === 'warehouse' && keep < 0.9 * density) {
      for (const side of [-1, 1]) {
        const groups = rng.int(1, 3);
        for (let g = 0; g < groups; g++) {
          const c = rng.range(-(hB - 1.2), hB - 1.2);
          const barrels = rng.next() < 0.6;
          const count = rng.int(2, 4);
          for (let k = 0; k < count; k++) {
            const p = ab(b, side * (hA + 0.5), c + (k - (count - 1) / 2) * 0.7);
            if (insideAnyBuilding(bs, p.x, p.z, 0.2, b)) continue;
            if (barrels) plan.barrels.push({ x: p.x, z: p.z, color: rng.int(0, 4) });
            else plan.boxes.push({ x: p.x, z: p.z, rot: rng.range(-0.2, 0.2), s: rng.range(0.7, 1) });
          }
        }
      }
    }
  }
  const towns = map.towns;
  for (const road of roads) {
    for (let k = POLE_EVERY; k < road.length - 1; k += POLE_EVERY) {
      if (rng.next() > density) continue;
      const p = road[k]!;
      const q = road[k + 1]!;
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const l = Math.hypot(dx, dz) || 1;
      const x = p.x + (-dz / l) * POLE_OFFSET;
      const z = p.z + (dx / l) * POLE_OFFSET;
      if (towns.some((t) => (x - t.x) ** 2 + (z - t.z) ** 2 < (t.r + 6) ** 2)) continue;
      if (insideAnyBuilding(bs, x, z, 1, null)) continue;
      plan.poles.push({ x, z, rot: Math.atan2(dx, dz) });
    }
  }
  plan.stops = planStops(map, roads, plan.poles);
  return plan;
}

const STOP_OFFSET = 6.2;
const STOP_SLOPE = 0.15;
/** 버스정류장: 마을 사이 길마다 출발 마을을 막 벗어난 곳 오른쪽에 하나. 건물·장애물(나무·바위·상자)과 겹치면 앞뒤로 옮겨 찾는다 */
export function planStops(map: Pick<MapData, 'towns' | 'buildings'> & { obstacles?: MapData['obstacles']; heights?: MapData['heights'] }, roads: Pt[][], poles: Pt[] = []): PropPlan['stops'] {
  const out: PropPlan['stops'] = [];
  for (const [i, road] of roads.entries()) {
    const t = map.towns[i];
    if (!t) continue;
    let tries = 0;
    for (let k = 1; k < road.length - 1 && tries < 12; k++) {
      const p = road[k]!;
      if ((p.x - t.x) ** 2 + (p.z - t.z) ** 2 < (t.r + 8) ** 2) continue;
      tries++;
      const q = road[k + 1]!;
      const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
      const nx = (q.z - p.z) / l;
      const nz = -(q.x - p.x) / l;
      const x = p.x + nx * STOP_OFFSET;
      const z = p.z + nz * STOP_OFFSET;
      if (map.towns.some((o) => (x - o.x) ** 2 + (z - o.z) ** 2 < (o.r + 3) ** 2)) continue;
      if (insideAnyBuilding(map.buildings, x, z, 3, null)) continue;
      if (map.heights && slopeAt(map.heights, x, z) > STOP_SLOPE) continue; // 기둥 밑이 뜨는 비탈
      if (poles.some((o) => (o.x - x) ** 2 + (o.z - z) ** 2 < 3.5 ** 2)) continue;
      if (map.obstacles?.some((o) => o.b === undefined && Math.hypot(o.x - x, o.z - z) < 3.2 + (o.shape === 'circle' ? o.r : Math.max(o.hw, o.hd)))) continue;
      if (roads.some((r) => r !== road && r.some((s) => (s.x - x) ** 2 + (s.z - z) ** 2 < 5.5 ** 2))) continue;
      out.push({ x, z, rot: Math.atan2(-nx, -nz) });
      break;
    }
  }
  return out;
}
