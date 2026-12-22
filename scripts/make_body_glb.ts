// 새 몸 모델(G1, D-005 개정) — Quaternius 'Universal Base Characters' 무료판(CC0)의 .gltf + .bin 을
// 게임이 쓰는 작은 .glb 로 바꾼다. 개발 PC 도구 (게임 코드가 아님, 새 의존성 없음).
// 남기는 것: 위치·법선·뼈 번호·뼈 무게·인덱스·뼈대. 버리는 것: UV·정점 색·그림(색칠은 게임이 뼈·높이로 한다)
// 멀리 보일 때 쓸 줄인 삼각형 목록(LOD 1·2)을 몸 메시에 덧붙인다(G2b) — 꼭짓점은 그대로(뼈 무게 유지), 인덱스만 새로.
//   three 에 들어 있는 meshoptimizer 줄이기(examples/jsm/libs — 새 의존성 아님). 메시 extras.lods = [접근자 번호…]
// 사용: node scripts/make_body_glb.ts <원본 .gltf> <출력 .glb>
import fs from 'node:fs';
import path from 'node:path';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';

/** LOD 1·2 목표 삼각형 수 (몸 메시만 — 눈·눈썹은 게임이 LOD 2 에서 숨김) */
const LOD_TRIS = [4000, 1500];
/** 모양이 망가지지 않게 오차 상한(모델 크기 대비) — 목표보다 삼각형이 남더라도 머리·몸 실루엣을 지킨다 */
const LOD_ERROR = [0.01, 0.025];

interface Accessor { bufferView?: number; byteOffset?: number; count: number; componentType: number; type: string; [k: string]: unknown }
interface BufferView { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number }

const [src, out] = process.argv.slice(2);
if (!src || !out) {
  console.error('사용: node scripts/make_body_glb.ts <원본 .gltf> <출력 .glb>');
  process.exit(1);
}
const j = JSON.parse(fs.readFileSync(src, 'utf8'));
const bin = fs.readFileSync(path.join(path.dirname(src), j.buffers[0].uri as string));
const accessors = j.accessors as Accessor[];
const views = j.bufferViews as BufferView[];

const KEEP = ['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0'];
const used = new Set<number>();
for (const m of j.meshes) {
  for (const p of m.primitives) {
    for (const k of Object.keys(p.attributes)) {
      if (KEEP.includes(k)) used.add(p.attributes[k]);
      else delete p.attributes[k];
    }
    if (p.indices != null) used.add(p.indices);
    p.material = p.material ?? 0;
  }
}
for (const s of j.skins ?? []) if (s.inverseBindMatrices != null) used.add(s.inverseBindMatrices);

// 쓰는 접근자만 새 버퍼에 차례로 (4바이트 맞춤), 번호 다시 매김
const chunks: Buffer[] = [];
let offset = 0;
const newViews: BufferView[] = [];
const newAcc: Accessor[] = [];
const remap = new Map<number, number>();
for (const i of [...used].sort((a, b) => a - b)) {
  const a = { ...accessors[i]! };
  const v = views[a.bufferView!]!;
  const start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const comp = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[a.componentType]!;
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type]!;
  const elem = comp * n;
  const stride = v.byteStride ?? elem;
  const data = Buffer.alloc(elem * a.count);
  for (let k = 0; k < a.count; k++) bin.copy(data, k * elem, start + k * stride, start + k * stride + elem);
  const pad = (4 - (offset % 4)) % 4;
  if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
  newViews.push({ buffer: 0, byteOffset: offset, byteLength: data.length, ...(v.target ? { target: v.target } : {}) });
  chunks.push(data);
  offset += data.length;
  a.bufferView = newViews.length - 1;
  delete a.byteOffset;
  remap.set(i, newAcc.length);
  newAcc.push(a);
}
for (const m of j.meshes) for (const p of m.primitives) {
  for (const k of Object.keys(p.attributes)) p.attributes[k] = remap.get(p.attributes[k]);
  if (p.indices != null) p.indices = remap.get(p.indices);
}
for (const s of j.skins ?? []) if (s.inverseBindMatrices != null) s.inverseBindMatrices = remap.get(s.inverseBindMatrices);

// ---- 줄인 삼각형 목록 (몸 메시) ----
await MeshoptSimplifier.ready;
const readAcc = (i: number): { arr: Float32Array | Uint16Array | Uint32Array; n: number } => {
  const a = newAcc[i]!;
  const v = newViews[a.bufferView!]!;
  const buf = Buffer.concat(chunks);
  const comp = a.componentType;
  const per = { SCALAR: 1, VEC3: 3 }[a.type as 'SCALAR' | 'VEC3'];
  const len = a.count * per;
  const bytes = buf.subarray(v.byteOffset!, v.byteOffset! + v.byteLength);
  const copy = new Uint8Array(bytes).buffer;
  const arr = comp === 5126 ? new Float32Array(copy, 0, len) : comp === 5125 ? new Uint32Array(copy, 0, len) : new Uint16Array(copy, 0, len);
  return { arr, n: a.count };
};
const pushAcc = (data: Uint16Array | Uint32Array): number => {
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const pad = (4 - (offset % 4)) % 4;
  if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
  newViews.push({ buffer: 0, byteOffset: offset, byteLength: b.length, target: 34963 });
  chunks.push(b);
  offset += b.length;
  newAcc.push({ bufferView: newViews.length - 1, count: data.length, componentType: data instanceof Uint16Array ? 5123 : 5125, type: 'SCALAR' });
  return newAcc.length - 1;
};
for (const m of j.meshes) {
  const p = m.primitives[0];
  const mat = (j.materials as { name: string }[])[p.material]?.name ?? '';
  if (/Eye|Hair/i.test(mat) || p.indices == null) continue;
  const pos = readAcc(p.attributes.POSITION).arr as Float32Array;
  const nv = pos.length / 3;
  const src = readAcc(p.indices).arr;
  // 같은 자리 꼭짓점(UV 이음매로 갈라진 것)을 하나로 보고 줄인다 — 안 그러면 이음매에 구멍
  const canon = new Uint32Array(nv);
  const seen = new Map<string, number>();
  for (let i = 0; i < nv; i++) {
    const k = `${pos[i * 3]!.toFixed(5)},${pos[i * 3 + 1]!.toFixed(5)},${pos[i * 3 + 2]!.toFixed(5)}`;
    const c = seen.get(k);
    if (c === undefined) { seen.set(k, i); canon[i] = i; } else canon[i] = c;
  }
  const welded = new Uint32Array(src.length);
  for (let i = 0; i < src.length; i++) welded[i] = canon[src[i]!]!;
  const nrm = readAcc(p.attributes.NORMAL).arr as Float32Array;
  const lods: number[] = [];
  for (const [li, tris] of LOD_TRIS.entries()) {
    const [idx] = MeshoptSimplifier.simplifyWithAttributes(welded, pos, 3, nrm, 3, [0.5, 0.5, 0.5], null, tris * 3, LOD_ERROR[li]!);
    const out = nv < 65536 ? Uint16Array.from(idx) : Uint32Array.from(idx);
    lods.push(pushAcc(out));
    console.log(`  ${m.name}: ${src.length / 3} → ${idx.length / 3} 삼각형`);
  }
  m.extras = { ...(m.extras ?? {}), lods };
}

j.accessors = newAcc;
j.bufferViews = newViews;
// 재질은 이름만 (게임이 툰 재질로 바꾼다)
j.materials = (j.materials as { name: string }[]).map((m) => ({ name: m.name }));
delete j.images;
delete j.textures;
delete j.samplers;
let binOut = Buffer.concat(chunks);
binOut = Buffer.concat([binOut, Buffer.alloc((4 - (binOut.length % 4)) % 4)]);
j.buffers = [{ byteLength: binOut.length }];
j.asset = { ...j.asset, extras: { source: 'Quaternius Universal Base Characters (Standard) — CC0 1.0', converted: 'scripts/make_body_glb.ts' } };

let json = Buffer.from(JSON.stringify(j), 'utf8');
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + json.length + 8 + binOut.length, 8);
const ch = (buf: Buffer, type: number) => { const h = Buffer.alloc(8); h.writeUInt32LE(buf.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, buf]); };
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.concat([header, ch(json, 0x4e4f534a), ch(binOut, 0x004e4942)]));
console.log(`${out}: ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
