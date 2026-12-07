/**
 * 팔 두 관절 IK (RC-024 humanoid 에서 옮김, RC-028 1인칭도 같이 씀).
 * 뼈대 약속(humanoid 와 같음): 어깨 그룹(arm) 아래로 위팔이 -y 방향, 팔꿈치 그룹(elbow)이 (0, -upper, 0)에 있고
 * 아래팔·손이 다시 -y 방향. elbow.rotation.x 가 - 이면 아래팔이 arm 의 +z 쪽으로 굽는다.
 */
import * as THREE from 'three';

export const UPPER_ARM = 0.3;
export const FOREARM = 0.295;

const _d = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const X_AXIS = new THREE.Vector3(1, 0, 0);
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

/**
 * 손(아래팔 끝)이 부모 좌표 target 에 닿게 어깨·팔꿈치를 굽힌다. 닿지 않으면 그 방향으로 쭉 편다.
 * pole: 손이 굽는 쪽(부모 좌표) — 팔꿈치는 그 반대쪽을 향한다.
 */
export function reach(arm: THREE.Object3D, elbow: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3, a = UPPER_ARM, b = FOREARM): void {
  _d.subVectors(target, arm.position);
  const L = Math.min(Math.max(_d.length(), 0.1), a + b - 0.001);
  _d.normalize();
  const bend = Math.PI - Math.acos(clamp1((a * a + b * b - L * L) / (2 * a * b)));
  const alpha = Math.acos(clamp1((a * a + L * L - b * b) / (2 * a * L)));
  // 팔의 -y 가 목표를 향하고, +z(아래팔이 굽는 쪽)는 pole 에 가깝게
  _y.copy(_d).negate();
  _z.copy(pole).addScaledVector(_y, -pole.dot(_y)).normalize();
  _x.crossVectors(_y, _z);
  _m.makeBasis(_x, _y, _z);
  arm.quaternion.setFromRotationMatrix(_m);
  arm.quaternion.multiply(_q.setFromAxisAngle(X_AXIS, alpha));
  elbow.rotation.set(-bend, 0, 0);
}
