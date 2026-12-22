/**
 * 죽는 순간 머리에서 튕겨 나가는 헬멧 (G2c-2b, 사용자 선택) — 화면 연출만.
 * 주울 수 있는 헬멧은 서버가 바닥 아이템으로 따로 떨어뜨리므로, 이건 잠깐 구르다 사라진다.
 */
import * as THREE from 'three';
import { groundHeight, type MapData } from '../core/map.ts';
import { helmetGeometry } from './helmet_models.ts';
import { addHull } from './outline.ts';
import { lambert } from './toon.ts';

/** 튕겨 나가는 세기 — 화면 연출 값(판정 아님) */
export const HELMET_POP = { side: 2.6, up: 5.2, gravity: 16, bounce: 0.45, friction: 0.6, lift: 0.06, life: 2.4, shrink: 0.4, max: 12 } as const;

export interface Pop { x: number; y: number; z: number; vx: number; vy: number; vz: number; spin: number; t: number }

/** 한 프레임 진행 (floor = 발밑 바닥 높이). 끝났으면 false */
export function stepPop(p: Pop, dt: number, floor: number): boolean {
  p.t += dt;
  p.vy -= HELMET_POP.gravity * dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.z += p.vz * dt;
  if (p.y < floor + HELMET_POP.lift) {
    p.y = floor + HELMET_POP.lift;
    p.vy = p.vy < -1 ? -p.vy * HELMET_POP.bounce : 0;
    p.vx *= HELMET_POP.friction;
    p.vz *= HELMET_POP.friction;
    p.spin *= HELMET_POP.friction;
  }
  return p.t < HELMET_POP.life;
}

export class HelmetPops {
  private readonly list: { p: Pop; mesh: THREE.Mesh; axis: THREE.Vector3; scale: THREE.Vector3 }[] = [];
  private mat: THREE.Material | null = null;
  private readonly root: THREE.Object3D;

  constructor(root: THREE.Object3D) {
    this.root = root;
  }

  /** from = 머리 위 헬멧의 월드 행렬, (dx,dz) = 맞고 날아가는 방향(0,0 이면 아무 쪽) */
  add(trait: string | null, from: THREE.Matrix4, dx: number, dz: number, outline: boolean): void {
    if (this.list.length >= HELMET_POP.max) this.root.remove(this.list.shift()!.mesh);
    this.mat ??= lambert({ vertexColors: true });
    const mesh = new THREE.Mesh(helmetGeometry(trait), this.mat);
    from.decompose(mesh.position, mesh.quaternion, mesh.scale);
    mesh.castShadow = true;
    if (outline) addHull(mesh).visible = true;
    const a = Math.hypot(dx, dz) > 1e-3 ? Math.atan2(dx, dz) : Math.random() * Math.PI * 2;
    const dir = a + (Math.random() - 0.5) * 0.8;
    const vx = Math.sin(dir) * HELMET_POP.side;
    const vz = Math.cos(dir) * HELMET_POP.side;
    this.root.add(mesh);
    this.list.push({
      p: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z, vx, vy: HELMET_POP.up, vz, spin: 9 + Math.random() * 5, t: 0 },
      mesh,
      axis: new THREE.Vector3(vz, 0.5, -vx).normalize(), // 날아가는 쪽으로 구름
      scale: mesh.scale.clone(),
    });
  }

  update(dt: number, map: MapData | null): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i]!;
      const floor = map ? groundHeight(map, e.p.x, e.p.z, 0.1, e.p.y + 0.05, 0) : 0;
      if (!stepPop(e.p, dt, floor)) {
        this.root.remove(e.mesh);
        this.list.splice(i, 1);
        continue;
      }
      e.mesh.position.set(e.p.x, e.p.y, e.p.z);
      e.mesh.rotateOnWorldAxis(e.axis, e.p.spin * dt);
      e.mesh.scale.copy(e.scale).multiplyScalar(Math.min(1, (HELMET_POP.life - e.p.t) / HELMET_POP.shrink));
    }
  }

  /** 새 경기 (장면을 비울 때) */
  clear(): void {
    for (const e of this.list) this.root.remove(e.mesh);
    this.list.length = 0;
  }
}
