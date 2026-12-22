/**
 * 주운 헬멧 9종의 머리 위 모양 (G2c-2, 사용자 승인 시안) — 특성 id(gear.json traits helmet.*) → 합친 지오메트리(꼭짓점 색).
 * 좌표는 예전 머리 관절 기준(outfit.ts OLD_SKULL — 머리통 반지름 0.112, 앞 = +z). 새 몸은 SkinnedBody.attachHeadProp 이 머리 상자에 맞춰 늘린다.
 * 모르는 특성 id(어드민이 새로 더한 것 등)는 기본 헬멧으로 그린다.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type V3 = [number, number, number];
const HALF_PI = Math.PI / 2;

class Bits {
  readonly list: THREE.BufferGeometry[] = [];
  add(g: THREE.BufferGeometry, color: THREE.ColorRepresentation, p: V3 = [0, 0, 0], r: V3 = [0, 0, 0], s: V3 = [1, 1, 1]): void {
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(...s)));
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    const c = new THREE.Color(color);
    const n = g.attributes.position!.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    this.list.push(g.index ? g.toNonIndexed() : g);
  }
  merge(): THREE.BufferGeometry {
    const g = mergeGeometries(this.list, false)!;
    for (const x of this.list) x.dispose();
    return g;
  }
}

const dome = (r: number, cover = 0.5) => new THREE.SphereGeometry(r, 16, 10, 0, Math.PI * 2, 0, Math.PI * cover);
const sph = (r: number, w = 10, h = 8) => new THREE.SphereGeometry(r, w, h);
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 16, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
const torus = (r: number, t: number, arc = Math.PI * 2, seg = 20) => new THREE.TorusGeometry(r, t, 6, seg, arc);
const shade = (c: string, f: number) => new THREE.Color(c).multiplyScalar(f);

/** 군용 헬멧 모양 (일반·골든 공용) */
function army(B: Bits, col: string): void {
  B.add(dome(0.152), col, [0, 0.045, -0.004], [0, 0, 0], [1, 0.95, 1.08]);
  B.add(torus(0.153, 0.013), shade(col, 0.78), [0, 0.047, -0.004], [HALF_PI, 0, 0], [1, 1.08, 1]);
  for (const x of [-1, 1]) B.add(box(0.012, 0.15, 0.016), '#1b1b1b', [x * 0.118, -0.03, 0.02], [0, 0, x * 0.08]);
}

const BUILDERS: Record<string, (B: Bits) => void> = {
  'helmet.normal': (B) => army(B, '#6f7d5a'),
  'helmet.bulletproof': (B) => {
    const c = '#3c444c';
    B.add(dome(0.16, 0.6), c, [0, 0.04, -0.006], [0, 0, 0], [1, 0.95, 1.08]);
    B.add(torus(0.16, 0.012, Math.PI * 2), shade(c, 0.75), [0, -0.015, -0.006], [HALF_PI, 0, 0], [1, 1.08, 1]);
    for (const x of [-1, 1]) B.add(box(0.016, 0.035, 0.16), '#23272b', [x * 0.158, 0.05, -0.005]); // 옆 레일
    B.add(box(0.05, 0.04, 0.025), '#23272b', [0, 0.13, 0.15], [0.35, 0, 0]); // 야간투시경 받침
    for (const x of [-1, 1]) B.add(box(0.012, 0.11, 0.016), '#1b1b1b', [x * 0.12, -0.08, 0.03], [0, 0, x * 0.06]);
  },
  'helmet.kickboard': (B) => {
    const c = '#2ab8e0';
    B.add(dome(0.148), c, [0, 0.04, -0.01], [-0.08, 0, 0], [1, 0.9, 1.18]);
    for (const x of [-0.05, 0, 0.05]) B.add(box(0.022, 0.012, 0.17), '#14313b', [x, 0.172, -0.01], [-0.08, 0, 0]); // 숨구멍
    B.add(torus(0.149, 0.009), '#f4f4f4', [0, 0.05, -0.01], [HALF_PI - 0.08, 0, 0], [1, 1.18, 1]); // 흰 테
    B.add(box(0.15, 0.012, 0.05), shade(c, 0.7), [0, 0.05, 0.18], [0.25, 0, 0]); // 짧은 챙
    for (const x of [-1, 1]) B.add(box(0.01, 0.12, 0.014), '#222', [x * 0.112, -0.05, 0.03], [0, 0, x * 0.08]);
  },
  'helmet.pot': (B) => {
    const c = '#c3c8cd';
    B.add(cyl(0.148, 0.155, 0.12, 20), c, [0, 0.09, -0.005]); // 뒤집어 쓴 냄비
    B.add(torus(0.156, 0.01), shade(c, 0.8), [0, 0.03, -0.005], [HALF_PI, 0, 0]); // 냄비 테두리
    B.add(cyl(0.12, 0.12, 0.004, 20), shade(c, 1.12), [0, 0.152, -0.005]); // 바닥 반짝
    // 양쪽 손잡이(귀) — 멀리서도 냄비로 보이게 (사용자 요청)
    for (const x of [-1, 1]) {
      B.add(torus(0.055, 0.015, Math.PI, 12), shade(c, 0.72), [x * 0.158, 0.09, -0.005], [HALF_PI, 0, x * -HALF_PI], [1, 1, 1]);
      B.add(box(0.03, 0.03, 0.03), shade(c, 0.6), [x * 0.155, 0.09, -0.055]);
      B.add(box(0.03, 0.03, 0.03), shade(c, 0.6), [x * 0.155, 0.09, 0.045]);
    }
  },
  'helmet.headset': (B) => {
    const c = '#1c1d20';
    B.add(torus(0.135, 0.013, Math.PI, 18), c, [0, 0.0, -0.01], [0, 0, 0], [1, 1.12, 1]); // 머리띠
    for (const x of [-1, 1]) {
      B.add(cyl(0.052, 0.052, 0.04, 16), c, [x * 0.132, -0.005, -0.008], [0, 0, HALF_PI]); // 귀 컵
      B.add(torus(0.046, 0.008), '#a6e22e', [x * 0.153, -0.005, -0.008], [0, HALF_PI, 0]); // 연두 테
    }
    B.add(box(0.008, 0.008, 0.12), c, [-0.12, -0.06, 0.06], [0.35, -0.5, 0]); // 마이크
    B.add(sph(0.014), '#333', [-0.085, -0.085, 0.115]);
  },
  'helmet.not_the_face': (B) => {
    const c = '#c8302c';
    B.add(sph(0.165, 18, 12), c, [0, 0.0, -0.005], [0, 0, 0], [1, 1.06, 1.1]); // 통 헬멧
    B.add(new THREE.SphereGeometry(0.168, 16, 8, -0.62 * HALF_PI, Math.PI * 0.62, Math.PI * 0.36, Math.PI * 0.2), '#111418', [0, 0.0, -0.002], [0, 0, 0], [1.01, 1.07, 1.12]); // 검은 얼굴 가리개
    B.add(torus(0.172, 0.01, Math.PI, 20), '#f2f2f2', [0, 0.0, -0.005], [0, HALF_PI, 0], [1.06, 1.06, 1.1]); // 흰 줄 (정수리 앞뒤)
    // 은색 테이프 X (머리 옆) + 금 간 자국 (사용자 요청 — 여러 번 맞은 느낌)
    for (const x of [-1, 1]) for (const r of [0.7, -0.7]) B.add(box(0.012, 0.13, 0.034), '#b8bcc2', [x * 0.163, 0.06, -0.04], [r, 0, x * 0.25]);
    const crack: [number, number, number, number][] = [[-0.06, 0.15, 0.08, 0.5], [-0.09, 0.12, 0.1, -0.6], [-0.11, 0.09, 0.11, 0.4]];
    for (const [x, y, z, rz] of crack) B.add(box(0.045, 0.006, 0.006), '#2a0a08', [x, y, z], [0.5, -0.5, rz]);
  },
  'helmet.safety': (B) => {
    const c = '#d6ff1f';
    B.add(dome(0.145), c, [0, 0.05, 0], [0, 0, 0], [1, 1, 1.12]);
    B.add(cyl(0.19, 0.19, 0.012, 22), shade(c, 0.88), [0, 0.05, 0.01], [0, 0, 0], [1, 1, 1.12]); // 넓은 챙
    B.add(torus(0.146, 0.012, Math.PI, 20), shade(c, 0.85), [0, 0.05, 0], [0, HALF_PI, 0], [1, 1, 1.12]); // 가운데 등줄
    B.add(torus(0.142, 0.012), '#f4f4f4', [0, 0.09, 0], [HALF_PI, 0, 0], [0.86, 0.97, 1]); // 반사띠
  },
  'helmet.golden': (B) => {
    // 안전모처럼 안 보이게: 진한 금색 + 밝은 광택 줄 + 어두운 테, 큰 별·반짝이 (사용자 요청)
    const g = '#d99a12';
    B.add(dome(0.152), g, [0, 0.045, -0.004], [0, 0, 0], [1, 0.95, 1.08]);
    B.add(new THREE.SphereGeometry(0.154, 12, 6, Math.PI * 0.15, Math.PI * 0.35, Math.PI * 0.12, Math.PI * 0.16), '#fff3b0', [0, 0.045, -0.004], [0, 0, 0], [1, 0.95, 1.08]); // 광택
    B.add(torus(0.153, 0.014), '#8a5a08', [0, 0.047, -0.004], [HALF_PI, 0, 0], [1, 1.08, 1]);
    for (const x of [-1, 1]) B.add(box(0.012, 0.15, 0.016), '#5a3c08', [x * 0.118, -0.03, 0.02], [0, 0, x * 0.08]);
    const star = (r: number) => {
      const s = new THREE.Shape();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 + HALF_PI;
        const rr = i % 2 ? r * 0.42 : r;
        if (i === 0) s.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else s.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      return new THREE.ExtrudeGeometry(s, { depth: 0.014, bevelEnabled: false });
    };
    B.add(star(0.062), '#fffbe0', [0, 0.1, 0.142], [-0.4, 0, 0]); // 큰 별
    for (const [x, y, z, r] of [[0.13, 0.17, 0.06, 0.022], [-0.12, 0.19, 0.03, 0.016], [0.05, 0.23, -0.05, 0.014]] as const) B.add(new THREE.OctahedronGeometry(r), '#fffbe0', [x, y, z], [0, 0.6, 0], [0.5, 1.4, 0.5]); // 반짝이
  },
  'helmet.party_hat': (B) => {
    const k = 1.12; // 살짝 크게 (사용자 요청)
    B.add(new THREE.ConeGeometry(0.085 * k, 0.26 * k, 18, 1, true), '#ff5fa2', [0.02, 0.1 + 0.13 * k, 0], [0, 0, -0.18]);
    for (const [t, r] of [[0.25, 0.068], [0.55, 0.045], [0.8, 0.025]] as const) {
      const y = 0.1 + 0.26 * k * t;
      B.add(torus(r * k, 0.009, Math.PI * 2, 16), '#ffe14d', [0.02 + (y - 0.1 - 0.13 * k) * 0.18, y, 0], [HALF_PI, 0, -0.18]); // 줄무늬
    }
    B.add(sph(0.034), '#fdfdfd', [0.02 + 0.13 * k * 0.18, 0.1 + 0.26 * k + 0.01, 0]); // 방울
    // 턱에 매는 얇은 고무줄 (귀 → 턱 밑 → 귀)
    B.add(torus(0.14, 0.006, Math.PI, 20), '#1c1c1c', [0, 0.04, 0.045], [0.25, 0, Math.PI], [1, 1.25, 1]);
  },
};

/** 병맛 계열은 반듯하지 않게 살짝 삐뚤게 씌운다 (사용자 요청 3~8도) — [앞뒤 x, 좌우 z] 라디안 */
const TILT: Record<string, [number, number]> = {
  'helmet.pot': [0.05, -0.1],
  'helmet.party_hat': [-0.06, 0.12],
  'helmet.not_the_face': [0.07, 0.13],
};

const cache = new Map<string, THREE.BufferGeometry>();
/** 헬멧 특성 id → 모양 (null 이면 기본 헬멧) */
export function helmetGeometry(trait: string | null | undefined): THREE.BufferGeometry {
  const id = trait && BUILDERS[trait] ? trait : 'helmet.normal';
  let g = cache.get(id);
  if (!g) {
    const B = new Bits();
    BUILDERS[id]!(B);
    g = B.merge();
    const t = TILT[id];
    if (t) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(t[0], 0, t[1])));
    cache.set(id, g);
  }
  return g;
}

export const HELMET_IDS = Object.keys(BUILDERS);
