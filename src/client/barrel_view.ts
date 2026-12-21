// 터지는 가스통 모양 (S4, RC-135): 빨간 원기둥 + 어두운 테 2줄 + 노란 경고 띠 + 뚜껑 — 기본 도형(D-005), 종류마다 InstancedMesh 하나.
// 위치는 core gas_barrels.ts 가 서버와 같은 시드로 놓은 목록. 터지면 그 칸만 크기 0 으로 숨긴다.
import * as THREE from 'three';
import type { Barrel } from '../core/gas_barrels.ts';
import { standard } from './toon.ts';
import { addHull, showHulls } from './outline.ts';

const RED = 0xc0281e;
const RIB = 0x5e1610;
const WARN = 0xe8c020;
const CAP = 0x8a1d15;

export class BarrelView {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[] = [];
  private hulls: THREE.Mesh[] = [];
  private outlineOn = false;

  /** 외곽선 (RC-140) */
  setOutline(on: boolean): void {
    this.outlineOn = on;
    if (on && !this.hulls.length && this.meshes[0]) this.hulls.push(addHull(this.meshes[0]));
    showHulls(this.hulls, on);
  }
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);

  /** 경기 시작 때 한 번 (터진 통은 hidden 에) */
  build(list: readonly Barrel[], r: number, h: number): void {
    this.clear();
    if (!list.length) return;
    const parts: { geo: THREE.BufferGeometry; color: number; rough: number }[] = [
      { geo: new THREE.CylinderGeometry(r, r, h, 16).translate(0, h / 2, 0), color: RED, rough: 0.45 },
      // 테 2줄 (몸보다 조금 굵게 — 겹쳐 얼룩지지 않게)
      { geo: mergeRibs(r * 1.04, h), color: RIB, rough: 0.6 },
      // 노란 경고 띠
      { geo: new THREE.CylinderGeometry(r * 1.02, r * 1.02, h * 0.16, 16, 1, true).translate(0, h * 0.55, 0), color: WARN, rough: 0.5 },
      // 뚜껑·주둥이
      { geo: new THREE.CylinderGeometry(r * 0.92, r * 0.92, 0.03, 16).translate(0, h + 0.015, 0), color: CAP, rough: 0.5 },
      { geo: new THREE.CylinderGeometry(r * 0.13, r * 0.13, 0.06, 8).translate(r * 0.5, h + 0.05, 0), color: 0x333333, rough: 0.4 },
    ];
    const m4 = new THREE.Matrix4();
    for (const p of parts) {
      const mat = standard({ color: p.color, roughness: p.rough, metalness: 0.3, side: THREE.DoubleSide });
      const mesh = new THREE.InstancedMesh(p.geo, mat, list.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      list.forEach((b, i) => {
        m4.makeRotationY(b.id * 1.7).setPosition(b.x, b.y, b.z);
        mesh.setMatrixAt(i, b.alive ? m4 : this.zero);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.meshes.push(mesh);
      this.group.add(mesh);
      // 몸통에만 외곽선 (테·띠는 몸에 붙어 있어 같이 둘러짐)
      if (this.meshes.length === 1 && this.outlineOn) this.hulls.push(addHull(mesh));
    }
    showHulls(this.hulls, this.outlineOn);
  }

  /** 터진 통 숨기기 (목록 순서 = 통 번호) */
  hide(id: number): void {
    for (const mesh of this.meshes) {
      if (id >= mesh.count) continue;
      mesh.setMatrixAt(id, this.zero);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  clear(): void {
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      this.group.remove(mesh);
    }
    this.meshes = [];
    for (const h of this.hulls) h.geometry.dispose();
    this.hulls = [];
  }
}

function mergeRibs(r: number, h: number): THREE.BufferGeometry {
  const a = new THREE.CylinderGeometry(r, r, 0.04, 16, 1, true).translate(0, h * 0.3, 0);
  const b = new THREE.CylinderGeometry(r, r, 0.04, 16, 1, true).translate(0, h * 0.8, 0);
  const pos = [...a.attributes.position!.array, ...b.attributes.position!.array];
  const nor = [...a.attributes.normal!.array, ...b.attributes.normal!.array];
  const ia = [...(a.index?.array ?? [])];
  const off = a.attributes.position!.count;
  const ib = [...(b.index?.array ?? [])].map((i) => i + off);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex([...ia, ...ib]);
  a.dispose();
  b.dispose();
  return g;
}
