/**
 * 지형 높이맵 (RC-082, 지형 T1 — docs/design/terrain_vehicle_plan.md §1).
 * 시드로 만든다(서버·화면이 같은 지형, 네트워크로 보내지 않음). 높이 = 완만한 언덕 + 산 몇 개 + 작은 능선·도랑,
 * 섬 가장자리는 해변으로 0m, 마을 안은 평평하게 눌러 건물 받침대가 너무 높아지지 않게.
 * 격자(gridM 간격)에 미리 계산해 두고 heightAt 은 쌍선형 보간 — 틱마다 여러 번 불려도 가볍다.
 */
import type { TerrainConfig } from './data.ts';
import { createRng } from './rng.ts';

export interface HeightGrid {
  /** 격자 간격(m) */
  step: number;
  /** 한 변의 점 수 */
  n: number;
  /** 섬 반 너비(m) — 좌표 -half ~ +half */
  half: number;
  data: Float32Array;
  /** 오르막 감속 (경사 1 = 45° 당 속도 감소 비율)과 최소 배율 */
  uphillSlow: number;
  minUphillMul: number;
  /** 가장 높은 땅(m)·가장 가파른 경사(높이/수평 거리) — 광선이 땅을 건너뛸 수 있는 거리 계산용 (T3) */
  maxH: number;
  maxGrade: number;
}

/** 지형 난수는 지도 난수와 따로 (지도 생성 순서가 바뀌지 않게) */
const TERRAIN_SALT = 0x7e11a1;

/** 정수 격자 해시 → 0~1 */
function hash2(seed: number, x: number, z: number): number {
  let h = (seed ^ Math.imul(x, 0x27d4eb2d) ^ Math.imul(z, 0x165667b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** 값 잡음 (0~1) */
function valueNoise(seed: number, x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = smooth(x - xi);
  const fz = smooth(z - zi);
  const a = hash2(seed, xi, zi);
  const b = hash2(seed, xi + 1, zi);
  const c = hash2(seed, xi, zi + 1);
  const d = hash2(seed, xi + 1, zi + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

/** 3겹 잡음 (0~1) */
function fbm(seed: number, x: number, z: number): number {
  return (valueNoise(seed, x, z) * 0.6 + valueNoise(seed + 1, x * 2.1, z * 2.1) * 0.28 + valueNoise(seed + 2, x * 4.3, z * 4.3) * 0.12);
}

interface Town {
  x: number;
  z: number;
  r: number;
}

/** 건물 자리 (발자국 중심·반 너비) */
export interface Pad {
  x: number;
  z: number;
  hw: number;
  hd: number;
}

/** 높이맵 만들기. towns = 이미 정한 마을 자리(산은 마을을 피하고 마을 안은 평평하게) */
export function buildHeights(seed: number, half: number, cfg: TerrainConfig, towns: Town[], pads: Pad[] = []): HeightGrid {
  const rng = createRng(seed ^ TERRAIN_SALT);
  const ns = (seed ^ TERRAIN_SALT) >>> 0;
  // 산: 마을과 겹치지 않게
  const mountains: { x: number; z: number; r: number; h: number }[] = [];
  const count = rng.int(cfg.mountains[0], cfg.mountains[1] + 1);
  for (let i = 0; i < count; i++) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const r = rng.range(cfg.mountainRadiusM[0], cfg.mountainRadiusM[1]);
      const x = rng.range(-half * 0.75, half * 0.75);
      const z = rng.range(-half * 0.75, half * 0.75);
      const h = rng.range(cfg.mountainHeightM[0], cfg.mountainHeightM[1]);
      if (towns.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + r * 0.75)) continue;
      if (mountains.some((m) => Math.hypot(m.x - x, m.z - z) < (m.r + r) * 0.6)) continue;
      mountains.push({ x, z, r, h });
      break;
    }
  }
  const raw = (x: number, z: number): number => {
    let h = fbm(ns, x / cfg.hillScaleM, z / cfg.hillScaleM) * cfg.hillHeightM;
    h += (valueNoise(ns + 7, x / cfg.detailScaleM, z / cfg.detailScaleM) - 0.5) * 2 * cfg.detailHeightM;
    for (const m of mountains) {
      const d = Math.hypot(x - m.x, z - m.z) / m.r;
      if (d >= 1) continue;
      const k = (1 - d * d) ** 2;
      // 능선 결: 산 위로 갈수록 거칠게
      const ridge = 1 - Math.abs(valueNoise(ns + 13, x / 60, z / 60) * 2 - 1);
      h += m.h * k * (0.85 + 0.3 * ridge);
    }
    return h;
  };
  const n = Math.ceil((half * 2) / cfg.gridM) + 1;
  const step = (half * 2) / (n - 1);
  const data = new Float32Array(n * n);
  // 마을 안: 마을 중심 높이로 townFlatten 만큼 눌러 평평하게 (가장자리로 갈수록 덜)
  const townH = towns.map((t) => raw(t.x, t.z));
  for (let j = 0; j < n; j++) {
    const z = -half + j * step;
    for (let i = 0; i < n; i++) {
      const x = -half + i * step;
      let h = raw(x, z);
      for (let t = 0; t < towns.length; t++) {
        const tw = towns[t]!;
        const d = Math.hypot(x - tw.x, z - tw.z) / (tw.r * 1.3);
        if (d >= 1) continue;
        const k = cfg.townFlatten * smooth(1 - d);
        h = h + (townH[t]! - h) * k;
      }
      // 섬 가장자리 → 해변 0m
      const edge = Math.min(1, Math.max(0, (half - Math.max(Math.abs(x), Math.abs(z))) / cfg.beachM));
      data[j * n + i] = Math.max(0, h * smooth(edge));
    }
  }
  const grid: HeightGrid = { step, n, half, data, uphillSlow: cfg.uphillSlow, minUphillMul: cfg.minUphillMul, maxH: 0, maxGrade: 0 };
  // 건물 자리: 발자국 안은 중심 높이로 buildingFlatten 만큼, 밖으로 buildingPadM 에 걸쳐 원래 땅으로
  for (const p of pads) {
    const target = sampleHeight(grid, p.x, p.z);
    const m = cfg.buildingPadM;
    const i0 = Math.max(0, Math.floor((p.x - p.hw - m + half) / step));
    const i1 = Math.min(n - 1, Math.ceil((p.x + p.hw + m + half) / step));
    const j0 = Math.max(0, Math.floor((p.z - p.hd - m + half) / step));
    const j1 = Math.min(n - 1, Math.ceil((p.z + p.hd + m + half) / step));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = Math.max(Math.abs(-half + i * step - p.x) - p.hw, 0);
        const dz = Math.max(Math.abs(-half + j * step - p.z) - p.hd, 0);
        const d = Math.hypot(dx, dz) / m;
        if (d >= 1) continue;
        const k = cfg.buildingFlatten * smooth(1 - d);
        const v = data[j * n + i]!;
        data[j * n + i] = v + (target - v) * k;
      }
    }
  }
  // 쌍선형 면의 경사는 칸 안에서 이웃 점 차이 / 간격을 넘지 않는다 (대각선 √2 여유)
  let maxH = 0;
  let maxDiff = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const v = data[j * n + i]!;
      if (v > maxH) maxH = v;
      if (i + 1 < n) maxDiff = Math.max(maxDiff, Math.abs(data[j * n + i + 1]! - v));
      if (j + 1 < n) maxDiff = Math.max(maxDiff, Math.abs(data[(j + 1) * n + i]! - v));
    }
  }
  grid.maxH = maxH;
  grid.maxGrade = (maxDiff / step) * Math.SQRT2;
  return grid;
}

/**
 * 광선(단위 방향)이 땅에 닿는 거리 (maxDist 안에 없으면 Infinity, 원점이 땅 밑이면 0).
 * 땅과의 높이 차를 '땅이 가장 빨리 솟을 수 있는 속도'로 나눈 만큼씩 건너뛴다(구 추적) — 평평한 곳·높은 곳은 몇 걸음,
 * 땅을 스치는 광선만 촘촘히. 넘어가는 순간은 이분법으로 1cm 까지.
 */
export function rayTerrain(g: HeightGrid, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): number {
  const gap0 = oy - sampleHeight(g, ox, oz);
  if (gap0 < 0) return 0;
  // 위로 가는 광선이 이미 가장 높은 땅보다 높으면 못 닿음
  if (dy >= 0 && oy > g.maxH) return Infinity;
  const hlen = Math.hypot(dx, dz);
  // 한 걸음(t) 동안 '광선 높이 − 땅 높이'가 줄어들 수 있는 최대 속도
  const close = g.maxGrade * hlen + Math.max(0, -dy);
  if (close <= 1e-9) return Infinity;
  const MIN_STEP = 0.3;
  let t = 0;
  let gap = gap0;
  while (t < maxDist) {
    const y = oy + dy * t;
    if (dy >= 0 && y > g.maxH) return Infinity;
    const nt = Math.min(maxDist, t + Math.max(MIN_STEP, gap / close));
    const ngap = oy + dy * nt - sampleHeight(g, ox + dx * nt, oz + dz * nt);
    if (ngap < 0) {
      // t(위) ~ nt(밑) 사이를 이분법으로
      let lo = t;
      let hi = nt;
      while (hi - lo > 0.01) {
        const mid = (lo + hi) / 2;
        if (oy + dy * mid - sampleHeight(g, ox + dx * mid, oz + dz * mid) < 0) hi = mid;
        else lo = mid;
      }
      return hi;
    }
    if (nt >= maxDist) break;
    t = nt;
    gap = ngap;
  }
  return Infinity;
}

/** (x,z) 의 지형 높이 (쌍선형 보간). 격자가 없으면 0 */
export function sampleHeight(g: HeightGrid | undefined, x: number, z: number): number {
  if (!g) return 0;
  const fx = Math.min(g.n - 1.000001, Math.max(0, (x + g.half) / g.step));
  const fz = Math.min(g.n - 1.000001, Math.max(0, (z + g.half) / g.step));
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const tx = fx - i;
  const tz = fz - j;
  const d = g.data;
  const a = d[j * g.n + i]!;
  const b = d[j * g.n + i + 1]!;
  const c = d[(j + 1) * g.n + i]!;
  const e = d[(j + 1) * g.n + i + 1]!;
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + e) * tx * tz;
}

/** 오르막 속도 배율: (x,z) 에서 (dx,dz)(단위 방향)로 1m 갈 때의 경사로 */
export function uphillMul(g: HeightGrid | undefined, x: number, z: number, dx: number, dz: number): number {
  if (!g) return 1;
  const grade = sampleHeight(g, x + dx, z + dz) - sampleHeight(g, x, z);
  if (grade <= 0) return 1;
  return Math.max(g.minUphillMul, 1 - grade * g.uphillSlow);
}
