/**
 * 땅 텍스처 (RC-032): 캔버스에 그린다(외부 그림 없음 — D-005).
 * 큰 얼룩(20~80m, 연두·진초록·마른 풀) + 작은 잡음 + 해변 쪽 모래빛 + 2겹 흙길(옅은 가장자리·진한 가운데·바퀴 자국) + 가장자리가 풀로 번지는 마을 바닥.
 */
import * as THREE from 'three';
import type { MapData } from '../core/map.ts';
import { createRng } from '../core/rng.ts';
import { ROCK_SLOPE, slopeAt, type Pt } from './environment.ts';
import { sampleHeight } from '../core/heightmap.ts';

const BASE = '#6da84a';
const PATCHES = ['rgba(128,184,88,0.35)', 'rgba(84,146,62,0.35)', 'rgba(150,166,92,0.30)', 'rgba(98,160,70,0.30)'];

export function groundTexture(map: MapData, roads: Pt[][], res: number): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = res;
  const g = cv.getContext('2d')!;
  const k = res / 2048;
  const toPx = (v: number) => ((v + map.half) / map.size) * res;
  const m = (v: number) => (v / map.size) * res; // 길이(m) → px
  g.fillStyle = BASE;
  g.fillRect(0, 0, res, res);
  const rng = createRng(map.seed);
  // 큰 얼룩: 가장자리가 흐린 원
  for (let i = 0; i < 420; i++) {
    const x = rng.range(0, res);
    const y = rng.range(0, res);
    const r = m(rng.range(20, 80));
    const col = PATCHES[rng.int(0, PATCHES.length)]!;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, col);
    grd.addColorStop(1, col.replace(/[\d.]+\)$/, '0)'));
    g.fillStyle = grd;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // 작은 잡음 (풀 결)
  const dots = Math.round(9000 * k * k);
  for (let i = 0; i < dots; i++) {
    const shade = rng.range(-18, 18);
    g.fillStyle = `rgba(${109 + shade},${168 + shade},${74 + shade * 0.6},0.8)`;
    g.fillRect(rng.range(0, res), rng.range(0, res), rng.range(2, 8) * k, rng.range(2, 8) * k);
  }
  // 지형 색 (RC-084): 높은 곳은 마른 풀빛, 가파른 비탈은 바위·흙 — 높이 격자 크기로 그려 부드럽게 늘린다
  if (map.heights) {
    g.imageSmoothingEnabled = true;
    g.drawImage(terrainTint(map), 0, 0, res, res);
  }
  // 섬 가장자리 12m: 풀 → 모래빛으로
  const edge = m(12);
  const sand = 'rgba(214,200,140,0.85)';
  const clear = 'rgba(214,200,140,0)';
  for (const [x0, y0, x1, y1] of [[0, 0, edge, 0], [res, 0, res - edge, 0], [0, 0, 0, edge], [0, res, 0, res - edge]] as const) {
    const grd = g.createLinearGradient(x0, y0, x1, y1);
    grd.addColorStop(0, sand);
    grd.addColorStop(1, clear);
    g.fillStyle = grd;
    g.fillRect(0, 0, res, res);
  }
  // 흙길: 옅은 가장자리 → 진한 가운데 → 바퀴 자국 2줄
  g.lineCap = g.lineJoin = 'round';
  const stroke = (pts: Pt[], width: number, color: string, off = 0) => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    pts.forEach((p, i) => {
      const q = pts[Math.min(pts.length - 1, i + 1)]!;
      const r0 = pts[Math.max(0, i - 1)]!;
      const dx = q.x - r0.x;
      const dz = q.z - r0.z;
      const l = Math.hypot(dx, dz) || 1;
      const x = toPx(p.x + (-dz / l) * off);
      const y = toPx(p.z + (dx / l) * off);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.stroke();
  };
  for (const r of roads) stroke(r, m(9), 'rgba(170,150,105,0.45)');
  for (const r of roads) stroke(r, m(5.6), '#b39a6b');
  for (const r of roads) for (const off of [-1.1, 1.1]) stroke(r, Math.max(1, m(0.5)), 'rgba(120,98,64,0.55)', off);
  // 마을 바닥: 가운데 단색 → 가장자리 15% 에서 풀로 번짐
  for (const t of map.towns) {
    const col = t.kind === 'village' ? [169, 146, 104] : t.kind === 'city' ? [125, 128, 132] : [140, 138, 128];
    const x = toPx(t.x);
    const y = toPx(t.z);
    const r = m(t.r * 1.15);
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, `rgb(${col.join(',')})`);
    grd.addColorStop(0.84, `rgb(${col.join(',')})`);
    grd.addColorStop(1, `rgba(${col.join(',')},0)`);
    g.fillStyle = grd;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    // 마을 둘레 흙 얼룩
    if (t.kind !== 'city') {
      for (let i = 0; i < 7; i++) {
        const a = rng.range(0, Math.PI * 2);
        const d = m(t.r * rng.range(1.05, 1.35));
        const sx = x + Math.cos(a) * d;
        const sy = y + Math.sin(a) * d;
        const sr = m(rng.range(4, 10));
        const sg = g.createRadialGradient(sx, sy, 0, sx, sy, sr);
        sg.addColorStop(0, 'rgba(166,140,98,0.7)');
        sg.addColorStop(1, 'rgba(166,140,98,0)');
        g.fillStyle = sg;
        g.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
      }
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 높이·경사 색 덧칠 (투명 바탕, 높이 격자 한 점 = 1px) */
function terrainTint(map: MapData): HTMLCanvasElement {
  const hg = map.heights!;
  const n = hg.n;
  const cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(n, n);
  const smooth = (a: number, b: number, v: number) => {
    const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = -hg.half + i * hg.step;
      const z = -hg.half + j * hg.step;
      const h = sampleHeight(hg, x, z);
      const sl = slopeAt(hg, x, z);
      const rock = smooth(ROCK_SLOPE - 0.2, ROCK_SLOPE + 0.25, sl);
      const dry = smooth(18, 55, h) * 0.45;
      const k = (j * n + i) * 4;
      if (rock > dry) img.data.set([132, 122, 104, Math.round(rock * 215)], k);
      else img.data.set([158, 162, 98, Math.round(dry * 255)], k);
    }
  }
  g.putImageData(img, 0, 0);
  return cv;
}
