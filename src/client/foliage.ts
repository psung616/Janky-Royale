/**
 * 풀숲·덤불 (RC-032): 판정 없는 장식. 카메라 주변만 InstancedMesh 로 채우고, 20m 움직일 때마다 다시 채운다.
 * 자리는 지도 시드 + 땅 칸 번호로 정해서 늘 같은 곳에 생긴다(environment.ts cellItems). 길·마을 바닥·건물 둘레·해변엔 없음.
 * 풀은 낮게(0.3~0.5m) — 판정이 없으니 사람을 가리지 않게(공정성). 덤불은 1m 이하.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cellItems, type GroundMask } from './environment.ts';
import { lambert, toonStyle } from './toon.ts';
import { setPostKind } from './outline.ts';

interface Layer {
  cell: number;
  radius: number;
  cap: number;
  perCell: number;
  salt: number;
}
export const GRASS: Layer = { cell: 4, radius: 90, cap: 4000, perCell: 2.6, salt: 1 };
export const BUSH: Layer = { cell: 12, radius: 150, cap: 600, perCell: 0.5, salt: 2 };
/** 이만큼 움직이면 다시 채운다(m) */
export const REFILL_DIST = 20;

/** 가운데 칸에서 가까운 순서의 칸 오프셋 (반경 안만) */
function ringOffsets(l: Layer): [number, number][] {
  const n = Math.ceil(l.radius / l.cell) + 1;
  const out: [number, number][] = [];
  for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) if ((i * l.cell) ** 2 + (j * l.cell) ** 2 <= (l.radius + l.cell) ** 2) out.push([i, j]);
  return out.sort((a, b) => a[0] ** 2 + a[1] ** 2 - (b[0] ** 2 + b[1] ** 2));
}

function grassGeometry(): THREE.BufferGeometry {
  // 가는 잎 4장(열린 삼각뿔 3면씩 = 삼각형 12개)
  const blades: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 4; k++) {
    const g = new THREE.ConeGeometry(0.035, 0.42, 3, 1, true);
    g.translate(0, 0.21, 0);
    g.rotateZ((k % 2 ? 1 : -1) * (0.18 + k * 0.05));
    g.rotateY((k / 4) * Math.PI * 2);
    g.translate(Math.cos(k * 1.7) * 0.06, 0, Math.sin(k * 1.7) * 0.06);
    blades.push(g);
  }
  const geo = mergeGeometries(blades)!;
  // 잎마다 해를 등진 면이 생기면 풀밭이 거뭇거뭇해진다 → 땅과 같은 빛을 받게 법선을 모두 위로 (RC-178)
  const n = geo.getAttribute('normal');
  if (toonStyle()) for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return geo;
}

function bushGeometry(): THREE.BufferGeometry {
  const a = new THREE.IcosahedronGeometry(0.5, 0).translate(0, 0.32, 0);
  const b = new THREE.IcosahedronGeometry(0.36, 0).translate(0.32, 0.25, 0.12);
  const c = new THREE.IcosahedronGeometry(0.3, 0).translate(-0.26, 0.22, -0.14);
  return mergeGeometries([a, b, c])!;
}

class LayerMesh {
  readonly mesh: THREE.InstancedMesh;
  private readonly offsets: [number, number][];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly c = new THREE.Color();

  private readonly l: Layer;
  private readonly colors: number[];

  constructor(l: Layer, geo: THREE.BufferGeometry, mat: THREE.Material, colors: number[]) {
    this.l = l;
    this.colors = colors;
    this.mesh = new THREE.InstancedMesh(geo, mat, l.cap);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.offsets = ringOffsets(l);
  }

  /** (x,z) 주변을 다시 채운다. 놓은 개수를 돌려준다 */
  fill(seed: number, mask: GroundMask, x: number, z: number, density: number): number {
    const l = this.l;
    const cap = Math.floor(l.cap * density);
    const cx = Math.floor(x / l.cell);
    const cz = Math.floor(z / l.cell);
    let n = 0;
    for (const [i, j] of this.offsets) {
      if (n >= cap) break;
      for (const t of cellItems(seed, cx + i, cz + j, l.cell, l.perCell * density, mask, l.salt)) {
        if (n >= cap) break;
        if ((t.x - x) ** 2 + (t.z - z) ** 2 > l.radius * l.radius) continue;
        this.m.compose(this.p.set(t.x, mask.heightAt(t.x, t.z), t.z), this.q.setFromAxisAngle(this.up, t.rot), this.s.set(t.s, t.s, t.s));
        this.mesh.setMatrixAt(n, this.m);
        const col = this.colors[Math.floor(((t.shade + 1) / 2) * this.colors.length) % this.colors.length]!;
        this.mesh.setColorAt(n, this.c.set(col).multiplyScalar(1 + t.shade * 0.07));
        n++;
      }
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    return n;
  }
}

export class Foliage {
  readonly root = new THREE.Group();
  private readonly grass: LayerMesh;
  private readonly bush: LayerMesh;
  private center: { x: number; z: number } | null = null;
  /** 마지막으로 채운 데 걸린 시간(ms) — FPS 표시 확인용 */
  lastFillMs = 0;

  private readonly seed: number;
  private readonly mask: GroundMask;
  private density: number;

  constructor(seed: number, mask: GroundMask, density: number) {
    this.seed = seed;
    this.mask = mask;
    this.density = density;
    this.grass = new LayerMesh(GRASS, grassGeometry(), lambert({ color: 0xffffff }), [0x6fa848, 0x7cb552, 0x88b85a, 0x6a9e44]);
    // 풀은 높음 깊이 외곽선에서 뺀다 (RC-142 — 먼 풀밭이 까맣게 뭉쳐 보임)
    setPostKind(this.grass.mesh.material as THREE.Material, 'none');
    this.bush = new LayerMesh(BUSH, bushGeometry(), lambert({ color: 0xffffff, flatShading: true }), [0x3f7a35, 0x4a8a3c, 0x557f33]);
    this.bush.mesh.castShadow = true;
    this.root.add(this.grass.mesh, this.bush.mesh);
  }

  setDensity(d: number): void {
    if (d === this.density) return;
    this.density = d;
    this.center = null;
  }

  /** 카메라(또는 내 캐릭터) 위치 — 20m 넘게 움직였으면 다시 채운다 */
  update(x: number, z: number): void {
    if (this.center && (x - this.center.x) ** 2 + (z - this.center.z) ** 2 < REFILL_DIST * REFILL_DIST) return;
    const t0 = performance.now();
    this.center = { x, z };
    this.grass.fill(this.seed, this.mask, x, z, this.density);
    this.bush.fill(this.seed, this.mask, x, z, this.density);
    this.lastFillMs = performance.now() - t0;
  }

  get counts(): { grass: number; bush: number } {
    return { grass: this.grass.mesh.count, bush: this.bush.mesh.count };
  }
}
