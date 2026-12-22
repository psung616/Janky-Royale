/**
 * 장식 소품 (RC-032): 울타리·전봇대·드럼통·나무 상자·버스정류장. 판정 없음(몸·총알 통과) → 벽에 붙이거나 길가에만 둔다.
 * 배치는 environment.ts planProps, 여기서는 그 자리의 칸 메시(chunks.ts)에 넣는다 (RC-180). 판정 있는 바위·상자도 여기서.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Obstacle } from '../core/map.ts';
import type { BoxFaces, ChunkSet, PieceWriter, Tex } from './chunks.ts';
import { FENCE_LEN, type PropPlan } from './environment.ts';
import { COLS, facadeMaterial, LAYER, propTex } from './facades.ts';

// 장식 드럼통엔 빨강이 없다 — 빨간 통 = 터지는 가스통 (RC-135, 사용자 선택)
const BARREL_COLORS = [0x6d6f6b, 0x2f6fa8, 0x4a7a3a, 0xc9a227];

function fenceGeometry(): THREE.BufferGeometry {
  const parts = [
    new THREE.BoxGeometry(0.1, 0.95, 0.1).translate(-FENCE_LEN / 2 + 0.05, 0.475, 0),
    new THREE.BoxGeometry(0.1, 0.95, 0.1).translate(FENCE_LEN / 2 - 0.05, 0.475, 0),
    new THREE.BoxGeometry(FENCE_LEN, 0.09, 0.04).translate(0, 0.72, 0),
    new THREE.BoxGeometry(FENCE_LEN, 0.09, 0.04).translate(0, 0.38, 0),
  ];
  return mergeGeometries(parts.map((g) => g.toNonIndexed()))!;
}

function barrelGeometry(): THREE.BufferGeometry {
  const parts = [new THREE.CylinderGeometry(0.3, 0.3, 0.9, 10).translate(0, 0.45, 0)];
  for (const y of [0.3, 0.6]) parts.push(new THREE.CylinderGeometry(0.325, 0.325, 0.05, 10, 1, true).translate(0, y, 0));
  return mergeGeometries(parts)!;
}

function poleGeometry(): THREE.BufferGeometry {
  const parts = [
    new THREE.CylinderGeometry(0.1, 0.14, 7.5, 6).translate(0, 3.75, 0).toNonIndexed(),
    new THREE.BoxGeometry(1.6, 0.1, 0.1).translate(0, 7, 0).toNonIndexed(),
    new THREE.CylinderGeometry(0.05, 0.05, 0.16, 5).translate(-0.65, 7.12, 0).toNonIndexed(),
    new THREE.CylinderGeometry(0.05, 0.05, 0.16, 5).translate(0.65, 7.12, 0).toNonIndexed(),
  ];
  for (const g of parts) g.deleteAttribute('uv');
  return mergeGeometries(parts)!;
}

/** 버스정류장: 기둥 둘·지붕·표지판만 — 숨을 수 있는 벽·의자는 없다 (visual_contract.md 6장) */
function addStop(w: PieceWriter, x: number, y: number, z: number, rot: number): void {
  const m = new THREE.Matrix4().makeRotationY(rot).setPosition(x, y, z);
  const c = new THREE.Color();
  const put = (g: THREE.BufferGeometry, color: number) => w.geometry(g, m, c.set(color));
  for (const s of [-1, 1]) put(new THREE.BoxGeometry(0.1, 2.45, 0.1).translate(s * 1.3, 1.225, -0.45), 0x4a5a66);
  put(new THREE.BoxGeometry(3.1, 0.12, 1.5).translate(0, 2.5, -0.05), 0x2aa198);
  put(new THREE.BoxGeometry(3.1, 0.2, 0.06).translate(0, 2.46, 0.7), 0xf3ead6);
  put(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 6).translate(2.1, 1.3, 0.3), 0x4a5a66);
  // 표지판: 앞뒤로 그림
  const t = propTex('busTop');
  const q = new THREE.Vector3();
  const P = (a: number, h: number, d: number): [number, number, number] => {
    q.set(a, h, d).applyMatrix4(m);
    return [q.x, q.y, q.z];
  };
  w.quad(P(1.7, 2, 0.36), P(2.5, 2, 0.36), P(2.5, 2.8, 0.36), P(1.7, 2.8, 0.36), 0xffffff, t);
  w.quad(P(2.5, 2, 0.24), P(1.7, 2, 0.24), P(1.7, 2.8, 0.24), P(2.5, 2.8, 0.24), 0xffffff, t);
}

/** 판정 있는 바위·나무 상자(지도 장애물)도 같은 칸 메시에 */
export function addRocksAndCrates(obstacles: readonly Obstacle[], set: ChunkSet): void {
  const rock = new THREE.DodecahedronGeometry(1, 0);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const c = new THREE.Color();
  for (const o of obstacles) {
    if (o.type === 'rock' && o.shape === 'circle') {
      const h = o.h - o.y0;
      m.compose(new THREE.Vector3(o.x, o.y0 + h * 0.35, o.z), q.setFromAxisAngle(UP, o.style * 1.3), new THREE.Vector3(o.r, h * 0.7, o.r));
      set.at(o.x, o.z).geometry(rock, m, c.set(0x8d8d86).multiplyScalar(shade(o.x, o.z)));
    } else if (o.type === 'crate' && o.shape === 'box') {
      set.at(o.x, o.z).box(o.x - o.hw, o.y0, o.z - o.hd, o.x + o.hw, o.h, o.z + o.hd, c.set(0xb8854a).multiplyScalar(shade(o.x, o.z)).getHex(), woodFaces(o.style));
    }
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const shade = (x: number, z: number) => 0.9 + (Math.abs(Math.round(x * 3 + z * 5)) % 5) * 0.05;
/** 나무 상자 여섯 면: 한 면에 널빤지 무늬 한 칸 */
function woodFaces(i: number): BoxFaces {
  const u = (Math.abs(i) % COLS) / COLS;
  const e = 0.004;
  const t: Tex = { layer: LAYER.wood, u0: u + e, u1: u + 1 / COLS - e, v0: e, v1: 0.5 - e };
  return [t, t, t, t, t, t];
}

/** height = 땅 높이 (지형 — RC-082, 없으면 평지) */
export function addProps(plan: PropPlan, set: ChunkSet, height: (x: number, z: number) => number = () => 0): void {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const c = new THREE.Color();
  const fence = fenceGeometry();
  const pole = poleGeometry();
  const barrel = barrelGeometry();
  const at = (x: number, z: number, rot: number) => m.compose(new THREE.Vector3(x, height(x, z), z), q.setFromAxisAngle(UP, rot), ONE);
  for (const f of plan.fences) set.at(f.x, f.z).geometry(fence, at(f.x, f.z, f.rot), c.set(0xf0e6d0).multiplyScalar(shade(f.x, f.z)));
  for (const f of plan.poles) set.at(f.x, f.z).geometry(pole, at(f.x, f.z, f.rot), c.set(0x6e5a44));
  for (const f of plan.barrels) set.at(f.x, f.z).geometry(barrel, at(f.x, f.z, 0), c.set(BARREL_COLORS[f.color % BARREL_COLORS.length]!));
  const box = new THREE.BoxGeometry(0.8, 0.8, 0.8).translate(0, 0.4, 0);
  const uv = box.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / COLS, uv.getY(i) / 2);
  for (const f of plan.boxes) {
    m.compose(new THREE.Vector3(f.x, height(f.x, f.z), f.z), q.setFromAxisAngle(UP, f.rot), new THREE.Vector3(f.s, f.s, f.s));
    set.at(f.x, f.z).geometry(box, m, c.set(0xb8854a).multiplyScalar(shade(f.x, f.z)), LAYER.wood);
  }
  for (const f of plan.stops) addStop(set.at(f.x, f.z), f.x, height(f.x, f.z), f.z, f.rot);
}

/** 칸마다 메시 하나 */
export function chunkMeshes(set: ChunkSet): THREE.Mesh[] {
  const mat = facadeMaterial();
  return set.list.map((w) => {
    const mesh = new THREE.Mesh(w.toGeometry(), mat);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  });
}
