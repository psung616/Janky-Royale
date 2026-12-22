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
    // 네모로 찍으면 언덕에서 내려다볼 때 바둑판처럼 보인다 → 둥근 얼룩 (RC-181)
    g.beginPath();
    g.ellipse(rng.range(0, res), rng.range(0, res), rng.range(1.2, 5) * k, rng.range(1.2, 5) * k, 0, 0, Math.PI * 2);
    g.fill();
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

/**
 * 가까운 땅 무늬 (RC-181): 땅 그림은 1px = 27~54cm 라 발밑이 뭉개진다. 해상도를 올리는 대신 되풀이되는 작은 무늬를 셰이더에서 곱한다.
 * 채널마다 바닥 하나 — R 풀 결 · G 흙(자갈·갈라짐) · B 포장(판·이음매). 평균은 0.5(곱하면 1)라 멀어지면 밉맵이 저절로 무늬를 지운다.
 */
const DETAIL_PX = 512;
/** 무늬 한 장이 덮는 길이(m) */
const DETAIL_M = 9;

function detailTexture(): THREE.DataTexture {
  const n = DETAIL_PX;
  const cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  const rng = createRng(0x6d2b);
  const layer = (draw: () => void): Uint8ClampedArray => {
    g.globalAlpha = 1;
    g.fillStyle = 'rgb(128,128,128)';
    g.fillRect(0, 0, n, n);
    draw();
    return g.getImageData(0, 0, n, n).data;
  };
  /** 가장자리를 넘는 그림은 반대쪽에도 그려 이음매를 없앤다 */
  const wrap = (x: number, y: number, r: number, f: (x: number, y: number) => void) => {
    for (const dx of [-n, 0, n]) for (const dy of [-n, 0, n]) if (x + dx > -r && x + dx < n + r && y + dy > -r && y + dy < n + r) f(x + dx, y + dy);
  };
  const tone = (v: number, a: number) => `rgba(${v},${v},${v},${a})`;
  const blob = (x: number, y: number, r: number, style: string, flat = 0.7) => {
    const rot = rng.range(0, Math.PI);
    const k = Array.from({ length: 9 }, () => rng.range(0.72, 1.12));
    wrap(x, y, r * 1.3, (px, py) => {
      g.fillStyle = style;
      g.beginPath();
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2;
        const ex = Math.cos(a) * r * k[i]!;
        const ey = Math.sin(a) * r * k[i]! * flat;
        const qx = px + ex * Math.cos(rot) - ey * Math.sin(rot);
        const qy = py + ex * Math.sin(rot) + ey * Math.cos(rot);
        if (i) g.lineTo(qx, qy);
        else g.moveTo(qx, qy);
      }
      g.fill();
    });
  };
  const grass = layer(() => {
    for (let i = 0; i < 26; i++) blob(rng.range(0, n), rng.range(0, n), rng.range(26, 64), tone(i % 2 ? 142 : 113, 0.55));
    // 세 갈래 풀잎 자국
    for (let i = 0; i < 330; i++) {
      const x = rng.range(0, n);
      const y = rng.range(0, n);
      const l = rng.range(6, 13);
      const a0 = rng.range(0, Math.PI * 2);
      const style = tone(i % 5 < 2 ? 178 : 86, 0.75);
      wrap(x, y, 20, (px, py) => {
        g.fillStyle = style;
        for (const d of [-0.55, 0, 0.55]) {
          const a = a0 + d;
          const w = 1.7;
          g.beginPath();
          g.moveTo(px - Math.sin(a) * w, py + Math.cos(a) * w);
          g.lineTo(px + Math.cos(a) * l * (d ? 0.75 : 1), py + Math.sin(a) * l * (d ? 0.75 : 1));
          g.lineTo(px + Math.sin(a) * w, py - Math.cos(a) * w);
          g.fill();
        }
      });
    }
  });
  const dirt = layer(() => {
    for (let i = 0; i < 24; i++) blob(rng.range(0, n), rng.range(0, n), rng.range(20, 58), tone(i % 2 ? 140 : 116, 0.6));
    for (let i = 0; i < 120; i++) {
      const x = rng.range(0, n);
      const y = rng.range(0, n);
      const r = rng.range(2.2, 7);
      blob(x + 1.5, y + 2, r, tone(74, 0.6), 0.8);
      blob(x, y, r, tone(rng.range(148, 190), 0.95), 0.8);
    }
  });
  const paving = layer(() => {
    // 4.5m 판 네 장: 판마다 밝기가 조금 다르고, 이음매·금·기름 얼룩
    const h = n / 2;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      g.fillStyle = tone([134, 122, 119, 137][j * 2 + i]!, 1);
      g.fillRect(i * h, j * h, h, h);
    }
    for (let i = 0; i < 12; i++) blob(rng.range(0, n), rng.range(0, n), rng.range(10, 34), tone(i % 3 ? 116 : 142, 0.5));
    for (let i = 0; i < 260; i++) blob(rng.range(0, n), rng.range(0, n), rng.range(0.8, 1.8), tone(i % 2 ? 100 : 156, 0.7));
    g.fillStyle = tone(78, 0.9);
    for (const v of [0, h]) {
      g.fillRect(v, 0, 3, n);
      g.fillRect(0, v, n, 3);
    }
    g.strokeStyle = tone(84, 0.85);
    g.lineWidth = 2;
    for (const [x0, y0] of [[60, 40], [330, 300], [400, 90]] as const) {
      let x = x0;
      let y = y0;
      g.beginPath();
      g.moveTo(x, y);
      for (let k = 0; k < 6; k++) g.lineTo((x += rng.range(4, 22)), (y += rng.range(-6, 20)));
      g.stroke();
    }
  });
  const data = new Uint8Array(n * n * 4);
  for (const [c, src] of [grass, dirt, paving].entries()) {
    let sum = 0;
    for (let i = 0; i < n * n; i++) sum += src[i * 4]!;
    const shift = 127.5 - sum / (n * n);
    for (let i = 0; i < n * n; i++) data[i * 4 + c] = Math.max(0, Math.min(255, Math.round(src[i * 4]! + shift)));
  }
  for (let i = 0; i < n * n; i++) data[i * 4 + 3] = 255;
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

let detail: THREE.DataTexture | null = null;
/** 땅 재질에 가까운 무늬를 붙인다. 바닥 종류는 땅 그림 색으로 안다: 초록이 세면 풀, 색이 거의 없으면 포장, 나머지는 흙·모래 */
export function addGroundDetail(m: THREE.Material, size: number): void {
  detail ??= detailTexture();
  const tex = detail;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uDetail = { value: tex };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uDetail;').replace(
      '#include <map_fragment>',
      `#include <map_fragment>
  {
    vec3 gb = diffuseColor.rgb;
    float hi = max(gb.r, max(gb.g, gb.b));
    float sat = (hi - min(gb.r, min(gb.g, gb.b))) / max(hi, 0.001);
    float isGrass = smoothstep(0.02, 0.16, (gb.g - gb.r) / max(hi, 0.001));
    float isPave = (1.0 - smoothstep(0.12, 0.30, sat)) * (1.0 - isGrass);
    vec2 duv = vMapUv * ${(size / DETAIL_M).toFixed(4)};
    vec3 d1 = texture2D(uDetail, duv).rgb;
    // 같은 무늬를 크게·돌려서 한 번 더 → 되풀이되는 티가 안 난다
    vec3 d2 = texture2D(uDetail, mat2(0.80, 0.60, -0.60, 0.80) * duv * 0.23 + 0.37).rgb;
    float dg = d1.r * 0.65 + d2.r * 0.35;
    float dd = d1.g * 0.65 + d2.g * 0.35;
    float v = mix(mix(dd, d1.b, isPave), dg, isGrass) - 0.5;
    diffuseColor.rgb *= 1.0 + v * 1.1;
  }`,
    );
  };
  m.customProgramCacheKey = () => `jr-ground-${size}`;
}
