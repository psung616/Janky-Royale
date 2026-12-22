/**
 * 섬 그림을 칸으로 나눠 모으기 (RC-180): 건물·바위·상자·소품·나무처럼 움직이지 않는 조각을 칸마다 한 메시로 합친다.
 * 전에는 건물이 종류마다 섬 전체 한 덩어리라 화면 밖·그림자 범위 밖까지 매번 그렸다 → 칸 단위로 걸러진다.
 * 무늬는 모두 텍스처 배열 한 장(facades.ts)의 층으로 고르므로 칸 하나 = 그리기 한 번.
 */
import * as THREE from 'three';

/**
 * 한 변의 칸 수. 그림자가 있으면(중간·높음) 잘게 나눠야 그림자 범위 밖을 많이 뺀다(섬 1,100m → 한 칸 약 183m).
 * 그림자가 없는 낮음(휴대폰)은 그리기 횟수가 더 비싸므로 크게 나눈다.
 */
export const CHUNKS_PER_SIDE = 6;
export const CHUNKS_LOW = 3;

type V3 = readonly [number, number, number];
/** 면 하나에 붙일 무늬: 층 번호와 그 안의 범위 (u0,v0)~(u1,v1), v 는 아래 → 위 */
export interface Tex {
  layer: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}
/** 무늬 없음 (층 0 = 흰색) */
export const PLAIN: Tex = { layer: 0, u0: 0.5, v0: 0.5, u1: 0.5, v1: 0.5 };
/** 상자의 면 순서: +x, -x, +y, -y, +z, -z */
export type BoxFaces = readonly [Tex | null, Tex | null, Tex | null, Tex | null, Tex | null, Tex | null];
export const PLAIN_BOX: BoxFaces = [PLAIN, PLAIN, PLAIN, PLAIN, PLAIN, PLAIN];

const tmpColor = new THREE.Color();
const tmpN = new THREE.Vector3();
const tmpP = new THREE.Vector3();
const tmpNM = new THREE.Matrix3();

/** 한 칸에 들어갈 삼각형 모음 */
export class PieceWriter {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];
  readonly tex: number[] = [];
  readonly idx: number[] = [];

  get triangles(): number {
    return this.idx.length / 3;
  }

  private vert(p: V3, n: V3, c: THREE.Color, u: number, v: number, layer: number): number {
    const i = this.pos.length / 3;
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(c.r, c.g, c.b);
    this.tex.push(u, v, layer);
    return i;
  }

  /** 네모 면. a→b 가 가로(u), a→d 가 세로(v), 바깥에서 볼 때 a,b,c,d 는 반시계 방향 */
  quad(a: V3, b: V3, c: V3, d: V3, color: number, t: Tex = PLAIN): void {
    tmpP.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    tmpN.set(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    tmpN.crossVectors(tmpP, tmpN).normalize();
    const n: V3 = [tmpN.x, tmpN.y, tmpN.z];
    const k = tmpColor.set(color);
    const i = this.vert(a, n, k, t.u0, t.v0, t.layer);
    this.vert(b, n, k, t.u1, t.v0, t.layer);
    this.vert(c, n, k, t.u1, t.v1, t.layer);
    this.vert(d, n, k, t.u0, t.v1, t.layer);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** 세모 면 (바깥에서 볼 때 반시계 방향) */
  tri(a: V3, b: V3, c: V3, color: number): void {
    tmpP.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    tmpN.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    tmpN.crossVectors(tmpP, tmpN).normalize();
    const n: V3 = [tmpN.x, tmpN.y, tmpN.z];
    const k = tmpColor.set(color);
    const i = this.vert(a, n, k, 0.5, 0.5, 0);
    this.vert(b, n, k, 0.5, 0.5, 0);
    this.vert(c, n, k, 0.5, 0.5, 0);
    this.idx.push(i, i + 1, i + 2);
  }

  /** 축에 맞춘 상자. faces 에서 null 인 면은 안 만든다(벽에 붙은 뒷면 등) */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number, f: BoxFaces = PLAIN_BOX): void {
    if (f[0]) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color, f[0]);
    if (f[1]) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color, f[1]);
    if (f[2]) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], color, f[2]);
    if (f[3]) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color, f[3]);
    if (f[4]) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color, f[4]);
    if (f[5]) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color, f[5]);
  }

  /** 가운데 점과 크기로 */
  boxAt(x: number, y: number, z: number, w: number, h: number, d: number, color: number, f: BoxFaces = PLAIN_BOX): void {
    this.box(x - w / 2, y - h / 2, z - d / 2, x + w / 2, y + h / 2, z + d / 2, color, f);
  }

  /** three 도형을 옮겨 넣는다. 도형에 정점 색이 있으면 곱하고, layer 를 주면 도형의 uv 로 그 층을 붙인다 */
  geometry(geo: THREE.BufferGeometry, m: THREE.Matrix4, color: THREE.Color, layer = 0): { start: number; count: number } {
    const p = geo.getAttribute('position');
    const n = geo.getAttribute('normal');
    const c = geo.getAttribute('color');
    const uv = geo.getAttribute('uv');
    const base = this.pos.length / 3;
    tmpNM.getNormalMatrix(m);
    for (let i = 0; i < p.count; i++) {
      tmpP.fromBufferAttribute(p, i).applyMatrix4(m);
      tmpN.fromBufferAttribute(n, i).applyMatrix3(tmpNM).normalize();
      this.pos.push(tmpP.x, tmpP.y, tmpP.z);
      this.nor.push(tmpN.x, tmpN.y, tmpN.z);
      this.col.push(color.r * (c ? c.getX(i) : 1), color.g * (c ? c.getY(i) : 1), color.b * (c ? c.getZ(i) : 1));
      this.tex.push(layer && uv ? uv.getX(i) : 0.5, layer && uv ? uv.getY(i) : 0.5, layer);
    }
    const start = this.idx.length;
    const index = geo.getIndex();
    const count = index ? index.count : p.count;
    for (let i = 0; i < count; i++) this.idx.push(base + (index ? index.getX(i) : i));
    return { start, count };
  }

  /** 정점 버퍼로. withTex 가 거짓이면 무늬 자리는 빼서 가볍게(나무) */
  toGeometry(withTex = true): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    const nv = this.pos.length / 3;
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    // 법선은 한 바이트씩 (4칸으로 맞춤 — 셰이더는 앞 셋만 읽는다)
    const nor = new Int8Array(nv * 4);
    for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) nor[i * 4 + k] = Math.round(this.nor[i * 3 + k]! * 127);
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.col), 3));
    if (withTex) geo.setAttribute('aTex', new THREE.BufferAttribute(new Float32Array(this.tex), 3));
    geo.setIndex(new THREE.BufferAttribute(nv > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx), 1));
    geo.computeBoundingSphere();
    return geo;
  }
}

/** 위치로 칸을 골라 주는 모음 */
export class ChunkSet {
  private readonly cells = new Map<number, PieceWriter>();
  private readonly half: number;
  private readonly size: number;

  private readonly sides: number;

  constructor(half: number, sides = CHUNKS_PER_SIDE) {
    this.half = half;
    this.sides = sides;
    this.size = (half * 2) / sides;
  }

  key(x: number, z: number): number {
    const c = (v: number) => Math.max(0, Math.min(this.sides - 1, Math.floor((v + this.half) / this.size)));
    return c(z) * this.sides + c(x);
  }

  at(x: number, z: number): PieceWriter {
    const k = this.key(x, z);
    let w = this.cells.get(k);
    if (!w) this.cells.set(k, (w = new PieceWriter()));
    return w;
  }

  get list(): readonly PieceWriter[] {
    return [...this.cells.values()];
  }
}

/**
 * 격자 땅(PlaneGeometry)을 칸으로 나눈다: 정점은 한 벌을 같이 쓰고 칸마다 삼각형 목록만 다르다 → 이음매가 없고 메모리도 그대로.
 */
export function splitGrid(geo: THREE.BufferGeometry, seg: number, sides: number): THREE.BufferGeometry[] {
  const index = geo.getIndex();
  if (!index || index.count !== seg * seg * 6) return [geo];
  const step = Math.ceil(seg / sides);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const out: THREE.BufferGeometry[] = [];
  const v = new THREE.Vector3();
  for (let j0 = 0; j0 < seg; j0 += step) {
    for (let i0 = 0; i0 < seg; i0 += step) {
      const ids: number[] = [];
      const box = new THREE.Box3();
      for (let j = j0; j < Math.min(seg, j0 + step); j++) {
        for (let i = i0; i < Math.min(seg, i0 + step); i++) {
          for (let k = 0; k < 6; k++) {
            const id = index.getX((j * seg + i) * 6 + k);
            ids.push(id);
            box.expandByPoint(v.fromBufferAttribute(pos, id));
          }
        }
      }
      const g = new THREE.BufferGeometry();
      for (const name of ['position', 'normal', 'uv']) g.setAttribute(name, geo.getAttribute(name));
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(ids), 1));
      g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      g.boundingBox = box;
      out.push(g);
    }
  }
  return out;
}
