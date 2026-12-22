/**
 * 새 몸의 옷 (G3c, RC-164): 몸 표면을 떼어 부풀린 '껍질'로 옷을 만든다. 뼈 무게를 몸에서 그대로 물려받아 저절로 같이 움직인다.
 * 몸 + 옷 + 신발을 지오메트리 하나로 합치고(그리기 횟수 그대로), 옷에 가린 몸 삼각형은 지운다.
 * 색은 꼭짓점의 색 번호(pal) → 사람마다 다른 색 목록(uniform)이라, 같은 옷은 모두가 지오메트리 하나를 같이 쓴다.
 *
 * 좌표는 모델 기본 자세(T 자, 발 y = 0, 앞 = +z, 팔은 ±x 로 뻗음)의 미터.
 * **스킨을 바꾸거나 더할 때는 맨 아래 LOOKS 만 고친다** (키 = lookKey — economy.json 스킨의 top, 하네스를 멘 셔츠만 따로 vanguard). 모든 top 에 옷이 있어야 한다(타입이 잡음).
 */
import * as THREE from 'three';
import type { SkinDef } from '../core/data.ts';
import type { BodyKind } from './skinned_body.ts';
import { lambert, softShade } from './toon.ts';
import { underFace } from './faces.ts';

/** 색 번호 */
export const PAL = { skin: 0, top: 1, topDark: 2, bottom: 3, bottomTrim: 4, shoe: 5, sole: 6, accent: 7, lining: 8, under: 9, metal: 10, glove: 11, belt: 12, gear: 13, spotA: 14, spotB: 15, spotC: 16 } as const;
export type PalKey = keyof typeof PAL;
type Palette = Partial<Record<PalKey, string>>;

/** 옷 재단 치수 (모델 기본 자세에서 잰 값) */
interface Dim { neck: number; shoulder: number; elbow: number; wrist: number; knee: number; armY: number; armZ: number }
const DIM: Record<BodyKind, Dim> = {
  male: { neck: 1.52, shoulder: 0.212, elbow: 0.463, wrist: 0.69, knee: 0.542, armY: 1.455, armZ: -0.068 },
  female: { neck: 1.485, shoulder: 0.152, elbow: 0.392, wrist: 0.625, knee: 0.535, armY: 1.418, armZ: -0.056 },
};

interface Vert { p: THREE.Vector3; n: THREE.Vector3; si: number[]; sw: number[] }
interface Tri { v: [Vert, Vert, Vert]; c: number }
/** 자리 → 값. 0 이상이면 안쪽 */
type Field = (p: THREE.Vector3) => number;
/** 여러 경계를 모두 만족하는 범위 — 하나씩 차례로 자르므로, 큰 삼각형(멀리 판) 한가운데의 가는 줄도 살아남는다 */
type Cut = Field | Field[];

// ---------- 삼각형 자르기 ----------
/** 경계 위의 새 꼭짓점 (뼈 무게는 큰 것 4개만) */
function between(a: Vert, b: Vert, t: number): Vert {
  const w = new Map<number, number>();
  for (const [v, k] of [[a, 1 - t], [b, t]] as const) v.si.forEach((s, i) => { if (v.sw[i]! > 0) w.set(s, (w.get(s) ?? 0) + v.sw[i]! * k); });
  const top = [...w].sort((x, y) => y[1] - x[1]).slice(0, 4);
  const sum = top.reduce((s, x) => s + x[1], 0) || 1;
  while (top.length < 4) top.push([0, 0]);
  return { p: a.p.clone().lerp(b.p, t), n: a.n.clone().lerp(b.n, t).normalize(), si: top.map((x) => x[0]), sw: top.map((x) => x[1] / sum) };
}

/** 삼각형들을 경계 f = 0 에서 잘라 안(f ≥ 0)·밖으로 나눈다 — 밑단·줄무늬가 곧은 선이 된다 */
export function split(tris: Tri[], cut: Cut): { inside: Tri[]; outside: Tri[] } {
  if (Array.isArray(cut)) {
    // 어느 경계 하나라도 통째로 바깥인 삼각형은 자르지 않고 그대로 (안 그러면 상관없는 곳까지 잘게 쪼개짐)
    const outside: Tri[] = [];
    let inside: Tri[] = [];
    for (const t of tris) (cut.some((f) => t.v.every((v) => f(v.p) < 0)) ? outside : inside).push(t);
    for (const f of cut) {
      const r = split(inside, f);
      inside = r.inside;
      for (const t of r.outside) outside.push(t);
    }
    return { inside, outside };
  }
  const f = cut;
  const inside: Tri[] = [];
  const outside: Tri[] = [];
  const val = new Map<Vert, number>();
  const at = (v: Vert) => {
    let x = val.get(v);
    if (x === undefined) val.set(v, (x = f(v.p)));
    return x;
  };
  for (const t of tris) {
    const d = t.v.map(at);
    if (d.every((x) => x >= 0)) { inside.push(t); continue; }
    if (d.every((x) => x < 0)) { outside.push(t); continue; }
    const a: Vert[] = [];
    const b: Vert[] = [];
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      const v = t.v[i]!;
      (d[i]! >= 0 ? a : b).push(v);
      if (d[i]! >= 0 !== d[j]! >= 0) {
        const m = between(v, t.v[j]!, d[i]! / (d[i]! - d[j]!));
        a.push(m);
        b.push(m);
      }
    }
    for (const [poly, out] of [[a, inside], [b, outside]] as const)
      for (let i = 1; i + 1 < poly.length; i++) out.push({ v: [poly[0]!, poly[i]!, poly[i + 1]!], c: t.c });
  }
  return { inside, outside };
}

/** 안쪽만 c 색으로 */
function paint(tris: Tri[], f: Cut, c: PalKey): Tri[] {
  const { inside, outside } = split(tris, f);
  return [...outside, ...inside.map((t) => ({ v: t.v, c: PAL[c] }))];
}
const yOver = (y: number): Field => (p) => p.y - y;
const yUnder = (y: number): Field => (p) => y - p.y;
const xOver = (x: number): Field => (p) => Math.abs(p.x) - x;
/** x 가 가운데 at 에서 w 안 (세로 줄) */
const strip = (w: number, at = 0): Field[] => [(p) => p.x - at + w, (p) => at + w - p.x];
const front: Field = (p) => p.z;
const zStrip = (w: number, at: number): Field[] => [(p) => p.z - at + w, (p) => at + w - p.z];

// ---------- 몸 표면 ----------
interface Surface { verts: Vert[]; tris: [number, number, number][] }
/** 위치가 같은 꼭짓점을 합친 몸 표면 */
function weld(g: THREE.BufferGeometry): Surface {
  const pos = g.getAttribute('position');
  const si = g.getAttribute('skinIndex');
  const sw = g.getAttribute('skinWeight');
  const idx = g.index!;
  const byKey = new Map<string, number>();
  const id = new Map<number, number>();
  const verts: Vert[] = [];
  const get = (i: number): number => {
    const had = id.get(i);
    if (had !== undefined) return had;
    const key = `${Math.round(pos.getX(i) * 5000)},${Math.round(pos.getY(i) * 5000)},${Math.round(pos.getZ(i) * 5000)}`;
    let j = byKey.get(key);
    if (j === undefined) {
      j = verts.length;
      byKey.set(key, j);
      const four = [0, 1, 2, 3];
      verts.push({ p: new THREE.Vector3().fromBufferAttribute(pos, i), n: new THREE.Vector3(), si: four.map((k) => si.getComponent(i, k)), sw: four.map((k) => sw.getComponent(i, k)) });
    }
    id.set(i, j);
    return j;
  };
  const tris: [number, number, number][] = [];
  for (let i = 0; i < idx.count; i += 3) {
    const a = get(idx.getX(i));
    const b = get(idx.getX(i + 1));
    const c = get(idx.getX(i + 2));
    if (a !== b && b !== c && a !== c) tris.push([a, b, c]);
  }
  smoothNormals(verts, tris);
  return { verts, tris };
}
const _e = new THREE.Vector3();
const _f = new THREE.Vector3();
function smoothNormals(verts: Vert[], tris: [number, number, number][]): void {
  for (const v of verts) v.n.set(0, 0, 0);
  for (const [a, b, c] of tris) {
    const A = verts[a]!;
    const B = verts[b]!;
    const C = verts[c]!;
    _e.subVectors(B.p, A.p).cross(_f.subVectors(C.p, A.p));
    A.n.add(_e);
    B.n.add(_e);
    C.n.add(_e);
  }
  for (const v of verts) v.n.normalize();
}
const toTris = (s: Surface, c: PalKey): Tri[] => s.tris.map(([a, b, d]) => ({ v: [s.verts[a]!, s.verts[b]!, s.verts[d]!], c: PAL[c] }));

/** 옷 만드는 곳: 상세도 하나의 몸 표면에서 조각들을 모은다 */
class Tailor {
  readonly out: Tri[] = [];
  /** 외곽선을 안 두르는 것 (잎 — 두르면 잎마다 검은 선이 뭉침) */
  readonly plain: Tri[] = [];
  readonly d: Dim;
  private readonly body: Surface;
  private readonly bone: (name: string) => number;
  readonly lod: number;
  constructor(body: Surface, d: Dim, bone: (name: string) => number, lod: number) {
    this.body = body;
    this.d = d;
    this.bone = bone;
    this.lod = lod;
  }

  /**
   * 몸 표면을 떼어 부풀린 옷감. sel = 넉넉히 고르는 범위 · keep = 실제 옷 범위(여기서 곧게 자름) · thick = 몸에서 띄울 거리(m)
   * · smooth = 근육 굴곡을 지우는 정도(멀리 판은 삼각형이 커서 적게)
   */
  cloth(o: { sel: (p: THREE.Vector3) => boolean; keep: Cut; thick: (p: THREE.Vector3) => number; smooth: number; color: PalKey }): Tri[] {
    const src = this.body;
    const map = new Map<number, number>();
    const from: Vert[] = [];
    const tris: [number, number, number][] = [];
    for (const t of src.tris) {
      if (!t.some((i) => o.sel(src.verts[i]!.p))) continue;
      tris.push(t.map((i) => {
        let j = map.get(i);
        if (j === undefined) { map.set(i, (j = from.length)); from.push(src.verts[i]!); }
        return j;
      }) as [number, number, number]);
    }
    // 가장자리(삼각형 하나에만 붙은 변)는 고정 — 안 그러면 문지를수록 옷이 줄어든다
    const edges = new Map<string, number>();
    const near = from.map(() => new Set<number>());
    for (const t of tris) for (let k = 0; k < 3; k++) {
      const a = t[k]!;
      const b = t[(k + 1) % 3]!;
      near[a]!.add(b);
      near[b]!.add(a);
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
    const pinned = new Set<number>();
    for (const [key, n] of edges) if (n === 1) for (const s of key.split(',')) pinned.add(Number(s));
    let pos = from.map((v) => v.p.clone());
    const relax = (k: number) => {
      pos = pos.map((p, i) => {
        if (pinned.has(i) || near[i]!.size === 0) return p;
        const s = new THREE.Vector3();
        for (const j of near[i]!) s.add(pos[j]!);
        return p.clone().lerp(s.divideScalar(near[i]!.size), k);
      });
    };
    const rounds = Math.round(o.smooth * ([1, 0.45, 0.15][this.lod] ?? 0.15));
    for (let k = 0; k < rounds; k++) relax(0.6);
    pos.forEach((p, i) => {
      const v = from[i]!;
      const gap = _e.subVectors(p, v.p).dot(v.n);
      const want = o.thick(v.p);
      if (gap < want) p.addScaledVector(v.n, want - gap);
    });
    if (this.lod === 0) for (let k = 0; k < Math.min(o.smooth, 2); k++) relax(0.4);
    const verts = from.map((v, i) => ({ p: pos[i]!, n: new THREE.Vector3(), si: v.si, sw: v.sw }));
    smoothNormals(verts, tris);
    return split(toTris({ verts, tris }, o.color), o.keep).inside;
  }

  /** 뼈 하나에 붙는 단순 도형 (신발·후드·깃) */
  solid(g: THREE.BufferGeometry, bone: string, color: PalKey, m?: THREE.Matrix4): Tri[] {
    if (m) g.applyMatrix4(m);
    const n = g.getAttribute('position').count;
    const b = this.bone(bone);
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 === 0 ? b : 0)), 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    return toTris(weld(g), color);
  }

  /** 안쪽 면 (깃·코트 자락처럼 속이 보이는 옷): 살짝 안으로 들인 뒤집힌 복사 */
  lined(tris: Tri[], gap = 0.004): Tri[] {
    const copy = new Map<Vert, Vert>();
    const inner = (v: Vert) => {
      let c = copy.get(v);
      if (!c) copy.set(v, (c = { p: v.p.clone().addScaledVector(v.n, -gap), n: v.n.clone().negate(), si: v.si, sw: v.sw }));
      return c;
    };
    return [...tris, ...tris.map((t): Tri => ({ v: [inner(t.v[0]), inner(t.v[2]), inner(t.v[1])], c: PAL.lining }))];
  }

  add(...parts: Tri[][]): void {
    for (const p of parts) for (const t of p) this.out.push(t);
  }

  // ----- 자주 쓰는 옷 -----
  /** 상의: 소매 끝 sleeve(|x|)·아랫단 hem(y). 앞 목둘레는 둥글게, 뒤는 목까지 */
  shirt(o: { sleeve: number; hem: number; thick: number | ((p: THREE.Vector3) => number); sleeveThick?: number; smooth: number; neck?: number; open?: Field }): Tri[] {
    const { d } = this;
    const r = o.neck ?? 0.09;
    const collarHole: Field = (p) => (p.z < -0.035
      ? Math.max(Math.abs(p.x) - 0.075, d.neck + 0.035 - p.y)
      : Math.min(Math.hypot(p.x, p.y - d.neck - 0.035) - r, Math.max(Math.abs(p.x) - 0.08, d.neck - 0.01 - p.y)));
    return this.cloth({
      sel: (p) => { const x = Math.abs(p.x); return p.y > o.hem - 0.05 && x < o.sleeve + 0.05 && !(x < 0.05 && p.y > d.neck + 0.05) && !(x < 0.12 && p.y > d.neck + 0.08); },
      keep: [yOver(o.hem), yUnder(d.neck + 0.07), ...strip(o.sleeve), collarHole, ...(o.open ? [o.open] : [])],
      // 멀리 판은 삼각형이 커서 바지가 비치지 않게 조금 더 띄움
      thick: (p) => (typeof o.thick === 'number' ? o.thick : o.thick(p)) + (this.lod === 2 ? 0.01 : 0) + (Math.abs(p.x) > d.shoulder + 0.05 ? (o.sleeveThick ?? 0) : 0),
      smooth: o.smooth, color: 'top',
    });
  }
  /** 바지: 허리 high → 밑단 low */
  pants(low: number, high: number, thick = 0.012): Tri[] {
    return this.cloth({ sel: (p) => p.y < high + 0.05 && p.y > low - 0.05 && Math.abs(p.x) < 0.35, keep: [yOver(low), yUnder(high)], thick: (p) => thick + (p.y < this.d.knee ? 0.008 : 0), smooth: 6, color: 'bottom' });
  }
  /** 허리에 두르는 띠 */
  band(y0: number, y1: number, thick: number, color: PalKey): Tri[] {
    return this.cloth({ sel: (p) => p.y > y0 - 0.06 && p.y < y1 + 0.06 && Math.abs(p.x) < 0.32, keep: [yOver(y0), yUnder(y1)], thick: () => thick, smooth: 5, color });
  }
  shoes(): Tri[] {
    const [w, h] = ([[14, 9], [10, 6], [6, 4]] as const)[this.lod] ?? [6, 4];
    const out: Tri[] = [];
    for (const s of [-1, 1]) {
      const foot = s > 0 ? 'foot_l' : 'foot_r';
      const g = new THREE.SphereGeometry(1, w, h);
      const q = g.getAttribute('position');
      for (let i = 0; i < q.count; i++) {
        const z = q.getZ(i);
        const y = Math.max(q.getY(i), -0.25) * (1 - 0.42 * Math.max(0, z)); // 앞코는 낮게, 바닥은 평평하게
        q.setXYZ(i, q.getX(i) * 0.074, 0.03 + (y + 0.25) * 0.085, z * 0.158);
      }
      out.push(...this.solid(g, foot, 'shoe', move(s * 0.12, 0, 0.004)));
      out.push(...this.solid(new THREE.CylinderGeometry(1, 1, 0.034, w, 1), foot, 'sole', move(s * 0.12, 0.013, 0.004, 0, [0.078, 1, 0.163])));
    }
    return out;
  }
  /** 장화 목 (신발 위로) */
  bootLegs(top: number): Tri[] {
    const t = this.cloth({ sel: (p) => p.y < top + 0.05 && p.y > 0.02, keep: [yOver(0.055), yUnder(top)], thick: () => 0.017, smooth: 2, color: 'shoe' });
    return paint(t, yOver(top - 0.022), 'sole');
  }
  /** 소매·바짓단에 두르는 띠 (|x| 범위) */
  cuff(x0: number, x1: number, thick: number, color: PalKey): Tri[] {
    return this.cloth({ sel: (p) => Math.abs(p.x) > x0 - 0.05 && Math.abs(p.x) < x1 + 0.05, keep: [xOver(x0), ...strip(x1)], thick: () => thick, smooth: 3, color });
  }
  /** 허리띠 + 버클 */
  belt(thick: number): Tri[] {
    return paint(this.band(1, 1.045, thick, 'belt'), [front, ...strip(0.028)], 'metal');
  }
  /** 바지 옆 큰 주머니 */
  cargo(): Tri[] {
    const t = this.cloth({ sel: (p) => p.y > 0.58 && p.y < 0.88 && Math.abs(p.x) < 0.35, keep: [xOver(0.15), yOver(0.665), yUnder(0.8), ...zStrip(0.06, -0.025)], thick: () => 0.034, smooth: 6, color: 'bottomTrim' });
    return t;
  }
  /** 무릎 보호대 */
  kneePads(): Tri[] {
    const y = this.d.knee + 0.005;
    return this.cloth({ sel: (p) => Math.abs(p.y - y) < 0.12, keep: [(p) => p.z + 0.02, (p) => 0.055 - Math.hypot(Math.abs(p.x) - 0.118, (p.y - y) * 0.8)], thick: () => 0.036, smooth: 4, color: 'gear' });
  }
  /** 오른 허벅지 권총집: 끈 둘 + 집 + 총 손잡이 */
  holster(): Tri[] {
    const out: Tri[] = [];
    for (const y of [0.701, 0.801]) out.push(...this.cloth({ sel: (p) => p.x < 0 && Math.abs(p.y - y) < 0.07, keep: [(p) => -0.005 - p.x, yOver(y - 0.011), yUnder(y + 0.011)], thick: () => 0.026, smooth: 5, color: 'belt' }));
    out.push(...this.solid(new THREE.BoxGeometry(0.045, 0.17, 0.09), 'thigh_r', 'belt', move(-0.222, 0.75, -0.03)));
    out.push(...this.solid(new THREE.BoxGeometry(0.032, 0.07, 0.05), 'thigh_r', 'gear', move(-0.222, 0.86, -0.045, 0.2)));
    return out;
  }
  /** 가슴 주머니 둘 */
  chestPockets(x0: number, x1: number, y0: number, y1: number, thick: number): Tri[] {
    const t = this.cloth({ sel: (p) => p.z > 0 && p.y > y0 - 0.06 && p.y < y1 + 0.06 && Math.abs(p.x) < x1 + 0.06, keep: [front, xOver(x0), ...strip(x1), yOver(y0), yUnder(y1)], thick: () => thick, smooth: 6, color: 'topDark' });
    return t;
  }
  /** 목에 두른 것 (목도리·털깃) */
  scarf(r: number, tube: number, y: number, color: PalKey): Tri[] {
    const [a, b] = ([[8, 18], [6, 12], [4, 8]] as const)[this.lod] ?? [4, 8];
    return this.solid(new THREE.TorusGeometry(r, tube, a, b), 'spine_03', color, move(0, this.d.neck + y, -0.033, Math.PI / 2 + 0.25));
  }
  /** 몸에 붙은 잎 (길리 슈트): 몸 표면 점마다 잎 한 장. 무작위지만 늘 같은 자리 */
  leaves(count: number, len: number, colors: readonly PalKey[], on: (p: THREE.Vector3) => boolean): Tri[] {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const spots = this.body.verts.filter((v) => on(v.p));
    const out: Tri[] = [];
    for (let k = 0; k < count; k++) {
      const at = spots[Math.floor(rnd() * spots.length)]!;
      const o = at.p.clone().addScaledVector(at.n, 0.012);
      // 팔은 T 자라 손 쪽이 아래
      const fall = Math.abs(o.x) > this.d.shoulder ? new THREE.Vector3(Math.sign(o.x), 0, 0) : new THREE.Vector3(0, -1, 0);
      const dir = fall.addScaledVector(at.n, 0.55 + rnd() * 0.5).normalize();
      const side = new THREE.Vector3().crossVectors(dir, at.n).normalize().multiplyScalar((0.018 + rnd() * 0.014) * [1, 1.4, 2.2][this.lod]!);
      const l = len * (0.7 + rnd() * 0.6);
      const mid = o.clone().addScaledVector(dir, l * 0.5);
      const n = new THREE.Vector3().crossVectors(side, dir).normalize();
      if (n.dot(at.n) < 0) n.negate();
      const v = (p: THREE.Vector3): Vert => ({ p, n, si: at.si, sw: at.sw });
      const q = [v(o), v(mid.clone().add(side)), v(o.clone().addScaledVector(dir, l)), v(mid.clone().sub(side))] as const;
      const c = PAL[colors[k % colors.length]!];
      // 앞뒤 모두 보이게 두 번 (한쪽은 뒤집어)
      out.push({ v: [q[0], q[1], q[2]], c }, { v: [q[0], q[2], q[3]], c }, { v: [q[0], q[2], q[1]], c }, { v: [q[0], q[3], q[2]], c });
    }
    return out;
  }
  /** 세운 깃: 앞이 open(라디안)만큼 벌어짐 */
  collar(o: { bottom: number; top: number; h: number; y: number; open: number; tilt: number; color: PalKey }): Tri[] {
    const g = new THREE.CylinderGeometry(o.top, o.bottom, o.h, [20, 12, 8][this.lod] ?? 8, 1, true, o.open / 2, Math.PI * 2 - o.open);
    return this.lined(this.solid(g, 'spine_03', o.color, move(0, this.d.neck + 0.01 + o.y, -0.03, o.tilt)));
  }
  /** 코트 자락: 골반에서 시작해 아래로 갈수록 허벅지를 따라간다 */
  skirt(y0: number, y1: number): Tri[] {
    const [N, R] = ([[28, 6], [16, 4], [10, 2]] as const)[this.lod] ?? [10, 2];
    const verts: Vert[] = [];
    const tris: [number, number, number][] = [];
    const [pelvis, left, right] = [this.bone('pelvis'), this.bone('thigh_l'), this.bone('thigh_r')];
    for (let r = 0; r <= R; r++) for (let i = 0; i <= N; i++) {
      const t = r / R;
      const slit = 0.24 * (0.25 + t * 0.75);
      const a = slit + (Math.PI * 2 - 2 * slit) * (i / N);
      const swell = 0.03 * Math.min(1, t * 3) + 0.075 * t;
      const x = Math.sin(a) * (0.198 + swell);
      const leg = Math.min(0.72, t * 1.1);
      const l = Math.min(1, Math.max(0, x / 0.24 + 0.5));
      verts.push({ p: new THREE.Vector3(x, y0 + (y1 - y0) * t, Math.cos(a) * (0.152 + swell * 0.92) - 0.022), n: new THREE.Vector3(), si: [pelvis, left, right, 0], sw: [1 - leg, leg * l, leg * (1 - l), 0] });
      if (r < R && i < N) {
        const k = r * (N + 1) + i;
        tris.push([k, k + N + 1, k + 1], [k + 1, k + N + 1, k + N + 2]);
      }
    }
    smoothNormals(verts, tris);
    return this.lined(paint(toTris({ verts, tris }, 'top'), yUnder(y1 + 0.02), 'topDark'));
  }
}
function move(x: number, y: number, z: number, tilt = 0, scale: [number, number, number] = [1, 1, 1]): THREE.Matrix4 {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, 0, 0)), new THREE.Vector3(...scale));
}

// ---------- 스킨 ----------
interface Look {
  /** 색 (안 정한 색은 스킨 색에서) */
  colors: Palette;
  /** 옷 조각들을 t 에 더한다 */
  sew: (t: Tailor) => void;
  /** 옷에 확실히 가려 지워도 되는 몸 (0 이상) — 구멍(목·소매 끝)에서 4cm 안쪽까지만 */
  covered: (d: Dim) => Field;
  /** 옷 사이로 보이는 몸에 칠할 속옷 (없으면 살) */
  under?: (d: Dim) => Cut;
  /** 손가락 없는 장갑 */
  gloves?: boolean;
  /** 이 높이 아래 다리는 맨살 (반바지) */
  bareBelow?: number;
}

/** 얼룩무늬 — 부드러운 물결 두 개를 더한 값 */
const blotch: Field = (p) => Math.sin(p.x * 31 + Math.sin(p.y * 23) * 1.6 + p.z * 17) + Math.sin(p.y * 27 - p.x * 13 + Math.sin(p.z * 21) * 1.4);
const camo = (t: Tri[]): Tri[] => paint(paint(t, (p) => blotch(p) - 0.75, 'spotA'), (p) => -0.8 - blotch(p), 'spotB');

type LookKey = SkinDef['top'] | 'vanguard';
/** 스킨 → 옷. 하네스를 멘 셔츠(용병 야전복)는 셔츠와 넥타이와 다른 옷 */
export const lookKey = (def: Pick<SkinDef, 'top' | 'harness'>): LookKey => (def.top === 'shirt' && def.harness ? 'vanguard' : def.top);

/** 새로운 스킨은 여기에. 키 = lookKey */
const LOOKS: Record<LookKey, Look> = {
  // 기본: 반팔 티 + 청바지 + 운동화
  tee: {
    colors: { bottom: '#4f74a8', shoe: '#d9d6cf', sole: '#f4f2ee' },
    covered: (d) => bodyUnder(d, 0.37, 0.14),
    sew(t) {
      t.add(paint(t.pants(0.1, 0.98), yUnder(0.135), 'bottomTrim'), t.shirt({ sleeve: 0.37, hem: 0.93, thick: 0.014, sleeveThick: 0.012, smooth: 8, neck: 0.1 }), t.shoes());
    },
  },
  // 후드 집업
  hoodie: {
    colors: { top: '#5a6270', topDark: '#464d59', bottom: '#77705f', accent: '#e8e6e0', shoe: '#d9d6cf', sole: '#f4f2ee' },
    covered: (d) => bodyUnder(d, d.wrist - 0.02, 0.14),
    sew(t) {
      const { d } = t;
      let body = t.shirt({ sleeve: d.wrist - 0.02, hem: 0.93, thick: 0.026, sleeveThick: 0.008, smooth: 14 });
      body = paint(body, yUnder(0.965), 'topDark');
      body = paint(body, xOver(d.wrist - 0.055), 'topDark');
      body = paint(body, [front, yOver(0.99), yUnder(1.12), ...strip(0.13), (p) => 0.13 - (p.y - 1.05) * 0.8 - p.x, (p) => 0.13 - (p.y - 1.05) * 0.8 + p.x], 'topDark'); // 앞주머니
      body = paint(body, [front, ...strip(0.006)], 'accent'); // 지퍼
      for (const x of [-0.034, 0.034]) body = paint(body, [front, yOver(1.32), ...strip(0.005, x)], 'accent'); // 끈
      const [w, h] = ([[14, 10], [10, 6], [6, 4]] as const)[t.lod] ?? [6, 4];
      const hood = t.solid(new THREE.SphereGeometry(0.13, w, h), 'spine_03', 'topDark', move(0, d.neck - 0.01, -0.135, 0.5, [1.12, 0.95, 0.62]));
      t.add(t.pants(0.1, 0.98), body, hood, t.collar({ bottom: 0.135, top: 0.118, h: 0.075, y: 0, open: 0.9, tilt: 0.42, color: 'top' }), t.shoes());
    },
  },
  // 무릎까지 오는 코트
  coat: {
    colors: { top: '#4b4f63', topDark: '#5f647c', bottom: '#3f4654', shoe: '#4a3d42', sole: '#33292d', accent: '#343748', under: '#c9c4ba', metal: '#d8b45a', lining: '#2b2d3a' },
    covered: (d) => {
      const base = bodyUnder(d, d.wrist - 0.015, 0.14);
      return (p) => Math.min(base(p), p.z > -0.02 && p.y > 1.2 ? Math.abs(p.x) - Math.max(0, p.y - 1.27) * 0.42 - 0.05 : 1);
    },
    under: (d) => (p) => Math.min(p.y - 1, d.neck - 0.02 - p.y, 0.25 - Math.abs(p.x), Math.hypot(p.x, p.y - d.neck - 0.02) - 0.085),
    sew(t) {
      const { d } = t;
      const lapel: Field = (p) => (p.z < 0 ? 1 : Math.abs(p.x) - Math.max(0, p.y - 1.27) * 0.42);
      let body = t.shirt({ sleeve: d.wrist - 0.015, hem: 1, thick: 0.026, sleeveThick: 0.004, smooth: 14, open: lapel });
      body = paint(body, [front, (p) => 0.03 + Math.max(0, p.y - 1.27) * 0.8 - Math.abs(p.x)], 'topDark'); // 앞섶
      body = paint(body, xOver(d.wrist - 0.06), 'topDark');
      if (t.lod === 0) for (const y of [1.12, 1.21]) for (const x of [-0.062, 0.062]) body = paint(body, [front, yOver(y - 0.011), yUnder(y + 0.011), ...strip(0.011, x)], 'metal'); // 단추
      const belt = paint(t.band(1, 1.05, 0.052, 'accent'), [front, ...strip(0.03)], 'metal');
      t.add(t.pants(0.24, 1), t.bootLegs(0.3), t.shoes(), body, t.skirt(1.03, 0.4), belt, t.collar({ bottom: 0.128, top: 0.142, h: 0.13, y: 0.025, open: 1.3, tilt: 0.16, color: 'topDark' }));
    },
  },
  // 여성: 민소매 + 카고 바지 + 장화 + 권총집
  tank: {
    colors: { under: '#7f9a94', bottom: '#b09a68', bottomTrim: '#8d7a50', shoe: '#6a4f3a', sole: '#4d392a', belt: '#5b4a35', glove: '#4b4a48', gear: '#2c2c2e' },
    covered: () => (p) => Math.min(p.y - 0.14, 0.97 - p.y, 0.35 - Math.abs(p.x)),
    under: (d) => [yOver(0.99), ...strip(0.3), (p) => Math.max(1.27 - p.y, 0.125 - Math.abs(p.x)), (p) => Math.hypot(p.x, p.y - d.neck - 0.02) - 0.13, yUnder(d.neck - 0.02)],
    gloves: true,
    sew: (t) => t.add(t.pants(0.2, 1.03), t.cargo(), t.bootLegs(0.24), t.shoes(), t.belt(0.024), t.holster()),
  },
  // 셔츠: 걷은 소매 + 줄무늬 넥타이
  shirt: {
    colors: { top: '#f0efe9', topDark: '#d5d3ca', bottom: '#565d6b', shoe: '#6b4a35', sole: '#4d3626', accent: '#c2413b', spotA: '#f0d9b0', belt: '#5a4030' },
    covered: (d) => bodyUnder(d, d.elbow, 0.14),
    sew(t) {
      const { d } = t;
      let tie = t.cloth({ sel: (p) => p.z > 0 && Math.abs(p.x) < 0.09 && p.y > 1.03 && p.y < d.neck + 0.02, keep: [front, yOver(1.09), yUnder(d.neck - 0.035), (p) => 0.016 + Math.max(0, 1.45 - p.y) * 0.045 - p.x, (p) => 0.016 + Math.max(0, 1.45 - p.y) * 0.045 + p.x], thick: () => 0.03, smooth: 8, color: 'accent' });
      if (t.lod < 2) for (let y = 1.1; y < 1.5; y += 0.046) tie = paint(tie, [(p) => p.y + p.x * 0.6 - y, (p) => y + 0.014 - p.y - p.x * 0.6], 'spotA');
      const body = paint(t.shirt({ sleeve: d.elbow + 0.02, hem: 1.02, thick: 0.016, sleeveThick: 0.008, smooth: 10 }), [front, xOver(0.055), ...strip(0.13), yOver(1.28), yUnder(1.37)], 'topDark');
      t.add(t.pants(0.1, 1.03), t.shoes(), body, t.cuff(d.elbow - 0.035, d.elbow + 0.025, 0.03, 'topDark'), t.belt(0.024), tie, t.collar({ bottom: 0.128, top: 0.1, h: 0.055, y: 0.012, open: 0.7, tilt: 0.3, color: 'topDark' }));
    },
  },
  // 여성 가죽 자켓: 앞을 연 짧은 자켓 + 청반바지 + 장화
  jacket: {
    colors: { top: '#7a4a35', topDark: '#5c3526', accent: '#9a6248', under: '#efe9df', bottom: '#5d6f8d', bottomTrim: '#93a5c0', shoe: '#54392b', sole: '#3a271d', belt: '#3c3a3a', lining: '#3b231a' },
    covered: (d) => {
      const base = bodyUnder(d, d.wrist - 0.02, 0.76);
      return (p) => Math.min(base(p), p.z > -0.02 && p.y > 1 ? Math.abs(p.x) - 0.1 - Math.max(0, p.y - 1.2) * 0.16 : 1);
    },
    under: (d) => [yOver(1), ...strip(0.2), (p) => Math.hypot(p.x, p.y - d.neck - 0.02) - 0.12, yUnder(d.neck - 0.02)],
    bareBelow: 0.74,
    sew(t) {
      const { d } = t;
      const gap: Field = (p) => (p.z < 0 ? 1 : Math.abs(p.x) - 0.045 - Math.max(0, p.y - 1.2) * 0.16);
      let body = t.shirt({ sleeve: d.wrist - 0.02, hem: 1.05, thick: 0.026, sleeveThick: 0.004, smooth: 12, open: gap });
      body = paint(body, yUnder(1.085), 'topDark');
      body = paint(body, xOver(d.wrist - 0.045), 'topDark');
      body = paint(body, [front, (p) => 0.075 + Math.max(0, p.y - 1.2) * 0.28 - Math.abs(p.x)], 'accent');
      t.add(paint(t.pants(0.7, 1.03, 0.016), yUnder(0.722), 'bottomTrim'), t.bootLegs(0.27), t.shoes(), t.belt(0.022), t.lined(body), t.collar({ bottom: 0.13, top: 0.125, h: 0.07, y: 0, open: 1.5, tilt: 0.3, color: 'accent' }));
    },
  },
  // 트레이닝복: 옆줄 두 개
  track: {
    colors: { top: '#f0bd24', topDark: '#d79a14', bottom: '#f0bd24', bottomTrim: '#d79a14', accent: '#ffffff', shoe: '#ececec', sole: '#ffffff' },
    covered: (d) => bodyUnder(d, d.wrist - 0.02, 0.14),
    sew(t) {
      const { d } = t;
      let legs = paint(t.pants(0.1, 0.99, 0.016), yUnder(0.135), 'bottomTrim');
      let body = t.shirt({ sleeve: d.wrist - 0.02, hem: 0.95, thick: 0.021, sleeveThick: 0.004, smooth: 12 });
      body = paint(body, yUnder(0.985), 'topDark');
      body = paint(body, xOver(d.wrist - 0.05), 'topDark');
      for (const z of [-0.016, 0.016]) {
        body = paint(body, [xOver(0.17), yOver(d.armY + 0.018), ...zStrip(0.008, d.armZ + z)], 'accent');
        legs = paint(legs, [xOver(0.13), ...zStrip(0.009, -0.038 + z)], 'accent');
      }
      body = paint(body, [front, ...strip(0.006)], 'accent');
      t.add(legs, body, t.shoes(), t.collar({ bottom: 0.13, top: 0.1, h: 0.075, y: 0.012, open: 0.5, tilt: 0.3, color: 'accent' }));
    },
  },
  // 패딩: 가로로 누빈 볼록한 칸 + 털깃
  puffer: {
    colors: { top: '#f1f4f7', topDark: '#b9c6d3', accent: '#f08a3c', under: '#f1f4f7', spotA: '#8fa0b2', spotB: '#d9b98c', bottom: '#4d5b75', shoe: '#7b6650', sole: '#54452f' },
    covered: (d) => bodyUnder(d, d.wrist - 0.02, 0.14),
    sew(t) {
      const { d } = t;
      const [row, ring] = [0.092, 0.086];
      const arm = d.shoulder + 0.03;
      let body = t.shirt({
        sleeve: d.wrist - 0.02, hem: 0.95, smooth: 14, neck: 0.095,
        thick: (p) => {
          const x = Math.abs(p.x);
          const u = x > arm ? (x % ring) / ring : (p.y % row) / row;
          const nearNeck = Math.min(1, Math.max(0, Math.hypot(p.x, p.y - d.neck - 0.03) - 0.1) / 0.09);
          return 0.014 + nearNeck * (0.014 + 0.04 * Math.sin(Math.PI * u));
        },
      });
      for (let y = Math.ceil(0.95 / row) * row; y < d.neck; y += row) body = paint(body, [...strip(arm), yOver(y - 0.005), yUnder(y + 0.005)], 'topDark');
      for (let x = Math.ceil(arm / ring) * ring; x < d.wrist; x += ring) body = paint(body, [xOver(x - 0.005), (p) => x + 0.005 - Math.abs(p.x)], 'topDark');
      body = paint(body, xOver(d.wrist - 0.045), 'spotA');
      body = paint(body, [front, ...strip(0.007)], 'accent');
      t.add(t.pants(0.1, 0.99), t.bootLegs(0.24), t.shoes(), body, t.scarf(0.115, 0.044, 0.012, 'spotB'));
    },
  },
  // 군인: 얼룩무늬 전투복 (철모·조끼는 주운 장비로 따로 — 사용자 결정)
  tactical: {
    colors: { top: '#7c8a57', topDark: '#6a7749', spotA: '#56633f', spotB: '#a89a6c', bottom: '#7c8a57', bottomTrim: '#66733f', shoe: '#5a4838', sole: '#3c3025', belt: '#4a4534', gear: '#4a4d50', glove: '#4b4a40' },
    covered: (d) => bodyUnder(d, d.wrist - 0.02, 0.14),
    gloves: true,
    sew(t) {
      const { d } = t;
      let body = camo(t.shirt({ sleeve: d.wrist - 0.02, hem: 0.93, thick: 0.02, sleeveThick: 0.004, smooth: 12 }));
      body = paint(body, xOver(d.wrist - 0.045), 'topDark');
      body = paint(body, [front, ...strip(0.005)], 'spotA');
      t.add(camo(t.pants(0.24, 0.98)), t.cargo(), t.bootLegs(0.31), t.shoes(), body, t.chestPockets(0.045, 0.14, 1.26, 1.37, 0.034), t.belt(0.034), t.kneePads(), t.scarf(0.092, 0.03, 0.018, 'spotB'));
    },
  },
  // 용병 야전복: 걷은 야전 셔츠 + 하네스 + 탄입대 + 권총집
  vanguard: {
    colors: { top: '#8a8a6a', topDark: '#73735a', bottom: '#6d6450', bottomTrim: '#564f3e', shoe: '#6a5038', sole: '#463524', belt: '#5a4632', gear: '#4a4d50', spotA: '#8b6f4a', glove: '#4b4a48' },
    covered: (d) => bodyUnder(d, d.elbow, 0.14),
    gloves: true,
    sew(t) {
      const { d } = t;
      const top = yUnder(d.neck + 0.01);
      const strap = (keep: Field[]) => t.cloth({ sel: (p) => p.y > 1 && p.y < d.neck + 0.06 && Math.abs(p.x) < 0.24, keep: [top, yOver(1.03), ...keep], thick: () => 0.03, smooth: 10, color: 'belt' });
      // 앞은 곧은 끈 둘, 뒤는 X 자, 가슴띠 하나
      const cross: Field = (p) => (p.y - 1.05) * 0.24;
      const straps = [
        strap([(p) => p.z + 0.06, xOver(0.075), ...strip(0.115)]),
        strap([(p) => -0.06 - p.z, (p) => Math.abs(p.x) - cross(p) + 0.021, (p) => cross(p) + 0.021 - Math.abs(p.x)]),
        strap([yOver(1.223), yUnder(1.257), ...strip(0.2)]),
      ].flat();
      const buckles = paint(straps, [front, xOver(0.075), ...strip(0.115), yOver(1.22), yUnder(1.26)], 'metal');
      const pouches = ([[-0.12, 0.1, -0.45], [0.12, 0.1, 0.45], [0.2, -0.02, 1.5], [-0.09, -0.185, 3.4], [0.09, -0.185, 2.9]] as const).flatMap(([x, z, r]) => t.solid(new THREE.BoxGeometry(0.075, 0.09, 0.05), 'pelvis', 'spotA', new THREE.Matrix4().makeRotationY(r).setPosition(x, 0.985, z)));
      t.add(t.pants(0.24, 1.03), t.cargo(), t.bootLegs(0.31), t.shoes(), t.kneePads(), t.holster(),
        t.shirt({ sleeve: d.elbow + 0.02, hem: 1, thick: 0.016, sleeveThick: 0.008, smooth: 10 }), t.cuff(d.elbow - 0.035, d.elbow + 0.025, 0.03, 'topDark'),
        buckles, t.belt(0.03), pouches, t.collar({ bottom: 0.13, top: 0.108, h: 0.06, y: 0.01, open: 0.9, tilt: 0.3, color: 'topDark' }));
    },
  },
  // 길리 슈트: 온몸에 잎
  ghillie: {
    colors: { top: '#5f8a3a', bottom: '#557c34', spotA: '#6fa040', spotB: '#4d7a2c', spotC: '#8fb552', accent: '#b59a4e', shoe: '#6a5638', sole: '#463924' },
    covered: (d) => bodyUnder(d, d.wrist - 0.02, 0.14),
    sew(t) {
      const { d } = t;
      const [n, collar] = ([[560, 60], [300, 36], [130, 18]] as const)[t.lod] ?? [130, 18];
      t.add(t.pants(0.13, 0.98, 0.016), t.shirt({ sleeve: d.wrist - 0.02, hem: 0.93, thick: 0.022, smooth: 12 }),
        t.shoes());
      t.plain.push(...t.leaves(n, 0.13, ['spotA', 'spotB', 'spotC', 'accent'], (p) => p.y > 0.2 && Math.abs(p.x) < d.wrist - 0.05 && !(Math.abs(p.x) < 0.13 && p.y > d.neck - 0.02)),
        ...t.leaves(collar, 0.11, ['spotA', 'spotC'], (p) => p.y > d.neck - 0.06 && p.y < d.neck + 0.03 && Math.abs(p.x) < 0.16 && !(p.z > 0.02 && Math.abs(p.x) < 0.09)));
    },
  },
};

/** 상의 + 바지 + 신발에 가린 몸: 소매 끝 sleeve 까지, 다리는 low 위로 */
function bodyUnder(d: Dim, sleeve: number, low: number): Field {
  return (p) => Math.min(
    p.y - low,
    sleeve - 0.04 - Math.abs(p.x),
    Math.hypot(p.x, p.y - d.neck - 0.035) - 0.15,
    Math.max(Math.abs(p.x) - 0.1, d.neck - 0.06 - p.y),
  );
}

/** 너무 어두운 색은 밝게 — 툰 명암이 보이게 (사용자 결정 '검은 옷 밝게') */
function brighten(c: THREE.Color, min: number): THREE.Color {
  const h = { h: 0, s: 0, l: 0 };
  c.getHSL(h, THREE.SRGBColorSpace);
  return h.l < min ? c.setHSL(h.h, Math.min(h.s, 0.5), min, THREE.SRGBColorSpace) : c;
}

/** 1인칭 팔용 (RC-172): 예전 도형 팔에 새 옷의 소매 색·장갑을 입힌 스킨 — 내 화면의 소매가 남이 보는 옷과 같은 색이 되게 */
export function armSkin(def: SkinDef): SkinDef {
  const look: Look = LOOKS[lookKey(def)];
  const top = look.colors.top ?? def.topColor;
  // 전술복 소매는 강조색 자리(outfit.ts buildForearm)
  const accent = def.top === 'tactical' ? top : look.colors.accent;
  return { ...def, topColor: top, accent: accent ?? def.accent, gloves: look.gloves === true };
}

/** 옷 입은 몸의 재질: 색 번호 → 이 사람의 색 */
export function clothedMaterial(def: SkinDef, colors: { skin: string; top: string; bottom: string }): THREE.Material {
  const look = LOOKS[lookKey(def)].colors;
  const top = new THREE.Color(look.top ?? colors.top);
  const bottom = brighten(new THREE.Color(look.bottom ?? colors.bottom), 0.42);
  const auto: Record<PalKey, THREE.Color> = {
    skin: new THREE.Color(colors.skin), top, topDark: top.clone().multiplyScalar(0.7), bottom, bottomTrim: bottom.clone().lerp(new THREE.Color('#ffffff'), 0.35),
    shoe: new THREE.Color(def.boots), sole: new THREE.Color('#e9e7e2'), accent: new THREE.Color(def.accent), lining: top.clone().multiplyScalar(0.35), under: top.clone(), metal: new THREE.Color('#c9a54a'),
    glove: new THREE.Color('#4b4a48'), belt: new THREE.Color('#5a4632'), gear: new THREE.Color('#4a4d50'), spotA: top.clone(), spotB: top.clone(), spotC: top.clone(),
  };
  const list = (Object.keys(PAL) as PalKey[]).sort((a, b) => PAL[a] - PAL[b]).map((k) => (look[k] ? new THREE.Color(look[k]) : auto[k]));
  const m = softShade(lambert({ color: 0xffffff }));
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uPal = { value: list };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float pal;\nuniform vec3 uPal[${list.length}];\nvarying vec3 vPal;`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPal = uPal[int(pal + 0.5)];');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPal;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vPal;');
  };
  m.customProgramCacheKey = () => 'jr-clothes';
  return m;
}

const cache = new Map<string, THREE.BufferGeometry>();
/** 옷 입은 몸 지오메트리 (남녀 × 옷 × 상세도마다 하나 — 모두가 같이 씀). src = 그 상세도의 맨몸 */
export function clothedGeometry(kind: BodyKind, def: Pick<SkinDef, 'top' | 'harness'>, lod: number, src: THREE.BufferGeometry, bones: readonly THREE.Bone[]): THREE.BufferGeometry {
  const key = `${kind}|${lookKey(def)}|${lod}`;
  const had = cache.get(key);
  if (had) return had;
  const look = LOOKS[lookKey(def)];
  const d = DIM[kind];
  const body = weld(src);
  const t = new Tailor(body, d, (n) => Math.max(0, bones.findIndex((b) => b.name === n)), lod);
  // 드러난 몸: 가린 곳·신발 속·얼굴 판(faces.ts) 뒤는 버리고, 옷 틈의 다리는 바지 색
  const hidden = look.covered(d);
  let skin = toTris(body, 'skin').filter((x) => !x.v.every((v) => hidden(v.p) >= 0 || v.p.y < 0.075) && !x.v.every((v) => underFace(kind, v.p.x, v.p.y, v.p.z)));
  if (look.under) skin = paint(skin, look.under(d), 'under');
  if (look.gloves) skin = paint(skin, [xOver(d.wrist - 0.015), ...strip(d.wrist + 0.115)], 'glove');
  t.add(paint(skin, [yUnder(1), yOver(look.bareBelow ?? 0), ...strip(0.35)], 'bottom'));
  look.sew(t);
  const g = toGeometry([...t.out, ...t.plain]);
  if (t.plain.length) g.userData.hullCount = t.out.length * 3; // outline.ts skinnedHullGeometry
  cache.set(key, g);
  return g;
}

function toGeometry(tris: Tri[]): THREE.BufferGeometry {
  const ids = new Map<Vert, number[]>();
  const list: { v: Vert; c: number }[] = [];
  const index: number[] = [];
  for (const t of tris) for (const v of t.v) {
    let byColor = ids.get(v);
    if (!byColor) ids.set(v, (byColor = []));
    let i = byColor[t.c];
    if (i === undefined) {
      i = byColor[t.c] = list.length;
      list.push({ v, c: t.c });
    }
    index.push(i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(list.flatMap(({ v }) => v.p.toArray()), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(list.flatMap(({ v }) => v.n.toArray()), 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(list.flatMap(({ v }) => v.si), 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(list.flatMap(({ v }) => v.sw), 4));
  g.setAttribute('pal', new THREE.Uint8BufferAttribute(list.map((x) => x.c), 1));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}
