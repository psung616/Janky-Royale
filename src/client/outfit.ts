/**
 * 캐릭터 옷차림 만들기 (RC-023): 스킨 정의(data/economy.json)로 몸·얼굴·머리·옷·모자·소품을 기본 도형으로 쌓는다.
 * 관절(뼈대)마다 조각들을 하나의 지오메트리로 합친다(정점 색) → 캐릭터 하나에 메시 11개뿐이라 100명도 가볍다.
 * 같은 스킨·같은 색 조합은 지오메트리를 캐시해 함께 쓴다.
 *
 * 좌표(사람 앞 = +z, 위 = +y)와 관절 위치는 humanoid.ts 와 맞춘다:
 *   hips(골반, 땅에서 0.95) → legL/legR(엉덩이 관절, 허벅지 0.46) → kneeL/kneeR(정강이 0.44 + 발)
 *   hips → torso(+0.06) → head(+0.66, 머리 중심) · armL/armR(어깨 +0.44, 위팔 0.3) → elbowL/elbowR(아래팔 0.27 + 손)
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { SkinDef } from '../core/data.ts';

export type Bone = 'hips' | 'torso' | 'head' | 'armL' | 'armR' | 'elbowL' | 'elbowR' | 'legL' | 'legR' | 'kneeL' | 'kneeR';
export const BONES: readonly Bone[] = ['hips', 'torso', 'head', 'armL', 'armR', 'elbowL', 'elbowR', 'legL', 'legR', 'kneeL', 'kneeR'];

/** 실제로 쓸 색 (스킨의 null 색을 판마다 정한 값으로 채운 것) */
export interface OutfitColors {
  skin: string;
  hair: string;
  top: string;
  bottom: string;
}

export interface BuiltOutfit {
  parts: Partial<Record<Bone, THREE.BufferGeometry>>;
  /** 어깨 관절 x (여성은 조금 좁다) · 엉덩이 관절 x · 머리 크기 */
  armX: number;
  legX: number;
  headScale: number;
}

type V3 = [number, number, number];

/**
 * 표면 종류 (RC-029): 도형마다 정점 속성 'surf' 로 기록하고 셰이더(applySurfaces)가 거칠기·금속감을 다르게 준다.
 * 재질은 캐릭터당 하나 그대로라 드로우콜이 늘지 않는다. 옷감 결(잡음 텍스처)은 천에만.
 */
export const SURF = { cloth: 0, skin: 1, hair: 2, leather: 3, metal: 4, padded: 5, gloss: 6 } as const;
export type Surf = keyof typeof SURF;
/** 표면별 거칠기·금속감 (SURF 순서) */
const SURF_ROUGH = [0.84, 0.55, 0.62, 0.42, 0.32, 0.48, 0.2];
const SURF_METAL = [0, 0, 0, 0, 0.85, 0, 0.1];

/** 조각 모음: 도형을 놓고 색을 칠한 뒤 하나로 합친다 */
class Parts {
  private readonly list: THREE.BufferGeometry[] = [];
  /** 색 → 표면 (색만 보고 자동으로 정한다. 따로 정하려면 add 의 마지막 인자) */
  private readonly surfOf = new Map<string, number>();

  constructor(sk: SkinDef, c: OutfitColors) {
    const put = (col: THREE.ColorRepresentation, k: Surf) => this.surfOf.set(new THREE.Color(col).getHexString(), SURF[k]);
    // 뒤에 넣은 것이 이긴다 (피부·머리가 가장 우선)
    if (sk.top === 'puffer') for (const f of [1, 0.86, 0.9]) put(shade(c.top, f), 'padded');
    if (sk.top === 'coat') for (const f of [1, 0.82, 0.7]) put(shade(c.top, f), 'leather');
    for (const f of [1, 0.7, 0.55]) put(shade(sk.boots, f), 'leather');
    for (const k of [GLOVE, BELT, STRAP, '#2b2823', '#161616', '#e9e7e2']) put(k, 'leather');
    for (const k of [METAL, '#c8a640', '#4a4a4a']) put(k, 'metal');
    for (const k of ['#0f1012', '#2a2a2a', '#f2efe9', '#3a2a1e']) put(k, 'gloss');
    for (const f of [1, 0.9]) put(shade(c.hair, f), 'hair');
    for (const f of [1, 0.95, 0.97, 0.75]) put(shade(c.skin, f), 'skin');
    put('#b4626a', 'skin');
  }

  add(g: THREE.BufferGeometry, color: THREE.ColorRepresentation, p: V3 = [0, 0, 0], r: V3 = [0, 0, 0], s: V3 = [1, 1, 1], surf?: Surf): void {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(...s));
    g.applyMatrix4(m);
    if (DETAIL_MIN > 0) {
      g.computeBoundingBox();
      const sz = g.boundingBox!.getSize(new THREE.Vector3());
      if (Math.max(sz.x, sz.y, sz.z) < DETAIL_MIN) {
        g.dispose();
        return;
      }
    }
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    const c = new THREE.Color(color);
    const n = g.attributes.position!.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    const id = surf !== undefined ? SURF[surf] : (this.surfOf.get(c.getHexString()) ?? SURF.cloth);
    g.setAttribute('surf', new THREE.BufferAttribute(new Float32Array(n).fill(id), 1));
    this.list.push(g);
  }

  merge(): THREE.BufferGeometry | undefined {
    if (this.list.length === 0) return undefined;
    const g = mergeGeometries(this.list, false) ?? undefined;
    for (const x of this.list) x.dispose();
    return g;
  }
}

// ---- 거리별 상세도 (RC-029) ----
/** 0 가까이(분할 1.3배) · 1 보통 · 2 멀리(분할 0.45배, 작은 소품 생략) */
export type Lod = 0 | 1 | 2;
const LOD_SEG = [1.3, 1, 0.45] as const;
/** 멀리 판에서 생략하는 조각 크기(가장 긴 변, m) */
const LOD_DETAIL_MIN = [0, 0, 0.045] as const;
let SEG = 1;
let DETAIL_MIN = 0;
const sg = (n: number, min: number) => Math.max(min, Math.round(n * SEG));

// ---- 도형 (면 수는 100명이 보여도 버틸 만큼만) ----
const sph = (r: number, ws = 10, hs = 8, ps = 0, pl = Math.PI * 2, ts = 0, tl = Math.PI) => new THREE.SphereGeometry(r, sg(ws, 4), sg(hs, 3), ps, pl, ts, tl);
/** 캡슐: 전체 길이 len (반지름 포함) */
const cap = (r: number, len: number) => new THREE.CapsuleGeometry(r, Math.max(0.01, len - r * 2), sg(3, 1), sg(8, 5));
const cyl = (rt: number, rb: number, h: number, seg = 10, open = false, ts = 0, tl = Math.PI * 2) => new THREE.CylinderGeometry(rt, rb, h, sg(seg, 5), 1, open, ts, tl);
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const torus = (r: number, t: number, arc = Math.PI * 2) => new THREE.TorusGeometry(r, t, sg(5, 3), sg(14, 6), arc);
const cone = (r: number, h: number, seg = 4) => new THREE.ConeGeometry(r, h, seg);
const lathe = (pts: [number, number][], seg = 14) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), sg(seg, 6));

/** 색 밝기 조절 (f < 1 어둡게) */
function shade(c: string, f: number): THREE.Color {
  return new THREE.Color(c).multiplyScalar(f);
}

const HALF_PI = Math.PI / 2;
const GLOVE = '#1e1d1c';
const PAD = '#262626';
const METAL = '#9a9a96';
const BELT = '#1f1b17';
const STRAP = '#2a2722';

/** 긴소매 상의인가 (아래팔까지 옷) */
const longSleeve = (s: SkinDef) => ['hoodie', 'jacket', 'tactical', 'track', 'coat', 'puffer', 'ghillie'].includes(s.top);

/** 길리 슈트: 표면에 풀잎(가는 원뿔)을 아래로 늘어뜨린다 */
function strands(P: Parts, count: number, radius: number, y0: number, y1: number, colors: THREE.ColorRepresentation[], cx = 0, cz = 0, len = 0.1): void {
  const n = SEG < 1 ? Math.ceil(count * 0.4) : count;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const y = y0 + Math.random() * (y1 - y0);
    const rr = radius * (0.95 + Math.random() * 0.15);
    const l = len * (0.7 + Math.random() * 0.7);
    P.add(cone(0.012 + Math.random() * 0.014, l, 3), colors[i % colors.length]!, [cx + Math.sin(a) * rr, y - l * 0.35, cz + Math.cos(a) * rr * 0.8], [Math.PI + (Math.random() - 0.5) * 0.6, a, (Math.random() - 0.5) * 0.6]);
  }
}

function ghillieColors(s: SkinDef, top: string): THREE.ColorRepresentation[] {
  return [top, s.accent, shade(top, 1.18), '#7a6a3c', shade(s.accent, 0.8), '#8a8f45'];
}

// ---------- 머리 ----------
/** 예전 머리통(달걀형) 크기 — 새 몸 머리에 소품을 맞출 때 기준 (G2c) */
export const OLD_SKULL = { r: 0.112, cy: 0.008, sx: (female: boolean) => (female ? 0.93 : 0.97), sy: 1.12, sz: 1.03 } as const;

/** accOnly: 얼굴(머리통·귀·코·입·눈썹·눈)을 빼고 머리카락·모자·선글라스·마스크만 — 새 몸 머리에 붙일 때 (G2c) */
function buildHead(s: SkinDef, c: OutfitColors, accOnly = false): Parts {
  const P = new Parts(s, c);
  const female = s.body === 'female';
  // 머리통·턱·귀·코·입
  // 머리통 하나(달걀형) — 도형을 겹치면 면이 얼룩져서 하나로
  if (!accOnly) {
  P.add(sph(OLD_SKULL.r, 16, 12), c.skin, [0, OLD_SKULL.cy, 0], [0, 0, 0], [OLD_SKULL.sx(female), OLD_SKULL.sy, OLD_SKULL.sz]);
  for (const x of [-1, 1]) P.add(sph(0.026, 6, 6), shade(c.skin, 0.95), [x * 0.111, 0, -0.005], [0, 0, 0], [0.45, 1, 0.8]);
  // 얼굴 (RC-144 캐릭터 C2): 단순한 만화 얼굴 — 동그란 코 하나·짧은 입·굵은 눈썹 (눈두덩·콧방울·귓바퀴 디테일은 뺌)
  P.add(sph(0.019, 8, 6), shade(c.skin, 0.95), [0, -0.018, 0.124], [0, 0, 0], [1, 0.9, 0.8]);
  P.add(box(0.036, 0.009, 0.008), female ? '#b4626a' : shade(c.skin, 0.62), [0, -0.062, 0.106]);
  // 눈썹
  for (const x of [-1, 1]) P.add(box(0.044, 0.012, 0.012), shade(c.hair, 0.9), [x * 0.043, 0.05, 0.11], [-0.2, 0, x * -0.12]);
  }
  // 눈 또는 선글라스
  // 새 몸(accOnly)은 얼굴이 예전 달걀보다 앞으로 나와 있어 안경을 앞으로·마스크를 크게 (G2c-1 — 안 그러면 얼굴과 겹쳐 얼룩)
  const fz = accOnly ? 0.022 : 0;
  if (s.glasses) {
    for (const x of [-1, 1]) {
      P.add(box(0.054, 0.03, 0.012), '#0f1012', [x * 0.041, 0.014, 0.117 + fz]);
      P.add(box(0.006, 0.006, 0.11 + fz), '#2a2a2a', [x * 0.071 * (accOnly ? 1.06 : 1), 0.018, 0.06 + fz / 2]);
    }
    P.add(box(0.022, 0.006, 0.006), '#2a2a2a', [0, 0.024, 0.12 + fz]);
  } else if (!accOnly) {
    for (const x of [-1, 1]) {
      // 큰 눈: 흰자 + 큰 검은 눈동자
      P.add(sph(0.024, 10, 8), '#f2efe9', [x * 0.042, 0.016, 0.1], [0, 0, 0], [1, 1.05, 0.6]);
      P.add(sph(0.012, 8, 6), '#0f1012', [x * 0.042, 0.014, 0.112]);
    }
  }
  // 복면·마스크 (얼굴 아래 절반)
  if (s.mask) P.add(sph(0.118, 12, 8, 0, Math.PI, Math.PI * 0.5, Math.PI * 0.36), s.accent, [0, -0.008, 0.004], [0, 0, 0], accOnly ? [1.1, 1.16, 1.5] : [1.02, 1.12, 1.08]);

  // 머리카락
  const covered = s.hat === 'helmet' || s.hat === 'beanie';
  if (!covered || s.hair !== 'short') {
    // 머리카락 (RC-029): 두피를 덮는 껍질 + 정수리·뒷머리·옆머리 덩어리 + 앞머리 결 몇 가닥
    const hd = shade(c.hair, 0.9);
    P.add(sph(0.121, 12, 8, 0, Math.PI * 2, 0, Math.PI / 1.85), c.hair, [0, 0.026, -0.012], [-0.25, 0, 0]);
    P.add(sph(0.112, 10, 8, Math.PI, Math.PI, Math.PI * 0.3, Math.PI * 0.4), c.hair, [0, 0.0, -0.012], [0, 0, 0], [1.04, 1.05, 1.04]);
    P.add(sph(0.1, 10, 8), hd, [0, 0.02, -0.052], [0.2, 0, 0], [1.08, 0.95, 0.78]);
    for (const x of [-1, 1]) P.add(sph(0.05, 8, 6), hd, [x * 0.103, 0.035, -0.022], [0, 0, x * 0.15], [0.42, 1, 1.25]);
    if (s.hat === 'none') {
      P.add(sph(0.09, 10, 8), c.hair, [0, 0.098, -0.02], [-0.15, 0, 0], [1.2, 0.55, 1.28]);
      // 앞머리 결 — 새 몸에선 이마 위 고글처럼 보여 뺌 (G2c-1)
      if (!accOnly) for (const x of [-0.045, 0, 0.045]) P.add(cap(0.02, 0.075), x === 0 ? c.hair : hd, [x, 0.098, 0.082], [1.15, 0, x * -4], [1.1, 1, 0.7]);
    }
  }
  if (s.hair === 'ponytail') {
    P.add(cap(0.032, 0.17), c.hair, [0, -0.04, -0.15], [0.45, 0, 0]);
    P.add(torus(0.026, 0.008), '#1a1a1a', [0, 0.03, -0.125], [HALF_PI + 0.45, 0, 0]);
  } else if (s.hair === 'bob') {
    P.add(sph(0.125, 12, 8, Math.PI * 0.82, Math.PI * 1.36, Math.PI * 0.25, Math.PI * 0.5), c.hair, [0, -0.02, -0.008], [0, 0, 0], [1.05, 1.0, 1.02]);
  }

  // 모자
  const h = s.hatColor;
  // 새 몸은 모자를 조금 올려 눈을 가리지 않게 (G2c-1 — 사용자 선택 '얼굴 보이게')
  const hy = accOnly ? 0.028 : 0;
  if (s.hat === 'beret') {
    P.add(sph(0.142, 14, 8), h, [0.028, 0.098 + hy, -0.008], [0, 0, -0.24], [1.06, 0.33, 1.02]);
    P.add(torus(0.117, 0.013), shade(h, 0.65), [0, 0.06 + hy, 0], [HALF_PI, 0, 0]);
    P.add(box(0.026, 0.03, 0.008), '#c8a640', [-0.07, 0.085 + hy, 0.09], [0, -0.6, 0]);
  } else if (s.hat === 'cap') {
    P.add(sph(0.136, 12, 8, 0, Math.PI * 2, 0, HALF_PI), h, [0, 0.03 + hy, -0.008], [0, 0, 0], [1, 0.92, 1.08]);
    P.add(cyl(0.136, 0.136, 0.03, 14), shade(h, 0.9), [0, 0.03 + hy, -0.008], [0, 0, 0], [1, 1, 1.08]);
    P.add(cyl(0.11, 0.11, 0.012, 12, false, -HALF_PI * 0.85, Math.PI * 0.85), shade(h, 0.85), [0, 0.035 + hy, 0.07], [0.15, 0, 0], [1, 1, 1.3]);
    P.add(sph(0.012, 6, 4), shade(h, 0.8), [0, 0.155 + hy, -0.008]);
  } else if (s.hat === 'helmet') {
    P.add(sph(0.152, 14, 8, 0, Math.PI * 2, 0, HALF_PI), h, [0, 0.018 + hy, -0.004], [0, 0, 0], [1, 0.92, 1.07]);
    P.add(torus(0.153, 0.012), shade(h, 0.8), [0, 0.02 + hy, -0.004], [HALF_PI, 0, 0], [1, 1.07, 1]);
    for (const x of [-1, 1]) P.add(box(0.01, 0.13, 0.014), '#1b1b1b', [x * 0.113, -0.05 + hy, 0.02], [0, 0, x * 0.08]);
    P.add(box(0.06, 0.03, 0.03), shade(h, 0.7), [0, 0.1 + hy, 0.13], [0.5, 0, 0]);
  } else if (s.hat === 'beanie') {
    P.add(sph(0.13, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56), h, [0, 0.02 + hy, -0.004], [0, 0, 0], [1, 1.1, 1.03]);
    P.add(cyl(0.131, 0.129, 0.05, 14), shade(h, 0.82), [0, 0.0 + hy, -0.004], [0, 0, 0], [1, 1, 1.03]);
  }
  // 길리 슈트 두건
  if (s.top === 'ghillie' && s.hat === 'none') strands(P, 36, 0.115, 0.0, 0.13, ghillieColors(s, c.top), 0, -0.01, 0.12);
  return P;
}

// ---------- 몸통 ----------
function buildTorso(s: SkinDef, c: OutfitColors): Parts {
  const P = new Parts(s, c);
  const female = s.body === 'female';
  const top = c.top;
  const dark = shade(top, 0.82);
  const puff = s.top === 'puffer' ? 1.13 : s.top === 'coat' ? 1.04 : 1;
  const Z = 0.68; // 몸통 앞뒤 납작함
  const profile: [number, number][] = female
    ? [[0.14, 0.03], [0.136, 0.1], [0.134, 0.18], [0.146, 0.27], [0.154, 0.34], [0.156, 0.41], [0.148, 0.45], [0.11, 0.49], [0.055, 0.53]]
    : [[0.152, 0.03], [0.155, 0.12], [0.162, 0.22], [0.172, 0.31], [0.18, 0.39], [0.176, 0.44], [0.13, 0.49], [0.06, 0.53]];
  const bodyColor = s.top === 'tactical' ? s.accent : top;
  P.add(lathe(profile.map(([r, y]) => [r * puff, y])), bodyColor, [0, 0, 0], [0, 0, 0], [1, 1, Z]);
  // 목
  P.add(cyl(0.048, 0.054, 0.12, 10), c.skin, [0, 0.55, 0]);
  const front = (y: number) => {
    // y 높이의 몸통 앞면 z (대략)
    let r = profile[0]![0];
    for (const [pr, py] of profile) if (py <= y) r = pr;
    return r * puff * Z;
  };

  switch (s.top) {
    case 'tee':
      P.add(torus(0.058, 0.012), dark, [0, 0.505, 0.005], [HALF_PI, 0, 0], [1, 0.85, 1]);
      break;
    case 'tank':
      // 드러난 어깨·가슴 윗부분, 어깨끈
      for (const x of [-1, 1]) P.add(box(0.03, 0.012, 0.13), top, [x * 0.085, 0.475, 0], [0, 0, x * 0.25]);
      break;
    case 'shirt': {
      for (const x of [-1, 1]) {
        P.add(box(0.075, 0.035, 0.014), dark, [x * 0.04, 0.505, 0.07], [-0.4, x * -0.4, x * 0.55]);
        // 가슴 주머니 + 덮개
        P.add(box(0.062, 0.066, 0.012), shade(top, 0.93), [x * 0.068, 0.355, front(0.35) + 0.004]);
        P.add(box(0.066, 0.02, 0.014), dark, [x * 0.068, 0.392, front(0.39) + 0.006]);
      }
      P.add(box(0.02, 0.4, 0.01), shade(top, 0.9), [0, 0.28, front(0.3) + 0.002]);
      if (!s.tie) P.add(box(0.05, 0.05, 0.01), '#262626', [0, 0.47, front(0.45) + 0.004], [-0.3, 0, 0]);
      for (let i = 0; i < 4; i++) P.add(sph(0.0065, 5, 4), shade(top, 0.6), [0, 0.18 + i * 0.075, front(0.18 + i * 0.075) + 0.009]);
      if (s.tie) {
        P.add(box(0.034, 0.3, 0.012), s.accent, [0, 0.31, front(0.31) + 0.012]);
        P.add(box(0.03, 0.03, 0.02), shade(s.accent, 0.8), [0, 0.475, 0.07]);
      }
      break;
    }
    case 'hoodie':
      P.add(sph(0.12, 10, 8), dark, [0, 0.47, -0.095], [0, 0, 0], [1.3, 0.72, 0.85]);
      for (const x of [-1, 1]) P.add(cyl(0.005, 0.005, 0.13, 4), s.accent, [x * 0.032, 0.41, front(0.42) + 0.012]);
      P.add(box(0.2, 0.09, 0.02), shade(top, 0.9), [0, 0.15, front(0.15) + 0.006]);
      P.add(box(0.008, 0.42, 0.008), shade(s.accent, 0.7), [0, 0.27, front(0.3) + 0.004]);
      break;
    case 'jacket':
      P.add(box(0.075, 0.3, 0.01), s.accent, [0, 0.32, front(0.3) + 0.002]);
      for (const x of [-1, 1]) {
        P.add(box(0.05, 0.17, 0.014), dark, [x * 0.055, 0.41, front(0.4) + 0.008], [0, 0, x * -0.35]);
        P.add(box(0.07, 0.05, 0.016), dark, [x * 0.06, 0.5, 0.055], [-0.6, 0, x * 0.3]);
        P.add(box(0.006, 0.3, 0.006), METAL, [x * 0.04, 0.27, front(0.27) + 0.008]);
      }
      break;
    case 'tactical': {
      // 전술 조끼(앞·뒤 판 + 주머니 + 어깨끈) + 안쪽 셔츠
      P.add(box(0.27, 0.27, 0.06), top, [0, 0.31, 0.085]);
      P.add(box(0.27, 0.27, 0.05), top, [0, 0.31, -0.09]);
      for (const x of [-1, 1]) P.add(box(0.06, 0.03, 0.2), shade(top, 0.9), [x * 0.1, 0.46, 0]);
      for (const x of [-0.085, 0, 0.085]) P.add(box(0.062, 0.075, 0.04), shade(top, 0.85), [x, 0.215, 0.13]);
      P.add(box(0.05, 0.08, 0.035), shade(top, 0.75), [0.08, 0.36, 0.13]);
      P.add(box(0.012, 0.09, 0.012), '#151515', [0.1, 0.43, 0.13]);
      break;
    }
    case 'track':
      P.add(cyl(0.062, 0.066, 0.045, 12), top, [0, 0.515, 0]);
      P.add(box(0.008, 0.44, 0.008), s.accent, [0, 0.27, front(0.3) + 0.004]);
      for (const x of [-1, 1]) P.add(box(0.012, 0.36, 0.012), s.accent, [x * 0.15, 0.27, 0], [0, 0, x * -0.06]);
      break;
    case 'coat':
      for (const x of [-1, 1]) {
        P.add(box(0.06, 0.22, 0.016), dark, [x * 0.06, 0.39, front(0.39) + 0.01], [0, 0, x * -0.3]);
        P.add(box(0.08, 0.07, 0.02), dark, [x * 0.07, 0.51, 0.04], [-0.3, 0, x * 0.25]);
        for (let i = 0; i < 3; i++) P.add(sph(0.008, 5, 4), '#4a4a4a', [x * 0.045, 0.14 + i * 0.07, front(0.14 + i * 0.07) + 0.008]);
      }
      P.add(box(0.36, 0.035, 0.24), shade(top, 0.7), [0, 0.1, 0], [0, 0, 0], [1, 1, 1]);
      break;
    case 'puffer':
      for (const y of [0.1, 0.2, 0.3, 0.4]) {
        let r = profile[0]![0];
        for (const [pr, py] of profile) if (py <= y) r = pr;
        P.add(torus(r * puff, 0.018), shade(top, 0.86), [0, y, 0], [HALF_PI, 0, 0], [1, Z, 1]);
      }
      P.add(torus(0.088, 0.036), s.accent, [0, 0.5, 0], [HALF_PI, 0, 0], [1, 0.9, 1]);
      P.add(box(0.008, 0.42, 0.008), '#8a8a8a', [0, 0.27, front(0.3) + 0.01]);
      break;
    case 'ghillie':
      strands(P, 90, 0.165, 0.06, 0.5, ghillieColors(s, top), 0, 0, 0.12);
      break;
  }
  // 전술 하네스: 앞은 어깨에서 벨트까지 두 줄 + 가슴 버클, 뒤는 X 자
  if (s.harness) {
    const st = STRAP;
    for (const x of [-1, 1]) {
      P.add(box(0.034, 0.36, 0.012), st, [x * 0.085, 0.29, front(0.3) + 0.016], [0.02, 0, x * 0.1]);
      P.add(box(0.034, 0.012, 0.2), st, [x * 0.1, 0.475, 0], [0, 0, x * 0.25]);
      P.add(box(0.03, 0.4, 0.012), st, [0, 0.29, -front(0.3) - 0.014], [0, 0, x * 0.42]);
      P.add(box(0.026, 0.022, 0.016), METAL, [x * 0.082, 0.37, front(0.37) + 0.024]);
    }
    P.add(box(0.06, 0.05, 0.02), st, [0, 0.29, -front(0.3) - 0.02]);
  }
  // 어깨선 (RC-143 캐릭터 C1): 떠 보이던 어깨 공 대신 몸통 위를 가로지르는 둥근 어깨 — 소매 끝(위팔의 어깨 공)과 겹쳐 이어진다
  const shoulder = s.top === 'tank' ? c.skin : s.top === 'tactical' ? s.accent : top;
  const ax = female ? 0.195 : 0.215;
  // 어깨끈이 있는 옷(민소매·하네스·전술 조끼)은 어깨선을 낮고 가늘게 — 끈이 묻히지 않게
  const straps = s.top === 'tank' || s.top === 'tactical' || !!s.harness;
  const sr = s.top === 'puffer' ? 0.085 : straps ? 0.056 : 0.07;
  P.add(cap(sr, ax * 2), shoulder, [0, straps ? 0.415 : 0.43, 0], [0, 0, HALF_PI], [1, 1, 0.85]);
  return P;
}

// ---------- 골반 ----------
function buildHips(s: SkinDef, c: OutfitColors): Parts {
  const P = new Parts(s, c);
  const female = s.body === 'female';
  const w = female ? 0.162 : 0.155;
  P.add(cyl(w, w * 0.92, 0.17, 12), c.bottom, [0, -0.01, 0], [0, 0, 0], [1, 1, 0.68]);
  P.add(sph(w * 0.92, 12, 6, 0, Math.PI * 2, HALF_PI, HALF_PI), c.bottom, [0, -0.09, -0.005], [0, 0, 0], [0.85, 0.42, 0.55]);
  // 상의 아랫단이 골반을 덮는 옷
  if (['tee', 'hoodie', 'puffer', 'coat', 'track', 'ghillie'].includes(s.top) || (s.top === 'jacket' && !female)) {
    const r = s.top === 'puffer' ? 0.17 : 0.158;
    P.add(cyl(r, r + 0.004, 0.08, 12), s.top === 'puffer' ? shade(c.top, 0.9) : c.top, [0, 0.07, 0], [0, 0, 0], [1, 1, 0.7]);
  }
  if (s.top === 'coat') P.add(cyl(0.17, 0.2, 0.2, 12, true), c.top, [0, -0.07, 0], [0, 0, 0], [1, 1, 0.72]);
  if (s.belt || s.top === 'tactical') {
    P.add(cyl(w + 0.004, w + 0.004, 0.035, 12), BELT, [0, 0.06, 0], [0, 0, 0], [1, 1, 0.7]);
    P.add(box(0.045, 0.03, 0.012), METAL, [0, 0.06, w * 0.7 + 0.004]);
  }
  if (s.top === 'tactical') for (const x of [-1, 1]) P.add(box(0.05, 0.06, 0.04), shade(c.top, 0.85), [x * 0.11, 0.04, 0.07], [0, x * 0.5, 0]);
  if (s.pouches) {
    // 벨트를 둘러싼 주머니들 (덮개 + 몸통)
    const pc = '#4a4236';
    for (const a of [-2.2, -1.5, -0.75, 0.75, 1.5, 2.3, Math.PI]) {
      const big = Math.abs(a) > 2;
      const px = Math.sin(a) * (w + 0.02);
      const pz = Math.cos(a) * (w * 0.7 + 0.02);
      P.add(box(big ? 0.075 : 0.045, 0.07, 0.035), pc, [px, 0.035, pz], [0, a, 0]);
      P.add(box(big ? 0.079 : 0.049, 0.022, 0.039), shade(pc, 0.8), [px, 0.068, pz], [0, a, 0]);
    }
  }
  // 바지 뒷주머니 (RC-029)
  if (s.bottom === 'jeans' || s.bottom === 'cargo') for (const x of [-1, 1]) P.add(box(0.062, 0.066, 0.008), shade(c.bottom, 0.88), [x * 0.07, -0.055, -w * 0.68 - 0.004], [0, x * 0.25, 0]);
  if (s.bottom === 'ghillie') strands(P, 26, 0.16, -0.08, 0.06, ghillieColors(s, c.bottom), 0, 0, 0.1);
  return P;
}

// ---------- 팔 ----------
function buildUpperArm(s: SkinDef, c: OutfitColors, side: number): Parts {
  const P = new Parts(s, c);
  const puffer = s.top === 'puffer';
  const sleeve = s.top === 'tactical' ? s.accent : c.top;
  const r = puffer ? 0.074 : 0.062;
  // 어깨 끝: 몸통 어깨선과 이어지는 둥근 소매 머리 (민소매는 맨살)
  P.add(sph(puffer ? 0.084 : 0.071, 10, 8), s.top === 'tank' ? c.skin : sleeve, [0, -0.005, 0]);
  if (s.top === 'tank') P.add(cap(0.058, 0.3), c.skin, [0, -0.15, 0]);
  else if (s.top === 'tee') {
    P.add(cap(0.057, 0.3), c.skin, [0, -0.15, 0]);
    P.add(cyl(0.072, 0.068, 0.15, 10), sleeve, [0, -0.07, 0]);
  } else {
    P.add(cap(r, 0.31), sleeve, [0, -0.15, 0]);
    if (s.top === 'shirt') P.add(torus(0.054, 0.012), shade(sleeve, 0.88), [0, -0.29, 0], [HALF_PI, 0, 0]);
  }
  if (puffer) for (const y of [-0.08, -0.19]) P.add(torus(0.072, 0.014), shade(c.top, 0.86), [0, y, 0], [HALF_PI, 0, 0]);
  if (s.top === 'track') P.add(box(0.012, 0.28, 0.014), s.accent, [side * 0.052, -0.15, 0]);
  if (s.top === 'tactical') P.add(box(0.07, 0.04, 0.07), shade(c.top, 0.85), [side * 0.01, -0.03, 0], [0, 0, side * 0.2]);
  if (s.top === 'ghillie') strands(P, 22, 0.06, -0.28, 0, ghillieColors(s, c.top), 0, 0, 0.09);
  return P;
}

function buildForearm(s: SkinDef, c: OutfitColors, side: number): Parts {
  const P = new Parts(s, c);
  const long = longSleeve(s);
  const sleeve = s.top === 'tactical' ? s.accent : c.top;
  const puffer = s.top === 'puffer';
  const fr = long ? (puffer ? 0.064 : 0.056) : 0.052;
  P.add(sph(fr, 8, 6), long ? sleeve : c.skin, [0, 0, 0]);
  P.add(cap(fr, 0.28), long ? sleeve : c.skin, [0, -0.13, 0]);
  if (long) P.add(torus(fr - 0.004, 0.011), shade(sleeve, 0.8), [0, -0.245, 0], [HALF_PI, 0, 0]);
  if (s.top === 'shirt') P.add(cyl(0.054, 0.05, 0.06, 10), shade(sleeve, 0.92), [0, -0.025, 0]);
  if (s.top === 'track') P.add(box(0.012, 0.24, 0.014), s.accent, [side * 0.045, -0.12, 0]);
  if (s.top === 'ghillie') strands(P, 16, 0.05, -0.24, 0, ghillieColors(s, c.top), 0, 0, 0.08);
  // 손 (RC-029): 손바닥 + 가볍게 쥔 네 손가락(두 마디 묶음) + 엄지. 장갑이면 손목 밴드
  const hand = s.gloves ? GLOVE : c.skin;
  const knuckle = s.gloves ? GLOVE : shade(c.skin, 0.97);
  // 손 (RC-143): 둥근 벙어리 손 + 엄지 — 손가락 마디는 뺌(단순한 실루엣)
  P.add(sph(0.05, 10, 8), hand, [0, -0.3, 0.01], [0, 0, 0], [0.92, 1.1, 0.75]);
  P.add(cap(0.018, 0.06), knuckle, [side * -0.036, -0.29, 0.03], [0.45, 0, side * -0.6]);
  if (s.gloves) P.add(torus(0.041, 0.009), shade(GLOVE, 1.5), [0, -0.257, 0.004], [HALF_PI, 0, 0], [1, 0.6, 1]);
  return P;
}

// ---------- 다리 ----------
function buildThigh(s: SkinDef, c: OutfitColors, side: number): Parts {
  const P = new Parts(s, c);
  const female = s.body === 'female';
  if (s.bottom === 'shorts') {
    P.add(cyl(0.088, 0.08, 0.17, 10), c.bottom, [0, -0.07, 0]);
    P.add(cap(female ? 0.072 : 0.077, 0.48), c.skin, [0, -0.21, 0]);
  } else {
    P.add(cap(female ? 0.084 : 0.088, 0.54), c.bottom, [0, -0.19, 0]);
  }
  if (s.bottom === 'cargo') {
    P.add(box(0.03, 0.1, 0.085), shade(c.bottom, 0.9), [side * 0.08, -0.24, 0]);
    P.add(box(0.034, 0.025, 0.09), shade(c.bottom, 0.78), [side * 0.081, -0.185, 0]);
  }
  if (s.bottom === 'track') P.add(box(0.012, 0.44, 0.014), s.accent, [side * 0.076, -0.22, 0]);
  if (s.bottom === 'jeans') P.add(box(0.004, 0.42, 0.004), shade(c.bottom, 1.25), [side * 0.077, -0.22, 0]);
  if (s.holster && side < 0) {
    P.add(torus(0.084, 0.012), STRAP, [0, -0.13, 0], [HALF_PI, 0, 0]);
    P.add(torus(0.08, 0.012), STRAP, [0, -0.26, 0], [HALF_PI, 0, 0]);
    P.add(box(0.05, 0.19, 0.1), '#2b2823', [-0.088, -0.19, 0.005]);
    P.add(box(0.035, 0.07, 0.05), '#161616', [-0.09, -0.06, -0.01]);
    P.add(box(0.012, 0.16, 0.012), STRAP, [-0.07, -0.02, 0], [0, 0, 0.15]);
  }
  // 코트 자락: 허벅지에 붙어 같이 흔들린다
  if (s.top === 'coat') P.add(cyl(0.1, 0.112, 0.56, 10, true, side > 0 ? -0.2 : Math.PI * 0.9, Math.PI * 1.3), c.top, [side * 0.01, -0.27, -0.005]);
  if (s.bottom === 'ghillie') strands(P, 26, 0.08, -0.44, -0.02, ghillieColors(s, c.bottom), 0, 0, 0.1);
  return P;
}

function buildShin(s: SkinDef, c: OutfitColors, side: number): Parts {
  const P = new Parts(s, c);
  const bare = s.bottom === 'shorts';
  P.add(sph(bare ? 0.066 : 0.08, 10, 8), bare ? c.skin : c.bottom, [0, 0, 0]);
  P.add(cap(bare ? 0.062 : 0.072, 0.44), bare ? c.skin : c.bottom, [0, -0.2, 0]);
  if (s.bottom === 'track') P.add(box(0.012, 0.3, 0.014), s.accent, [side * 0.062, -0.16, 0]);
  if (s.kneePads) {
    P.add(sph(0.058, 10, 8), PAD, [0, -0.02, 0.052], [0, 0, 0], [1, 1.15, 0.55]);
    P.add(box(0.05, 0.03, 0.012), shade(PAD, 1.4), [0, -0.02, 0.083]);
    for (const y of [0.03, -0.075]) P.add(torus(0.067, 0.009), STRAP, [0, y, 0], [HALF_PI, 0, 0]);
  }
  if (s.bottom === 'ghillie') strands(P, 18, 0.068, -0.34, 0, ghillieColors(s, c.bottom), 0, 0, 0.09);
  // 신발: 목 + 발 + 앞코 + 밑창
  const sneaker = s.top === 'track' || s.top === 'tee';
  const b = s.boots;
  if (s.tallBoots) {
    P.add(cyl(0.072, 0.069, 0.24, 10), b, [0, -0.33, 0.005]);
    P.add(torus(0.072, 0.01), shade(b, 0.7), [0, -0.21, 0.005], [HALF_PI, 0, 0]);
    for (let i = 0; i < 5; i++) P.add(box(0.05, 0.007, 0.01), '#1a1714', [0, -0.24 - i * 0.04, 0.074], [0, 0, (i % 2 ? 1 : -1) * 0.35]);
  } else if (!sneaker) P.add(cyl(0.07, 0.068, 0.15, 10), b, [0, -0.37, 0.005]);
  P.add(box(0.105, 0.075, 0.2), b, [0, -0.445, 0.04]);
  P.add(sph(0.054, 8, 6), b, [0, -0.452, 0.135], [0, 0, 0], [0.98, 0.66, 1]);
  P.add(box(0.112, 0.024, 0.255), sneaker ? '#e9e7e2' : shade(b, 0.55), [0, -0.488, 0.06]);
  // 바지 밑단·신발 끈 (RC-029)
  if (sneaker && !bare && !s.tallBoots) P.add(torus(0.066, 0.01), shade(c.bottom, 0.82), [0, -0.37, 0], [HALF_PI, 0, 0]);
  if (sneaker) P.add(box(0.05, 0.008, 0.075), '#f4f2ee', [0, -0.405, 0.085], [-0.45, 0, 0]);
  return P;
}

const cache = new Map<string, BuiltOutfit>();

/** 스킨 + 실제 색으로 관절별 지오메트리를 만든다 (같은 조합은 캐시) */
const accCache = new Map<string, THREE.BufferGeometry | null>();
/** 새 몸 머리에 붙일 소품(머리카락·모자·선글라스·마스크)만 합친 것 — 없으면 null (G2c, 상세도별 캐시) */
export function buildHeadAccessories(s: SkinDef, c: OutfitColors, lod: Lod = 1): THREE.BufferGeometry | null {
  const key = JSON.stringify([s, c, lod]);
  if (accCache.has(key)) return accCache.get(key)!;
  SEG = LOD_SEG[lod];
  DETAIL_MIN = LOD_DETAIL_MIN[lod];
  const g = buildHead(s, c, true).merge() ?? null;
  SEG = 1;
  DETAIL_MIN = 0;
  accCache.set(key, g);
  return g;
}

const bareCache = new Map<string, THREE.BufferGeometry>();
/** 스킨 모자를 뺀 예전 몸 머리 — 주운 헬멧을 쓰는 동안 (G2c-2b). 머리만 만들어 몸 전체를 다시 만들지 않는다 */
export function buildBareHead(s: SkinDef, c: OutfitColors, lod: Lod = 1): THREE.BufferGeometry {
  const key = JSON.stringify([s, c, lod]);
  let g = bareCache.get(key);
  if (g) return g;
  SEG = LOD_SEG[lod];
  DETAIL_MIN = LOD_DETAIL_MIN[lod];
  g = buildHead({ ...s, hat: 'none' }, c).merge()!;
  SEG = 1;
  DETAIL_MIN = 0;
  bareCache.set(key, g);
  return g;
}

export function buildOutfit(s: SkinDef, c: OutfitColors, lod: Lod = 1): BuiltOutfit {
  const key = JSON.stringify([s, c, lod]);
  const hit = cache.get(key);
  if (hit) return hit;
  SEG = LOD_SEG[lod];
  DETAIL_MIN = LOD_DETAIL_MIN[lod];
  const female = s.body === 'female';
  const out: BuiltOutfit = {
    parts: {
      head: buildHead(s, c).merge(),
      torso: buildTorso(s, c).merge(),
      hips: buildHips(s, c).merge(),
      armL: buildUpperArm(s, c, 1).merge(),
      armR: buildUpperArm(s, c, -1).merge(),
      elbowL: buildForearm(s, c, 1).merge(),
      elbowR: buildForearm(s, c, -1).merge(),
      legL: buildThigh(s, c, 1).merge(),
      legR: buildThigh(s, c, -1).merge(),
      kneeL: buildShin(s, c, 1).merge(),
      kneeR: buildShin(s, c, -1).merge(),
    },
    armX: female ? 0.195 : 0.215,
    legX: female ? 0.09 : 0.095,
    // 약간 대두 (RC-144 C2, 사용자 선택 1.2배 — 예전 몸만. 판정은 RC-162 부터 새 몸 기준)
    headScale: female ? 1.14 : 1.2,
  };
  SEG = 1;
  DETAIL_MIN = 0;
  cache.set(key, out);
  return out;
}

/** 옷감 결: 아주 옅은 잡음 텍스처 (모든 캐릭터가 함께 쓴다) */
let fabric: THREE.Texture | null = null;
export function fabricTexture(): THREE.Texture {
  if (fabric) return fabric;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(64, 64);
  for (let i = 0; i < 64 * 64; i++) {
    const v = 226 + Math.floor(Math.random() * 30);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  fabric = new THREE.CanvasTexture(cv);
  fabric.wrapS = fabric.wrapT = THREE.RepeatWrapping;
  fabric.repeat.set(3, 3);
  fabric.colorSpace = THREE.SRGBColorSpace;
  return fabric;
}

/** 캐릭터 재질에 표면 종류(SURF)별 거칠기·금속감을 입힌다. 옷감 결은 천에만 */
export function applySurfaces(mat: THREE.Material): void {
  // 툰 재질(RC-139)엔 거칠기·금속감이 없다
  if (!(mat instanceof THREE.MeshStandardMaterial)) return;
  const arr = (a: number[]) => `float[${a.length}](${a.map((v) => v.toFixed(3)).join(', ')})`;
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float surf;\nvarying float vSurf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = surf;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vSurf;\nconst float SURF_R[7] = ${arr(SURF_ROUGH)};\nconst float SURF_M[7] = ${arr(SURF_METAL)};`)
      .replace(
        '#include <map_fragment>',
        '#ifdef USE_MAP\n  vec4 sampledDiffuseColor = texture2D( map, vMapUv );\n  diffuseColor *= mix( vec4( 1.0 ), sampledDiffuseColor, vSurf < 0.5 ? 1.0 : 0.0 );\n#endif',
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nint surfId = clamp( int( vSurf + 0.5 ), 0, 6 );\nroughnessFactor = SURF_R[ surfId ];')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = SURF_M[ surfId ];');
  };
  mat.customProgramCacheKey = () => 'surf1';
}
