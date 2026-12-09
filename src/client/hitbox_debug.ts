/**
 * 피격 부위 디버그 표시 (RC-056, gear_design §2.5): 개발 서버에서 주소에 `?hitbox` → 서버가 쓰는 부위 캡슐(src/core/hitbox.ts)을
 * 반투명으로 겹쳐 그려 캐릭터 모델과 맞는지 눈으로 확인한다. 머리 = 주황 · 몸통 = 초록 · 팔 = 파랑 · 다리 = 보라.
 */
import * as THREE from 'three';
import { bodyCapsules, type Capsule, type HeldShape, type HitboxConfig } from '../core/hitbox.ts';

const COLORS = [0xffa53a, 0x4cd964, 0x4aa3ff, 0xc77dff];
const MAX_PEOPLE = 24;
const MAX_CAPS = 10;
const DRAW_DIST2 = 60 * 60;

export class HitboxDebug {
  private readonly group = new THREE.Group();
  private readonly cyl: THREE.Mesh[] = [];
  private readonly endA: THREE.Mesh[] = [];
  private readonly endB: THREE.Mesh[] = [];
  private readonly caps: Capsule[] = [];
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly dir = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const mats = COLORS.map((c) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.35, depthWrite: false, wireframe: false }));
    const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
    const sphGeo = new THREE.SphereGeometry(1, 12, 8);
    for (let i = 0; i < MAX_PEOPLE * MAX_CAPS; i++) {
      const c = new THREE.Mesh(cylGeo, mats[0]);
      const a = new THREE.Mesh(sphGeo, mats[0]);
      const b = new THREE.Mesh(sphGeo, mats[0]);
      for (const m of [c, a, b]) {
        m.visible = false;
        m.renderOrder = 5;
        this.group.add(m);
      }
      this.cyl.push(c);
      this.endA.push(a);
      this.endB.push(b);
    }
    this.mats = mats;
    scene.add(this.group);
  }
  private readonly mats: THREE.MeshBasicMaterial[];

  /** 매 프레임: 가까운 사람들의 캡슐 */
  update(people: { x: number; z: number; alt: number; yaw: number; pitch: number; pose: number; held: HeldShape }[], cam: THREE.Vector3, hb: HitboxConfig): void {
    let n = 0;
    for (const p of people) {
      if ((p.x - cam.x) ** 2 + (p.z - cam.z) ** 2 > DRAW_DIST2) continue;
      if (n >= MAX_PEOPLE * MAX_CAPS - MAX_CAPS) break;
      for (const c of bodyCapsules(this.caps, p.x, p.z, p.alt, p.yaw, p.pitch, p.pose, p.held, hb)) this.place(n++, c);
    }
    for (let i = n; i < this.cyl.length; i++) this.cyl[i]!.visible = this.endA[i]!.visible = this.endB[i]!.visible = false;
  }

  private place(i: number, c: Capsule): void {
    const mat = this.mats[c.part]!;
    const cy = this.cyl[i]!;
    const a = this.endA[i]!;
    const b = this.endB[i]!;
    for (const m of [cy, a, b]) {
      m.material = mat;
      m.visible = true;
    }
    a.position.set(c.ax, c.ay, c.az);
    b.position.set(c.bx, c.by, c.bz);
    a.scale.setScalar(c.r);
    b.scale.setScalar(c.r);
    this.dir.set(c.bx - c.ax, c.by - c.ay, c.bz - c.az);
    const len = this.dir.length();
    cy.visible = len > 1e-4;
    if (!cy.visible) return;
    cy.position.set((c.ax + c.bx) / 2, (c.ay + c.by) / 2, (c.az + c.bz) / 2);
    cy.quaternion.setFromUnitVectors(this.up, this.dir.divideScalar(len));
    cy.scale.set(c.r, len, c.r);
  }
}
