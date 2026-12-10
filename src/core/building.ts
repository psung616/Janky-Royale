/**
 * 들어갈 수 있는 건물: 외벽(정면 1층에 문) · 층마다 바닥판(올라온 계단 칸만 뚫림) · 꺾인 계단(경사로) · 평지붕은 옥상 난간.
 * 계단은 긴 축(A)을 따라 놓인 두 줄(lane)을 번갈아 오른다: 짝수 층은 +A, 홀수 층은 -A 방향.
 * 모든 조각은 지도 장애물(Obstacle)로 들어가고, 판정·렌더링이 같은 조각을 쓴다.
 */
import type { MatchConfig } from './data.ts';
import type { Building, BuildingKind, Obstacle, PieceKind } from './map.ts';
import type { Rng } from './rng.ts';

export const WALL_T = 0.3;
export const SLAB_T = 0.25;
/** 계단 한 줄 폭 */
export const LANE_W = 1.15;
/** 계단 끝 층계참 길이 */
const LANDING = 1.2;
/** 경사로 길이 = 층높이 × 이 값 (약 35도) */
const RAMP_RATIO = 1.45;

const DOOR: Record<BuildingKind, { w: number; h: number }> = {
  house: { w: 1.4, h: 2.3 },
  shop: { w: 2.2, h: 2.5 },
  warehouse: { w: 5, h: 4.6 },
  office: { w: 2.6, h: 2.8 },
  apartment: { w: 2.4, h: 2.7 },
};

/** 평지붕(옥상으로 올라갈 수 있음) */
export const FLAT_ROOF: Record<BuildingKind, boolean> = { house: false, shop: true, warehouse: false, office: true, apartment: true };

/** 경사 지붕(박공) 높이 */
export function roofRise(b: Building): number {
  const hB = b.axis === 'x' ? b.hd : b.hw;
  return b.kind === 'warehouse' ? 1.4 : Math.min(2.6, hB * 0.5 + 0.4);
}

type Insert = (o: Obstacle) => void;

/** 축 A/B 좌표 → 월드 x,z */
function toWorld(b: Building, a: number, c: number): { x: number; z: number } {
  return b.axis === 'x' ? { x: b.x + a, z: b.z + c } : { x: b.x + c, z: b.z + a };
}

/** A·B 범위 상자를 월드 상자로 */
function boxAB(b: Building, a0: number, a1: number, c0: number, c1: number, y0: number, h: number, part: PieceKind, idx: number): Obstacle {
  const p = toWorld(b, (a0 + a1) / 2, (c0 + c1) / 2);
  const ha = (a1 - a0) / 2;
  const hc = (c1 - c0) / 2;
  return {
    shape: 'box',
    type: 'building',
    x: p.x,
    z: p.z,
    hw: b.axis === 'x' ? ha : hc,
    hd: b.axis === 'x' ? hc : ha,
    y0,
    h,
    style: b.style,
    b: idx,
    part,
  };
}

/** 사각형에서 구멍을 뺀 나머지를 최대 4조각으로 */
function rectMinusHole(a0: number, a1: number, c0: number, c1: number, hole: [number, number, number, number] | null): [number, number, number, number][] {
  if (!hole) return [[a0, a1, c0, c1]];
  const [ha0, ha1, hc0, hc1] = hole;
  const out: [number, number, number, number][] = [];
  if (ha0 > a0) out.push([a0, ha0, c0, c1]);
  if (ha1 < a1) out.push([ha1, a1, c0, c1]);
  if (hc0 > c0) out.push([ha0, ha1, c0, hc0]);
  if (hc1 < c1) out.push([ha0, ha1, hc1, c1]);
  return out.filter(([x0, x1, y0, y1]) => x1 - x0 > 0.05 && y1 - y0 > 0.05);
}

/** 계단이 들어가는지 (안쪽 길이·폭) */
export function stairFits(hA: number, hB: number, floorH: number): boolean {
  const innerA = 2 * hA - 2 * WALL_T;
  const innerB = 2 * hB - 2 * WALL_T;
  return innerA >= floorH * RAMP_RATIO + 2 * LANDING && innerB >= 2 * LANE_W + 1.2;
}

/**
 * 건물 하나의 조각을 만들어 넣는다. b 의 axis·front·stair·doors 를 채운다.
 * 반환: 층별 루팅 지점.
 */
export function addBuilding(b: Building, idx: number, insert: Insert, rng: Rng, cfg: MatchConfig['map']): { x: number; z: number; y: number }[] {
  const H = b.floorH;
  const top = b.floors * H;
  const hA = b.axis === 'x' ? b.hw : b.hd;
  const hB = b.axis === 'x' ? b.hd : b.hw;
  const T = WALL_T;
  const s = b.front; // 정면(문) 쪽 B 부호
  const door = DOOR[b.kind];
  const doorW = Math.min(door.w, 2 * hA - 2.4);
  const doorH = Math.min(door.h, H - 0.3);
  const doorA = b.kind === 'warehouse' ? 0 : rng.range(-(hA - doorW / 2 - 1), hA - doorW / 2 - 1) * 0.6;
  const add = (o: Obstacle) => insert(o);

  // 외벽: 뒷벽·양 끝벽은 통짜, 정면은 1층에 문 구멍
  const back = -s;
  const wallB = (side: number): [number, number] => (side > 0 ? [hB - T, hB] : [-hB, -hB + T]);
  add(boxAB(b, -hA, hA, ...wallB(back), 0, top, 'wall', idx));
  add(boxAB(b, -hA, -hA + T, -hB + T, hB - T, 0, top, 'wall', idx));
  add(boxAB(b, hA - T, hA, -hB + T, hB - T, 0, top, 'wall', idx));
  const [f0, f1] = wallB(s);
  add(boxAB(b, -hA, doorA - doorW / 2, f0, f1, 0, H, 'wall', idx));
  add(boxAB(b, doorA + doorW / 2, hA, f0, f1, 0, H, 'wall', idx));
  add(boxAB(b, doorA - doorW / 2, doorA + doorW / 2, f0, f1, doorH, H, 'wall', idx));
  if (b.floors > 1) add(boxAB(b, -hA, hA, f0, f1, H, top, 'wall', idx));
  const outP = toWorld(b, doorA, s * (hB + 1.4));
  const inP = toWorld(b, doorA, s * (hB - 1.4));
  b.doors = [{ ox: outP.x, oz: outP.z, ix: inP.x, iz: inP.z }];

  // 계단: 뒷벽 쪽에 두 줄. 평지붕이면 옥상까지, 아니면 꼭대기 층까지
  const flat = FLAT_ROOF[b.kind];
  const flights = b.stairs ? (flat ? b.floors : b.floors - 1) : 0;
  const L = H * RAMP_RATIO;
  const laneOuter = back * (hB - T); // 뒷벽 안쪽 면
  const lane = (k: number): [number, number] => {
    const i = k % 2;
    const n0 = laneOuter - back * LANE_W * i;
    const n1 = laneOuter - back * LANE_W * (i + 1);
    return n0 < n1 ? [n0, n1] : [n1, n0];
  };
  b.stair = flights > 0 ? { a0: -L / 2, a1: L / 2, c: [Math.min(...lane(0), ...lane(1)), Math.max(...lane(0), ...lane(1))] } : null;
  for (let k = 0; k < flights; k++) {
    const [c0, c1] = lane(k);
    const p = toWorld(b, 0, (c0 + c1) / 2);
    const up = k % 2 === 0 ? 1 : -1;
    add({
      shape: 'ramp',
      type: 'building',
      x: p.x,
      z: p.z,
      hw: b.axis === 'x' ? L / 2 : (c1 - c0) / 2,
      hd: b.axis === 'x' ? (c1 - c0) / 2 : L / 2,
      axis: b.axis,
      up,
      y0: k * H,
      h: (k + 1) * H,
      style: b.style,
      b: idx,
      part: 'stair',
    });
  }

  // 바닥판(2층~) · 천장/지붕: 바로 아래 층에서 올라오는 계단 줄만 뚫는다
  for (let k = 1; k <= b.floors; k++) {
    const arriving = k - 1 < flights ? lane(k - 1) : null;
    const hole: [number, number, number, number] | null = arriving ? [-L / 2, L / 2, arriving[0], arriving[1]] : null;
    for (const [a0, a1, c0, c1] of rectMinusHole(-hA + T, hA - T, -hB + T, hB - T, hole)) {
      add(boxAB(b, a0, a1, c0, c1, k * H - SLAB_T, k * H, k === b.floors ? 'roof' : 'slab', idx));
    }
  }
  // 옥상 난간
  /** 옥상 기계실·물탱크 칸 (a0, a1, c0, c1) — 옥상 루팅 지점이 이 안에 뽑히지 않게 (RC-106) */
  let roofBox: [number, number, number, number] | null = null;
  if (flat) {
    const ph = top + 1.1;
    add(boxAB(b, -hA, hA, hB - T, hB, top, ph, 'parapet', idx));
    add(boxAB(b, -hA, hA, -hB, -hB + T, top, ph, 'parapet', idx));
    add(boxAB(b, -hA, -hA + T, -hB + T, hB - T, top, ph, 'parapet', idx));
    add(boxAB(b, hA - T, hA, -hB + T, hB - T, top, ph, 'parapet', idx));
    // 옥상 기계실(사무실)·물탱크(아파트): 정면 쪽에 둔다 (계단은 뒤쪽). 계단 칸과 겹치면 생략
    if (b.kind === 'office' || b.kind === 'apartment') {
      const f = b.front;
      const cIn = hB - T - 0.6; // 정면 난간에서 조금 띄움
      const depth = b.kind === 'office' ? 2.4 : 3;
      const stairEdge = -hB + T + LANE_W * 2 + LANDING;
      const [a0, a1] = b.kind === 'office' ? [-hA / 2, hA / 2] : [hA - T - 0.6 - 3, hA - T - 0.6];
      if (cIn - depth > stairEdge && a0 > -hA + T) {
        const c0 = f > 0 ? cIn - depth : -cIn;
        const c1 = f > 0 ? cIn : -cIn + depth;
        add(boxAB(b, a0, a1, c0, c1, top, top + (b.kind === 'office' ? 2.4 : 3.2), 'roofbox', idx));
        roofBox = [a0, a1, c0, c1];
      }
    }
  } else {
    // 경사 지붕: 보이는 박공 아래를 2단 덮개로 채워 지붕 위에 설 수 있게
    const rise = roofRise(b);
    add(boxAB(b, -hA, hA, -hB, hB, top, top + rise / 2, 'cap', idx));
    add(boxAB(b, -hA, hA, -hB / 2, hB / 2, top + rise / 2, top + rise, 'cap', idx));
  }

  // 층별 루팅 지점: 계단 칸과 문 앞은 피한다
  const loot: { x: number; z: number; y: number }[] = [];
  const area = (hA - T) * (hB - T) * 4;
  const levels = b.floors + (flat && flights > 0 ? 1 : 0);
  const stairC = b.stair?.c;
  for (let k = 0; k < levels; k++) {
    if (k > 0 && k > flights) break; // 계단이 없으면 1층만
    const n = rng.int(cfg.lootPerFloor[0], cfg.lootPerFloor[1] + 1) + Math.floor(area / cfg.lootAreaPerExtra);
    for (let i = 0; i < n; i++) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const a = rng.range(-hA + T + 0.8, hA - T - 0.8);
        const c = rng.range(-hB + T + 0.8, hB - T - 0.8);
        if (stairC && a > -L / 2 - 0.8 && a < L / 2 + 0.8 && c > stairC[0] - 0.6 && c < stairC[1] + 0.6) continue;
        if (k === 0 && Math.abs(a - doorA) < doorW && Math.abs(c - s * hB) < 2) continue;
        // 옥상: 기계실·물탱크 안이면 다시 (전엔 거기 뽑혀 지워져서 옥상 9% 가 빔 — RC-106)
        if (k === b.floors && roofBox && a > roofBox[0] - 0.6 && a < roofBox[1] + 0.6 && c > roofBox[2] - 0.6 && c < roofBox[3] + 0.6) continue;
        const p = toWorld(b, a, c);
        loot.push({ x: p.x, z: p.z, y: k * H });
        break;
      }
    }
  }
  return loot;
}
