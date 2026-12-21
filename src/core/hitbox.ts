/**
 * 피격 부위 (RC-056, gear_design.md §2): 머리(구) · 몸통 · 팔 2 · 다리 2 (캡슐).
 * 서버 판정(match.ts fire)·화면 조준점 보정(main.ts crosshairAim)·디버그 표시(`?hitbox`)가 이 파일 하나를 같이 쓴다.
 *
 * 뼈대 위치는 화면 캐릭터(src/client/humanoid.ts — 골반 0.95m, 다리 약 0.92m, 키 1.8m)의 '대표 자세'에 맞춘 모양 값이다.
 * 동작 프레임(걸음·주먹)까지 따라가지 않는다. 굵기(반지름)와 부위 배율은 밸런스 값이라 data/match.json player.hitbox.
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

/** 든 것에 따라 팔 모양이 다르다: 총 = 앞으로 겨눔, 그 밖(근접·맨손) = 내림 */
export type HeldShape = 'gun' | 'other';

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
interface Seg {
  a: V3;
  b: V3;
  part: Part;
  /** 조준 상하 각을 따라 어깨 높이(PITCH_PIVOT)를 중심으로 도는가 (총 든 팔) */
  aim?: boolean;
}

// ---- 대표 자세 (모양 값) ----
// 대두(RC-144 캐릭터 C2): 화면 머리를 2cm 올리고 1.2배로 키운 만큼 중심도 올림 — 화면 머리통 중심 약 1.70 에 맞춤(예전엔 화면보다 약 6cm 낮았음, 검증 측정) (반지름은 data match.player.hitbox.headRadius 0.165)
const HEAD_C: V3 = [0, 1.68, 0.02];
// 비율(RC-151 캐릭터 C4 — humanoid.ts PROP): 키·머리 그대로, 다리 ×1.15(골반 0.95 → 1.09)·몸통 ×0.74·팔 ×1.25.
// 몸통 캡슐이 짧아지고(0.44 → 0.32m) 다리가 길어짐, 어깨 +2cm
const STAND_BODY: Seg[] = [
  { a: [0, 1.12, 0], b: [0, 1.44, 0], part: PART_TORSO },
  { a: [0.1, 1.04, 0], b: [0.12, 0.08, 0], part: PART_LEG },
  { a: [-0.1, 1.04, 0], b: [-0.12, 0.08, 0], part: PART_LEG },
];
/** 총을 겨눈 팔: 어깨 → 손 (오른손이 손잡이, 왼손이 총열 — humanoid 겨눈 자세) */
const ARMS_GUN: Seg[] = [
  { a: [-0.19, 1.42, 0], b: [-0.07, 1.35, 0.42], part: PART_ARM, aim: true },
  { a: [0.19, 1.42, 0], b: [-0.02, 1.38, 0.56], part: PART_ARM, aim: true },
];
/** 내린 팔 (근접·맨손 평소 자세) */
const ARMS_DOWN: Seg[] = [
  { a: [-0.21, 1.44, 0], b: [-0.25, 0.73, 0.04], part: PART_ARM },
  { a: [0.21, 1.44, 0], b: [0.25, 0.73, 0.04], part: PART_ARM },
];
/** 조준 각에 따라 도는 중심 높이 (어깨) */
const PITCH_PIVOT = 1.42;
/** 앉기: 골반이 0.46m(예전 0.4 × 다리 1.15) 내려가고 왼발을 딛고 오른 무릎을 꿇는다 (humanoid applyStance 멈춘 자세) */
const CROUCH_DROP = 0.46;
const CROUCH_LEGS: Seg[] = [
  { a: [0.1, 0.63, 0], b: [0.1, 0.54, 0.52], part: PART_LEG },
  { a: [0.1, 0.54, 0.52], b: [0.1, 0.04, 0.575], part: PART_LEG },
  { a: [-0.1, 0.63, 0], b: [-0.1, 0.1, 0.06], part: PART_LEG },
  { a: [-0.1, 0.1, 0.06], b: [-0.1, 0.12, -0.46], part: PART_LEG },
];
/** 엎드리기: 몸이 앞뒤로 눕는다 — 발 −0.85m · 머리 +0.6m (world.ts PRONE_BACK 와 같은 배치), 팔꿈치로 상체를 든다 */
const PRONE_HEAD: V3 = [0, 0.38, 0.64];
const PRONE_BODY: Seg[] = [
  { a: [0, 0.2, -0.06], b: [0, 0.3, 0.38], part: PART_TORSO },
  { a: [0.12, 0.13, -0.14], b: [0.18, 0.1, -0.85], part: PART_LEG },
  { a: [-0.12, 0.13, -0.14], b: [-0.18, 0.1, -0.85], part: PART_LEG },
];
const PRONE_ARMS_GUN: Seg[] = [
  { a: [-0.18, 0.3, 0.4], b: [-0.08, 0.22, 0.88], part: PART_ARM },
  { a: [0.18, 0.3, 0.4], b: [0, 0.2, 1.02], part: PART_ARM },
];
const PRONE_ARMS_DOWN: Seg[] = [
  { a: [-0.18, 0.3, 0.4], b: [-0.25, 0.08, 0.92], part: PART_ARM },
  { a: [0.18, 0.3, 0.4], b: [0.25, 0.08, 0.92], part: PART_ARM },
];
/** 넓게 거르기: 이 반지름·높이 원기둥에 안 걸리면 캡슐을 볼 필요가 없다 (엎드리면 몸이 앞뒤로 1m 넘게 뻗음) */
export const BROAD_RADIUS = 1.15;
export const BROAD_HEIGHT = 1.9;

export function hitboxConfig(player: MatchConfig['player']): HitboxConfig {
  return player.hitbox ?? DEFAULT_HITBOX;
}
const DEFAULT_HITBOX: HitboxConfig = { headRadius: 0.165, torsoRadius: 0.22, armRadius: 0.08, legRadius: 0.1, zones: { head: 1, torso: 0.5, arm: 0.25, leg: 0.25 } };

/**
 * 한 사람의 캡슐 7개(앉으면 다리가 4조각이라 9개)를 out 에 채운다 (배열을 다시 써서 매번 새로 만들지 않음).
 */
export function bodyCapsules(out: Capsule[], x: number, z: number, alt: number, yaw: number, pitch: number, pose: number, held: HeldShape, hb: HitboxConfig): Capsule[] {
  out.length = 0;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  // 모델의 x 축 (three.js 에서 y 축으로 yaw 만큼 돌린 (1,0,0))
  const rx = fz;
  const rz = -fx;
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const radius = [hb.headRadius, hb.torsoRadius, hb.armRadius, hb.legRadius];
  const put = (a: V3, b: V3, part: Part, dy: number, aim: boolean) => {
    let [alx, aly, alz] = a;
    let [blx, bly, blz] = b;
    if (aim) {
      // 어깨 높이를 중심으로 위아래로 든다 (위 + : 손이 올라감)
      [aly, alz] = rot(aly, alz, cp, sp);
      [bly, blz] = rot(bly, blz, cp, sp);
    }
    out.push({
      ax: x + alx * rx + alz * fx,
      ay: alt + aly + dy,
      az: z + alx * rz + alz * fz,
      bx: x + blx * rx + blz * fx,
      by: alt + bly + dy,
      bz: z + blx * rz + blz * fz,
      r: radius[part]!,
      part,
    });
  };
  if (pose === POSE_PRONE) {
    put(PRONE_HEAD, PRONE_HEAD, PART_HEAD, 0, false);
    for (const s of PRONE_BODY) put(s.a, s.b, s.part, 0, false);
    for (const s of held === 'gun' ? PRONE_ARMS_GUN : PRONE_ARMS_DOWN) put(s.a, s.b, s.part, 0, false);
    return out;
  }
  const drop = pose === POSE_CROUCH ? -CROUCH_DROP : 0;
  put(HEAD_C, HEAD_C, PART_HEAD, drop, false);
  put(STAND_BODY[0]!.a, STAND_BODY[0]!.b, PART_TORSO, drop, false);
  if (pose === POSE_CROUCH) for (const s of CROUCH_LEGS) put(s.a, s.b, s.part, 0, false);
  else for (const s of STAND_BODY.slice(1)) put(s.a, s.b, s.part, 0, false);
  for (const s of held === 'gun' ? ARMS_GUN : ARMS_DOWN) put(s.a, s.b, s.part, drop, s.aim === true);
  return out;
}

/** (y, z) 를 어깨 높이 중심으로 조준 각만큼 돌림 */
function rot(y: number, z: number, cp: number, sp: number): [number, number] {
  const dy = y - PITCH_PIVOT;
  return [PITCH_PIVOT + dy * cp + z * sp, -dy * sp + z * cp];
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
