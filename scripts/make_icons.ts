/**
 * 홈 화면 앱 아이콘(PNG)을 코드로 그려 public/icons/ 에 만든다 (외부 에셋 없음 — D-005).
 *   node scripts/make_icons.ts
 * 그림: 남색 바탕 + 노란 원 + 조준선 + 빨간 점. 마스커블(안드로이드가 원·둥근 사각으로 잘라 냄)을 위해 가운데 70% 안에 그린다.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const OUT = new URL('../public/icons/', import.meta.url);
type RGB = [number, number, number];
const BG: RGB = [0x14, 0x20, 0x2b];
const YELLOW: RGB = [0xff, 0xd1, 0x66];
const DARK: RGB = [0x2b, 0x1d, 0x05];
const RED: RGB = [0xe6, 0x39, 0x46];

/** 0~1 좌표의 한 점 색 */
function colorAt(x: number, y: number): RGB {
  const dx = x - 0.5;
  const dy = y - 0.5;
  const r = Math.hypot(dx, dy);
  if (r < 0.045) return RED;
  if (r > 0.34) return BG;
  if (r > 0.27) return YELLOW;
  // 조준선: 원 안의 가로·세로 막대 (가운데는 비움)
  if ((Math.abs(dx) < 0.022 || Math.abs(dy) < 0.022) && r > 0.09) return DARK;
  if (r > 0.25) return DARK;
  return YELLOW;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size: number): Buffer {
  const SS = 4; // 가장자리를 부드럽게: 한 픽셀을 4×4 로 나눠 평균
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let py = 0; py < size; py++) {
    raw[py * (size * 3 + 1)] = 0; // 필터 없음
    for (let px = 0; px < size; px++) {
      const acc = [0, 0, 0];
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const c = colorAt((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size);
          acc[0]! += c[0];
          acc[1]! += c[1];
          acc[2]! += c[2];
        }
      const o = py * (size * 3 + 1) + 1 + px * 3;
      for (let i = 0; i < 3; i++) raw[o + i] = Math.round(acc[i]! / (SS * SS));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 비트 깊이
  ihdr[9] = 2; // RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

mkdirSync(OUT, { recursive: true });
for (const size of [180, 192, 512]) {
  writeFileSync(new URL(`icon_${size}.png`, OUT), png(size));
  console.log(`public/icons/icon_${size}.png`);
}
