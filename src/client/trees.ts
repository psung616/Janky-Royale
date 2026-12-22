/**
 * 나무 4종 (RC-032): 원뿔 침엽수 · 3단 침엽수 · 둥근 활엽수 · 덩어리 활엽수. 위치·판정은 서버 지도 그대로(줄기 원기둥), 모양만 클라이언트.
 * - 모양은 서버가 주는 style 로 고르고, 크기 ±10%·회전·색은 위치로 정한다(모두에게 같게)
 * - 섬을 칸으로 나눠 칸마다 줄기·잎을 한 메시로 굽는다 → 화면 밖 칸은 그리지 않고, 칸 하나 = 그리기 한 번 (RC-180)
 * - 카메라와 캐릭터 사이를 잎이 가리면 그 나무 잎만 숨기고 반투명 복사본을 그린다(최대 4그루, RC-026 기능 이어받음)
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Obstacle } from '../core/map.ts';
import { CHUNKS_PER_SIDE } from './chunks.ts';
import { TREE_KINDS, treeJitter, treeKind } from './environment.ts';
import { keepPostKind } from './outline.ts';
import { lambert } from './toon.ts';

const MAX_FADED = 4;

/** 잎 모양(나무 높이 1 기준): 원뿔이면 bottom~top 에서 반지름 r → 0, 공이면 중심 cy 반지름 r */
interface Canopy {
  cone: boolean;
  cy: number;
  r: number;
  bottom: number;
  top: number;
}
const CANOPY: Canopy[] = [
  { cone: true, cy: 0.62, r: 0.28, bottom: 0.245, top: 0.995 },
  { cone: true, cy: 0.6, r: 0.3, bottom: 0.23, top: 0.96 },
  { cone: false, cy: 0.66, r: 0.29, bottom: 0.36, top: 0.94 },
  { cone: false, cy: 0.67, r: 0.3, bottom: 0.38, top: 0.95 },
];
/** 줄기: 굵기 배율·높이(나무 높이 1 기준) */
const TRUNK = [
  { w: 1, h: 0.42 },
  { w: 1, h: 0.42 },
  { w: 1.35, h: 0.5 },
  { w: 1.25, h: 0.52 },
];
const COLORS = [
  [0x356f38, 0x3f7d3a, 0x2f6634],
  [0x2f6a3a, 0x3a7640, 0x2a5e35],
  [0x5a9a3f, 0x6aa84a, 0x4f8f3a, 0x82a646],
  [0x4d8f3f, 0x5f9e45, 0x6c9c3e, 0x447f38],
];

/** 꼭짓점 위치로 정한 작은 흔들림 (같은 위치 = 같은 값 → 면이 갈라지지 않는다) */
function lumpy(geo: THREE.BufferGeometry, amount: number): THREE.BufferGeometry {
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    const k = 1 + (n - Math.floor(n) - 0.5) * 2 * amount;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  return geo;
}

/** 층진 침엽수 한 층: 끝이 들쭉날쭉한 치마 모양 원뿔 + 안쪽으로 오목한 밑면 */
function tier(out: number[], bottom: number, top: number, r: number, seed: number, N: number): void {
  const ring: [number, number, number][] = [];
  for (let i = 0; i < N; i++) {
    const a = ((i + (seed % 3) / 3) / N) * Math.PI * 2;
    const k = i % 2 ? 0.8 : 1;
    ring.push([Math.cos(a) * r * k, bottom + (i % 2 ? 0.028 : -0.012), Math.sin(a) * r * k]);
  }
  for (let i = 0; i < N; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % N]!;
    out.push(0, top, 0, ...q, ...p);
    out.push(0, bottom + (top - bottom) * 0.22, 0, ...p, ...q);
  }
}

/** 잎 모양 (나무 높이 1 기준). 정점마다 법선·밝기를 넣는다 — 아래는 어둡고 위는 밝게 */
interface Shape {
  pos: Float32Array;
  nor: Float32Array;
  /** 정점 밝기 배율 */
  lum: Float32Array;
}

/** lite = 낮음(휴대폰): 층·덩어리를 줄여 한 그루 50~75삼각형 (수송기에서는 1,500그루가 한꺼번에 보인다) */
function leafPositions(kind: number, lite: boolean): number[] {
  const out: number[] = [];
  const N = lite ? 6 : 9;
  const ball = (r: number, x: number, y: number, z: number, detail: number) => {
    const g = lumpy(new THREE.IcosahedronGeometry(r, detail), 0.1).translate(x, y, z);
    const p = (g.index ? g.toNonIndexed() : g).getAttribute('position');
    for (let i = 0; i < p.count; i++) out.push(p.getX(i), p.getY(i), p.getZ(i));
  };
  switch (kind) {
    case 0:
      if (lite) {
        tier(out, 0.24, 0.64, 0.28, 0, N);
        tier(out, 0.47, 0.83, 0.21, 1, N);
        tier(out, 0.69, 0.995, 0.135, 2, N);
        break;
      }
      tier(out, 0.24, 0.56, 0.28, 0, N);
      tier(out, 0.41, 0.71, 0.23, 1, N);
      tier(out, 0.57, 0.85, 0.175, 2, N);
      tier(out, 0.72, 0.995, 0.12, 0, N);
      break;
    case 1:
      tier(out, 0.24, 0.64, 0.3, 1, N);
      tier(out, 0.48, 0.82, 0.235, 2, N);
      tier(out, 0.69, 0.96, 0.16, 0, N);
      break;
    case 2:
      ball(lite ? 0.25 : 0.235, 0, 0.62, 0, lite ? 0 : 1);
      ball(0.14, 0.15, 0.7, 0.06, 0);
      ball(0.13, -0.13, 0.74, 0.07, 0);
      if (!lite) ball(0.12, 0.01, 0.8, -0.09, 0);
      break;
    default:
      ball(0.18, 0.02, 0.58, 0.02, 0);
      ball(0.15, 0.15, 0.68, 0.05, 0);
      ball(0.145, -0.13, 0.7, -0.06, 0);
      if (lite) break;
      ball(0.14, 0.02, 0.8, 0.03, 0);
      ball(0.1, -0.05, 0.6, 0.17, 0);
  }
  return out;
}

function shapeOf(pos: number[], kind: number): Shape {
  const n = pos.length / 3;
  const nor = new Float32Array(pos.length);
  const lum = new Float32Array(n);
  const cn = CANOPY[kind]!;
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const C = new THREE.Vector3();
  const N = new THREE.Vector3();
  const R = new THREE.Vector3();
  for (let f = 0; f < n; f += 3) {
    A.fromArray(pos, f * 3);
    B.fromArray(pos, f * 3 + 3);
    C.fromArray(pos, f * 3 + 6);
    N.crossVectors(B.clone().sub(A), C.clone().sub(A)).normalize();
    const under = cn.cone && N.y < 0; // 층의 밑면
    for (let k = 0; k < 3; k++) {
      const v = [A, B, C][k]!;
      // 면 법선과 둥근 법선을 섞는다: 면이 조각조각 갈라져 보이지 않고 덩어리로 명암이 진다
      if (cn.cone) R.set(v.x, 0.35 * Math.hypot(v.x, v.z) + 0.03, v.z);
      else R.set(v.x, v.y - cn.cy, v.z);
      R.normalize();
      const m = under ? N.clone() : N.clone().lerp(R, cn.cone ? 0.4 : 0.55).normalize();
      m.toArray(nor, (f + k) * 3);
      const h = Math.max(0, Math.min(1, (v.y - cn.bottom) / (cn.top - cn.bottom)));
      // 침엽수는 층마다 안쪽(윗층에 덮인 곳)이 어둡고 끝이 밝다 → 층이 또렷하게 갈라진다
      const tip = cn.cone ? 0.62 + 0.52 * Math.min(1, Math.hypot(v.x, v.z) / (cn.r * (1.02 - h) + 0.02)) : 0;
      lum[f + k] = under ? 0.5 : cn.cone ? (v.y > cn.top - 0.01 ? 1.12 : tip) : 0.78 + 0.36 * h;
    }
  }
  return { pos: new Float32Array(pos), nor, lum };
}

/** 줄기: 밑동이 벌어진 6각 기둥. 활엽수는 가지 하나 */
function trunkShape(kind: number, lite: boolean): Shape {
  const t = TRUNK[kind]!;
  const parts: THREE.BufferGeometry[] = [];
  const cyl = (r0: number, r1: number, y0: number, y1: number) => new THREE.CylinderGeometry(r1, r0, y1 - y0, 6, 1, true).translate(0, (y0 + y1) / 2, 0);
  if (lite) parts.push(cyl(0.052 * t.w, 0.032 * t.w, -0.02, t.h));
  else parts.push(cyl(0.062 * t.w, 0.042 * t.w, -0.02, 0.07), cyl(0.042 * t.w, 0.032 * t.w, 0.07, t.h));
  if (kind >= 2 && !lite) parts.push(new THREE.CylinderGeometry(0.014, 0.02, 0.2, 4, 1, true).translate(0, 0.1, 0).rotateZ(-0.85).translate(0.015, 0.3, 0));
  const g = mergeGeometries(parts)!.toNonIndexed();
  const p = g.getAttribute('position');
  const lum = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) lum[i] = 0.8 + 0.4 * Math.min(1, Math.max(0, p.getY(i)) / 0.35);
  return { pos: new Float32Array(p.array), nor: new Float32Array(g.getAttribute('normal').array), lum };
}

interface TreeInfo {
  x: number;
  z: number;
  /** 밑동 높이 (지형 — RC-082) */
  y: number;
  /** 실제 크기 배율 = 서버 높이 × 흔들림 */
  h: number;
  kind: number;
  rot: number;
  color: THREE.Color;
}
/** 칸 메시 안에서 이 나무 잎이 차지한 정점 */
interface Slot {
  mesh: THREE.Mesh;
  start: number;
  /** 숨기기 전 위치값 */
  keep: Float32Array | null;
}

export class Trees {
  readonly root = new THREE.Group();
  private readonly info: TreeInfo[] = [];
  private readonly slots: Slot[] = [];
  private faded = new Set<number>();
  private readonly ghosts: THREE.Mesh[] = [];
  private readonly ghostMat = keepPostKind(lambert({ color: 0x4d8f3f, transparent: true, opacity: 0.28, depthWrite: false }));
  private readonly leaves: Shape[];
  private readonly ghostGeo: THREE.BufferGeometry[] = [];

  constructor(trees: Extract<Obstacle, { shape: 'circle' }>[], half: number, sides = CHUNKS_PER_SIDE, lite = false) {
    this.leaves = Array.from({ length: TREE_KINDS }, (_, k) => shapeOf(leafPositions(k, lite), k));
    const trunks = Array.from({ length: TREE_KINDS }, (_, k) => trunkShape(k, lite));
    const mat = lambert({ vertexColors: true });
    // 칸별로 나눈다: 줄기·잎·네 종류가 한 메시 → 칸 하나 = 그리기 한 번 (RC-180)
    const size = (half * 2) / sides;
    const cell = (v: number) => Math.max(0, Math.min(sides - 1, Math.floor((v + half) / size)));
    const groups = new Map<number, number[]>();
    trees.forEach((t, i) => {
      const j = treeJitter(t.x, t.z);
      const kind = treeKind(t.style);
      const pal = COLORS[kind]!;
      const color = new THREE.Color(pal[Math.floor(((j.shade + 1) / 2) * pal.length) % pal.length]!).multiplyScalar(1 + j.shade * 0.06);
      this.info.push({ x: t.x, z: t.z, y: t.y0, h: (t.h - t.y0) * j.s, kind, rot: j.rot, color });
      const key = cell(t.z) * sides + cell(t.x);
      let list = groups.get(key);
      if (!list) groups.set(key, (list = []));
      list.push(i);
    });
    const bark = new THREE.Color(0x6b4a2f);
    for (const list of groups.values()) {
      let nv = 0;
      for (const ti of list) nv += (trunks[this.info[ti]!.kind]!.pos.length + this.leaves[this.info[ti]!.kind]!.pos.length) / 3;
      const pos = new Float32Array(nv * 3);
      const nor = new Int8Array(nv * 4);
      const col = new Uint8Array(nv * 4);
      let at = 0;
      const put = (s: Shape, t: TreeInfo, c: THREE.Color) => {
        const cs = Math.cos(t.rot);
        const sn = Math.sin(t.rot);
        for (let i = 0; i < s.lum.length; i++, at++) {
          const x = s.pos[i * 3]!;
          const z = s.pos[i * 3 + 2]!;
          pos[at * 3] = t.x + (x * cs + z * sn) * t.h;
          pos[at * 3 + 1] = t.y + s.pos[i * 3 + 1]! * t.h;
          pos[at * 3 + 2] = t.z + (z * cs - x * sn) * t.h;
          const nx = s.nor[i * 3]!;
          const nz = s.nor[i * 3 + 2]!;
          nor[at * 4] = Math.round((nx * cs + nz * sn) * 127);
          nor[at * 4 + 1] = Math.round(s.nor[i * 3 + 1]! * 127);
          nor[at * 4 + 2] = Math.round((nz * cs - nx * sn) * 127);
          const l = s.lum[i]! * 255;
          col[at * 4] = Math.min(255, c.r * l);
          col[at * 4 + 1] = Math.min(255, c.g * l);
          col[at * 4 + 2] = Math.min(255, c.b * l);
          col[at * 4 + 3] = 255;
        }
      };
      const geo = new THREE.BufferGeometry();
      const mesh = new THREE.Mesh(geo, mat);
      for (const ti of list) {
        const t = this.info[ti]!;
        put(trunks[t.kind]!, t, bark);
        this.slots[ti] = { mesh, start: at, keep: null };
        put(this.leaves[t.kind]!, t, t.color);
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
      geo.computeBoundingSphere();
      mesh.castShadow = true;
      this.root.add(mesh);
    }
  }

  /** 점 (x,y,z) 가 나무 ti 의 잎 안인가 (여유 0.25m) */
  private inCanopy(ti: number, x: number, wy: number, z: number): boolean {
    const t = this.info[ti]!;
    const y = wy - t.y;
    const cn = CANOPY[t.kind]!;
    const d2 = (x - t.x) ** 2 + (z - t.z) ** 2;
    if (cn.cone) {
      const top = t.h * cn.top;
      const bottom = t.h * cn.bottom;
      if (y < bottom - 0.2 || y > top) return false;
      const r = t.h * cn.r * ((top - y) / (top - bottom)) + 0.25;
      return d2 < r * r;
    }
    const r = t.h * cn.r + 0.25;
    return d2 + (y - t.h * cn.cy) ** 2 < r * r;
  }

  /** 카메라가 잎 속에 있거나 카메라~캐릭터 사이를 잎이 가리면 그 나무 잎을 반투명하게 */
  fade(cam: { x: number; y: number; z: number } | null, pivot: { x: number; y: number; z: number } | null): void {
    const want = new Set<number>();
    if (cam && pivot) {
      const pts = [0, 0.25, 0.5, 0.75].map((t) => ({ x: cam.x + (pivot.x - cam.x) * t, y: cam.y + (pivot.y - cam.y) * t, z: cam.z + (pivot.z - cam.z) * t }));
      for (let i = 0; i < this.info.length && want.size < MAX_FADED; i++) {
        const t = this.info[i]!;
        const dx = t.x - cam.x;
        const dz = t.z - cam.z;
        if (dx * dx + dz * dz > (t.h * 0.32 + 4) ** 2) continue;
        if (pts.some((q) => this.inCanopy(i, q.x, q.y, q.z))) want.add(i);
      }
    }
    if (want.size === this.faded.size && [...want].every((i) => this.faded.has(i))) return;
    for (const i of this.faded) if (!want.has(i)) this.hideLeaves(i, false);
    for (const i of want) if (!this.faded.has(i)) this.hideLeaves(i, true);
    this.faded = want;
    for (const g of this.ghosts) g.visible = false;
    let n = 0;
    for (const i of want) {
      const t = this.info[i]!;
      let g = this.ghosts[n];
      if (!g) {
        g = new THREE.Mesh(undefined, this.ghostMat);
        this.ghosts.push(g);
        this.root.add(g);
      }
      g.geometry = this.ghostGeometry(t.kind);
      g.position.set(t.x, t.y, t.z);
      g.rotation.y = t.rot;
      g.scale.setScalar(t.h);
      g.visible = true;
      n++;
    }
  }

  dispose(): void {
    for (const m of this.root.children) (m as THREE.Mesh).geometry.dispose();
    for (const g of this.ghostGeo) g?.dispose();
  }

  private ghostGeometry(kind: number): THREE.BufferGeometry {
    let g = this.ghostGeo[kind];
    if (!g) {
      const s = this.leaves[kind]!;
      g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(s.pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(s.nor, 3));
      this.ghostGeo[kind] = g;
    }
    return g;
  }

  /** 칸 메시에서 이 나무 잎만 숨긴다: 정점을 한 점으로 모아 면적을 없앤다(그 구간만 다시 올림) */
  private hideLeaves(ti: number, hide: boolean): void {
    const sl = this.slots[ti];
    if (!sl) return;
    const attr = sl.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const from = sl.start * 3;
    const len = this.leaves[this.info[ti]!.kind]!.pos.length;
    if (hide) {
      sl.keep = arr.slice(from, from + len);
      const [x, y, z] = [arr[from]!, arr[from + 1]!, arr[from + 2]!];
      for (let k = 0; k < len; k += 3) arr.set([x, y, z], from + k);
    } else if (sl.keep) {
      arr.set(sl.keep, from);
      sl.keep = null;
    }
    attr.addUpdateRange(from, len);
    attr.needsUpdate = true;
  }
}
