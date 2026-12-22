/**
 * 피격 부위 (RC-056, gear_design.md §2): 머리(구) · 몸통 · 팔 2 · 다리 2 (캡슐).
 * 서버 판정(match.ts fire)·화면 조준점 보정(main.ts crosshairAim)·디버그 표시(`?hitbox`)가 이 파일 하나를 같이 쓴다.
 *
 * 뼈대 위치는 화면의 새 몸(src/client/skinned_body.ts, RC-162)이 게임 자세를 취했을 때의 '대표 자세' 모양 값이다.
 * 조준 상하 각은 상체·고개·팔이 화면과 같은 비율로 따라간다. 동작 프레임(걸음·주먹)까지는 따라가지 않는다. 굵기(반지름)와 부위 배율은 밸런스 값이라 data/match.json player.hitbox.
 * 좌표: 발 위치 기준, lx = 캐릭터 모델의 x 축(humanoid 와 같은 축 — 총 든 손이 −x) · 위(ly) · 앞(lz). 앞 = (sin yaw, cos yaw).
 */
import type { MatchConfig } from './data.ts';
import { POSE_CROUCH, POSE_PRONE } from './posture.ts';

export const PART_HEAD = 0;
export const PART_TORSO = 1;
export const PART_ARM = 2;
export const PART_LEG = 3;
export type Part = 0 | 1 | 2 | 3;
export const PART_NAMES = ['머리', '몸통', '팔', '다리'] as const;
export const PART_KEYS = ['head', 'torso', 'arm', 'leg'] as const;

export interface HitboxConfig {
  /** 반지름(m) */
  headRadius: number;
  torsoRadius: number;
  armRadius: number;
  legRadius: number;
  /** 머리 피해에 곱하는 부위 배율 (머리 1 · 몸통 0.5 · 팔·다리 0.25) */
  zones: { head: number; torso: number; arm: number; leg: number };
}

/** 든 것에 따라 팔 모양이 다르다: gun = 총을 앞으로 겨눔 · carry = 앞에총(가슴 앞에 비스듬히, RC-167) · other = 근접·맨손(내림) */
export type HeldShape = 'gun' | 'carry' | 'other';
/** 총을 앞으로 내밀었나 (서버 isGunUp·화면 연출 비트 AIM_BIT) → 팔 모양. 엎드리면 총은 늘 앞에 둔다 */
export function gunShape(up: boolean, pose: number): HeldShape {
  return up || pose === POSE_PRONE ? 'gun' : 'carry';
}

/** 캡슐 하나 (a = b 이면 구) */
export interface Capsule {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  r: number;
  part: Part;
}

type V3 = readonly [number, number, number];
/** 조준 상하 각을 어떻게 따라가나: f 안 따라감(다리·골반) · t 상체 기울기(어깨·가슴) · h 고개 · 숫자 = 어깨를 중심으로 조준 각 × 그 값 (팔꿈치·손) */
type Turn = 'f' | 't' | 'h' | number;
interface Seg {
  a: V3;
  b: V3;
  part: Part;
  /** 반지름 배율 */
  k: number;
  ta: Turn;
  tb: Turn;
}

// ---- 대표 자세 (모양 값) ----
// 새 몸(RC-162 G3b, 사용자 선택 '모든 자세를 새 몸에 딱 맞추기'): Quaternius 남·여 모델을 게임 자세로 세워 잰 뼈 위치의 **남녀 평균**.
// 스킨·남녀에 따라 맞기 쉬운 정도가 달라지지 않게 모양은 하나만 쓴다. 팔꿈치·무릎에서 나누고, 몸통은 가슴(좌우로 누운 캡슐)·배(세운 캡슐) 둘.
// k = 부위 반지름(match.player.hitbox)에 곱하는 그 마디의 굵기
const THIGH = 1.15;
const CALF = 0.8;
const UPPER_ARM = 1.15;
const FOREARM = 0.9;
type Raw = [a: V3, b: V3, part: Part, k?: number, ta?: Turn, tb?: Turn];
const seg = ([a, b, part, k, ta, tb]: Raw): Seg => ({ a, b, part, k: k ?? 1, ta: ta ?? 'f', tb: tb ?? ta ?? 'f' });
/** 좌우 대칭 마디 둘 */
const both = (a: V3, b: V3, part: Part, k?: number, ta?: Turn, tb?: Turn): Raw[] => [[a, b, part, k, ta, tb], [[-a[0], a[1], a[2]], [-b[0], b[1], b[2]], part, k, ta, tb]];
/** 팔 하나: 어깨 → 팔꿈치 → 손끝 (ke·kh = 팔꿈치·손이 조준 각을 따르는 정도) */
const arm = (s: V3, e: V3, h: V3, ke: Turn, kh: Turn): Raw[] => [[s, e, PART_ARM, UPPER_ARM, 't', ke], [e, h, PART_ARM, FOREARM, ke, kh]];
const mirror = (v: V3): V3 => [-v[0], v[1], v[2]];

type YZ = readonly [number, number];
interface PoseShape {
  body: Seg[];
  /** 총을 겨눈 팔 (오른손 −x 가 손잡이, 왼손이 총열) */
  gun: Seg[];
  /** 앞에총 (오른손 −x 가 손잡이, 왼손이 위쪽 총열) */
  carry: Seg[];
  /** 내린 팔 (근접·맨손) */
  down: Seg[];
  /** 도는 중심 [높이, 앞]: 허리(상체 기울기) · 목(고개) · 어깨(팔) */
  hip: YZ;
  neck: YZ;
  shoulder: YZ;
  /** 상체가 조준 각을 따르는 정도, 조준 각 범위 — humanoid.ts applyAim(0.4, ±1.2) · 엎드리기(0.3, −0.5~0.6)와 같은 값. 고개는 언제나 조준 각 그대로 */
  lean: number;
  range: readonly [number, number];
}

const S_SH: V3 = [0.18, 1.435, -0.018];
const S_EL: V3 = [0.216, 1.198, 0.027];
const S_HD: V3 = [0.255, 0.89, 0.09];
/** 앞에총 팔꿈치·손 (왼·오른) — RC-167, 새 몸 남녀 평균 */
const S_CL_E: V3 = [0.287, 1.257, 0.109];
const S_CL_H: V3 = [0.093, 1.437, 0.242];
const S_CR_E: V3 = [-0.204, 1.197, 0.019];
const S_CR_H: V3 = [0.04, 1.194, 0.187];
const STAND: PoseShape = {
  body: ([
    [[0, 1.695, 0.045], [0, 1.695, 0.045], PART_HEAD, 1, 'h'],
    [[-0.06, 1.385, 0.03], [0.06, 1.385, 0.03], PART_TORSO, 1, 't'],
    [[0, 1.04, 0.02], [0, 1.3, 0.03], PART_TORSO, 1, 'f', 't'],
    ...both([0.113, 0.9, 0], [0.113, 0.54, 0], PART_LEG, THIGH),
    ...both([0.113, 0.54, 0], [0.113, 0.07, 0.02], PART_LEG, CALF),
  ] as Raw[]).map(seg),
  gun: [...arm(S_SH, [0.067, 1.397, 0.196], [-0.04, 1.365, 0.47], 0.63, 0.63), ...arm(mirror(S_SH), [-0.092, 1.217, 0.046], [-0.1, 1.31, 0.34], 0.8, 0.48)].map(seg),
  carry: [...arm(S_SH, S_CL_E, S_CL_H, 't', 't'), ...arm(mirror(S_SH), S_CR_E, S_CR_H, 't', 't')].map(seg),
  down: [...arm(S_SH, S_EL, S_HD, 0.43, 0.45), ...arm(mirror(S_SH), mirror(S_EL), mirror(S_HD), 0.43, 0.45)].map(seg),
  hip: [1.063, 0.033],
  neck: [1.503, 0.001],
  shoulder: [1.437, -0.018],
  lean: 0.4,
  range: [-1.2, 1.2],
};
/** 앉기: 왼발을 딛고 오른 무릎을 꿇음, 상체가 조금 앞으로 (humanoid applyStance 멈춘 자세) */
const C_SH: V3 = [0.18, 1.042, 0.05];
const C_EL: V3 = [0.213, 0.798, 0.045];
const C_HD: V3 = [0.245, 0.5, 0.052];
const C_CL_E: V3 = [0.29, 0.828, 0.096];
const C_CL_H: V3 = [0.092, 0.919, 0.297];
const C_CR_E: V3 = [-0.192, 0.799, 0.04];
const C_CR_H: V3 = [0.037, 0.687, 0.19];
const CROUCH: PoseShape = {
  body: ([
    [[0, 1.295, 0.135], [0, 1.295, 0.135], PART_HEAD, 1, 'h'],
    [[-0.06, 0.995, 0.08], [0.06, 0.995, 0.08], PART_TORSO, 1, 't'],
    [[0, 0.64, 0.02], [0, 0.93, 0.06], PART_TORSO, 1, 'f', 't'],
    [[0.113, 0.56, 0], [0.113, 0.488, 0.414], PART_LEG, THIGH],
    [[0.113, 0.488, 0.414], [0.113, 0.06, 0.375], PART_LEG, CALF],
    [[-0.113, 0.55, 0], [-0.113, 0.15, 0.083], PART_LEG, THIGH],
    [[-0.113, 0.15, 0.083], [-0.113, 0.2, -0.4], PART_LEG, CALF],
  ] as Raw[]).map(seg),
  gun: [...arm(C_SH, [0.07, 0.94, 0.243], [-0.04, 0.835, 0.49], 0.63, 0.63), ...arm(mirror(C_SH), [-0.107, 0.808, 0.057], [-0.1, 0.785, 0.35], 0.8, 0.48)].map(seg),
  carry: [...arm(C_SH, C_CL_E, C_CL_H, 't', 't'), ...arm(mirror(C_SH), C_CR_E, C_CR_H, 't', 't')].map(seg),
  down: [...arm(C_SH, C_EL, C_HD, 0.43, 0.45), ...arm(mirror(C_SH), mirror(C_EL), mirror(C_HD), 0.43, 0.45)].map(seg),
  hip: [0.665, 0.033],
  neck: [1.103, 0.08],
  shoulder: [1.041, 0.05],
  lean: 0.4,
  range: [-1.2, 1.2],
};
/** 엎드리기: 몸이 앞뒤로 눕고(world.ts PRONE_BACK 와 같은 배치) 고개를 듦 */
const P_SH: V3 = [0.18, 0.293, 0.53];
const P_EL: V3 = [0.143, 0.148, 0.728];
const P_HD: V3 = [0.105, 0.03, 0.98];
const PRONE: PoseShape = {
  body: ([
    [[0, 0.5, 0.65], [0, 0.5, 0.65], PART_HEAD, 1, 'h'],
    [[-0.06, 0.225, 0.5], [0.06, 0.225, 0.5], PART_TORSO, 1, 't'],
    [[0, 0.125, 0.13], [0, 0.19, 0.42], PART_TORSO, 1, 'f', 't'],
    ...both([0.113, 0.128, 0.05], [0.172, 0.128, -0.307], PART_LEG, THIGH),
    ...both([0.172, 0.128, -0.307], [0.236, 0.11, -0.8], PART_LEG, CALF),
  ] as Raw[]).map(seg),
  gun: [...arm(P_SH, [0.057, 0.283, 0.745], [-0.07, 0.26, 1.02], 0.4, 0.4), ...arm(mirror(P_SH), [-0.065, 0.425, 0.7], [-0.12, 0.19, 0.83], 0.05, 0.2)].map(seg),
  carry: [...arm(P_SH, [0.057, 0.283, 0.745], [-0.07, 0.26, 1.02], 0.4, 0.4), ...arm(mirror(P_SH), [-0.065, 0.425, 0.7], [-0.12, 0.19, 0.83], 0.05, 0.2)].map(seg),
  down: [...arm(P_SH, P_EL, P_HD, 0.3, 0.2), ...arm(mirror(P_SH), mirror(P_EL), mirror(P_HD), 0.3, 0.2)].map(seg),
  hip: [0.097, 0.213],
  neck: [0.303, 0.602],
  shoulder: [0.294, 0.534],
  lean: 0.3,
  range: [-0.5, 0.6],
};
/** 엎드린 몸의 배 높이 (사람 위치 바로 위에서) — 겨눌 때 이보다 높으면 몸 위 허공 */
const PRONE_BELLY_Y = 0.15;
/** 몸통을 겨눌 높이 (봇·조준 보조): 엎드리면 배, 아니면 부르는 쪽이 쓰던 높이 */
export function torsoAimY(pose: number, y: number): number {
  return pose === POSE_PRONE ? Math.min(y, PRONE_BELLY_Y) : y;
}
/** 넓게 거르기: 이 반지름·높이 원기둥에 안 걸리면 캡슐을 볼 필요가 없다 (엎드리면 몸이 앞뒤로 1m 넘게 뻗음) */
export const BROAD_RADIUS = 1.15;
export const BROAD_HEIGHT = 1.9;

export function hitboxConfig(player: MatchConfig['player']): HitboxConfig {
  return player.hitbox ?? DEFAULT_HITBOX;
}
const DEFAULT_HITBOX: HitboxConfig = { headRadius: 0.15, torsoRadius: 0.15, armRadius: 0.06, legRadius: 0.085, zones: { head: 1, torso: 0.5, arm: 0.25, leg: 0.25 } };

/**
 * 한 사람의 캡슐 11개(머리 1·몸통 2·다리 4·팔 4)를 out 에 채운다 (배열을 다시 써서 매번 새로 만들지 않음).
 */
export function bodyCapsules(out: Capsule[], x: number, z: number, alt: number, yaw: number, pitch: number, pose: number, held: HeldShape, hb: HitboxConfig): Capsule[] {
  out.length = 0;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  // 모델의 x 축 (three.js 에서 y 축으로 yaw 만큼 돌린 (1,0,0))
  const rx = fz;
  const rz = -fx;
  const radius = [hb.headRadius, hb.torsoRadius, hb.armRadius, hb.legRadius];
  const shape = pose === POSE_PRONE ? PRONE : pose === POSE_CROUCH ? CROUCH : STAND;
  const look = Math.max(shape.range[0], Math.min(shape.range[1], pitch));
  const neck = turned(shape.neck, shape.hip, shape.hip, look * shape.lean);
  const shoulder = turned(shape.shoulder, shape.hip, shape.hip, look * shape.lean);
  /** 조준 각을 반영한 [높이, 앞] */
  const at = (p: V3, t: Turn): YZ => {
    const yz: YZ = [p[1], p[2]];
    if (t === 'f' || look === 0) return yz;
    if (t === 't') return turned(yz, shape.hip, shape.hip, look * shape.lean);
    if (t === 'h') return turned(yz, shape.neck, neck, look);
    return turned(yz, shape.shoulder, shoulder, look * t);
  };
  const put = (s: Seg) => {
    const [aly, alz] = at(s.a, s.ta);
    const [bly, blz] = at(s.b, s.tb);
    out.push({
      ax: x + s.a[0] * rx + alz * fx,
      ay: alt + aly,
      az: z + s.a[0] * rz + alz * fz,
      bx: x + s.b[0] * rx + blz * fx,
      by: alt + bly,
      bz: z + s.b[0] * rz + blz * fz,
      r: radius[s.part]! * s.k,
      part: s.part,
    });
  };
  for (const s of shape.body) put(s);
  for (const s of held === 'gun' ? shape.gun : held === 'carry' ? shape.carry : shape.down) put(s);
  return out;
}

/** p 를 from 중심으로 ang 만큼 돌려(위 + : 앞쪽이 올라감) 중심을 to 로 옮긴다 */
function turned(p: YZ, from: YZ, to: YZ, ang: number): YZ {
  const dy = p[0] - from[0];
  const dz = p[1] - from[1];
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return [to[0] + dy * c + dz * s, to[1] - dy * s + dz * c];
}

/** 광선(방향은 단위 벡터) vs 캡슐: 처음 닿는 거리, 안 닿으면 Infinity. 광선 시작점이 안에 있으면 0 */
export function rayCapsule(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, c: Capsule): number {
  const bax = c.bx - c.ax;
  const bay = c.by - c.ay;
  const baz = c.bz - c.az;
  const oax = ox - c.ax;
  const oay = oy - c.ay;
  const oaz = oz - c.az;
  const baba = bax * bax + bay * bay + baz * baz;
  if (baba < 1e-9) return raySphere(oax, oay, oaz, dx, dy, dz, c.r);
  const bard = bax * dx + bay * dy + baz * dz;
  const baoa = bax * oax + bay * oay + baz * oaz;
  const rdoa = dx * oax + dy * oay + dz * oaz;
  const oaoa = oax * oax + oay * oay + oaz * oaz;
  const a = baba - bard * bard;
  const b = baba * rdoa - baoa * bard;
  const cc = baba * oaoa - baoa * baoa - c.r * c.r * baba;
  if (a > 1e-12) {
    const h = b * b - a * cc;
    if (h >= 0) {
      const t = (-b - Math.sqrt(h)) / a;
      const y = baoa + t * bard;
      if (y > 0 && y < baba) {
        if (t >= 0) return t;
        // 시작점이 '끝없는 원기둥' 안 — 마디 구간 안이면 캡슐 안(0), 아니면 끝 구에서 판정 (원기둥 연장부는 캡슐이 아님)
        if (cc <= 0 && baoa >= 0 && baoa <= baba) return 0;
      }
    }
  }
  // 몸통 원기둥 밖이면 양 끝의 구
  const ta = raySphere(oax, oay, oaz, dx, dy, dz, c.r);
  const tb = raySphere(ox - c.bx, oy - c.by, oz - c.bz, dx, dy, dz, c.r);
  return Math.min(ta, tb);
}

/** 중심이 원점인 구 (o = 광선 시작점 - 중심) */
function raySphere(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, r: number): number {
  const b = ox * dx + oy * dy + oz * dz;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  if (c <= 0) return 0;
  const h = b * b - c;
  if (h < 0 || b > 0) return Infinity;
  return -b - Math.sqrt(h);
}

/** 광선 vs 한 사람의 캡슐들 — 가장 먼저 맞는 부위 하나 */
export function rayBody(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, caps: readonly Capsule[]): { t: number; part: Part } {
  let t = Infinity;
  let part: Part = PART_TORSO;
  for (const c of caps) {
    const tc = rayCapsule(ox, oy, oz, dx, dy, dz, c);
    if (tc < t) {
      t = tc;
      part = c.part;
    }
  }
  return { t, part };
}

export function validateHitbox(hb: unknown): string[] {
  if (hb === undefined) return [];
  const o = hb as Partial<HitboxConfig>;
  const errs: string[] = [];
  for (const k of ['headRadius', 'torsoRadius', 'armRadius', 'legRadius'] as const) {
    const v = o?.[k];
    if (typeof v !== 'number' || !(v > 0 && v < 0.6)) errs.push(`player.hitbox.${k}: 0~0.6 사이 숫자`);
  }
  for (const k of PART_KEYS) {
    const v = o?.zones?.[k];
    if (typeof v !== 'number' || !(v >= 0)) errs.push(`player.hitbox.zones.${k}: 0 이상의 숫자`);
  }
  return errs;
}
