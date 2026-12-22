/**
 * 새 몸의 얼굴·머리카락 (G3e, RC-165): 만화풍 얼굴을 코드로 그려(캔버스) 얼굴 앞면에 덮는 판에 입히고, 머리카락은 두상에서 떼어 낸 두피 + 가닥으로 만든다.
 * 판 + 머리카락이 메시 하나(머리 뼈에 붙음)라 예전의 눈·눈썹·머리카락 3개보다 덜 그린다. 외부 그림 파일 없음.
 *
 * 부품(눈·눈썹·입·머리 모양·색)을 따로 고를 수 있게 나눠 둠 — 다음 단계의 '얼굴 고르기' 가 FaceLook 하나를 만들면 된다.
 * 좌표는 모델 기본 자세의 미터(앞 = +z). 눈 높이(EYE_Y)가 기준이다.
 */
import * as THREE from 'three';
import type { SkinDef } from '../core/data.ts';
import type { BodyKind } from './skinned_body.ts';
import { lambert, softShade } from './toon.ts';

export type HairStyle = 'bald' | 'swept' | 'spiky' | 'curly' | 'buzz' | 'part' | 'mohawk' | 'bob' | 'pony' | 'long' | 'bun' | 'pixie';
export type Mouth = 'smile' | 'smirk' | 'flat' | 'frown' | 'grin' | 'open';
interface Eye { w: number; h: number; open: number; tilt: number }
/** y 눈에서 높이 · t 굵기 · a 기울기(+ = 화난) · arc 둥글기 · lift 한쪽만 올림 */
interface Brow { y: number; t: number; a: number; arc: number; lift: number }
export interface FaceLook {
  hair: HairStyle; hairColor: string; browColor: string; iris: string; irisDark: string; mouth: Mouth;
  eye?: Partial<Eye>; brow?: Partial<Brow>;
  lip?: string; lash?: boolean; blush?: string; freckles?: boolean; mole?: boolean; scar?: boolean; stubble?: string; mustache?: string;
}

/** 얼굴 목록 (사용자가 고른 시안 2026-12-22: 남 6 · 여 5) */
export const FACES: Record<BodyKind, readonly FaceLook[]> = {
  male: [
    { hair: 'swept', hairColor: '#6b3f22', iris: '#6f4a2c', irisDark: '#3c2415', browColor: '#3f2413', mouth: 'smile', brow: { a: -0.05 } },
    { hair: 'spiky', hairColor: '#e0a63a', iris: '#3f8fc4', irisDark: '#1d4c78', browColor: '#8a5a18', mouth: 'grin', brow: { a: 0.22, y: 0.0215, t: 0.006 }, eye: { open: 0.86 } },
    { hair: 'curly', hairColor: '#33251f', iris: '#7a5230', irisDark: '#38200f', browColor: '#1c1310', mouth: 'open', brow: { arc: 0.005, y: 0.025 } },
    { hair: 'buzz', hairColor: '#4a3a30', iris: '#5f8a56', irisDark: '#2c4a2c', browColor: '#2c1f18', mouth: 'flat', stubble: 'rgba(70,50,45,.26)', scar: true, brow: { a: 0.3, y: 0.019, t: 0.0068, arc: 0.001 }, eye: { open: 0.68, w: 0.0158 } },
    { hair: 'part', hairColor: '#2f3a5a', iris: '#7b6bb0', irisDark: '#3d3268', browColor: '#1d2438', mouth: 'smirk', brow: { lift: 0.0045, a: 0.08 }, eye: { open: 0.76 } },
    { hair: 'mohawk', hairColor: '#d8433f', iris: '#8a5a2a', irisDark: '#44290f', browColor: '#5a1f1a', mouth: 'frown', mustache: '#5a2a1e', brow: { a: 0.26, y: 0.02, t: 0.0075 }, eye: { open: 0.8 } },
  ],
  female: [
    { hair: 'bob', hairColor: '#8a4a28', iris: '#4f9a6a', irisDark: '#24523a', browColor: '#5a2f18', mouth: 'smile', lip: '#d9656a', lash: true, blush: 'rgba(240,110,110,.42)', brow: { t: 0.0036, y: 0.024 }, eye: { h: 0.0158 } },
    { hair: 'pony', hairColor: '#2c2226', iris: '#a8692e', irisDark: '#542c10', browColor: '#1a1214', mouth: 'smirk', lip: '#b8404e', lash: true, brow: { t: 0.004, a: 0.14, lift: 0.003 }, eye: { open: 0.86, tilt: 0.1 } },
    { hair: 'long', hairColor: '#e8c46a', iris: '#3f8fd0', irisDark: '#1c4a80', browColor: '#a87a30', mouth: 'open', lip: '#e0727a', lash: true, blush: 'rgba(245,120,115,.45)', freckles: true, brow: { t: 0.0034, y: 0.0255, arc: 0.004 }, eye: { h: 0.0162 } },
    { hair: 'bun', hairColor: '#e07ab0', iris: '#8a5ac0', irisDark: '#452470', browColor: '#a04a7c', mouth: 'grin', lip: '#d04a78', lash: true, blush: 'rgba(245,110,140,.45)', brow: { t: 0.0034, a: 0.05 }, eye: { h: 0.0158 } },
    { hair: 'pixie', hairColor: '#d8dde6', iris: '#5aa0a8', irisDark: '#22525a', browColor: '#8a90a0', mouth: 'flat', lip: '#a84a50', lash: true, mole: true, brow: { t: 0.0042, a: 0.2, y: 0.021 }, eye: { open: 0.72, tilt: 0.08 } },
  ],
};
/** 머리 하나 = 모양 + 색 (눈썹·수염은 얼굴 것) */
export type HairLook = Pick<FaceLook, 'hair' | 'hairColor'>;
/** 빡빡머리 — 회원·게스트가 처음 갖는 머리 (사용자 결정 2026-12-22) */
export const BALD: HairLook = { hair: 'bald', hairColor: '#000000' };
/** 얼굴에 다른 머리를 씌운다 (어느 얼굴에나 어느 머리든 — 모양은 그 두상에서 만들어 맞는다) */
export const withHair = (face: FaceLook, hair?: HairLook): FaceLook => (hair ? { ...face, hair: hair.hair, hairColor: hair.hairColor } : face);

/** 산 스킨은 얼굴이 정해져 있다 (상점에서 본 그대로 — 목록 번호). 기본 스킨은 참가 번호마다 다르게 */
const SKIN_FACE: Partial<Record<SkinDef['top'], number>> = { tank: 1, hoodie: 1, shirt: 4, jacket: 0, track: 0, puffer: 2, tactical: 3, coat: 5, ghillie: 1 };
/** 용병 야전복 (셔츠와 넥타이와 top 이 같아 하네스로 구분) */
const VANGUARD_FACE = 0;

/** 이 사람의 얼굴 번호 — 번호와 스킨만으로 정해져 누구 화면에서나 같다. 캐릭터를 고른 사람은 이것 대신 고른 얼굴(player_look.ts, RC-173) */
export function faceIndex(id: number, def: Pick<SkinDef, 'top' | 'body'> & Partial<Pick<SkinDef, 'harness'>>): number {
  // 봇은 번호 홀짝으로 남녀가 갈리므로(player_look.ts) 둘로 나눈 몫을 쓴다
  if (def.top === 'shirt' && def.harness) return VANGUARD_FACE;
  return (SKIN_FACE[def.top] ?? Math.floor(id / 2)) % FACES[def.body].length;
}

const EYE_Y: Record<BodyKind, number> = { male: 1.699, female: 1.656 };
/** 얼굴 판: 눈 아래 2cm 가 가운데인 타원 */
const PLATE = { x: 0.062, up: 0.062, down: { male: 0.082, female: 0.076 }, dy: -0.02 } as const;
/** 그림 한 장이 덮는 폭·높이(m) */
const ART_W = 0.14;
const ART_H = 0.18;

/** 얼굴 판에 완전히 덮이는 몸 표면인가 (지워도 됨 — 코·입 굴곡에 생기던 검은 선도 같이 없어진다) */
export function underFace(kind: BodyKind, x: number, y: number, z: number): boolean {
  const dy = y - EYE_Y[kind] - PLATE.dy;
  return z > 0.02 && (x / PLATE.x) ** 2 + (dy / (dy > 0 ? PLATE.up : PLATE.down[kind])) ** 2 < 0.76;
}

// ---------- 도형 모으기 ----------
type P3 = THREE.Vector3;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
interface Shape { p: P3[]; t: [number, number, number][] }

/** 몸 지오메트리에서 조건에 맞는 삼각형만, 위치가 같은 점은 합쳐서 */
function pick(g: THREE.BufferGeometry, keep: (a: P3, b: P3, c: P3) => boolean): Shape {
  const pos = g.getAttribute('position');
  const idx = g.index!;
  const ids = new Map<string, number>();
  const p: P3[] = [];
  const t: [number, number, number][] = [];
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, i);
  const id = (v: P3) => {
    const k = `${Math.round(v.x * 5000)},${Math.round(v.y * 5000)},${Math.round(v.z * 5000)}`;
    let j = ids.get(k);
    if (j === undefined) { ids.set(k, (j = p.length)); p.push(v); }
    return j;
  };
  for (let i = 0; i < idx.count; i += 3) {
    const a = at(idx.getX(i));
    const b = at(idx.getX(i + 1));
    const c = at(idx.getX(i + 2));
    if (!keep(a, b, c)) continue;
    const [x, y, z] = [id(a), id(b), id(c)];
    if (x !== y && y !== z && x !== z) t.push([x, y, z]);
  }
  return { p, t };
}
function neighbours(s: Shape): Set<number>[] {
  const n = s.p.map(() => new Set<number>());
  for (const [a, b, c] of s.t) { n[a]!.add(b).add(c); n[b]!.add(a).add(c); n[c]!.add(a).add(b); }
  return n;
}

// ---------- 얼굴 판 ----------
const plates = new Map<string, Shape & { uv: number[] }>();
/** 얼굴 앞면을 덮는 판: 그 상세도의 몸 표면 높이를 따라가되 눈구멍·입술 굴곡은 문지르고 코는 남긴다 */
function plate(kind: BodyKind, lod: number, skin: THREE.BufferGeometry, eyes: THREE.BufferGeometry | null): Shape & { uv: number[] } {
  const key = `${kind}|${lod}`;
  const had = plates.get(key);
  if (had) return had;
  const ey = EYE_Y[kind];
  const cy = ey + PLATE.dy;
  const [A, R] = ([[34, 11], [18, 6], [12, 3]] as const)[lod] ?? [12, 3];
  const face = (a: P3, b: P3, c: P3) => [a, b, c].every((v) => v.y > ey - 0.16 && v.z > -0.02 && Math.abs(v.x) < 0.12);
  const surf = [pick(skin, face), ...(eyes ? [pick(eyes, face)] : [])];
  const height = (x: number, y: number): number => {
    let z = 0;
    for (const s of surf) for (const [i, j, k] of s.t) {
      const a = s.p[i]!;
      const b = s.p[j]!;
      const c = s.p[k]!;
      const d = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (Math.abs(d) < 1e-12) continue;
      const u = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / d;
      const v = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / d;
      if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) z = Math.max(z, u * a.z + v * b.z + (1 - u - v) * c.z);
    }
    return z;
  };
  const p: P3[] = [V(0, cy, height(0, cy))];
  const t: [number, number, number][] = [];
  for (let r = 1; r <= R; r++) for (let a = 0; a < A; a++) {
    const th = (a / A) * Math.PI * 2;
    const x = Math.cos(th) * PLATE.x * (r / R);
    const y = cy + Math.sin(th) * (Math.sin(th) > 0 ? PLATE.up : PLATE.down[kind]) * (r / R);
    p.push(V(x, y, height(x, y)));
  }
  const at = (r: number, a: number) => 1 + (r - 1) * A + (a % A);
  for (let a = 0; a < A; a++) {
    t.push([0, at(1, a), at(1, a + 1)]);
    for (let r = 1; r < R; r++) t.push([at(r, a), at(r + 1, a), at(r + 1, a + 1)], [at(r, a), at(r + 1, a + 1), at(r, a + 1)]);
  }
  const shape = { p, t };
  const near = neighbours(shape);
  const rim = 1 + (R - 1) * A;
  const raw = p.map((v) => v.z);
  let z = raw.slice();
  for (let k = 0; k < [18, 6, 1][lod]!; k++) z = z.map((v, i) => {
    if (i >= rim) return v;
    let s = 0;
    for (const j of near[i]!) s += z[j]!;
    const nose = Math.exp(-((p[i]!.x / 0.016) ** 2 + ((p[i]!.y - (ey - 0.036)) / 0.03) ** 2));
    return THREE.MathUtils.lerp(v, s / near[i]!.size, 0.7 * (1 - nose * 0.93));
  });
  p.forEach((v, i) => { v.z = Math.max(z[i]!, raw[i]!) + (i >= rim ? 0.0004 : [0.0016, 0.003, 0.004][lod]!); });
  const out = { ...shape, uv: p.flatMap((v) => [v.x / ART_W + 0.5, (v.y - cy) / ART_H + 0.5]) };
  plates.set(key, out);
  return out;
}

// ---------- 얼굴 그림 ----------
const ART = 512;
const arts = new Map<string, THREE.CanvasTexture>();
/** 얼굴 그림 (투명 바탕 — 살색은 셰이더가 사람마다). 같은 얼굴은 한 장을 같이 쓴다 */
export function faceTexture(look: FaceLook): THREE.CanvasTexture {
  const { hair: _h, hairColor: _c, ...art } = look; // 머리는 그림과 무관
  const key = JSON.stringify(art);
  let t = arts.get(key);
  if (!t) {
    const c = document.createElement('canvas');
    c.width = c.height = ART;
    const x = c.getContext('2d');
    // 캔버스가 없는 테스트 환경에서는 빈 그림
    if (x && typeof x.ellipse === 'function') drawFace(x, look);
    t = new THREE.CanvasTexture(c);
    // 투명 가장자리가 멀리서 검게 번지지 않게: 알파를 곱해 올리고, 색 변환은 셰이더에서 되돌린 뒤 한다
    t.colorSpace = THREE.NoColorSpace;
    t.premultiplyAlpha = true;
    t.anisotropy = 4;
    arts.set(key, t);
  }
  return t;
}

/** 얼굴 그림 11장 모두 (준비 화면에서 미리 그래픽 카드에 올린다 — 처음 보는 얼굴마다 멈칫하지 않게) */
export function allFaceTextures(): THREE.Texture[] {
  return Object.values(FACES).flatMap((l) => l.map(faceTexture));
}

function drawFace(x: CanvasRenderingContext2D, f: FaceLook): void {
  // 미터 좌표: 원점 = 두 눈 가운데, 위가 +y
  x.setTransform(ART / ART_W, 0, 0, -ART / ART_H, ART / 2, ART / 2 + (PLATE.dy * ART) / ART_H);
  x.lineCap = x.lineJoin = 'round';
  const line = (color: string, w: number, path: () => void) => { x.strokeStyle = color; x.lineWidth = w; x.beginPath(); path(); x.stroke(); };
  const fill = (color: string, path: () => void) => { x.fillStyle = color; x.beginPath(); path(); x.fill(); };
  const dot = (px: number, py: number, rx: number, ry: number, color: string) => fill(color, () => x.ellipse(px, py, rx, ry, 0, 0, 7));
  if (f.blush) for (const s of [-1, 1]) {
    const g = x.createRadialGradient(s * 0.041, -0.034, 0, s * 0.041, -0.034, 0.015);
    g.addColorStop(0, f.blush);
    g.addColorStop(1, 'rgba(240,110,110,0)');
    x.fillStyle = g;
    x.fillRect(-0.07, -0.07, 0.14, 0.07);
  }
  if (f.stubble) {
    // 경계가 부드러운 점을 겹쳐 그린다 (canvas filter blur 는 아이폰 Safari 가 지원하지 않음)
    const clear = f.stubble.replace(/[\d.]+\)$/, '0)');
    x.save();
    x.beginPath(); x.rect(-0.07, -0.12, 0.14, 0.0735); x.clip();
    for (const [px, py, r] of [[0, -0.083, 0.04], [-0.034, -0.07, 0.03], [0.034, -0.07, 0.03]] as const) {
      const g = x.createRadialGradient(px, py, r * 0.35, px, py, r);
      g.addColorStop(0, f.stubble);
      g.addColorStop(1, clear);
      x.fillStyle = g;
      x.fillRect(px - r, py - r, r * 2, r * 2);
    }
    x.restore();
  }
  const E: Eye = { w: 0.0165, h: 0.0145, open: 1, tilt: 0, ...f.eye };
  const B: Brow = { y: 0.0225, t: 0.0052, a: 0, arc: 0.003, lift: 0, ...f.brow };
  const ink = '#1d1512';
  for (const s of [-1, 1]) {
    x.save();
    x.translate(s * 0.0325, -0.001);
    x.scale(s, 1); // 안쪽이 −x, 바깥이 +x
    x.rotate(E.tilt);
    const lid = E.h * (E.open * 2 - 1);
    x.save();
    x.beginPath(); x.ellipse(0, 0, E.w, E.h, 0, 0, 7); x.clip();
    x.beginPath(); x.rect(-0.03, -0.03, 0.06, 0.03 + lid); x.clip();
    x.fillStyle = '#fbfaf5';
    x.fillRect(-0.03, -0.03, 0.06, 0.06);
    const px = -0.0012;
    const py = Math.min(0, lid - 0.009);
    dot(px, py, 0.0092, 0.0101, f.irisDark);
    dot(px, py - 0.0012, 0.0075, 0.0081, f.iris);
    dot(px, py, 0.0046, 0.0053, '#17120f');
    // 반짝임은 두 눈 모두 같은 쪽
    dot(px + s * 0.0032, py + 0.0042, 0.0027, 0.003, '#ffffff');
    dot(px - s * 0.003, py - 0.0042, 0.0013, 0.0014, '#ffffff');
    x.fillStyle = 'rgba(40,30,60,.16)';
    x.fillRect(-0.03, lid - 0.0035, 0.06, 0.01);
    x.restore();
    line(ink, f.lash ? 0.0036 : 0.0029, () => {
      if (E.open >= 0.98) { x.ellipse(0, 0, E.w, E.h, 0, 0.12 * Math.PI, 0.9 * Math.PI); return; }
      const q = E.w * Math.sqrt(Math.max(0, 1 - (lid / E.h) ** 2));
      x.moveTo(-q - 0.0012, lid);
      x.quadraticCurveTo(0, lid + 0.0025, q + 0.0025, lid + (f.lash ? 0.002 : -0.0005));
    });
    line('rgba(60,35,25,.7)', 0.0011, () => x.ellipse(0, 0, E.w, E.h, 0, 1.2 * Math.PI, 1.8 * Math.PI));
    if (f.lash) for (const [a, b] of [[0.0205, 0.0113], [0.022, 0.008]] as const) line(ink, 0.0024, () => { x.moveTo(E.w * 0.86, (b - 0.0045) * 0.85); x.lineTo(a, b); });
    x.rotate(-E.tilt);
    x.translate(0, s > 0 ? B.lift : 0);
    const w = 0.0165;
    const y0 = B.y - B.a * w;
    const y1 = B.y + B.a * w;
    fill(f.browColor, () => {
      x.moveTo(-w, y0 - B.t / 2);
      x.lineTo(-w, y0 + B.t / 2);
      x.quadraticCurveTo(0, B.y + B.t / 2 + B.arc * 2, w * 1.08, y1 + 0.0006);
      x.quadraticCurveTo(0, B.y - B.t / 2 + B.arc * 1.6, -w, y0 - B.t / 2);
    });
    x.restore();
  }
  // 코 그늘
  line('rgba(90,40,20,.42)', 0.0019, () => { x.moveTo(-0.0075, -0.0462); x.quadraticCurveTo(0, -0.0505, 0.0075, -0.0462); });
  // 입
  const my = -0.0655;
  const dark = '#4a1c1a';
  if (f.mouth === 'grin' || f.mouth === 'open') {
    const grin = f.mouth === 'grin';
    const w = grin ? 0.021 : 0.0165;
    const h = grin ? 0.0115 : 0.0135;
    const shape = () => {
      x.moveTo(-w, my + 0.004);
      x.quadraticCurveTo(0, my + 0.001, w, my + 0.004);
      x.quadraticCurveTo(w * 0.7, my - h, 0, my - h);
      x.quadraticCurveTo(-w * 0.7, my - h, -w, my + 0.004);
      x.closePath();
    };
    fill(dark, shape);
    x.save();
    x.beginPath(); shape(); x.clip();
    x.fillStyle = '#ffffff';
    x.fillRect(-0.03, my - (grin ? 0.0055 : 0.002), 0.06, 0.02);
    if (!grin) dot(0, my - h, 0.009, 0.0055, '#d9646a');
    x.restore();
    line(f.lip ?? dark, 0.0021, shape);
  } else {
    if (f.lip) fill(f.lip, () => {
      x.moveTo(-0.0145, my);
      x.quadraticCurveTo(-0.006, my + 0.0062, 0, my + 0.0036);
      x.quadraticCurveTo(0.006, my + 0.0062, 0.0145, my);
      x.quadraticCurveTo(0, my - 0.0105, -0.0145, my);
    });
    const [l, m, r] = ({ smile: [0.003, -0.0075, 0.003], smirk: [-0.0006, -0.0055, 0.0065], flat: [0, 0, 0], frown: [-0.0035, 0.0045, -0.0035] } as const)[f.mouth];
    const w = f.lip ? 0.0145 : 0.0175;
    line(dark, 0.0024, () => { x.moveTo(-w, my + l); x.quadraticCurveTo(0, my + m, w, my + r); });
  }
  if (f.freckles) for (const s of [-1, 1]) for (const [a, b] of [[0.026, -0.03], [0.033, -0.027], [0.04, -0.031], [0.031, -0.036], [0.038, -0.038]] as const) dot(s * a, b, 0.0013, 0.0015, 'rgba(150,75,35,.65)');
  if (f.scar) line('rgba(190,90,75,.95)', 0.0024, () => { x.moveTo(0.044, 0.029); x.lineTo(0.041, 0.017); x.moveTo(0.038, -0.018); x.lineTo(0.036, -0.033); });
  if (f.mole) dot(0.021, -0.057, 0.0015, 0.0017, '#3a2018');
  if (f.mustache) fill(f.mustache, () => {
    x.moveTo(0, -0.0515);
    x.quadraticCurveTo(0.012, -0.05, 0.024, -0.0615);
    x.quadraticCurveTo(0.01, -0.0615, 0, -0.0585);
    x.quadraticCurveTo(-0.01, -0.0615, -0.024, -0.0615);
    x.quadraticCurveTo(-0.012, -0.05, 0, -0.0515);
  });
}

// ---------- 머리카락 ----------
const DEG = Math.PI / 180;
/** 머리 모양 하나를 만드는 곳. 각도: az 0 = 앞, 90 = 왼쪽(+x) · el 0 = 눈 높이, 90 = 정수리 */
class Barber {
  readonly parts: Shape[] = [];
  readonly ey: number;
  private readonly mid: P3;
  private readonly src: THREE.BufferGeometry;
  private readonly lod: number;
  constructor(kind: BodyKind, src: THREE.BufferGeometry, lod: number) {
    this.ey = EYE_Y[kind];
    this.mid = V(0, this.ey + 0.018, -0.012);
    this.src = src;
    this.lod = lod;
  }
  private on(az: number, el: number, r: number): { p: P3; d: P3 } {
    const d = V(Math.sin(az * DEG) * Math.cos(el * DEG), Math.sin(el * DEG), Math.cos(az * DEG) * Math.cos(el * DEG));
    return { p: V(this.mid.x + d.x * 0.08 * r, this.mid.y + d.y * 0.1 * r, this.mid.z + d.z * 0.1 * r), d };
  }
  /** 두피를 덮는 껍질: 두상을 떼어 부풀림. front·back = 이마·뒷목 머리선 높이(눈 기준), t = 두께 */
  scalp(t: number, front: number, back = -0.055, crown = 0): void {
    const { ey, mid } = this;
    const edge = (v: P3) => ey + THREE.MathUtils.lerp(back, front, THREE.MathUtils.smoothstep(v.z, -0.065, 0.055));
    const s = pick(this.src, (a, b, c) => [a, b, c].every((v) => v.y > ey - 0.1) && [a, b, c].some((v) => v.y > edge(v)));
    const raw = s.p.map((v) => v.clone());
    // 머리선 아래로 내려온 점은 선 위로 올려 가장자리를 곧게, 귀는 눌러서
    for (const v of s.p) { v.y = Math.max(v.y, edge(v)); v.x = THREE.MathUtils.clamp(v.x, -0.077, 0.077); }
    const base = s.p.map((v) => v.clone());
    const near = neighbours(s);
    for (let k = 0; k < [8, 3, 1][this.lod]!; k++) {
      const q = s.p.map((v) => v.clone());
      s.p.forEach((v, i) => {
        const m = V(0, 0, 0);
        for (const j of near[i]!) m.add(q[j]!);
        if (near[i]!.size) v.lerp(m.divideScalar(near[i]!.size), 0.5);
      });
    }
    s.p.forEach((v, i) => {
      const n = v.clone().sub(mid).normalize();
      const k = THREE.MathUtils.smoothstep(base[i]!.y - edge(base[i]!), -0.006, 0.03);
      v.addScaledVector(n, 0.004 + t * k + crown * Math.max(0, n.y) ** 2);
      // 원래 두상보다는 반드시 바깥 (살이 비치지 않게 — RC-163 땜빵)
      const want = raw[i]!.distanceTo(mid) + 0.004 + this.lod * 0.002;
      const have = v.distanceTo(mid);
      if (Math.abs(raw[i]!.x) < 0.079 && have < want) v.addScaledVector(n, want - have);
    });
    this.parts.push(s);
  }
  /** 가닥 하나: 납작하고 끝이 뾰족한 곡선. bend = 끝에서 휘는 양 · cone = 뿌리가 굵은 뿔 */
  lock(at: P3, dir: P3, len: number, w: number, t: number, bend: P3, out: P3, cone = false): void {
    const [N, M] = ([[5, 6], [3, 4], [2, 3]] as const)[this.lod] ?? [2, 3];
    const d = dir.clone().normalize();
    const p: P3[] = [];
    const tr: [number, number, number][] = [];
    for (let i = 0; i < N; i++) {
      const s = i / N;
      const c = at.clone().addScaledVector(d, len * s).addScaledVector(bend, s * s);
      const along = d.clone().multiplyScalar(len).addScaledVector(bend, 2 * s).normalize();
      const side = V(0, 0, 0).crossVectors(along, out).normalize();
      const up = V(0, 0, 0).crossVectors(side, along).normalize();
      const k = cone ? (1 - s) ** 0.8 : Math.sin(Math.PI * (0.25 + 0.75 * s)) ** 0.8;
      for (let a = 0; a < M; a++) p.push(c.clone().addScaledVector(side, Math.cos((a / M) * Math.PI * 2) * w * k).addScaledVector(up, Math.sin((a / M) * Math.PI * 2) * t * k));
    }
    const tip = p.length;
    p.push(at.clone().addScaledVector(d, len).add(bend));
    for (let i = 0; i < N; i++) for (let a = 0; a < M; a++) {
      const b = (a + 1) % M;
      if (i === N - 1) tr.push([i * M + b, i * M + a, tip]);
      else tr.push([i * M + b, i * M + a, (i + 1) * M + b], [(i + 1) * M + b, i * M + a, (i + 1) * M + a]);
    }
    for (let a = 1; a < M - 1; a++) tr.push([0, a, a + 1]);
    this.parts.push({ p, t: tr });
  }
  put(az: number, el: number, dir: [number, number, number], len: number, w: number, t: number, bend: [number, number, number] = [0, 0, 0], r = 0.98, cone = false): void {
    const { p, d } = this.on(az, el, r);
    this.lock(p, V(...dir), len, w, t, V(...bend), d, cone);
  }
  ball(at: P3, r: number): void {
    const g = new THREE.IcosahedronGeometry(r, this.lod === 0 ? 1 : 0);
    const pos = g.getAttribute('position');
    g.setIndex(Array.from({ length: pos.count }, (_, i) => i));
    const s = pick(g, () => true);
    for (const v of s.p) v.add(at);
    this.parts.push(s);
  }
  /** 옆·뒤로 늘어뜨린 머리 */
  fall(from: number, to: number, step: number, el: number, len: number, w: number, flare: number): void {
    for (let a = from; a <= to; a += step) {
      const [x, z] = [Math.sin(a * DEG), Math.cos(a * DEG)];
      this.put(a, el, [x * 0.22, -1, z * 0.22], len, w, 0.012, [x * flare, 0, z * flare], 1);
    }
  }
  /** 이마로 내린 앞머리 [방향, 높이, 길이, 옆으로] */
  bangs(list: [number, number, number, number][]): void {
    for (const [a, e, l, dx] of list) this.put(a, e + 14, [dx, -0.5, 0.75], l + 0.018, 0.024, 0.009, [0, -0.036, -0.022], 1.03);
  }
  /** 뒤로 묶은 머리 */
  tail(y: number): void {
    const at = V(0, this.ey + y, -0.115);
    this.ball(at, 0.022);
    for (const s of [-1, 0, 1]) this.lock(at, V(s * 0.12, -0.35, -0.9), 0.17, 0.034, 0.028, V(s * 0.012, -0.13, 0.04), V(0, 0.45, -0.9));
  }
  curls(count: number, r: number): void {
    for (let i = 0; i < count; i++) {
      const el = Math.asin(Math.max(-0.35, 1 - ((i + 0.5) / count) * 1.35)) / DEG;
      const { p, d } = this.on((i * 2.39996) / DEG, el, 1.1);
      if ((d.z > 0.25 && d.y < 0.42) || p.y < this.ey - 0.035) continue;
      this.ball(p, r + (i % 3) * 0.004);
    }
  }
}

const CUTS: Record<HairStyle, (b: Barber, lod: number) => void> = {
  bald() {}, // 머리카락 없음 — 몸 모델의 두상이 그대로 보인다
  buzz: (b) => b.scalp(0.004, 0.05, -0.05),
  swept(b) {
    b.scalp(0.012, 0.05);
    for (const [a, e, l] of [[-42, 34, 0.075], [-26, 38, 0.09], [-9, 40, 0.095], [8, 40, 0.09], [25, 37, 0.08], [42, 32, 0.06]] as const) b.put(a, e, [0.55, 0.75, 0.25], l, 0.022, 0.012, [0.02, -0.02, -0.035]);
    for (const [a, e] of [[-50, 58], [-15, 62], [20, 62], [55, 55], [-90, 45], [90, 42]] as const) b.put(a, e, [0.35, 0.35, -0.7], 0.075, 0.024, 0.012, [0, -0.03, 0]);
    for (const a of [150, 180, 210]) b.put(a, 10, [0, -0.9, -0.2], 0.07, 0.026, 0.01, [0, 0, 0.012]);
  },
  spiky(b) {
    b.scalp(0.01, 0.052);
    let k = 0;
    for (const [el, n] of [[36, 9], [58, 7], [80, 4]] as const) for (let i = 0; i < n; i++) {
      const a = (i / n) * 360 + (k++ % 2) * 14;
      const c = Math.cos(el * DEG) * 0.7;
      b.put(a, el, [Math.sin(a * DEG) * c, 0.9, Math.cos(a * DEG) * c + 0.08], 0.066 + (i % 3) * 0.012, 0.031, 0.024, [0, 0, 0], 0.9, true);
    }
    for (const a of [120, 150, 180, 210, 240]) b.put(a, 14, [Math.sin(a * DEG) * 0.3, -0.9, Math.cos(a * DEG) * 0.3], 0.07, 0.026, 0.01, [0, 0, 0]);
  },
  curly(b, lod) {
    b.scalp(0.014, 0.052);
    b.curls([46, 46, 24][lod]!, [0.029, 0.029, 0.038][lod]!);
  },
  part(b) {
    b.scalp(0.014, 0.055);
    for (const [a, e, l, bx] of [[14, 46, 0.085, 0.009], [28, 42, 0.08, 0.0075], [44, 36, 0.075, 0.0036]] as const) b.put(a, e, [0.7, -0.3, 0.45], l, 0.024, 0.011, [bx, -0.035, -0.02]);
    for (const [a, e, l] of [[4, 47, 0.08], [-12, 45, 0.09], [-28, 41, 0.085], [-46, 34, 0.075]] as const) b.put(a, e, [-0.75, -0.18, 0.42], l, 0.025, 0.011, [-0.004, -0.045, -0.022]);
    for (const a of [140, 165, 195, 220]) b.put(a, 12, [0, -1, -0.1], 0.08, 0.027, 0.011, [0, 0, 0.012]);
  },
  mohawk(b) {
    b.scalp(0.002, 0.05, -0.05);
    for (let i = 0; i < 9; i++) {
      const e = (38 + i * 17) * DEG;
      const at = V(0, b.ey + 0.018 + Math.sin(e) * 0.09, -0.012 + Math.cos(e) * 0.09);
      b.lock(at, V(0, Math.sin(e) * 0.9 + 0.35, Math.cos(e) * 0.9), 0.09 - Math.abs(i - 3) * 0.005, 0.036, 0.017, V(0, 0, -0.02), V(1, 0, 0), true);
    }
  },
  bob(b) {
    b.scalp(0.017, 0.056, -0.05);
    b.fall(68, 292, 16, 22, 0.125, 0.025, -0.018);
    b.bangs([[-40, 38, 0.082, -0.1], [-20, 41, 0.08, 0], [0, 42, 0.078, 0], [20, 41, 0.08, 0], [40, 38, 0.082, 0.1]]);
  },
  pony(b) {
    b.scalp(0.011, 0.056, -0.05, 0.006);
    b.tail(0.055);
    for (const s of [-1, 1]) b.put(s * 52, 34, [s * 0.25, -1, 0.2], 0.1, 0.012, 0.007, [0, 0, -0.01], 1.03);
    b.bangs([[-20, 45, 0.045, -0.7], [20, 45, 0.045, 0.7]]);
  },
  long(b) {
    b.scalp(0.016, 0.056, -0.05);
    b.fall(74, 89, 15, 24, 0.23, 0.028, 0.012);
    b.fall(104, 256, 15, 24, 0.23, 0.031, 0.05); // 뒤는 더 벌려 높은 깃(긴 코트) 밖으로
    b.fall(271, 286, 15, 24, 0.23, 0.028, 0.012);
    for (const [a, l, dx] of [[8, 0.09, 0.85], [24, 0.1, 0.55], [-6, 0.09, -0.85], [-22, 0.1, -0.6]] as const) b.put(a, 47, [dx, -0.6, 0.35], l, 0.021, 0.01, [dx * 0.01, -0.04, -0.03], 1.02);
  },
  bun(b) {
    b.scalp(0.011, 0.055, -0.05, 0.006);
    for (const s of [-1, 1]) b.ball(V(s * 0.058, b.ey + 0.118, -0.03), 0.036);
    b.bangs([[-28, 42, 0.05, -0.15], [-10, 44, 0.05, 0.05], [9, 44, 0.05, -0.05], [28, 42, 0.05, 0.15]]);
    for (const s of [-1, 1]) b.put(s * 62, 28, [s * 0.1, -1, 0.15], 0.095, 0.013, 0.007, [0, 0, 0], 1.03);
  },
  pixie(b) {
    b.scalp(0.015, 0.055, -0.045);
    for (const [a, l] of [[-26, 0.075], [-8, 0.085], [10, 0.085], [28, 0.07]] as const) b.put(a, 48, [-0.7, -0.5, 0.42], l, 0.022, 0.01, [-0.006, -0.03, -0.025], 1.02);
    for (let a = 80; a <= 280; a += 25) b.put(a, 20, [0, -1, 0], 0.075, 0.024, 0.01);
  },
};
/** 헬멧을 썼을 때: 얇은 두피 + 헬멧 아래로 내려오는 머리만 (뾰족머리·만두머리가 헬멧을 뚫지 않게) */
function underHelmet(b: Barber, style: HairStyle): void {
  if (style === 'bald') return;
  b.scalp(0.001, 0.05, -0.05);
  if (style === 'bob') b.fall(84, 276, 16, 2, 0.085, 0.022, -0.012);
  if (style === 'long') b.fall(84, 276, 16, 2, 0.19, 0.025, 0.01);
  if (style === 'pony') b.tail(-0.025);
}

// ---------- 합치기 ----------
const heads = new Map<string, THREE.BufferGeometry>();
/** 얼굴 판 + 머리카락 (모델 기본 자세 좌표, 같은 머리 모양은 모두가 같이 씀) */
export function headGeometry(kind: BodyKind, style: HairStyle, lod: number, helmet: boolean, skin: THREE.BufferGeometry, eyes: THREE.BufferGeometry | null): THREE.BufferGeometry {
  const key = `${kind}|${style}|${lod}|${helmet}`;
  const had = heads.get(key);
  if (had) return had;
  const face = plate(kind, lod, skin, eyes);
  const b = new Barber(kind, skin, lod);
  if (helmet) underHelmet(b, style);
  else CUTS[style](b, lod);
  const pos: number[] = [];
  const uv: number[] = [...face.uv];
  const hair: number[] = [];
  const index: number[] = [];
  [face, ...b.parts].forEach((s, n) => {
    const from = pos.length / 3;
    for (const v of s.p) {
      pos.push(v.x, v.y, v.z);
      hair.push(n ? 1 : 0);
      if (n) uv.push(0, 0);
    }
    for (const t of s.t) for (const i of t) index.push(from + i);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('hair', new THREE.Uint8BufferAttribute(hair, 1));
  g.setIndex(index);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  heads.set(key, g);
  return g;
}

/** 얼굴·머리카락 재질: 머리는 머리색, 얼굴은 살색 위에 그림 */
export function headMaterial(look: FaceLook, skin: string): THREE.Material {
  const m = softShade(lambert({ color: 0xffffff }));
  const u = { uFace: { value: faceTexture(look) }, uSkin: { value: new THREE.Color(skin) }, uHair: { value: new THREE.Color(look.hairColor) } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float hair;\nvarying vec3 vFace;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFace = vec3(uv, hair);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uFace;\nuniform vec3 uSkin, uHair;\nvarying vec3 vFace;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec4 ink = texture2D(uFace, vFace.xy);
        vec3 c = pow(ink.rgb / max(ink.a, 0.001), vec3(2.2));
        diffuseColor.rgb *= vFace.z > 0.5 ? uHair : mix(uSkin, c, ink.a);
      }`);
  };
  m.customProgramCacheKey = () => 'jr-head';
  return m;
}
