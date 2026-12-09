/**
 * 이동 물리. 서버 시뮬레이션과 클라이언트 예측이 같은 함수를 쓴다 (예측이 서버와 어긋나지 않게).
 * 높이: ground 상태의 alt 는 발 높이(층·옥상·계단 위). 계단 높이(step) 이하는 올라서거나 내려서고,
 * 발밑이 비거나 점프하면 세로 속도(vy)와 중력으로 움직인다 (최대 낙하 속도 fallSpeed).
 */
import type { MatchConfig } from './data.ts';
import { groundHeight, isBlocked, resolveCollision, type BodyDims, type MapData } from './map.ts';
import { poseDims, POSE_STAND } from './posture.ts';

export type LifeState = 'plane' | 'air' | 'ground' | 'dead';

export interface Body {
  life: LifeState;
  x: number;
  z: number;
  /** 공중: 고도 / 땅: 발 높이 */
  alt: number;
  /** 땅 상태의 세로 속도 (0 = 바닥에 서 있음) */
  vy?: number;
}

export interface MoveIntent {
  mx: number;
  mz: number;
  sprint: boolean;
  /** 회복 아이템 사용 중이면 느려진다 */
  healing: boolean;
  /** 이번 틱에 점프 (바닥에 서 있을 때만) */
  jump?: boolean;
  /** 자세 (RC-054): 0 서기 · 1 앉기 · 2 엎드리기 — 앉거나 엎드리면 느리고 달리기·점프 없음 */
  pose?: number;
}

export const bodyDims = (cfg: MatchConfig['player']): BodyDims => ({ r: cfg.radius, height: cfg.height, step: cfg.stepHeight });

/** 땅·공중 상태의 몸을 dt 만큼 움직인다. 착지하면 true. */
export function stepBody(b: Body, intent: MoveIntent, map: MapData, cfg: MatchConfig['player'], dt: number): boolean {
  if (b.life !== 'ground' && b.life !== 'air') return false;
  const dims = bodyDims(cfg);
  let mx = intent.mx;
  let mz = intent.mz;
  const len = Math.hypot(mx, mz);
  if (len > 1) {
    mx /= len;
    mz /= len;
  }
  if (b.life === 'air') {
    const p = resolveCollision(map, b.x + mx * cfg.airSpeed * dt, b.z + mz * cfg.airSpeed * dt, b.alt, dims);
    b.x = p.x;
    b.z = p.z;
    const fall = (b.alt > cfg.parachuteAltitude ? cfg.freeFallSpeed : cfg.parachuteSpeed) * dt;
    // 지붕·옥상에도 내려앉는다
    const floor = groundHeight(map, b.x, b.z, cfg.radius, b.alt, 0);
    b.alt -= fall;
    if (b.alt > floor) return false;
    b.alt = floor;
    b.vy = 0;
    b.life = 'ground';
    return true;
  }
  const pose = intent.pose ?? POSE_STAND;
  // 충돌 높이는 자세와 상관없이 그대로 — 낮은 물체 밑으로 기어들어가지 않는다(일어설 때 끼는 문제가 없음)
  const speed = pose !== POSE_STAND ? Math.min(poseDims(cfg, pose).speed, intent.healing ? cfg.healingSpeed : Infinity) : intent.healing ? cfg.healingSpeed : intent.sprint ? cfg.sprintSpeed : cfg.walkSpeed;
  const p = resolveCollision(map, b.x + mx * speed * dt, b.z + mz * speed * dt, b.alt, dims);
  b.x = p.x;
  b.z = p.z;
  let vy = b.vy ?? 0;
  if (vy === 0) {
    // 서 있음: 계단 높이 안이면 오르내리며 붙어 간다
    const floor = groundHeight(map, b.x, b.z, cfg.radius, b.alt, cfg.stepHeight);
    if (floor >= b.alt - cfg.stepHeight) {
      b.alt = floor;
      if (!intent.jump || pose !== POSE_STAND) return false;
      vy = cfg.jumpSpeed;
    }
  }
  // 점프·낙하
  const next = b.alt + vy * dt;
  vy -= cfg.gravity * dt;
  if (vy > -cfg.fallSpeed) {
    if (vy === 0) vy = -1e-6; // 0 은 '서 있음'
  } else vy = -cfg.fallSpeed;
  if (next > b.alt && isBlocked(map, b.x, b.z, cfg.radius * 0.8, next, cfg.height)) {
    vy = Math.min(vy, -1e-6); // 머리가 천장에 닿음
  } else {
    const below = groundHeight(map, b.x, b.z, cfg.radius, b.alt, 0);
    if (next <= below) {
      b.alt = below;
      vy = 0;
    } else b.alt = next;
  }
  b.vy = vy;
  return false;
}
