/**
 * 3D 손맛 효과 (RC-031): 맞은 곳 파티클 · 총구 화염. 미리 만든 묶음을 돌려 쓴다(매 프레임 새로 만들지 않음).
 * - 파티클: InstancedMesh 하나(최대 PARTICLE_MAX 조각) → 드로우콜 1
 * - 총구 화염: 별 모양 스프라이트 몇 개(보일 때만 그려짐)
 */
import * as THREE from 'three';

const PARTICLE_MAX = 120;
const PARTICLE_LIFE = 0.4;
const FLASH_MAX = 6;
const FLASH_LIFE = 0.05;

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

/** 별 모양 총구 화염 텍스처 (코드로 그림) */
function flashTexture(): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,250,220,1)');
  grd.addColorStop(0.25, 'rgba(255,200,90,0.9)');
  grd.addColorStop(1, 'rgba(255,120,20,0)');
  g.fillStyle = grd;
  g.beginPath();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const r = i % 2 ? 12 : 31;
    g.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r);
  }
  g.closePath();
  g.fill();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Fx {
  readonly root = new THREE.Group();
  private readonly mesh: THREE.InstancedMesh;
  private readonly parts: Particle[] = [];
  private next = 0;
  private readonly flashes: { s: THREE.Sprite; life: number }[] = [];
  private nextFlash = 0;
  private readonly m = new THREE.Matrix4();
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly c = new THREE.Color();

  constructor() {
    const geo = new THREE.BoxGeometry(0.05, 0.05, 0.05);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.mesh = new THREE.InstancedMesh(geo, mat, PARTICLE_MAX);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < PARTICLE_MAX; i++) {
      this.parts.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0 });
      this.mesh.setMatrixAt(i, this.zero);
      this.mesh.setColorAt(i, this.c.set(0xffffff));
    }
    this.root.add(this.mesh);
    const tex = flashTexture();
    for (let i = 0; i < FLASH_MAX; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      s.visible = false;
      s.scale.setScalar(0.45);
      this.root.add(s);
      this.flashes.push({ s, life: 0 });
    }
  }

  /** 탄착점에 조각 튀기기: 사람이면 어두운 붉은색, 바닥·벽이면 회갈색 */
  impact(x: number, y: number, z: number, onPlayer: boolean, count = 6): void {
    this.c.set(onPlayer ? 0x7a1414 : 0x8a8172);
    for (let k = 0; k < count; k++) {
      const i = this.next;
      this.next = (this.next + 1) % PARTICLE_MAX;
      const p = this.parts[i]!;
      p.x = x;
      p.y = y;
      p.z = z;
      const a = Math.random() * Math.PI * 2;
      const sp = 1 + Math.random() * 2;
      p.vx = Math.cos(a) * sp;
      p.vz = Math.sin(a) * sp;
      p.vy = 1 + Math.random() * 2.5;
      p.life = PARTICLE_LIFE * (0.7 + Math.random() * 0.5);
      this.mesh.setColorAt(i, this.c);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** 총구 화염 (아주 짧게) */
  flash(pos: THREE.Vector3, big: boolean): void {
    const f = this.flashes[this.nextFlash]!;
    this.nextFlash = (this.nextFlash + 1) % FLASH_MAX;
    f.s.position.copy(pos);
    f.s.scale.setScalar(big ? 0.7 : 0.45);
    f.s.material.rotation = Math.random() * Math.PI;
    f.s.visible = true;
    f.life = FLASH_LIFE;
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < PARTICLE_MAX; i++) {
      const p = this.parts[i]!;
      if (p.life <= 0) continue;
      p.life -= dt;
      dirty = true;
      if (p.life <= 0) {
        this.mesh.setMatrixAt(i, this.zero);
        continue;
      }
      p.vy -= 9.8 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const s = Math.min(1, p.life / 0.15);
      this.m.makeScale(s, s, s).setPosition(p.x, p.y, p.z);
      this.mesh.setMatrixAt(i, this.m);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
    for (const f of this.flashes) {
      if (f.life <= 0) continue;
      f.life -= dt;
      if (f.life <= 0) f.s.visible = false;
    }
  }
}
