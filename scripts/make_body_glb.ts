// 새 몸 모델(G1, D-005 개정) — Quaternius 'Universal Base Characters' 무료판(CC0)의 .gltf + .bin 을
// 게임이 쓰는 작은 .glb 로 바꾼다. 개발 PC 도구 (게임 코드가 아님, 새 의존성 없음).
// 남기는 것: 위치·법선·뼈 번호·뼈 무게·인덱스·뼈대. 버리는 것: UV·정점 색·그림(색칠은 게임이 뼈·높이로 한다)
// 사용: node scripts/make_body_glb.ts <원본 .gltf> <출력 .glb>
import fs from 'node:fs';
import path from 'node:path';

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
