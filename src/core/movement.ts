/**
 * 이동 물리. 서버 시뮬레이션과 클라이언트 예측이 같은 함수를 쓴다 (예측이 서버와 어긋나지 않게).
 */
import type { MatchConfig } from './data.ts';
import { resolveCollision, type MapData } from './map.ts';

export type LifeState = 'plane' | 'air' | 'ground' | 'dead';

export interface Body {
  life: LifeState;
  x: number;
  z: number;
  alt: number;
}

export interface MoveIntent {
  mx: number;
  mz: number;
  sprint: boolean;
  /** 회복 아이템 사용 중이면 느려진다 */
  healing: boolean;
}

/** 땅·공중 상태의 몸을 dt 만큼 움직인다. 착지하면 true. */
export function stepBody(b: Body, intent: MoveIntent, map: MapData, cfg: MatchConfig['player'], dt: number): boolean {
  if (b.life !== 'ground' && b.life !== 'air') return false;
  let mx = intent.mx;
  let mz = intent.mz;
  const len = Math.hypot(mx, mz);
  if (len > 1) {
    mx /= len;
    mz /= len;
  }
  if (b.life === 'air') {
    b.x += mx * cfg.airSpeed * dt;
    b.z += mz * cfg.airSpeed * dt;
    const lim = map.half - cfg.radius;
    b.x = Math.max(-lim, Math.min(lim, b.x));
    b.z = Math.max(-lim, Math.min(lim, b.z));
    b.alt -= (b.alt > cfg.parachuteAltitude ? cfg.freeFallSpeed : cfg.parachuteSpeed) * dt;
    if (b.alt > 0) return false;
    b.alt = 0;
    b.life = 'ground';
    const p = resolveCollision(map, b.x, b.z, cfg.radius);
    b.x = p.x;
    b.z = p.z;
    return true;
  }
  const speed = intent.healing ? cfg.healingSpeed : intent.sprint ? cfg.sprintSpeed : cfg.walkSpeed;
  const p = resolveCollision(map, b.x + mx * speed * dt, b.z + mz * speed * dt, cfg.radius);
  b.x = p.x;
  b.z = p.z;
  return false;
}
