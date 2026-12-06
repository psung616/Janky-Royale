/**
 * 이동 물리. 서버 시뮬레이션과 클라이언트 예측이 같은 함수를 쓴다 (예측이 서버와 어긋나지 않게).
 * 높이: ground 상태의 alt 는 발 높이(층·옥상·계단 위). 계단 높이(step) 이하는 올라서고, 발밑이 비면 일정 속도로 떨어진다.
 * 속도 상태가 없어서(낙하 속도 고정) 예측·보정이 단순하다.
 */
import type { MatchConfig } from './data.ts';
import { groundHeight, resolveCollision, type BodyDims, type MapData } from './map.ts';

export type LifeState = 'plane' | 'air' | 'ground' | 'dead';

export interface Body {
  life: LifeState;
  x: number;
  z: number;
  /** 공중: 고도 / 땅: 발 높이 */
  alt: number;
}

export interface MoveIntent {
  mx: number;
  mz: number;
  sprint: boolean;
  /** 회복 아이템 사용 중이면 느려진다 */
  healing: boolean;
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
    b.life = 'ground';
    return true;
  }
  const speed = intent.healing ? cfg.healingSpeed : intent.sprint ? cfg.sprintSpeed : cfg.walkSpeed;
  const p = resolveCollision(map, b.x + mx * speed * dt, b.z + mz * speed * dt, b.alt, dims);
  b.x = p.x;
  b.z = p.z;
  const floor = groundHeight(map, b.x, b.z, cfg.radius, b.alt, cfg.stepHeight);
  b.alt = floor >= b.alt ? floor : Math.max(floor, b.alt - cfg.fallSpeed * dt);
  return false;
}
