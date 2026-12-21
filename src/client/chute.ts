/**
 * 낙하산 (RC-034): 반구 대신 칸이 나뉜 날개형 천 + 어깨로 이어진 줄. 사람마다 한 덩어리(드로우콜 1, 전과 같음).
 * 칸 색은 흰색과 그 사람 색을 번갈아 — 꼭짓점 색으로 칠한다. 원점 = 사람 발, 천은 위쪽(약 5m).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { lambert } from './toon.ts';

const CELLS = 9;
/** 천이 걸린 호: 가운데 높이·반지름·펼친 각 */
const ARC_Y = 5.4;
const ARC_R = 3.4;
const ARC_SPAN = 1.7; // rad
const CHORD = 2.1;
const SHOULDER_Y = 1.5;

function paint(geo: THREE.BufferGeometry, c: THREE.Color): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(arr, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  return g;
}

/** a → b 를 잇는 가는 줄 */
function line(a: THREE.Vector3, b: THREE.Vector3): THREE.BufferGeometry {
  const d = new THREE.Vector3().subVectors(b, a);
  const geo = new THREE.CylinderGeometry(0.014, 0.014, d.length(), 3, 1, true);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
  geo.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return geo;
}

/** 사람 색 color 로 칠한 낙하산 한 벌 */
export function chuteGeometry(color: number): THREE.BufferGeometry {
  const white = new THREE.Color(0xf4f4f2);
  const tint = new THREE.Color(color).lerp(white, 0.15);
  const rope = new THREE.Color(0x3a3a3a);
  const parts: THREE.BufferGeometry[] = [];
  const anchors: THREE.Vector3[] = [];
  for (let i = 0; i < CELLS; i++) {
    const a0 = -ARC_SPAN / 2 + (ARC_SPAN * i) / CELLS;
    const a1 = a0 + ARC_SPAN / CELLS;
    const am = (a0 + a1) / 2;
    const w = 2 * ARC_R * Math.sin((a1 - a0) / 2) + 0.02;
    // 가운데 칸일수록 두껍고, 앞은 둥글게(위가 볼록한 날개 단면 흉내: 앞쪽 살짝 올림)
    const th = 0.28 - Math.abs(am) * 0.08;
    const cell = new THREE.BoxGeometry(w, th, CHORD, 1, 1, 3);
    const p = cell.getAttribute('position') as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const z = p.getZ(k);
      const front = z / (CHORD / 2); // −1 뒤 ~ 1 앞
      p.setY(k, p.getY(k) + (1 - front * front) * 0.12 + (front > 0 ? front * 0.05 : 0));
    }
    cell.rotateZ(-am).translate(Math.sin(am) * ARC_R, ARC_Y - ARC_R + Math.cos(am) * ARC_R, 0);
    parts.push(paint(cell, i % 2 === 0 ? tint : white));
    if (i % 2 === 0 || i === CELLS - 1) {
      const ax = Math.sin(a1) * (ARC_R - 0.15);
      const ay = ARC_Y - ARC_R + Math.cos(a1) * (ARC_R - 0.15);
      anchors.push(new THREE.Vector3(i === CELLS - 1 ? ax : Math.sin(a0) * (ARC_R - 0.15), i === CELLS - 1 ? ay : ARC_Y - ARC_R + Math.cos(a0) * (ARC_R - 0.15), 0));
    }
  }
  // 줄: 천 아래 앞·뒤 → 같은 쪽 어깨
  for (const a of anchors) {
    const sh = new THREE.Vector3(Math.sign(a.x) * 0.22, SHOULDER_Y, 0);
    for (const dz of [-0.6, 0.6]) parts.push(paint(line(new THREE.Vector3(a.x, a.y, dz), sh), rope));
  }
  return mergeGeometries(parts)!;
}

let sharedMat: THREE.MeshLambertMaterial | THREE.MeshToonMaterial | null = null;
/** 모든 낙하산이 같이 쓰는 재질 (꼭짓점 색) */
export function chuteMaterial(): THREE.MeshLambertMaterial | THREE.MeshToonMaterial {
  if (!sharedMat) sharedMat = lambert({ vertexColors: true, side: THREE.DoubleSide });
  return sharedMat;
}
