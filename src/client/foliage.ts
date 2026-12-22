/**
 * 풀숲·들꽃·덤불 (RC-032, RC-181): 판정 없는 장식. 카메라 주변만 InstancedMesh 로 채우고, 움직이면 다시 채운다.
 * 자리는 지도 시드 + 땅 칸 번호로 정해서 늘 같은 곳에 생긴다(environment.ts cellItems). 길·마을 바닥·건물 둘레·해변엔 없음.
 * 풀은 0.5m 이하 — 판정이 없으니 사람을 가리지 않게(공정성). 덤불은 1m 이하.
 * 다시 채우기는 여러 프레임에 나눠 옆 배열에 만들고 다 되면 한 번에 바꾼다 → 뛰는 동안 멈칫하지 않는다.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cellItems, type GroundMask } from './environment.ts';
import { lambert } from './toon.ts';
import { setPostKind } from './outline.ts';

interface Layer {
  cell: number;
  radius: number;
  cap: number;
  perCell: number;
  salt: number;
  /** 이 비율의 칸에만 (없으면 모든 칸) */
  share?: number;
}
export const GRASS: Layer = { cell: 4, radius: 78, cap: 10200, perCell: 8.5, salt: 1 };
/** 들꽃은 칸 일곱에 하나꼴로만, 거기에 모여 핀다 */
export const FLOWER: Layer = { cell: 5, radius: 70, cap: 900, perCell: 11, salt: 3, share: 0.14 };
export const BUSH: Layer = { cell: 12, radius: 150, cap: 600, perCell: 0.5, salt: 2 };
/** 이만큼 움직이면 다시 채운다(m) */
export const REFILL_DIST = 14;
/** 풀이 가장자리에서 작아지며 사라지는 거리(m, 카메라부터). 채운 반경 − 다시 채우는 거리보다 안쪽이라 갑자기 돋지 않는다 */
export const GRASS_FADE = [44, 62] as const;
/** 풀 포기의 가장 큰 키(m, 배율 1) — cellItems 의 배율 상한 1.2 를 곱해도 0.5m 이하 */
export const GRASS_H = 0.4;
/** 한 프레임에 다시 채우기에 쓰는 시간(ms) */
const FILL_BUDGET_MS = 1;

/** 가운데 칸에서 가까운 순서의 칸 오프셋 (반경 안만) */
function ringOffsets(l: Layer): [number, number][] {
  const n = Math.ceil(l.radius / l.cell) + 1;
  const out: [number, number][] = [];
  for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) if ((i * l.cell) ** 2 + (j * l.cell) ** 2 <= (l.radius + l.cell) ** 2) out.push([i, j]);
  return out.sort((a, b) => a[0] ** 2 + a[1] ** 2 - (b[0] ** 2 + b[1] ** 2));
}

/** 삼각형 목록 + 정점 밝기 → 도형. 법선은 모두 위로 (잎마다 해를 등진 면이 생기면 풀밭이 거뭇거뭇해진다 — RC-178) */
function flatGeometry(pos: number[], lum: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const n = pos.length / 3;
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(lum.flatMap((v) => [v, v, v]), 3));
  return g;
}

/** 풀 한 무더기: 큰 포기 하나 + 작은 포기 둘, 넓은 잎 11장(잎마다 삼각형 하나). 밑동은 땅 색에 묻히고 끝이 밝다 */
function grassGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const lum: number[] = [];
  const tuft = (ox: number, oz: number, n: number, size: number, turn: number) => {
    for (let k = 0; k < n; k++) {
      const a = turn + (k / n) * Math.PI * 2 + (k % 2) * 0.4;
      const h = GRASS_H * size * [1, 0.72, 0.9, 0.66, 0.82][k % 5]!;
      const lean = (0.09 + 0.05 * (k % 3)) * size;
      const w = 0.036 * (0.5 + size / 2);
      const cx = ox + Math.cos(a) * 0.045;
      const cz = oz + Math.sin(a) * 0.045;
      const sx = -Math.sin(a) * w;
      const sz = Math.cos(a) * w;
      pos.push(cx - sx, -0.02, cz - sz, cx + sx, -0.02, cz + sz, cx + Math.cos(a) * lean, h, cz + Math.sin(a) * lean);
      lum.push(0.86, 0.86, 1.18);
    }
  };
  tuft(0, 0, 5, 1, 0);
  tuft(0.27, 0.12, 3, 0.62, 1);
  tuft(-0.14, 0.26, 3, 0.5, 2.2);
  return flatGeometry(pos, lum);
}

/** 들꽃: 가는 줄기 + 비스듬히 누운 다섯 잎 (꽃 색은 인스턴스 색, 줄기는 어둡게) */
function flowerGeometry(): THREE.BufferGeometry {
  const pos: number[] = [-0.012, 0, 0, 0.012, 0, 0, 0, 0.27, 0];
  const lum: number[] = [0.34, 0.34, 0.4];
  for (let k = 0; k < 5; k++) {
    const p = (r: number, da: number): [number, number, number] => {
      const a = (k / 5) * Math.PI * 2 + da;
      return [Math.cos(a) * r, 0.27 + Math.sin(a) * r * 0.75, Math.sin(a) * r * 0.66];
    };
    pos.push(0, 0.262, 0, ...p(0.08, -0.5), ...p(0.08, 0.5));
    lum.push(0.72, 1.05, 1.05);
  }
  return flatGeometry(pos, lum);
}

function bushGeometry(): THREE.BufferGeometry {
  const a = new THREE.IcosahedronGeometry(0.5, 0).translate(0, 0.32, 0);
  const b = new THREE.IcosahedronGeometry(0.36, 0).translate(0.32, 0.25, 0.12);
  const c = new THREE.IcosahedronGeometry(0.3, 0).translate(-0.26, 0.22, -0.14);
  return mergeGeometries([a, b, c])!;
}

/** 바람 시각(초) — 모든 풀이 같이 쓴다 */
const wind = { value: 0 };

/** 바람에 흔들리고 멀어지면 작아지는 풀 재질. 흔들림은 정점 셰이더에서만 */
function grassMaterial(): THREE.Material {
  const m = lambert({ vertexColors: true, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = wind;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
  {
    vec3 root = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
    transformed *= 1.0 - smoothstep(${GRASS_FADE[0].toFixed(1)}, ${GRASS_FADE[1].toFixed(1)}, distance(root, cameraPosition));
    // 큰 물결(바람이 지나감) + 포기마다 잔떨림. 월드 방향으로 밀기 위해 인스턴스 회전을 되돌린다
    float gust = sin(root.x * 0.11 + root.z * 0.07 - uWind * 1.6);
    float sway = (0.35 + 0.65 * gust) * 0.06 + sin(uWind * 5.0 + root.x * 3.1 + root.z * 2.3) * 0.012;
    transformed += vec3(1.0, 0.0, 0.6) * mat3(instanceMatrix) * sway * (transformed.y * transformed.y / ${(GRASS_H * GRASS_H).toFixed(4)});
  }`,
    );
    // 양면을 그리지만 뒷면도 같은(위쪽) 법선 — 뒤집으면 잎 절반이 그늘 색이 된다
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n  normal = normalize( vNormal );');
  };
  m.customProgramCacheKey = () => 'jr-grass';
  return m;
}

class LayerMesh {
  readonly mesh: THREE.InstancedMesh;
  private readonly offsets: [number, number][];
  private readonly c = new THREE.Color();
  private readonly l: Layer;
  private readonly colors: number[];
  /** 만드는 중인 자리·색 (다 되면 메시로) */
  private readonly nextM: Float32Array;
  private readonly nextC: Float32Array;
  private job: { x: number; z: number; density: number; i: number; n: number } | null = null;

  constructor(l: Layer, geo: THREE.BufferGeometry, mat: THREE.Material, colors: number[]) {
    this.l = l;
    this.colors = colors;
    this.mesh = new THREE.InstancedMesh(geo, mat, l.cap);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(l.cap * 3), 3);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.nextM = new Float32Array(l.cap * 16);
    this.nextC = new Float32Array(l.cap * 3);
    this.offsets = ringOffsets(l);
  }

  start(x: number, z: number, density: number): void {
    this.job = { x, z, density, i: 0, n: 0 };
  }

  /** until(performance.now 기준) 까지 이어서 채운다. 다 됐으면 true */
  step(seed: number, mask: GroundMask, until: number): boolean {
    const j = this.job;
    if (!j) return true;
    const l = this.l;
    const cap = Math.floor(l.cap * j.density);
    const cx = Math.floor(j.x / l.cell);
    const cz = Math.floor(j.z / l.cell);
    const r2 = l.radius * l.radius;
    while (j.i < this.offsets.length && j.n < cap) {
      if (j.i % 8 === 0 && performance.now() > until) return false;
      const [ox, oz] = this.offsets[j.i++]!;
      if (l.share !== undefined) {
        const h = Math.sin((cx + ox) * 127.1 + (cz + oz) * 311.7 + seed * 0.013) * 43758.5453;
        if (h - Math.floor(h) > l.share) continue;
      }
      for (const t of cellItems(seed, cx + ox, cz + oz, l.cell, l.perCell * j.density, mask, l.salt)) {
        if (j.n >= cap) break;
        if ((t.x - j.x) ** 2 + (t.z - j.z) ** 2 > r2) continue;
        const cs = Math.cos(t.rot) * t.s;
        const sn = Math.sin(t.rot) * t.s;
        this.nextM.set([cs, 0, -sn, 0, 0, t.s, 0, 0, sn, 0, cs, 0, t.x, mask.heightAt(t.x, t.z), t.z, 1], j.n * 16);
        const col = this.colors[Math.floor(((t.shade + 1) / 2) * this.colors.length) % this.colors.length]!;
        this.c.set(col).multiplyScalar(1 + t.shade * 0.07).toArray(this.nextC, j.n * 3);
        j.n++;
      }
    }
    const m = this.mesh;
    const color = m.instanceColor!;
    (m.instanceMatrix.array as Float32Array).set(this.nextM.subarray(0, j.n * 16));
    (color.array as Float32Array).set(this.nextC.subarray(0, j.n * 3));
    for (const [a, size] of [[m.instanceMatrix, 16], [color, 3]] as const) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, j.n * size);
      a.needsUpdate = true;
    }
    m.count = j.n;
    this.job = null;
    return true;
  }
}

export class Foliage {
  readonly root = new THREE.Group();
  private readonly layers: LayerMesh[];
  private center: { x: number; z: number } | null = null;
  private busy = false;
  private readonly clock0 = performance.now();
  /** 다시 채우느라 한 프레임에 쓴 가장 긴 시간(ms, 처음 채우기 빼고) — 확인용 */
  lastFillMs = 0;

  private readonly seed: number;
  private readonly mask: GroundMask;
  private density: number;

  constructor(seed: number, mask: GroundMask, density: number) {
    this.seed = seed;
    this.mask = mask;
    this.density = density;
    const mat = grassMaterial();
    // 풀은 높음 깊이 외곽선에서 뺀다 (RC-142 — 먼 풀밭이 까맣게 뭉쳐 보임)
    setPostKind(mat, 'none');
    const grass = new LayerMesh(GRASS, grassGeometry(), mat, [0x6fa848, 0x7cb552, 0x88b85a, 0x6a9e44]);
    const flower = new LayerMesh(FLOWER, flowerGeometry(), mat, [0xf6efdc, 0xf3dc8a, 0xf6efdc, 0xe9d3d8]);
    const bush = new LayerMesh(BUSH, bushGeometry(), lambert({ color: 0xffffff, flatShading: true }), [0x3f7a35, 0x4a8a3c, 0x557f33]);
    bush.mesh.castShadow = true;
    this.layers = [grass, flower, bush];
    this.root.add(...this.layers.map((l) => l.mesh));
  }

  setDensity(d: number): void {
    if (d === this.density) return;
    this.density = d;
    this.center = null;
  }

  /** 카메라(또는 내 캐릭터) 위치 — REFILL_DIST 넘게 움직였으면 다시 채운다. 처음과 멀리 건너뛴 때(순간이동·관전)는 바로 */
  update(x: number, z: number, y = 0): void {
    // 수송기·낙하처럼 높이 있으면 풀은 다 사라진 크기 → 그리지 않는다
    const low = y - this.mask.heightAt(x, z) < GRASS_FADE[1];
    this.layers[0]!.mesh.visible = this.layers[1]!.mesh.visible = low;
    wind.value = ((performance.now() - this.clock0) / 1000) % 3600;
    const c = this.center;
    const d2 = c ? (x - c.x) ** 2 + (z - c.z) ** 2 : Infinity;
    const jump = d2 > (GRASS.radius * 0.6) ** 2;
    if (jump || (!this.busy && d2 >= REFILL_DIST * REFILL_DIST)) {
      this.center = { x, z };
      for (const l of this.layers) l.start(x, z, this.density);
      this.busy = true;
    }
    if (!this.busy) return;
    const t0 = performance.now();
    const until = jump ? Infinity : t0 + FILL_BUDGET_MS;
    this.busy = !this.layers.every((l) => l.step(this.seed, this.mask, until));
    if (!jump) this.lastFillMs = Math.max(this.lastFillMs, performance.now() - t0);
  }

  dispose(): void {
    for (const l of this.layers) {
      l.mesh.geometry.dispose();
      l.mesh.dispose();
    }
  }

  get counts(): { grass: number; bush: number; flower: number } {
    return { grass: this.layers[0]!.mesh.count, flower: this.layers[1]!.mesh.count, bush: this.layers[2]!.mesh.count };
  }
}
