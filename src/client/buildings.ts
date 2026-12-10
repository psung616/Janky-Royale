/**
 * 건물 렌더링: core 가 만든 건물 조각(벽·바닥·계단·난간)을 그대로 그린다 + 지붕·차양·물탱크 같은 장식.
 * 벽은 종류(주택·상가·창고·사무실·아파트)별 외벽 무늬 텍스처, 나머지는 정점 색.
 * 수백 채를 종류별로 한 메시에 합쳐 그리기 호출을 몇 번으로 줄인다.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Building, BuildingKind, MapData, Obstacle } from '../core/map.ts';
import { FLAT_ROOF, roofRise } from '../core/building.ts';

const WALL_COLORS: Record<BuildingKind, number[]> = {
  house: [0xe8d9bc, 0xd9b48f, 0xc9d3d9, 0xf0e6cf, 0xc5d1ad, 0xd8bfa0],
  shop: [0xf2efe6, 0xe3c9a8, 0xbfd4dc, 0xe8d0d0, 0xd6e0c4, 0xcfc6e0],
  warehouse: [0xa9b3ba, 0x9aa69b, 0xb8a58c, 0x8fa0ad, 0xb0aca2, 0x9c9c94],
  office: [0x9fb6c9, 0xa8b8b0, 0xb5c2cf, 0x8fa7bd, 0xc2c9d1, 0x9db0a8],
  apartment: [0xece7dc, 0xdfe5ea, 0xe8ddd0, 0xd5dde0, 0xefe9e0, 0xdcd6cc],
};
const FLOOR_COLORS: Record<BuildingKind, number> = { house: 0xb08a5e, shop: 0xc9c4b8, warehouse: 0x8c8c86, office: 0xa7adb3, apartment: 0xc2a27c };
const ROOF_COLORS = [0x8c3b2e, 0x4a5a6a, 0x6b4c3a, 0x3f5e4a, 0x7a6a55, 0x5a4a6a];
const AWNING_COLORS = [0xd9534f, 0x2f7fbf, 0x3fa34d, 0xe8a33d, 0x8e5bb5, 0x2aa198];

/** 외벽 텍스처: 창 4칸 × 2층 = 8가지 변형(유리색·커튼·블라인드가 칸마다 다름, RC-032). 가장자리는 흰색 → 정점 색으로 물들인다 */
const FACADE_COLS = 4;
const FACADE_ROWS = 2;
const GLASS = ['#3b4d5c', '#33495a', '#4a5f6e', '#2e4250', '#55697a', '#3d5566', '#2b3d4a', '#465c6c'];
const CURTAIN = ['#d9c9a3', '#c9d6e0', '#e0b8a8', '#cfd8b8'];
/** 유리 한 장: 칸 번호 v 에 따라 색·반사·커튼/블라인드 */
function glassPane(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, v: number): void {
  g.fillStyle = GLASS[v % GLASS.length]!;
  g.fillRect(x, y, w, h);
  if (v % 3 === 1) {
    g.fillStyle = CURTAIN[(v >> 1) % CURTAIN.length]!;
    g.fillRect(x, y, w, h * 0.45);
  } else if (v % 4 === 3) {
    g.fillStyle = 'rgba(220,225,230,0.55)';
    for (let k = y + 2; k < y + h * 0.7; k += 3) g.fillRect(x, k, w, 1);
  }
  g.fillStyle = `rgba(255,255,255,${0.06 + (v % 5) * 0.03})`;
  g.beginPath();
  g.moveTo(x + w * 0.15, y + h);
  g.lineTo(x + w * 0.45, y);
  g.lineTo(x + w * 0.62, y);
  g.lineTo(x + w * 0.32, y + h);
  g.fill();
}

interface Facade {
  tex: THREE.CanvasTexture;
  /** 한 칸의 가로 폭(m) */
  bay: number;
}

function facade(draw: (g: CanvasRenderingContext2D, s: number, v: number) => void, bay: number): Facade {
  const s = 64;
  const cv = document.createElement('canvas');
  cv.width = s * FACADE_COLS;
  cv.height = s * FACADE_ROWS;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, cv.width, cv.height);
  for (let v = 0; v < FACADE_COLS * FACADE_ROWS; v++) {
    g.save();
    g.translate((v % FACADE_COLS) * s, Math.floor(v / FACADE_COLS) * s);
    draw(g, s, v);
    g.restore();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return { tex, bay };
}

function makeFacades(): Record<BuildingKind, Facade> {
  return {
    house: facade((g, _s, v) => {
      g.fillStyle = v % 2 ? '#8a7a66' : '#f1ece2';
      g.fillRect(18, 18, 28, 26);
      glassPane(g, 21, 21, 22, 20, v);
      g.fillStyle = v % 2 ? '#8a7a66' : '#f1ece2';
      g.fillRect(31, 21, 2, 20);
      if (v % 4 === 0) {
        // 덧창
        g.fillStyle = ['#5a7a5a', '#7a4a3a', '#4a5f7a'][v % 3]!;
        g.fillRect(12, 18, 6, 26);
        g.fillRect(46, 18, 6, 26);
      }
    }, 2.8),
    shop: facade((g, _s, v) => {
      g.fillStyle = '#5d6b75';
      g.fillRect(8, 16, 48, 36);
      glassPane(g, 10, 18, 44, 32, v + 2);
    }, 3.2),
    warehouse: facade((g, s, v) => {
      g.fillStyle = 'rgba(0,0,0,0.12)';
      for (let x = 0; x < s; x += 8) g.fillRect(x, 0, 3, s);
      // RC-096: 위 테두리 띠 + 높은 창(틀 포함, 예전 24×7 → 36×11) + 아래 진한 받침 띠 — 밋밋한 줄무늬 벽에 위아래 구분
      g.fillStyle = 'rgba(0,0,0,0.22)';
      g.fillRect(0, 0, s, 3);
      g.fillStyle = '#4a5157';
      g.fillRect(12, 6, 40, 15);
      glassPane(g, 14, 8, 36, 11, v);
      g.fillStyle = '#4a5157';
      g.fillRect(31, 8, 2, 11);
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.fillRect(0, s - 7, s, 7);
    }, 4),
    office: facade((g, _s, v) => {
      g.fillStyle = '#2f4458';
      g.fillRect(3, 10, 58, 44);
      glassPane(g, 5, 12, 54, 40, v * 3);
      g.fillStyle = 'rgba(255,255,255,0.18)';
      g.fillRect(3, 10, 58, 4);
    }, 2.2),
    apartment: facade((g, _s, v) => {
      glassPane(g, 14, 14, 36, 28, v + 1);
      g.fillStyle = v % 3 === 2 ? '#7d868d' : '#9aa3aa';
      g.fillRect(6, 44, 52, 4);
      g.fillRect(6, 44, 3, 14);
      g.fillRect(55, 44, 3, 14);
    }, 3),
  };
}

function colorize(geo: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const n = geo.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/** 벽 조각: 옆면 UV 를 (면 폭 / 칸 폭, 높이 / 층높이) 로 늘려 창문이 층마다 반복되게. 윗면·아랫면은 텍스처 모서리(벽색) */
function wallPiece(o: Extract<Obstacle, { shape: 'box' }>, b: Building, f: Facade): THREE.BufferGeometry {
  const w = o.hw * 2;
  const d = o.hd * 2;
  const h = o.h - o.y0;
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const rowH = b.kind === 'warehouse' ? b.h : b.floorH;
  const v0 = (o.y0 - (b.base ?? 0)) / rowH;
  // 면 순서: +x, -x, +y, -y, +z, -z (각 4정점)
  for (let face = 0; face < 6; face++) {
    for (let k = 0; k < 4; k++) {
      const i = face * 4 + k;
      if (face === 2 || face === 3) {
        uv.setXY(i, 0.01, 0.01);
        continue;
      }
      const width = face < 2 ? d : w;
      uv.setXY(i, (uv.getX(i) * Math.max(1, Math.round(width / f.bay))) / FACADE_COLS, (v0 + uv.getY(i) * (h / rowH)) / FACADE_ROWS);
    }
  }
  geo.translate(o.x, o.y0 + h / 2, o.z);
  return colorize(geo.toNonIndexed(), wallColor(b));
}

/** 벽 색: 종류별 6색 × 건물마다 밝기 ±8% (위치로 정해 늘 같다, RC-032) */
function wallColor(b: Building): number {
  const k = ((Math.abs(Math.round(b.x * 7 + b.z * 13)) % 9) / 8) * 0.16 + 0.92;
  return new THREE.Color(WALL_COLORS[b.kind][b.style % 6]!).multiplyScalar(k).getHex();
}

/** 입구 표시 (RC-032): 문틀(양옆 기둥 + 위 가로대) + 문 앞 얇은 발판. 판정 없음 — 발판은 5cm 라 발이 묻히지 않는다 */
function entrance(b: Building, lintel: { x: number; z: number; w: number; h: number }, out: THREE.BufferGeometry[]): void {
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
    out.push(box(px, by + (lintel.h + 0.1) / 2, pz, alongX ? 0.16 : 0.12, lintel.h + 0.1, alongX ? 0.12 : 0.16, frame));
  }
  const bw = lintel.w + 0.32;
  out.push(box(fx + nx * 0.03, by + lintel.h + 0.08, fz + nz * 0.03, alongX ? bw : 0.12, 0.16, alongX ? 0.12 : bw, frame));
  const sw = lintel.w + 0.6;
  out.push(box(fx + nx * 0.45, by + 0.025, fz + nz * 0.45, alongX ? sw : 0.9, 0.05, alongX ? 0.9 : sw, 0x9a948a));
}

function box(x: number, y: number, z: number, w: number, h: number, d: number, color: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.deleteAttribute('uv');
  geo.translate(x, y, z);
  return colorize(geo.toNonIndexed(), color);
}

/** 경사로(계단): 쐐기 모양 + 계단 줄무늬 대신 단색 */
function rampPiece(o: Extract<Obstacle, { shape: 'ramp' }>, color: number): THREE.BufferGeometry {
  // 로컬: a 축(경사 방향, -ha~ha), c 축(폭, -hc~hc). up=+1 이면 +a 쪽이 높다
  const ha = o.axis === 'x' ? o.hw : o.hd;
  const hc = o.axis === 'x' ? o.hd : o.hw;
  const lo = o.y0;
  const hi = o.h;
  const aLo = -ha * o.up;
  const aHi = ha * o.up;
  const P = (a: number, c: number, y: number): [number, number, number] => (o.axis === 'x' ? [o.x + a, y, o.z + c] : [o.x + c, y, o.z + a]);
  const v = {
    l0: P(aLo, -hc, lo),
    l1: P(aLo, hc, lo),
    h0: P(aHi, -hc, lo),
    h1: P(aHi, hc, lo),
    t0: P(aHi, -hc, hi),
    t1: P(aHi, hc, hi),
  };
  const tris: [number, number, number][][] = [
    [v.l0, v.t0, v.t1], [v.l0, v.t1, v.l1], // 경사면
    [v.h0, v.t1, v.t0], [v.h0, v.h1, v.t1], // 높은 쪽 끝면
    [v.l0, v.h0, v.t0], // 옆면
    [v.l1, v.t1, v.h1],
    [v.l0, v.l1, v.h1], [v.l0, v.h1, v.h0], // 바닥
  ];
  const pos = new Float32Array(tris.length * 9);
  tris.forEach((t, i) => t.forEach((p, k) => pos.set(p, i * 9 + k * 3)));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  // 감는 방향이 뒤집힌 면도 보이게 양면 재질을 쓰지 않고, 법선이 아래를 보면 뒤집는다 (바닥 제외 위로)
  return colorize(geo, color);
}

/** 박공지붕: 긴 쪽을 따라 용마루가 놓인 삼각기둥 */
function gableRoof(b: Building, rise: number, color: number): THREE.BufferGeometry {
  const alongX = b.axis === 'x';
  const len = (alongX ? b.hw : b.hd) * 2 + 0.6;
  const span = (alongX ? b.hd : b.hw) + 0.4;
  const shape = new THREE.Shape();
  shape.moveTo(-span, 0);
  shape.lineTo(span, 0);
  shape.lineTo(0, rise);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
  geo.deleteAttribute('uv');
  geo.translate(0, 0, -len / 2);
  if (alongX) geo.rotateY(Math.PI / 2);
  geo.translate(b.x, (b.base ?? 0) + b.h, b.z);
  return colorize(geo.toNonIndexed(), color);
}

/** 짧은 축 c, 긴 축 a 좌표 → 월드 */
function abToWorld(b: Building, a: number, c: number): { x: number; z: number } {
  return b.axis === 'x' ? { x: b.x + a, z: b.z + c } : { x: b.x + c, z: b.z + a };
}

function extras(b: Building, out: THREE.BufferGeometry[]): void {
  const roofColor = ROOF_COLORS[b.style % ROOF_COLORS.length]!;
  const hA = b.axis === 'x' ? b.hw : b.hd;
  const hB = b.axis === 'x' ? b.hd : b.hw;
  const door = b.doors[0];
  switch (b.kind) {
    case 'house':
      out.push(gableRoof(b, roofRise(b), roofColor));
      if (b.style % 3 === 0) {
        const p = abToWorld(b, hA * 0.5, -b.front * hB * 0.25);
        out.push(box(p.x, (b.base ?? 0) + b.h + roofRise(b), p.z, 0.6, 1.6, 0.6, 0x7d6b5d)); // 굴뚝
      }
      break;
    case 'shop':
      if (door) {
        // 문 위 차양 (문 바깥 지점 쪽으로 튀어나옴)
        const ax = (door.ox + door.ix) / 2 + (door.ox - door.ix) * 0.36;
        const az = (door.oz + door.iz) / 2 + (door.oz - door.iz) * 0.36;
        const along = Math.min(hA * 1.6, 5);
        out.push(box(ax, (b.base ?? 0) + 3.1, az, b.axis === 'x' ? along : 1.4, 0.18, b.axis === 'x' ? 1.4 : along, AWNING_COLORS[b.style % AWNING_COLORS.length]!));
      }
      break;
    case 'warehouse':
      out.push(gableRoof(b, roofRise(b), 0x6f7a80));
      break;
  }
}

/** 모든 건물 조각을 그린다: 벽은 종류별 텍스처 메시, 나머지는 정점 색 메시 하나 */
export function buildBuildingMeshes(map: MapData): THREE.Object3D[] {
  const facades = makeFacades();
  const meshes: THREE.Object3D[] = [];
  const walls = new Map<BuildingKind, THREE.BufferGeometry[]>();
  const rest: THREE.BufferGeometry[] = [];
  const lintels = new Map<number, { x: number; z: number; w: number; h: number }>();
  for (const o of map.obstacles) {
    if (o.b === undefined) continue;
    const b = map.buildings[o.b]!;
    // 문 위 벽 조각(1층 안에서 떠 있는 벽) = 문 폭·높이
    const by = b.base ?? 0;
    if (o.shape === 'box' && o.part === 'wall' && o.y0 - by > 1.5 && o.y0 - by < b.floorH - 0.01) {
      lintels.set(o.b, { x: o.x, z: o.z, w: b.axis === 'x' ? o.hw * 2 : o.hd * 2, h: o.y0 - by });
    }
    if (o.shape === 'ramp') {
      rest.push(rampPiece(o, 0x9a9087));
      continue;
    }
    if (o.shape !== 'box') continue;
    const h = o.h - o.y0;
    if (o.part === 'wall') {
      let list = walls.get(b.kind);
      if (!list) walls.set(b.kind, (list = []));
      list.push(wallPiece(o, b, facades[b.kind]));
    } else if (o.part === 'cap') {
      continue; // 박공 지붕이 대신 보인다
    } else if (o.part === 'roofbox') {
      rest.push(box(o.x, o.y0 + h / 2, o.z, o.hw * 2, h, o.hd * 2, b.kind === 'office' ? 0x8a949c : 0x9aa7b0));
    } else if (o.part === 'slab' && o.y0 < by - 0.01) {
      // 기초 받침대 (지형 — RC-082): 돌 색
      rest.push(box(o.x, o.y0 + h / 2, o.z, o.hw * 2, h, o.hd * 2, 0x8f8a80));
    } else if (o.part === 'parapet') {
      rest.push(box(o.x, o.y0 + h / 2, o.z, o.hw * 2, h, o.hd * 2, 0xb4ada2));
    } else {
      // 바닥판·지붕판: 윗면은 바닥색, 평지붕 옥상은 회색
      const top = o.part === 'roof' && FLAT_ROOF[b.kind] ? 0x8e8a84 : FLOOR_COLORS[b.kind];
      rest.push(box(o.x, o.y0 + h / 2, o.z, o.hw * 2, h, o.hd * 2, top));
    }
  }
  map.buildings.forEach((b, i) => {
    extras(b, rest);
    const l = lintels.get(i);
    if (l) entrance(b, l, rest);
  });
  for (const [kind, list] of walls) {
    const geo = mergeGeometries(list);
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: facades[kind].tex, vertexColors: true }));
    mesh.castShadow = mesh.receiveShadow = true;
    meshes.push(mesh);
  }
  for (const g of rest) if (!g.getAttribute('normal')) g.computeVertexNormals();
  const geo = mergeGeometries(rest);
  if (geo) {
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    mesh.castShadow = mesh.receiveShadow = true;
    meshes.push(mesh);
  }
  return meshes;
}
