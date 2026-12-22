/**
 * 건물 렌더링: core 가 만든 건물 조각(벽·바닥·계단·난간)을 그대로 그린다 + 지붕·간판·차양·실외기 같은 장식(decor.ts).
 * 벽·지붕 무늬는 텍스처 배열의 층(facades.ts), 색은 정점 색. 섬을 칸으로 나눠(chunks.ts) 칸마다 한 메시에 넣는다 (RC-180).
 */
import { terrainAt, type Building, type BuildingKind, type MapData, type Obstacle } from '../core/map.ts';
import { FLAT_ROOF, roofRise } from '../core/building.ts';
import * as THREE from 'three';
import { PLAIN, type BoxFaces, type ChunkSet, type PieceWriter, type Tex } from './chunks.ts';
import { faceOut, faceRight, frontFace, planDecor, settleDecor, type Decor, type DecorTex } from './decor.ts';
import { COLS, LAYER, propTex, ROWS, signTex, WALL } from './facades.ts';

const WALL_COLORS: Record<BuildingKind, number[]> = {
  house: [0xe8d9bc, 0xd9b48f, 0xc9d3d9, 0xf0e6cf, 0xc5d1ad, 0xd8bfa0],
  shop: [0xf2efe6, 0xe3c9a8, 0xbfd4dc, 0xe8d0d0, 0xd6e0c4, 0xcfc6e0],
  warehouse: [0xa9b3ba, 0x9aa69b, 0xb8a58c, 0x8fa0ad, 0xb0aca2, 0x9c9c94],
  office: [0x9fb6c9, 0xa8b8b0, 0xb5c2cf, 0x8fa7bd, 0xc2c9d1, 0x9db0a8],
  apartment: [0xece7dc, 0xdfe5ea, 0xe8ddd0, 0xd5dde0, 0xefe9e0, 0xdcd6cc],
};
const FLOOR_COLORS: Record<BuildingKind, number> = { house: 0xb08a5e, shop: 0xc9c4b8, warehouse: 0x8c8c86, office: 0xa7adb3, apartment: 0xc2a27c };
const ROOF_COLORS = [0x8c3b2e, 0x4a5a6a, 0x6b4c3a, 0x3f5e4a, 0x7a6a55, 0x5a4a6a];
type P3 = [number, number, number];

/** 바깥 방향(out)을 향하게 네모 면을 넣는다 — 감는 순서를 몰라도 된다. a→b 가로, a→d 세로 */
function quadOut(w: PieceWriter, a: P3, b: P3, c: P3, d: P3, out: P3, color: number, t: Tex = PLAIN): void {
  const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const f = [d[0] - a[0], d[1] - a[1], d[2] - a[2]] as const;
  const dot = (e[1] * f[2] - e[2] * f[1]) * out[0] + (e[2] * f[0] - e[0] * f[2]) * out[1] + (e[0] * f[1] - e[1] * f[0]) * out[2];
  if (dot >= 0) w.quad(a, b, c, d, color, t);
  else w.quad(b, a, d, c, color, t);
}
function triOut(w: PieceWriter, a: P3, b: P3, c: P3, out: P3, color: number): void {
  const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
  const dot = (e[1] * f[2] - e[2] * f[1]) * out[0] + (e[2] * f[0] - e[0] * f[2]) * out[1] + (e[0] * f[1] - e[1] * f[0]) * out[2];
  if (dot >= 0) w.tri(a, b, c, color);
  else w.tri(a, c, b, color);
}

/**
 * 벽 조각: 옆면에 창 무늬를 (면 폭 / 칸 폭)번, 층마다 한 번 되풀이한다. 1층은 층 무늬가 다르면(진열창·로비) 따로 나눠 그린다.
 * 상가의 진열창은 정면에만.
 */
function wallPiece(w: PieceWriter, o: Extract<Obstacle, { shape: 'box' }>, b: Building): void {
  const by = b.base ?? 0;
  const color = wallColor(b);
  const wall = WALL[b.kind];
  const rowH = b.kind === 'warehouse' ? b.h : b.floorH;
  const x0 = o.x - o.hw;
  const x1 = o.x + o.hw;
  const z0 = o.z - o.hd;
  const z1 = o.z + o.hd;
  const [fx, fz] = faceOut(frontFace(b));
  const isFront = (o.x - b.x) * fx + (o.z - b.z) * fz > 0; // 정면 쪽 벽 조각
  const shift = (b.style % COLS) / COLS; // 건물마다 창 변형이 다르게 시작
  const cuts = wall.ground !== wall.upper && o.y0 - by < b.floorH - 0.01 && o.h - by > b.floorH + 0.01 ? [o.y0, by + b.floorH, o.h] : [o.y0, o.h];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const y0 = cuts[i]!;
    const y1 = cuts[i + 1]!;
    const ground = y0 - by < b.floorH - 0.01;
    const side = (alongX: boolean): Tex => {
      const width = alongX ? o.hw * 2 : o.hd * 2;
      const facesFront = isFront && (fx === 0) === alongX;
      const layer = ground && (b.kind !== 'shop' || facesFront) ? wall.ground : wall.upper;
      return { layer, u0: shift, u1: shift + Math.max(1, Math.round(width / wall.bay)) / COLS, v0: (y0 - by) / rowH / ROWS, v1: (y1 - by) / rowH / ROWS };
    };
    const tx = side(false);
    const tz = side(true);
    const f: BoxFaces = [tx, tx, y1 === o.h ? PLAIN : null, y0 === o.y0 && y0 - by > 0.05 ? PLAIN : null, tz, tz];
    w.box(x0, y0, z0, x1, y1, z1, color, f);
  }
}

/** 벽 색: 종류별 6색 × 건물마다 밝기 ±8% (위치로 정해 늘 같다, RC-032) */
function wallColor(b: Building): number {
  const k = ((Math.abs(Math.round(b.x * 7 + b.z * 13)) % 9) / 8) * 0.16 + 0.92;
  return new THREE.Color(WALL_COLORS[b.kind][b.style % 6]!).multiplyScalar(k).getHex();
}

/** 입구 표시 (RC-032): 문틀(양옆 기둥 + 위 가로대) + 문 앞 얇은 발판. 판정 없음 — 발판은 5cm 라 발이 묻히지 않는다 */
function entrance(b: Building, lintel: { x: number; z: number; w: number; h: number }, out: PieceWriter): void {
  const d = b.doors[0];
  if (!d) return;
  let nx = d.ox - d.ix;
  let nz = d.oz - d.iz;
  const len = Math.hypot(nx, nz) || 1;
  nx /= len;
  nz /= len;
  const fx = lintel.x + nx * 0.15;
  const fz = lintel.z + nz * 0.15;
  const tx = -nz;
  const tz = nx;
  const alongX = Math.abs(tx) > 0.5;
  const frame = b.kind === 'house' || b.kind === 'apartment' ? 0xe8e4dc : b.kind === 'warehouse' ? 0x3f4549 : 0x4a4f55; // 창고 문틀: 벽과 비슷한 회색이라 안 보였음 → 진하게 (RC-096)
  const by = b.base ?? 0;
  for (const side of [-1, 1]) {
    const px = fx + tx * side * (lintel.w / 2 + 0.08) + nx * 0.03;
    const pz = fz + tz * side * (lintel.w / 2 + 0.08) + nz * 0.03;
    out.boxAt(px, by + (lintel.h + 0.1) / 2, pz, alongX ? 0.16 : 0.12, lintel.h + 0.1, alongX ? 0.12 : 0.16, frame);
  }
  const bw = lintel.w + 0.32;
  out.boxAt(fx + nx * 0.03, by + lintel.h + 0.08, fz + nz * 0.03, alongX ? bw : 0.12, 0.16, alongX ? 0.12 : bw, frame);
  const sw = lintel.w + 0.6;
  out.boxAt(fx + nx * 0.45, by + 0.025, fz + nz * 0.45, alongX ? sw : 0.9, 0.05, alongX ? 0.9 : sw, 0x9a948a);
}

/** 넓은 판의 윗면: 콘크리트 줄눈 (3m 마다) */
const paved = (hw: number, hd: number): Tex => ({ layer: LAYER.concrete, u0: 0, v0: 0, u1: (hw * 2) / 12, v1: (hd * 2) / 6 });
/** 받침대 옆면: 3m × 1.5m 콘크리트 판 (윗면·아랫면은 민무늬) */
const masonry = (hw: number, hd: number, h: number): BoxFaces => {
  const side = (w: number): Tex => ({ layer: LAYER.concrete, u0: 0, v0: 1 - h / 3, u1: (w * 2) / 12, v1: 1 });
  return [side(hd), side(hd), PLAIN, null, side(hw), side(hw)];
};
const topOnly = (t: Tex): BoxFaces => [PLAIN, PLAIN, t, PLAIN, PLAIN, PLAIN];

/** 경사로(계단): 쐐기 모양 */
function rampPiece(w: PieceWriter, o: Extract<Obstacle, { shape: 'ramp' }>, color: number): void {
  // 로컬: a 축(경사 방향), c 축(폭). up=+1 이면 +a 쪽이 높다
  const ha = o.axis === 'x' ? o.hw : o.hd;
  const hc = o.axis === 'x' ? o.hd : o.hw;
  const aLo = -ha * o.up;
  const aHi = ha * o.up;
  const P = (a: number, c: number, y: number): P3 => (o.axis === 'x' ? [o.x + a, y, o.z + c] : [o.x + c, y, o.z + a]);
  const D = (a: number, c: number): P3 => (o.axis === 'x' ? [a, 0, c] : [c, 0, a]);
  const l0 = P(aLo, -hc, o.y0);
  const l1 = P(aLo, hc, o.y0);
  const h0 = P(aHi, -hc, o.y0);
  const h1 = P(aHi, hc, o.y0);
  const t0 = P(aHi, -hc, o.h);
  const t1 = P(aHi, hc, o.h);
  quadOut(w, l0, l1, t1, t0, [0, 1, 0], color);
  quadOut(w, h0, h1, t1, t0, D(o.up, 0), color);
  quadOut(w, l0, l1, h1, h0, [0, -1, 0], color);
  triOut(w, l0, h0, t0, D(0, -1), color);
  triOut(w, l1, h1, t1, D(0, 1), color);
}

/**
 * 박공지붕: 두께 있는 지붕판 두 장(처마가 벽 밖으로) + 양 끝 벽색 삼각 벽 + 용마루.
 * 윗면은 예전 삼각기둥과 같은 자리 — 지붕 위에 서는 판정(core 의 cap)과 어긋나지 않게
 */
function gableRoof(w: PieceWriter, b: Building, rise: number, color: number, layer: number): void {
  const hA = (b.axis === 'x' ? b.hw : b.hd) + 0.3;
  const hB = b.axis === 'x' ? b.hd : b.hw;
  const span = hB + 0.4;
  const y = (b.base ?? 0) + b.h;
  const T = 0.2;
  const P = (a: number, h: number, c: number): P3 => (b.axis === 'x' ? [b.x + a, y + h, b.z + c] : [b.x + c, y + h, b.z + a]);
  const D = (a: number, h: number, c: number): P3 => (b.axis === 'x' ? [a, h, c] : [c, h, a]);
  const slope = Math.hypot(span, rise);
  const tex: Tex = { layer, u0: 0, v0: 0, u1: (hA * 2) / 9, v1: slope / 4.5 };
  const edge = new THREE.Color(color).multiplyScalar(0.72).getHex();
  for (const s of [-1, 1]) {
    const e = s * span;
    quadOut(w, P(-hA, 0, e), P(hA, 0, e), P(hA, rise, 0), P(-hA, rise, 0), D(0, 1, s), color, tex);
    quadOut(w, P(-hA, -T, e), P(hA, -T, e), P(hA, rise - T, 0), P(-hA, rise - T, 0), D(0, -1, -s), edge);
    quadOut(w, P(-hA, -T, e), P(hA, -T, e), P(hA, 0, e), P(-hA, 0, e), D(0, 0, s), edge);
    for (const k of [-1, 1]) quadOut(w, P(k * hA, -T, e), P(k * hA, rise - T, 0), P(k * hA, rise, 0), P(k * hA, 0, e), D(k, 0, 0), edge);
  }
  const wall = wallColor(b);
  const g = hA - 0.3;
  for (const k of [-1, 1]) triOut(w, P(k * g, 0, -hB), P(k * g, 0, hB), P(k * g, rise * (hB / span), 0), D(k, 0, 0), wall);
}

/** 벽 장식 하나: 벽면 좌표(u, y, o) → 월드. 뒷면은 벽에 붙어 안 보이므로 만들지 않는다 */
function decorPiece(w: PieceWriter, b: Building, d: Decor): void {
  const [rx, rz] = faceRight(d.face);
  const [nx, nz] = faceOut(d.face);
  const plane = nx !== 0 ? b.hw : b.hd;
  const by = b.base ?? 0;
  const P = (u: number, y: number, o: number): P3 => [b.x + rx * u + nx * (plane + o), by + y, b.z + rz * u + nz * (plane + o)];
  const drop = d.drop ?? 0;
  const { u0, u1, y0, y1, o0, o1, color } = d;
  const t = d.tex ? decorTex(d.tex) : PLAIN;
  const top = drop ? t : PLAIN; // 차양은 줄무늬가 윗면에
  const side = drop ? PLAIN : t;
  w.quad(P(u0, y0, o1), P(u1, y0, o1), P(u1, y1 - drop, o1), P(u0, y1 - drop, o1), color, side);
  w.quad(P(u0, y1 - drop, o1), P(u1, y1 - drop, o1), P(u1, y1, o0), P(u0, y1, o0), color, top);
  // 차양의 아랫면도 함께 기울어 얇은 판이 된다
  const yb = drop ? y1 - 0.1 : y0;
  w.quad(P(u0, yb, o0), P(u1, yb, o0), P(u1, y0, o1), P(u0, y0, o1), color);
  w.quad(P(u0, yb, o0), P(u0, y0, o1), P(u0, y1 - drop, o1), P(u0, y1, o0), color);
  w.quad(P(u1, y0, o1), P(u1, yb, o0), P(u1, y1, o0), P(u1, y1 - drop, o1), color);
}

function decorTex(t: DecorTex): Tex {
  if ('prop' in t) return propTex(t.prop);
  if ('signs' in t) return signTex(LAYER.signs, t.signs);
  if ('signs2' in t) return signTex(LAYER.signs2, t.signs2);
  return signTex(LAYER.dong, t.dong);
}

/** 짧은 축 c, 긴 축 a 좌표 → 월드 */
function abToWorld(b: Building, a: number, c: number): { x: number; z: number } {
  return b.axis === 'x' ? { x: b.x + a, z: b.z + c } : { x: b.x + c, z: b.z + a };
}

function extras(b: Building, w: PieceWriter, ground: (x: number, z: number) => number): void {
  const roofColor = ROOF_COLORS[b.style % ROOF_COLORS.length]!;
  if (b.kind === 'house') {
    gableRoof(w, b, roofRise(b), roofColor, LAYER.roofTile);
    if (b.style % 3 === 0) {
      const p = abToWorld(b, (b.axis === 'x' ? b.hw : b.hd) * 0.5, -b.front * (b.axis === 'x' ? b.hd : b.hw) * 0.25);
      const y = (b.base ?? 0) + b.h + roofRise(b);
      w.boxAt(p.x, y, p.z, 0.6, 1.6, 0.6, 0x9a6a52); // 굴뚝
      w.boxAt(p.x, y + 0.82, p.z, 0.76, 0.14, 0.76, 0x5d5049);
    }
  } else if (b.kind === 'warehouse') gableRoof(w, b, roofRise(b), 0x7f8b92, LAYER.roofMetal);
  for (const d of settleDecor(b, planDecor(b, roofColor, wallColor(b)), ground)) decorPiece(w, b, d);
}

/** 모든 건물 조각을 그 건물이 선 칸에 넣는다 */
export function addBuildings(map: MapData, set: ChunkSet): void {
  const lintels = new Map<number, { x: number; z: number; w: number; h: number }>();
  for (const o of map.obstacles) {
    if (o.b === undefined) continue;
    const b = map.buildings[o.b]!;
    const w = set.at(b.x, b.z);
    // 문 위 벽 조각(1층 안에서 떠 있는 벽) = 문 폭·높이
    const by = b.base ?? 0;
    if (o.shape === 'box' && o.part === 'wall' && o.y0 - by > 1.5 && o.y0 - by < b.floorH - 0.01) {
      lintels.set(o.b, { x: o.x, z: o.z, w: b.axis === 'x' ? o.hw * 2 : o.hd * 2, h: o.y0 - by });
    }
    if (o.shape === 'ramp') {
      rampPiece(w, o, 0x9a9087);
      continue;
    }
    if (o.shape !== 'box') continue;
    const put = (color: number, f?: BoxFaces) => w.box(o.x - o.hw, o.y0, o.z - o.hd, o.x + o.hw, o.h, o.z + o.hd, color, f);
    if (o.part === 'wall') wallPiece(w, o, b);
    else if (o.part === 'cap') continue; // 박공 지붕이 대신 보인다
    else if (o.part === 'roofbox') put(b.kind === 'office' ? 0x8a949c : 0x9aa7b0);
    else if (o.part === 'slab' && o.y0 < by - 0.01) put(0x8f8a80, masonry(o.hw, o.hd, o.h - o.y0)); // 기초 받침대 (지형 — RC-082): 돌 색
    else if (o.part === 'parapet') put(0xb4ada2);
    else if (o.part === 'roof' && FLAT_ROOF[b.kind]) put(0x9c978f, topOnly(paved(o.hw, o.hd)));
    else put(FLOOR_COLORS[b.kind]);
  }
  map.buildings.forEach((b, i) => {
    const w = set.at(b.x, b.z);
    extras(b, w, (x, z) => terrainAt(map, x, z));
    const l = lintels.get(i);
    if (l) entrance(b, l, w);
  });
}
