/**
 * 손맛 (RC-031): 서버를 고치지 않고 클라이언트가 받는 정보로 피드백을 정하는 순수 함수들.
 * - 머리 명중: 내 사격의 탄착점 높이로 추정 (서버 'hit' 사건에는 머리 여부가 없다)
 * - 맞은 방향: 공격한 사람 위치 → 내가 보는 방향 기준 각
 * - 발소리 땅 종류, 걸음 간격, 카메라 흔들림 감쇠, 소리·피드백 설정 저장값 검사
 */
import type { MapData } from '../core/map.ts';
import { gait } from './humanoid.ts';

/** 탄착점 높이(hitY)가 맞은 사람 발(alt) 기준 머리 높이 이상이면 머리 명중 (경계 여유 margin) */
export function isHeadHit(hitY: number, victimAlt: number, headHeight: number, margin = 0.05): boolean {
  return hitY - victimAlt >= headHeight - margin;
}

/**
 * 공격한 사람이 화면 어느 쪽인가: 0 = 앞(화면 위쪽), +π/2 = 오른쪽, ±π = 뒤(화면 아래).
 * 좌표: 앞 = (sin yaw, cos yaw). 사람 앞 +z, 오른쪽 −x (humanoid 약속과 같은 월드)
 */
export function hitAngle(myX: number, myZ: number, yaw: number, ax: number, az: number): number {
  const dx = ax - myX;
  const dz = az - myZ;
  const toward = Math.atan2(dx, dz); // 공격자 방향의 yaw
  // 오른쪽이 +: yaw 가 늘면 왼쪽으로 돈다 (yaw 0 앞 +z, 오른쪽 −x)
  const a = yaw - toward;
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export type Surface = 'grass' | 'sand' | 'hard';

/** 발밑 땅 종류: 건물 바닥·높은 곳 = 단단함, 마을 모래 원 안 = 모래, 나머지 = 풀 */
export function surfaceAt(map: Pick<MapData, 'buildings' | 'towns'>, x: number, z: number, alt: number): Surface {
  if (alt > 0.3) return 'hard';
  for (const b of map.buildings) if (Math.abs(x - b.x) < b.hw && Math.abs(z - b.z) < b.hd) return 'hard';
  for (const t of map.towns) if ((x - t.x) ** 2 + (z - t.z) ** 2 < t.r * t.r) return 'sand';
  return 'grass';
}

/** 발소리 간격(m): 다리 반 바퀴 동안 가는 거리 = π × 속도 / 각속도 (3단계 걸음새와 같은 박자) */
export function stepLength(speed: number): number {
  const { omega } = gait(speed);
  return omega > 0 ? (Math.PI * speed) / omega : Infinity;
}

/** 카메라 흔들림: 세기 s 가 초당 rate 배율로 지수 감쇠 (프레임 수와 무관) */
export function decayShake(s: number, dt: number, rate = 14): number {
  return s * Math.exp(-rate * dt);
}

/** 사격 흔들림 세기 (무기별) */
export const SHAKE_BY_WEAPON: Record<string, number> = { pistol: 0.35, smg: 0.25, rifle: 0.4, shotgun: 0.9, sniper: 1 };

/** 연속 처치: 지난 처치에서 이 시간(초) 안이면 이어서 센다 */
export const STREAK_WINDOW = 8;
