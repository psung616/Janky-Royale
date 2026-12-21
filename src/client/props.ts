/**
 * 장식 소품 (RC-032): 울타리·전봇대·드럼통·나무 상자. 판정 없음(몸·총알 통과) → 벽에 붙이거나 길가에만 둔다.
 * 배치는 environment.ts planProps, 여기서는 종류별 InstancedMesh 하나씩.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FENCE_LEN, type PropPlan } from './environment.ts';
import { lambert } from './toon.ts';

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

function instanced(geo: THREE.BufferGeometry, color: number, count: number, set: (i: number, m: THREE.Matrix4, c: THREE.Color) => void, flat = false): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, lambert({ color: 0xffffff, flatShading: flat }), Math.max(1, count));
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    c.set(color);
    set(i, m, c);
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c);
  }
  mesh.count = count;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

/** height = 땅 높이 (지형 — RC-082, 없으면 평지) */
export function buildProps(plan: PropPlan, height: (x: number, z: number) => number = () => 0): THREE.Object3D[] {
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const s = new THREE.Vector3();
  const out: THREE.Object3D[] = [];
  const shade = (x: number, z: number) => 0.9 + (Math.abs(Math.round(x * 3 + z * 5)) % 5) * 0.05;
  out.push(
    instanced(fenceGeometry(), 0x8b6a45, plan.fences.length, (i, m, c) => {
      const f = plan.fences[i]!;
      m.compose(p.set(f.x, height(f.x, f.z), f.z), q.setFromAxisAngle(up, f.rot), one);
      c.multiplyScalar(shade(f.x, f.z));
    }),
    instanced(poleGeometry(), 0x6e5a44, plan.poles.length, (i, m) => {
      const f = plan.poles[i]!;
      m.compose(p.set(f.x, height(f.x, f.z), f.z), q.setFromAxisAngle(up, f.rot), one);
    }),
    instanced(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 10).translate(0, 0.45, 0), 0xffffff, plan.barrels.length, (i, m, c) => {
      const f = plan.barrels[i]!;
      m.compose(p.set(f.x, height(f.x, f.z), f.z), q.identity(), one);
      c.set(BARREL_COLORS[f.color % BARREL_COLORS.length]!);
    }),
    instanced(new THREE.BoxGeometry(0.8, 0.8, 0.8).translate(0, 0.4, 0), 0xa0743f, plan.boxes.length, (i, m, c) => {
      const f = plan.boxes[i]!;
      m.compose(p.set(f.x, height(f.x, f.z), f.z), q.setFromAxisAngle(up, f.rot), s.set(f.s, f.s, f.s));
      c.multiplyScalar(shade(f.x, f.z));
    }),
  );
  return out;
}
