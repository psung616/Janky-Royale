/**
 * 섬 조각의 무늬 (RC-180): 외벽·지붕·간판·나무판을 텍스처 배열 한 장의 층으로 그린다(외부 그림 없음 — 캔버스).
 * 층마다 512×256 = 가로 4칸 × 세로 2칸(한 칸 128px). 벽은 되풀이되므로 창 8가지 변형이 번갈아 나온다.
 * 바탕은 흰색 → 정점 색으로 물들인다. 창틀·커튼·문살은 입체로 만들지 않고 여기에 그린다(창문이 섬 전체 약 1만 1천 개라).
 */
import * as THREE from 'three';
import type { BuildingKind } from '../core/map.ts';
import type { Tex } from './chunks.ts';
import { lambert } from './toon.ts';

export const COLS = 4;
export const ROWS = 2;
const S = 128;
const W = S * COLS;
const H = S * ROWS;

export const LAYER = {
  plain: 0,
  house: 1,
  shop: 2,
  shopGround: 3,
  warehouse: 4,
  office: 5,
  officeGround: 6,
  apartment: 7,
  apartmentGround: 8,
  roofTile: 9,
  roofMetal: 10,
  concrete: 11,
  wood: 12,
  signs: 13,
  signs2: 14,
  props: 15,
  dong: 16,
} as const;
const LAYERS = 17;

/** 벽 한 칸의 가로 폭(m)과 층(윗층·1층) */
export const WALL: Record<BuildingKind, { bay: number; upper: number; ground: number }> = {
  house: { bay: 2.8, upper: LAYER.house, ground: LAYER.house },
  shop: { bay: 3.2, upper: LAYER.shop, ground: LAYER.shopGround },
  warehouse: { bay: 4, upper: LAYER.warehouse, ground: LAYER.warehouse },
  office: { bay: 2.2, upper: LAYER.office, ground: LAYER.officeGround },
  apartment: { bay: 3, upper: LAYER.apartment, ground: LAYER.apartmentGround },
};

/** 간판 글자 — 모두 지어낸 이름 (실제 상표 금지, D-007) */
export const SHOP_SIGNS = ['오늘만마트', '떡상분식', '헐렁세탁소', '비틀노래방', '늦잠카페', '대충철물점', '어쩌다PC방', '삐끗한의원'];
export const OTHER_SIGNS = ['느릿느릿물류', '무거우면놔둬창고', '(주)내일하자', '점심상사', '흔들아파트', '엘리베이터고장', '삐걱빌라', '전설의공업사'];
/** 두 색만 강조로 쓴다 (visual_contract.md 1장): 주황·청록, 나머지는 크림·먹색 */
const SIGN_BG = ['#2aa198', '#e8a33d', '#f3ead6', '#2b3440'];
const SIGN_FG = ['#fff6e0', '#2b2018', '#2b3440', '#ffe3a8'];

/** props 층 안의 칸 (px, 왼쪽 위 기준) */
const PROP = {
  vending: [0, 0, 128, 256],
  aircon: [128, 0, 128, 96],
  busTop: [256, 0, 128, 128],
  mailbox: [128, 96, 64, 64],
  hazard: [128, 160, 128, 32],
  awning: [384, 0, 128, 128],
  shutter: [256, 128, 256, 128],
  vent: [128, 192, 64, 64],
  poster: [192, 192, 64, 64],
  meter: [192, 96, 64, 64],
} as const;
export type PropCell = keyof typeof PROP;
/** props 층의 한 칸을 면에 붙일 범위로. 가장자리 번짐을 막으려고 반 픽셀 안쪽 */
export function propTex(k: PropCell): Tex {
  const [x, y, w, h] = PROP[k];
  const e = 0.75;
  return { layer: LAYER.props, u0: (x + e) / W, u1: (x + w - e) / W, v0: 1 - (y + h - e) / H, v1: 1 - (y + e) / H };
}
/** 간판 층: 가로 2 × 세로 4 = 8개 (4:1) */
export function signTex(layer: number, i: number): Tex {
  const c = i % 2;
  const r = Math.floor(i / 2) % 4;
  const e = 0.004;
  return { layer, u0: c / 2 + e, u1: (c + 1) / 2 - e, v0: 1 - (r + 1) / 4 + e, v1: 1 - r / 4 - e };
}

type G = CanvasRenderingContext2D;
const INK = 'rgba(28,24,34,0.72)';
const GLASS = ['#3f6076', '#36566b', '#4b6f84', '#32505f', '#557a8d', '#3d6678', '#2f4c5e', '#476b80'];
const CURTAIN = ['#e3cf9f', '#cfe0ea', '#ebb79f', '#d4dfb4'];

/** 테두리 있는 네모 */
function framed(g: G, x: number, y: number, w: number, h: number, fill: string, line = 2.5): void {
  g.fillStyle = fill;
  g.fillRect(x, y, w, h);
  g.strokeStyle = INK;
  g.lineWidth = line;
  g.strokeRect(x, y, w, h);
}

/** 유리 한 장: 위는 어둡고 아래는 밝게 두 톤 + 비스듬한 반사 + 변형 v 에 따라 커튼·블라인드 */
function glass(g: G, x: number, y: number, w: number, h: number, v: number, inside = true): void {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.fillStyle = GLASS[v % GLASS.length]!;
  g.fillRect(x, y, w, h);
  g.fillStyle = 'rgba(190,225,240,0.20)';
  g.fillRect(x, y + h * 0.58, w, h * 0.42);
  if (inside && v % 3 === 1) {
    // 양옆으로 걷은 커튼
    g.fillStyle = CURTAIN[(v >> 1) % CURTAIN.length]!;
    g.beginPath();
    g.moveTo(x, y); g.lineTo(x + w * 0.42, y); g.quadraticCurveTo(x + w * 0.3, y + h * 0.6, x + w * 0.12, y + h); g.lineTo(x, y + h);
    g.moveTo(x + w, y); g.lineTo(x + w * 0.58, y); g.quadraticCurveTo(x + w * 0.7, y + h * 0.6, x + w * 0.88, y + h); g.lineTo(x + w, y + h);
    g.fill();
  } else if (inside && v % 4 === 3) {
    g.fillStyle = 'rgba(232,236,238,0.75)';
    for (let k = y; k < y + h * 0.62; k += 7) g.fillRect(x, k, w, 4);
  }
  g.fillStyle = 'rgba(255,255,255,0.20)';
  g.beginPath();
  g.moveTo(x + w * 0.10, y + h); g.lineTo(x + w * 0.46, y); g.lineTo(x + w * 0.64, y); g.lineTo(x + w * 0.28, y + h);
  g.moveTo(x + w * 0.38, y + h); g.lineTo(x + w * 0.74, y); g.lineTo(x + w * 0.80, y); g.lineTo(x + w * 0.44, y + h);
  g.fill();
  g.restore();
}

/** 창: 창틀 + 유리 + 문살 + 아래 턱과 그 그림자 */
function windowAt(g: G, x: number, y: number, w: number, h: number, v: number, frame: string, bars: 'one' | 'cross' | 'none'): void {
  g.fillStyle = 'rgba(30,26,40,0.20)';
  g.fillRect(x - 4, y + h + 9, w + 8, 6); // 턱 그림자
  framed(g, x - 5, y - 5, w + 10, h + 10, frame);
  glass(g, x, y, w, h, v);
  g.fillStyle = 'rgba(20,18,30,0.28)';
  g.fillRect(x, y, w, 5); // 창틀이 유리에 지는 그림자
  g.fillStyle = frame;
  if (bars !== 'none') g.fillRect(x + w / 2 - 2, y, 4, h);
  if (bars === 'cross') g.fillRect(x, y + h * 0.45, w, 4);
  g.strokeStyle = INK;
  g.lineWidth = 2;
  g.strokeRect(x, y, w, h);
  framed(g, x - 9, y + h + 3, w + 18, 7, frame, 2);
}

/** 칸마다 그리기. (0,0)~(128,128), v = 변형 0~7, row = 위(0)·아래(1) */
type Bay = (g: G, v: number) => void;
const BAYS: Partial<Record<number, Bay>> = {
  [LAYER.house]: (g, v) => {
    // 가로 널판
    g.fillStyle = 'rgba(60,44,30,0.10)';
    for (let y = 15; y < S; y += 16) g.fillRect(0, y, S, 2);
    g.fillStyle = 'rgba(60,44,30,0.16)';
    g.fillRect(0, S - 10, S, 10);
    if (v % 4 === 0) for (const x of [15, 97]) {
      framed(g, x, 32, 16, 58, ['#6f927f', '#9a6a52', '#5f7f98'][v % 3]!, 2);
      g.fillStyle = 'rgba(20,18,30,0.25)';
      for (let y = 38; y < 86; y += 8) g.fillRect(x + 3, y, 10, 3);
    }
    windowAt(g, 40, 37, 48, 48, v, v % 2 ? '#a08a72' : '#faf5ea', 'cross');
  },
  [LAYER.shop]: (g, v) => {
    g.fillStyle = 'rgba(40,36,50,0.13)';
    g.fillRect(0, S - 12, S, 3);
    windowAt(g, 18, 32, 92, 52, v + 2, '#f6f1e6', 'one');
  },
  [LAYER.shopGround]: (g, v) => {
    // 진열창: 넓은 유리 + 아래 타일
    framed(g, 5, 24, 118, 76, '#4c5760');
    glass(g, 11, 30, 106, 64, v + 2, false);
    g.fillStyle = 'rgba(255,240,205,0.30)';
    g.fillRect(11, 30, 106, 64); // 안에 불이 켜진 따뜻한 빛
    // 진열대 실루엣
    g.fillStyle = 'rgba(45,38,46,0.62)';
    g.fillRect(16, 78, 96, 5);
    for (let k = 0; k < 6; k++) g.fillRect(20 + k * 16, 78 - (10 + ((v * 7 + k * 5) % 13)), 9 + ((v + k) % 3) * 2, 10 + ((v * 7 + k * 5) % 13));
    g.strokeStyle = INK;
    g.lineWidth = 2.5;
    g.strokeRect(11, 30, 106, 64);
    g.fillStyle = '#4c5760';
    g.fillRect(62, 30, 4, 64);
    g.fillStyle = '#b9b2a4';
    g.fillRect(0, 104, S, 24);
    g.fillStyle = 'rgba(40,36,50,0.30)';
    for (let x = 0; x < S; x += 16) g.fillRect(x, 104, 2, 24);
    g.fillRect(0, 115, S, 2);
    g.fillRect(0, 103, S, 2);
  },
  [LAYER.warehouse]: (g, v) => {
    g.fillStyle = 'rgba(20,24,34,0.13)';
    for (let x = 0; x < S; x += 16) g.fillRect(x, 0, 6, S);
    g.fillStyle = 'rgba(255,255,255,0.22)';
    for (let x = 6; x < S; x += 16) g.fillRect(x, 0, 2, S);
    g.fillStyle = 'rgba(20,24,34,0.35)';
    g.fillRect(0, 0, S, 5);
    framed(g, 22, 12, 84, 24, '#5d666d');
    glass(g, 27, 16, 74, 16, v);
    g.fillStyle = '#5d666d';
    g.fillRect(50, 14, 4, 20);
    g.fillRect(75, 14, 4, 20);
    if (v === 2 || v === 5) {
      // 녹 자국
      g.fillStyle = 'rgba(150,84,40,0.30)';
      g.fillRect(34, 37, 6, 30); g.fillRect(43, 37, 4, 18); g.fillRect(88, 37, 5, 24);
    }
    g.fillStyle = 'rgba(30,30,40,0.34)';
    g.fillRect(0, S - 15, S, 15);
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.fillRect(0, S - 17, S, 2);
  },
  [LAYER.office]: (g, v) => {
    framed(g, 4, 18, 120, 86, '#4a6478');
    glass(g, 9, 23, 110, 76, v * 3);
    g.fillStyle = '#4a6478';
    g.fillRect(62, 23, 4, 76);
    g.fillRect(9, 74, 110, 4);
    g.fillStyle = 'rgba(255,255,255,0.30)';
    g.fillRect(4, 14, 120, 4);
    g.fillStyle = 'rgba(30,28,44,0.16)';
    g.fillRect(0, 107, S, 5);
  },
  [LAYER.officeGround]: (g, v) => {
    // 로비: 돌기둥 사이 통유리
    g.fillStyle = 'rgba(40,40,56,0.14)';
    g.fillRect(0, 0, S, 12);
    framed(g, 12, 16, 104, 104, '#39505f');
    glass(g, 17, 21, 94, 94, v + 4, false);
    g.fillStyle = 'rgba(255,236,200,0.26)';
    g.fillRect(17, 21, 94, 94);
    g.fillStyle = '#39505f';
    g.fillRect(62, 21, 4, 94);
    g.fillRect(17, 50, 94, 4);
    g.fillStyle = 'rgba(30,28,44,0.34)';
    g.fillRect(0, 121, S, 7);
  },
  [LAYER.apartment]: (g, v) => {
    // 베란다: 넓은 창 + 난간
    g.fillStyle = 'rgba(40,36,56,0.12)';
    g.fillRect(0, S - 8, S, 8);
    framed(g, 16, 22, 96, 64, '#eceae4');
    glass(g, 21, 27, 86, 54, v + 1);
    g.fillStyle = '#eceae4';
    g.fillRect(62, 27, 4, 54);
    if (v === 1 || v === 6) {
      // 널어 둔 빨래
      const c = ['#e8a33d', '#f3ead6', '#2aa198', '#c98f8f'];
      g.fillStyle = 'rgba(30,28,40,0.7)';
      g.fillRect(22, 44, 84, 2);
      for (let k = 0; k < 4; k++) framed(g, 26 + k * 20, 45, 13, 18 + (k % 2) * 5, c[(k + v) % 4]!, 1.5);
    }
    g.fillStyle = 'rgba(30,28,44,0.25)';
    g.fillRect(10, 100, 108, 6);
    framed(g, 9, 74, 110, 7, v % 3 === 2 ? '#a7aeb2' : '#c3cace', 2);
    g.fillStyle = v % 3 === 2 ? '#8a9399' : '#a4adb2';
    for (let x = 12; x < 118; x += 9) g.fillRect(x, 81, 4, 18);
    framed(g, 9, 97, 110, 5, '#a4adb2', 1.5);
  },
  [LAYER.apartmentGround]: (g, v) => {
    // 1층: 돌 붙임 + 작은 창
    g.fillStyle = 'rgba(70,60,54,0.24)';
    g.fillRect(0, 0, S, S);
    g.fillStyle = 'rgba(30,26,34,0.24)';
    for (let r = 0; r < 6; r++) {
      g.fillRect(0, r * 22, S, 2);
      for (let x = (r % 2) * 22; x < S; x += 43) g.fillRect(x, r * 22, 2, 22);
    }
    windowAt(g, 36, 34, 56, 40, v, '#dcd8d0', 'one');
    // 방범 창살
    g.fillStyle = 'rgba(225,228,230,0.9)';
    for (let x = 41; x < 92; x += 10) g.fillRect(x, 34, 2, 40);
  },
  [LAYER.roofTile]: (g, v) => {
    for (let r = 0; r < 4; r++) {
      const y = r * 32;
      g.fillStyle = 'rgba(20,14,24,0.30)';
      g.fillRect(0, y + 27, S, 5);
      g.fillStyle = 'rgba(255,255,255,0.12)';
      g.fillRect(0, y, S, 4);
      for (let k = 0; k < 4; k++) {
        const x = k * 32 + (r % 2) * 16;
        g.fillStyle = 'rgba(20,14,24,0.26)';
        g.fillRect(x % S, y, 3, 28);
        if ((v * 5 + r * 3 + k) % 6 === 0) {
          g.fillStyle = 'rgba(255,240,215,0.14)';
          g.fillRect((x % S) + 3, y, 29, 27);
        }
      }
    }
  },
  [LAYER.roofMetal]: (g) => {
    g.fillStyle = 'rgba(20,24,34,0.20)';
    for (let x = 0; x < S; x += 32) g.fillRect(x, 0, 5, S);
    g.fillStyle = 'rgba(255,255,255,0.18)';
    for (let x = 5; x < S; x += 32) g.fillRect(x, 0, 4, S);
  },
  [LAYER.concrete]: (g, v) => {
    g.fillStyle = 'rgba(30,28,40,0.13)';
    g.fillRect(0, 0, S, 3);
    g.fillRect(0, 0, 3, S);
    if (v % 3 === 0) {
      g.fillStyle = 'rgba(30,28,40,0.08)';
      g.beginPath();
      g.ellipse(70, 60, 34, 20, 0.5, 0, Math.PI * 2);
      g.fill();
    }
  },
  [LAYER.wood]: (g, v) => {
    // 나무 상자 한 면: 널빤지 + 테두리 + 대각 버팀
    const line = 'rgba(46,24,8,0.62)';
    g.fillStyle = 'rgba(70,40,14,0.10)';
    for (let y = 0; y < S; y += 26) if ((y / 26 + v) % 2 < 1) g.fillRect(0, y, S, 26);
    g.fillStyle = line;
    for (let y = 26; y < S; y += 26) g.fillRect(0, y, S, 3);
    const band = (f: () => void) => {
      g.fillStyle = '#ffffff';
      g.strokeStyle = line;
      g.lineWidth = 3;
      g.beginPath();
      f();
      g.fill();
      g.stroke();
      g.fillStyle = 'rgba(255,226,170,0.35)';
      g.fill();
    };
    if (v % 2) band(() => { g.moveTo(10, 102); g.lineTo(102, 10); g.lineTo(118, 26); g.lineTo(26, 118); g.closePath(); });
    else band(() => { g.moveTo(26, 10); g.lineTo(118, 102); g.lineTo(102, 118); g.lineTo(10, 26); g.closePath(); });
    band(() => g.rect(0, 0, S, 17));
    band(() => g.rect(0, S - 17, S, 17));
    band(() => g.rect(0, 17, 17, S - 34));
    band(() => g.rect(S - 17, 17, 17, S - 34));
    g.fillStyle = 'rgba(46,24,8,0.7)';
    for (const [x, y] of [[8, 8], [120, 8], [8, 120], [120, 120]] as const) {
      g.beginPath();
      g.arc(x, y, 3, 0, Math.PI * 2);
      g.fill();
    }
  },
};

function drawSigns(g: G, names: string[], shift: number): void {
  names.forEach((name, i) => {
    const x = (i % 2) * 256;
    const y = Math.floor(i / 2) * 64;
    const k = (i + shift) % 4;
    framed(g, x + 2, y + 2, 252, 60, SIGN_BG[k]!, 5);
    g.strokeStyle = SIGN_FG[k]!;
    g.lineWidth = 2;
    g.strokeRect(x + 9, y + 9, 238, 46);
    g.fillStyle = SIGN_FG[k]!;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `900 40px 'Pretendard', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans CJK KR', system-ui, sans-serif`;
    g.fillText(name, x + 128, y + 34, 222);
  });
}

/** 아파트 동 번호: 흰 바탕(벽색으로 물듦)에 큰 글자만 */
function drawDong(g: G): void {
  g.fillStyle = 'rgba(38,54,78,0.88)';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `900 58px 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', 'Noto Sans CJK KR', system-ui, sans-serif`;
  for (let i = 0; i < 8; i++) g.fillText(`${101 + i}동`, (i % 2) * 256 + 128, Math.floor(i / 2) * 64 + 34, 240);
}

function drawProps(g: G): void {
  const at = (k: PropCell, f: (w: number, h: number) => void) => {
    const [x, y, w, h] = PROP[k];
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.translate(x, y);
    f(w, h);
    g.restore();
  };
  at('vending', (w, h) => {
    framed(g, 0, 0, w, h, '#2aa198', 6);
    framed(g, 10, 12, 82, 128, '#eaf4f2', 3);
    const c = ['#e8a33d', '#f3ead6', '#2f7fb8', '#7fae5a', '#d9825b'];
    for (let r = 0; r < 4; r++) {
      for (let k = 0; k < 5; k++) framed(g, 15 + k * 15, 18 + r * 30, 10, 18, c[(r * 2 + k) % 5]!, 1.5);
      g.fillStyle = '#5b6a70';
      g.fillRect(12, 39 + r * 30, 78, 4);
    }
    framed(g, 99, 60, 18, 28, '#20323a', 2);
    framed(g, 101, 98, 14, 7, '#f3ead6', 2);
    framed(g, 14, 196, 76, 36, '#20323a', 3);
    g.fillStyle = '#fff6e0';
    g.textAlign = 'center';
    g.font = `900 25px 'Malgun Gothic', 'Noto Sans CJK KR', system-ui, sans-serif`;
    g.fillText('안나옴', 52, 176, 80);
  });
  at('aircon', (w, h) => {
    framed(g, 0, 0, w, h, '#e9e7e0', 5);
    g.strokeStyle = INK;
    g.lineWidth = 3;
    g.fillStyle = '#b8bcbb';
    g.beginPath(); g.arc(50, 48, 35, 0, Math.PI * 2); g.fill(); g.stroke();
    g.lineWidth = 2;
    for (const r of [12, 23]) { g.beginPath(); g.arc(50, 48, r, 0, Math.PI * 2); g.stroke(); }
    for (let a = 0; a < 6; a++) { g.beginPath(); g.moveTo(50, 48); g.lineTo(50 + Math.cos(a) * 35, 48 + Math.sin(a) * 35); g.stroke(); }
    g.fillStyle = 'rgba(40,36,50,0.5)';
    for (let y = 16; y < 82; y += 9) g.fillRect(96, y, 22, 4);
  });
  at('busTop', (w, h) => {
    framed(g, 0, 0, w, h, '#2aa198', 7);
    g.fillStyle = '#fff6e0';
    framed(g, 26, 22, 76, 46, '#fff6e0', 4);
    framed(g, 33, 29, 62, 18, '#2b3440', 2);
    g.fillStyle = '#2b3440';
    for (const x of [44, 84]) { g.beginPath(); g.arc(x, 69, 9, 0, Math.PI * 2); g.fill(); }
    g.textAlign = 'center';
    g.fillStyle = '#fff6e0';
    g.font = `900 24px 'Malgun Gothic', 'Noto Sans CJK KR', system-ui, sans-serif`;
    g.fillText('언젠가 옴', 64, 109, 112);
  });
  at('mailbox', (w, h) => {
    framed(g, 0, 0, w, h, '#e8a33d', 5);
    framed(g, 11, 15, 42, 8, '#2b2018', 1);
    g.fillStyle = '#fff6e0';
    g.fillRect(22, 32, 20, 14);
  });
  at('meter', (w, h) => {
    framed(g, 0, 0, w, h, '#c9ccc8', 5);
    g.fillStyle = '#f4f2ea';
    g.strokeStyle = INK;
    g.beginPath(); g.arc(32, 28, 16, 0, Math.PI * 2); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(32, 28); g.lineTo(42, 19); g.stroke();
  });
  at('hazard', (w, h) => {
    g.fillStyle = '#e8a33d';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#2b2830';
    for (let x = -32; x < w; x += 32) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 16, h); g.lineTo(x + 48, 0); g.lineTo(x + 32, 0); g.fill(); }
  });
  at('awning', (w, h) => {
    // 정점 색에 곱해지므로 밝은 줄·어두운 줄로만
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(20,16,30,0.30)';
    for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 16, h);
    g.fillStyle = 'rgba(20,16,30,0.35)';
    g.fillRect(0, h - 5, w, 5);
  });
  at('shutter', (w, h) => {
    g.fillStyle = '#c9cfd2';
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(30,30,44,0.30)';
    for (let y = 0; y < h; y += 13) g.fillRect(0, y, w, 4);
  });
  at('vent', (w, h) => {
    framed(g, 0, 0, w, h, '#9aa3a8', 5);
    g.fillStyle = 'rgba(30,28,40,0.65)';
    for (let y = 13; y < 54; y += 10) g.fillRect(10, y, 44, 5);
  });
  at('poster', (w, h) => {
    framed(g, 0, 0, w, h, '#fff6e0', 4);
    g.fillStyle = '#e8a33d';
    g.fillRect(8, 9, 48, 20);
    g.fillStyle = 'rgba(43,52,64,0.8)';
    g.fillRect(10, 36, 44, 4); g.fillRect(10, 44, 36, 4); g.fillRect(10, 52, 40, 4);
  });
}

let array: THREE.DataArrayTexture | null = null;
/** 모든 층을 한 번 그려 배열 텍스처로 (판마다 다시 쓰므로 한 번만) */
export function facadeArray(): THREE.DataArrayTexture {
  if (array) return array;
  const data = new Uint8Array(W * H * 4 * LAYERS);
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  for (let l = 0; l < LAYERS; l++) {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, W, H);
    const bay = BAYS[l];
    if (bay) {
      for (let v = 0; v < COLS * ROWS; v++) {
        g.save();
        g.beginPath();
        g.rect((v % COLS) * S, Math.floor(v / COLS) * S, S, S);
        g.clip();
        g.translate((v % COLS) * S, Math.floor(v / COLS) * S);
        bay(g, v);
        g.restore();
      }
    } else if (l === LAYER.signs) drawSigns(g, SHOP_SIGNS, 0);
    else if (l === LAYER.signs2) drawSigns(g, OTHER_SIGNS, 2);
    else if (l === LAYER.props) drawProps(g);
    else if (l === LAYER.dong) drawDong(g);
    // 배열 텍스처는 위아래를 뒤집어 올려 주지 않는다 → 줄을 거꾸로 담아 v=0 이 아래가 되게
    const img = g.getImageData(0, 0, W, H).data;
    for (let y = 0; y < H; y++) data.set(img.subarray(y * W * 4, (y + 1) * W * 4), (l * H + (H - 1 - y)) * W * 4);
  }
  const t = new THREE.DataArrayTexture(data, W, H, LAYERS);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  array = t;
  return t;
}

/** 섬 조각 재질: 정점 색 × 층 무늬 (aTex = u, v, 층) */
export function facadeMaterial(): THREE.Material {
  const m = lambert({ vertexColors: true });
  // 벽·바닥·지붕이 얇은 판이라 뒷면만 그림자를 만들면(기본) 맞닿은 자리로 햇빛이 띠처럼 샌다 → 양면으로 (RC-183)
  m.shadowSide = THREE.DoubleSide;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uFacade = { value: facadeArray() };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aTex;\nvarying vec3 vTexL;').replace('#include <begin_vertex>', '#include <begin_vertex>\n  vTexL = aTex;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nprecision highp sampler2DArray;\nuniform sampler2DArray uFacade;\nvarying vec3 vTexL;')
      .replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb *= texture(uFacade, vec3(vTexL.xy, floor(vTexL.z + 0.5))).rgb;');
  };
  m.customProgramCacheKey = () => 'jr-facade';
  return m;
}
