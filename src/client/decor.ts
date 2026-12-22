/**
 * 건물 벽 장식 배치 (RC-180): 간판·차양·자판기·실외기·우편함·동 번호를 벽면 좌표로 정한다. three·DOM 없이 숫자만.
 * 규칙(visual_contract.md 6장): 판정이 없으니(몸·총알 통과) 모두 벽에 붙인다.
 * - 사람 키 안(발판 위 2.2m 아래)에 있는 것은 벽에서 0.3m 안쪽 → 벽에 붙어 선 사람이 장식 속에 숨지 못한다
 * - 옥상·지붕 위에는 놓지 않는다(난간 바깥면까지만). 문을 가리지 않는다. 건물당 300삼각형 이하
 */
import type { Building } from '../core/map.ts';
import type { PropCell } from './facades.ts';

/** 벽면: 0 = +x, 1 = -x, 4 = +z, 5 = -z (BoxGeometry 면 번호와 같다) */
export type Face = 0 | 1 | 4 | 5;
export type DecorTex = { signs: number } | { signs2: number } | { dong: number } | { prop: PropCell };

/** 벽에 붙은 상자. u = 바깥에서 볼 때 오른쪽(+), 건물 가운데가 0. y = 1층 바닥부터. o = 벽 바깥면에서 튀어나온 거리 */
export interface Decor {
  name: string;
  face: Face;
  u0: number;
  u1: number;
  y0: number;
  y1: number;
  o0: number;
  o1: number;
  color: number;
  tex?: DecorTex;
  /** 바깥쪽 끝이 이만큼 낮다(차양) */
  drop?: number;
}

/** 이보다 낮은 장식은 사람과 겹칠 수 있다 → 튀어나온 거리 제한 */
export const REACH = 2.2;
export const MAX_LOW_DEPTH = 0.3;
/** 상자 하나 = 뒷면 뺀 5면 */
export const DECOR_TRIS = 10;

/** 바깥에서 볼 때 오른쪽 방향 (x, z) */
export function faceRight(f: Face): [number, number] {
  return f === 4 ? [1, 0] : f === 5 ? [-1, 0] : f === 0 ? [0, -1] : [0, 1];
}
export function faceOut(f: Face): [number, number] {
  return f === 4 ? [0, 1] : f === 5 ? [0, -1] : f === 0 ? [1, 0] : [-1, 0];
}

const OPPOSITE: Record<Face, Face> = { 0: 1, 1: 0, 4: 5, 5: 4 };
export const frontFace = (b: Pick<Building, 'axis' | 'front'>): Face => (b.axis === 'x' ? (b.front > 0 ? 4 : 5) : b.front > 0 ? 0 : 1);

const AC = 0xe6e4dc;
const PIPE = 0x6d757a;
const POT = 0xb4694a;
const LEAF = 0x5a9a3f;
export const AWNING_COLORS = [0xd9534f, 0x2f7fbf, 0x3fa34d, 0xe8a33d, 0x8e5bb5, 0x2aa198];

/** 문 폭(m) — core/building.ts 와 같다 */
const DOOR_W: Record<Building['kind'], number> = { house: 1.4, shop: 2.2, warehouse: 5, office: 2.6, apartment: 2.4 };

export function planDecor(b: Building, roofColor: number, wallColor: number): Decor[] {
  const out: Decor[] = [];
  const front = frontFace(b);
  const back = OPPOSITE[front];
  const ends: [Face, Face] = b.axis === 'x' ? [0, 1] : [4, 5];
  const hA = b.axis === 'x' ? b.hw : b.hd;
  const hB = b.axis === 'x' ? b.hd : b.hw;
  const H = b.floorH;
  // 건물마다 다른 선택: 위치로 정해 모두에게 같다
  const pick = Math.abs(Math.round(b.x * 3 + b.z * 7)) + b.style;
  const d = b.doors[0];
  const [rx, rz] = faceRight(front);
  const door = d ? ((d.ox + d.ix) / 2 - b.x) * rx + ((d.oz + d.iz) / 2 - b.z) * rz : 0;
  const side = door > 0 ? -1 : 1; // 문 옆 자리가 넓은 쪽
  const add = (name: string, face: Face, u: number, y0: number, w: number, h: number, o: number, color: number, tex?: DecorTex, drop?: number) => {
    out.push({ name, face, u0: u - w / 2, u1: u + w / 2, y0, y1: y0 + h, o0: 0, o1: o, color, ...(tex ? { tex } : {}), ...(drop ? { drop } : {}) });
  };
  const clampU = (u: number, w: number, half: number) => Math.max(-half + w / 2 + 0.15, Math.min(half - w / 2 - 0.15, u));
  // 문 앞 경사로(반폭 = 문 반폭 + 0.5m)에 걸치지 않게
  const pot = (u: number) => {
    if (Math.abs(u) > hA - 0.4 || Math.abs(u - door) < DOOR_W[b.kind] / 2 + 0.7) return;
    add('화분', front, u, 0, 0.3, 0.3, 0.28, POT);
    add('화분 잎', front, u, 0.3, 0.38, 0.38, 0.3, LEAF);
  };
  const aircon = (face: Face, u: number, y: number) => add('실외기', face, u, y, 0.85, 0.62, 0.3, AC, { prop: 'aircon' });

  switch (b.kind) {
    case 'house': {
      add('문 처마', front, clampU(door, 2.2, hA), 2.55, 2.2, 0.32, 0.95, roofColor, undefined, 0.24);
      const m = door + side * 1.15;
      if (Math.abs(m) < hA - 0.3) add('우편함', front, m, 1.05, 0.36, 0.36, 0.2, 0xffffff, { prop: 'mailbox' });
      pot(door - side * 1.45);
      if (pick % 2) pot(door + side * 1.85);
      add('계량기', ends[pick % 2]!, hB * 0.55, 1.2, 0.4, 0.4, 0.16, 0xffffff, { prop: 'meter' });
      add('홈통', ends[pick % 2]!, -(hB - 0.2), 0, 0.12, b.h - 0.1, 0.12, PIPE);
      aircon(back, hA * 0.45, 0.06);
      break;
    }
    case 'shop': {
      const aw = Math.min(hA * 1.6, 5);
      add('차양', front, clampU(door, aw, hA), 2.62, aw, 0.5, 1.15, AWNING_COLORS[b.style % AWNING_COLORS.length]!, { prop: 'awning' }, 0.4);
      const sw = Math.min(hA * 1.5, 4.8);
      add('간판', front, clampU(door, sw, hA), 3.18, sw, sw / 4, 0.18, 0xffffff, { signs: pick % 8 });
      const v = door + side * (1.1 + 0.3 + 0.5);
      if (pick % 5 < 3 && Math.abs(v) < hA - 0.6) add('자판기', front, v, 0, 0.95, 1.9, MAX_LOW_DEPTH, 0xffffff, { prop: 'vending' });
      else pot(v);
      const p = door - side * 1.6;
      if (Math.abs(p) < hA - 0.5) add('전단지', front, p, 1.15, 0.6, 0.6, 0.03, 0xffffff, { prop: 'poster' });
      if (b.floors > 1) aircon(back, hA * 0.4, H + 0.12);
      else aircon(back, hA * 0.4, 0.06);
      aircon(ends[pick % 2]!, 0, b.floors > 1 ? H + 0.12 : 0.06);
      add('홈통', back, -(hA - 0.2), 0, 0.12, b.h, 0.12, PIPE);
      break;
    }
    case 'warehouse': {
      const sw = Math.min(hA * 1.1, 8.4);
      add('셔터 통', front, door, 4.62, 5.3, 0.45, 0.42, 0xb9c0c4, { prop: 'shutter' });
      add('간판', front, door, 5.22, sw, sw / 4, 0.16, 0xffffff, { signs2: [0, 1, 7][pick % 3]! });
      for (const s of [-1, 1]) {
        add('경고 줄', front, door + s * 2.75, 0, 0.32, 1.1, 0.16, 0xffffff, { prop: 'hazard' });
        add('홈통', front, s * (hA - 0.3), 0, 0.16, b.h - 0.1, 0.16, PIPE);
      }
      for (const e of ends) add('환기구', e, hB * 0.35, 3.4, 1.1, 1.1, 0.22, 0xffffff, { prop: 'vent' });
      aircon(back, hA * 0.3, 2.4);
      aircon(back, hA * 0.3 + 1.1, 2.4);
      break;
    }
    case 'office': {
      add('현관 지붕', front, clampU(door, 4.4, hA), 2.95, 4.4, 0.22, 1.5, 0x4a5a66);
      add('간판', front, clampU(door, 3.6, hA), 3.2, 3.6, 0.9, 0.16, 0xffffff, { signs2: 2 + (pick % 2) });
      add('옥상 간판', front, 0, b.h + 0.04, 4, 1, 0.14, 0xffffff, { signs2: 2 + ((pick + 1) % 2) });
      const w = door + side * 2.1;
      if (Math.abs(w) < hA - 0.4) pot(w);
      for (let k = 1; k < b.floors; k++) aircon(back, ((k + pick) % 3) * hA * 0.5 - hA * 0.5, k * H + 0.08);
      add('홈통', back, hA - 0.25, 0, 0.16, b.h, 0.16, PIPE);
      break;
    }
    case 'apartment': {
      add('현관 지붕', front, clampU(door, 3.6, hA), 2.82, 3.6, 0.2, 1.4, 0x8a8f94);
      add('간판', front, clampU(door, 3.4, hA), 3.02, 3.4, 0.85, 0.14, 0xffffff, { signs2: 4 + (pick % 3) });
      const w = Math.min(hB * 1.75, 10.5);
      for (const e of ends) add('동 번호', e, 0, b.h - 1.2 - w / 4, w, w / 4, 0.06, wallColor, { dong: pick % 8 });
      for (let k = 0; k < 9; k++) {
        const f = 2 + ((k * 5 + pick) % (b.floors - 2)); // 1층 위는 현관 간판 자리
        const u = (((k * 7 + pick) % 5) / 4 - 0.5) * 1.7 * hA;
        aircon(k % 2 ? front : back, u, f * H + 0.06);
      }
      for (const s of [-1, 1]) add('홈통', back, s * (hA - 0.25), 0, 0.14, b.h, 0.14, PIPE);
      break;
    }
  }
  return out;
}

/** 땅에 서 있는 것: 바닥이 이보다 떠 있으면 놓지 않는다(m) */
const MAX_GAP = 0.15;
const STANDING = new Set(['자판기', '화분', '화분 잎', '경고 줄']);
/**
 * 비탈에 선 건물은 받침대 때문에 1층 바닥이 바깥 땅보다 높다 → 땅에 서야 할 것은 뜨면 빼고, 홈통은 땅까지 늘린다.
 * ground = 월드 (x, z) 의 땅 높이
 */
export function settleDecor(b: Building, list: Decor[], ground: (x: number, z: number) => number): Decor[] {
  const by = b.base ?? 0;
  return list.flatMap((d) => {
    const pipe = d.name === '홈통' && d.y0 < 0.01;
    if (!pipe && !STANDING.has(d.name)) return [d];
    const [rx, rz] = faceRight(d.face);
    const [nx, nz] = faceOut(d.face);
    const plane = (nx !== 0 ? b.hw : b.hd) + d.o1;
    const gap = Math.max(...[d.u0, d.u1].map((u) => by - ground(b.x + rx * u + nx * plane, b.z + rz * u + nz * plane)));
    if (pipe) return [gap > 0 ? { ...d, y0: -gap - 0.05 } : d];
    return gap > MAX_GAP ? [] : [d];
  });
}
