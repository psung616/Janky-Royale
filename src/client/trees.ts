/**
 * 나무 4종 (RC-032): 원뿔 침엽수 · 3단 침엽수 · 둥근 활엽수 · 덩어리 활엽수. 위치·판정은 서버 지도 그대로(줄기 원기둥), 모양만 클라이언트.
 * - 모양은 서버가 주는 style 로 고르고, 크기 ±10%·회전·색은 위치로 정한다(모두에게 같게)
 * - 섬을 TREE_CHUNK 칸으로 나눠 칸·종류마다 InstancedMesh → 화면 밖 칸은 그리지 않는다
 * - 카메라와 캐릭터 사이를 잎이 가리면 그 나무 잎만 숨기고 반투명 복사본을 그린다(최대 4그루, RC-026 기능 이어받음)
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Obstacle } from '../core/map.ts';
import { TREE_KINDS, treeJitter, treeKind } from './environment.ts';
import { keepPostKind } from './outline.ts';
import { lambert } from './toon.ts';

export const TREE_CHUNK = 800;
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
  { cone: false, cy: 0.64, r: 0.29, bottom: 0.35, top: 0.93 },
  { cone: false, cy: 0.67, r: 0.3, bottom: 0.38, top: 0.95 },
];
/** 줄기: 굵기 배율·높이(나무 높이 1 기준) */
const TRUNK = [
  { w: 1, h: 0.4 },
  { w: 1, h: 0.36 },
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
  geo.computeVertexNormals();
  return geo;
}

function leafGeometry(kind: number): THREE.BufferGeometry {
  const cone = (r: number, h: number, cy: number) => new THREE.ConeGeometry(r, h, 7).translate(0, cy, 0);
  const ball = (r: number, x: number, y: number, z: number, detail: number) => lumpy(new THREE.IcosahedronGeometry(r, detail), 0.09).translate(x, y, z);
  switch (kind) {
    case 0:
      return cone(0.28, 0.75, 0.62);
    case 1:
      return mergeGeometries([cone(0.3, 0.38, 0.42), cone(0.24, 0.32, 0.62), cone(0.17, 0.28, 0.82)])!;
    case 2:
      return ball(0.27, 0, 0.64, 0, 1);
    default:
      return mergeGeometries([ball(0.22, 0, 0.62, 0, 0), ball(0.17, 0.13, 0.72, 0.06, 0), ball(0.16, -0.11, 0.74, -0.08, 0)])!;
  }
}

interface TreeInfo {
  x: number;
  z: number;
  /** 밑동 높이 (지형 — RC-082) */
  y: number;
  /** 실제 크기 배율 = 서버 높이 × 흔들림 */
  h: number;
  kind: number;
}
interface Slot {
  mesh: THREE.InstancedMesh;
  idx: number;
  matrix: THREE.Matrix4;
}

export class Trees {
  readonly root = new THREE.Group();
  private readonly info: TreeInfo[] = [];
  private readonly slots: Slot[] = [];
  private faded = new Set<number>();
  private readonly ghosts: THREE.Mesh[] = [];
  private readonly ghostMat = keepPostKind(lambert({ color: 0x4d8f3f, transparent: true, opacity: 0.28, depthWrite: false }));
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(trees: Extract<Obstacle, { shape: 'circle' }>[], half: number) {
    const leafGeo = Array.from({ length: TREE_KINDS }, (_, k) => leafGeometry(k));
    const trunkGeo = new THREE.CylinderGeometry(0.035, 0.05, 1, 6).translate(0, 0.5, 0);
    const leafMat = [
      lambert({ color: 0xffffff }),
      lambert({ color: 0xffffff, flatShading: true }),
    ];
    const trunkMat = lambert({ color: 0x6b4a2f });
    // 칸·종류별로 나눈다
    const per = Math.ceil((half * 2) / TREE_CHUNK);
    const groups = new Map<number, number[]>();
    trees.forEach((t, i) => {
      const j = treeJitter(t.x, t.z);
      this.info.push({ x: t.x, z: t.z, y: t.y0, h: (t.h - t.y0) * j.s, kind: treeKind(t.style) });
      const cx = Math.min(per - 1, Math.floor((t.x + half) / TREE_CHUNK));
      const cz = Math.min(per - 1, Math.floor((t.z + half) / TREE_CHUNK));
      const key = cz * per + cx;
      let list = groups.get(key);
      if (!list) groups.set(key, (list = []));
      list.push(i);
    });
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const c = new THREE.Color();
    for (const list of groups.values()) {
      const trunk = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
      list.forEach((ti, n) => {
        const t = this.info[ti]!;
        const tr = TRUNK[t.kind]!;
        m.compose(p.set(t.x, t.y, t.z), q.identity(), s.set(t.h * tr.w, t.h * tr.h, t.h * tr.w));
        trunk.setMatrixAt(n, m);
      });
      trunk.castShadow = true;
      trunk.computeBoundingSphere();
      this.root.add(trunk);
      for (let kind = 0; kind < TREE_KINDS; kind++) {
        const ofKind = list.filter((ti) => this.info[ti]!.kind === kind);
        if (ofKind.length === 0) continue;
        const leaves = new THREE.InstancedMesh(leafGeo[kind]!, leafMat[kind < 2 ? 0 : 1]!, ofKind.length);
        ofKind.forEach((ti, n) => {
          const t = this.info[ti]!;
          const j = treeJitter(t.x, t.z);
          m.compose(p.set(t.x, t.y, t.z), q.setFromAxisAngle(up, j.rot), s.set(t.h, t.h, t.h));
          leaves.setMatrixAt(n, m);
          const pal = COLORS[kind]!;
          c.set(pal[Math.floor(((j.shade + 1) / 2) * pal.length) % pal.length]!).multiplyScalar(1 + j.shade * 0.06);
          leaves.setColorAt(n, c);
          this.slots[ti] = { mesh: leaves, idx: n, matrix: m.clone() };
        });
        leaves.castShadow = true;
        leaves.computeBoundingSphere();
        this.root.add(leaves);
      }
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
    const dirty = new Set<THREE.InstancedMesh>();
    for (const i of this.faded) {
      if (want.has(i)) continue;
      const sl = this.slots[i];
      if (!sl) continue;
      sl.mesh.setMatrixAt(sl.idx, sl.matrix);
      dirty.add(sl.mesh);
    }
    for (const i of want) {
      if (this.faded.has(i)) continue;
      const sl = this.slots[i];
      if (!sl) continue;
      sl.mesh.setMatrixAt(sl.idx, this.zero);
      dirty.add(sl.mesh);
    }
    for (const mesh of dirty) mesh.instanceMatrix.needsUpdate = true;
    this.faded = want;
    for (const g of this.ghosts) g.visible = false;
    let n = 0;
    for (const i of want) {
      const sl = this.slots[i];
      if (!sl) continue;
      let g = this.ghosts[n];
      if (!g) {
        g = new THREE.Mesh(sl.mesh.geometry, this.ghostMat);
        g.matrixAutoUpdate = false;
        this.ghosts.push(g);
        this.root.add(g);
      }
      g.geometry = sl.mesh.geometry;
      g.matrix.copy(sl.matrix);
      g.visible = true;
      n++;
    }
  }
}
