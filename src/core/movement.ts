/**
 * 이동 물리. 서버 시뮬레이션과 클라이언트 예측이 같은 함수를 쓴다 (예측이 서버와 어긋나지 않게).
 * 높이: ground 상태의 alt 는 발 높이(층·옥상·계단 위). 계단 높이(step) 이하는 올라서거나 내려서고,
 * 발밑이 비거나 점프하면 세로 속도(vy)와 중력으로 움직인다 (최대 낙하 속도 fallSpeed).
 */
import type { MatchConfig } from './data.ts';
import { groundHeight, isBlocked, resolveCollision, terrainAt, type BodyDims, type MapData } from './map.ts';
import { uphillMul } from './heightmap.ts';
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
  /** 신발 효과 상태 (RC-065): 퇴근 5분 전 남은 시간·재충전, 미끄러질 때의 실제 속도(m/s) */
  burstLeft?: number;
  burstCd?: number;
  mvx?: number;
  mvz?: number;
  /** 폭발에 날아가는 수평 속도(m/s, S3) — 공중에선 그대로, 땅에선 launchFriction 으로 줄고 벽에 막히면 0 */
  kvx?: number;
  kvz?: number;
}

/** 한 번에 이만큼(m)보다 멀리 가면 나눠서 충돌 검사 — 빠른 신발이 얇은 벽을 뚫지 않게 (§5.2) */
export const MAX_SUBSTEP_M = 0.4;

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
  /** 바라보는 방향 (RC-058): 있으면 옆·뒤로 움직일 때 느려지고, 달리기는 앞쪽으로만. 없으면 움직이는 방향을 본다고 침 */
  yaw?: number;
  /** 줍는 중 (RC-058) — 느려짐 */
  picking?: boolean;
  /** 들고 있는 장비의 이동 배율 (형님 0.95 — RC-064). 서버와 화면 예측이 같은 값을 넘긴다 */
  speedMul?: number;
  /** 신발 (RC-065, gear.ts moveMods): 점프 높이 배율 · 달리기 폭주 · 미끄러짐 */
  jumpMul?: number;
  burst?: { mul: number; sec: number; cooldownSec: number; turnRate: number } | null;
  slideRate?: number;
}

/**
 * 움직이는 방향 배율 (RC-058): 앞(±45°) 1 → 옆(90°) strafeSpeedMul → 뒤(135° 넘음) backSpeedMul, 그 사이는 직선으로 이음.
 * 달리기는 앞쪽 sprintAngleDeg 안에서만. 바라보는 방향(yaw)이 없거나 안 움직이면 배율 1
 */
/** 사격 방식 (RC-103): 0 그냥 쏘기 · 1 견착 · 2 조준. 서버(사격·이동)와 화면 예측이 같이 쓴다 */
export const AIM_HIP = 0;
export const AIM_SHOULDER = 1;
export const AIM_ADS = 2;
export function aimModeMods(cfg: MatchConfig['player'], ads: number): { spreadMul: number; speedMul: number; canSprint: boolean } {
  const a = cfg.aimModes;
  if (!a || ads === AIM_HIP) return { spreadMul: 1, speedMul: 1, canSprint: true };
  if (ads === AIM_ADS) return { spreadMul: a.adsSpread, speedMul: a.adsMove, canSprint: false };
  return { spreadMul: a.shoulderSpread, speedMul: a.shoulderMove, canSprint: true };
}

/**
 * 사람 탄 퍼짐 배율 (RC-115): 사람이 쏠 때만 곱한다(봇은 1 — 봇 sim·두뇌 그대로). 없으면 1.
 * 서버 fire 만 쓴다(화면은 퍼짐을 읽지 않음) → 어드민에서 재배포 없이
 */
export function humanSpreadMulOf(cfg: MatchConfig['player'], bot: boolean): number {
  return bot ? 1 : (cfg.humanSpreadMul ?? 1);
}

/**
 * 퍼짐에 쓸 사격 방식 (RC-105): 견착·조준을 settleSec 넘게 유지했을 때만 그 방식, 아니면 그냥 쏘기.
 * heldSec = 견착·조준(0 아님)을 이어서 유지한 시간. 쏘는 틱에만 조준을 보내는 조작 클라이언트를 막는다
 */
export function aimSpreadMode(cfg: MatchConfig['player'], ads: number, heldSec: number): number {
  return ads !== AIM_HIP && heldSec + 1e-9 >= (cfg.aimModes?.settleSec ?? 0) ? ads : AIM_HIP;
}

export function moveDirMul(cfg: MatchConfig['player'], mx: number, mz: number, yaw: number | undefined): { mul: number; canSprint: boolean } {
  const len = Math.hypot(mx, mz);
  if (yaw === undefined || len < 1e-6) return { mul: 1, canSprint: true };
  const cos = (mx * Math.sin(yaw) + mz * Math.cos(yaw)) / len;
  const side = cfg.strafeSpeedMul ?? 1;
  const back = cfg.backSpeedMul ?? 1;
  const C45 = Math.SQRT1_2;
  const mul = cos >= C45 ? 1 : cos >= 0 ? side + (1 - side) * (cos / C45) : cos >= -C45 ? back + (side - back) * ((cos + C45) / C45) : back;
  const canSprint = cos >= Math.cos(((cfg.sprintAngleDeg ?? 180) * Math.PI) / 180) - 1e-9;
  return { mul, canSprint };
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
    // 낙하산은 발밑 땅에서 parachuteAltitude 높이에서 펴진다 (지형 — RC-082)
    const fall = (b.alt - terrainAt(map, b.x, b.z) > cfg.parachuteAltitude ? cfg.freeFallSpeed : cfg.parachuteSpeed) * dt;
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
  // 바라보는 방향과 움직이는 방향 (RC-058): 달리기는 앞쪽 sprintAngleDeg 안에서만, 옆·뒤는 느리게
  const dir = moveDirMul(cfg, mx, mz, intent.yaw);
  const sprint = intent.sprint && dir.canSprint;
  // 충돌 높이는 자세와 상관없이 그대로 — 낮은 물체 밑으로 기어들어가지 않는다(일어설 때 끼는 문제가 없음)
  let speed = pose !== POSE_STAND ? Math.min(poseDims(cfg, pose).speed, intent.healing ? cfg.healingSpeed : Infinity) : intent.healing ? cfg.healingSpeed : sprint ? cfg.sprintSpeed : cfg.walkSpeed;
  speed *= dir.mul;
  if (intent.picking) speed *= cfg.pickupMoveMul ?? 1;
  if (intent.speedMul !== undefined) speed *= intent.speedMul;
  // 퇴근 5분 전: 달리기를 시작하면 burstSec 동안 ×mul, 끝나고 cooldownSec 재충전 (방향 전환이 둔해짐)
  let turnRate = intent.slideRate ?? 0;
  const bu = intent.burst;
  if (bu) {
    b.burstLeft = Math.max(0, (b.burstLeft ?? 0) - dt);
    b.burstCd = Math.max(0, (b.burstCd ?? 0) - dt);
    // 서서 실제로 달릴 때만 시작 (가만히 Shift·회복 중엔 안 걸림), 배율도 달리기 속도에만
    const running = sprint && pose === POSE_STAND && !intent.healing && len > 0.1;
    if (running && b.burstLeft <= 0 && b.burstCd <= 0) {
      b.burstLeft = bu.sec;
      b.burstCd = bu.sec + bu.cooldownSec;
    }
    if (b.burstLeft > 0 && running) {
      speed *= bu.mul;
      if (bu.turnRate > 0) turnRate = turnRate > 0 ? Math.min(turnRate, bu.turnRate) : bu.turnRate;
    }
  }
  // 맨땅 오르막은 느려진다 (지형 — RC-082). 건물 바닥·계단 위에서는 그대로
  if (map.heights && len > 0.01 && b.alt <= terrainAt(map, b.x, b.z) + 0.05) {
    const l = Math.hypot(mx, mz);
    speed *= uphillMul(map.heights, b.x, b.z, mx / l, mz / l);
  }
  let vx = mx * speed;
  let vz = mz * speed;
  if (turnRate > 0) {
    // 미끄러짐·둔한 방향 전환: 실제 속도가 원하는 속도를 천천히 따라감
    const k = Math.min(1, turnRate * dt);
    vx = (b.mvx ?? 0) + (vx - (b.mvx ?? 0)) * k;
    vz = (b.mvz ?? 0) + (vz - (b.mvz ?? 0)) * k;
  }
  if (turnRate > 0 || b.mvx !== undefined) {
    b.mvx = vx;
    b.mvz = vz;
  }
  // 폭발에 날아감 (S3): 걷는 속도에 더한다
  const kvx = b.kvx ?? 0;
  const kvz = b.kvz ?? 0;
  const launched = kvx !== 0 || kvz !== 0;
  if (launched) {
    // 날아가는 동안(공중) 걷는 입력은 조금만 먹는다 — 걷기만 해도 날아가는 거리가 반으로 줄지 않게
    if ((b.vy ?? 0) !== 0) {
      const ac = cfg.launchAirControl ?? 0.3;
      vx *= ac;
      vz *= ac;
    }
    vx += kvx;
    vz += kvz;
  }
  const dist = Math.hypot(vx, vz) * dt;
  const n = Math.max(1, Math.ceil(dist / MAX_SUBSTEP_M));
  const sx = b.x;
  const sz = b.z;
  for (let i = 0; i < n; i++) {
    const p = resolveCollision(map, b.x + (vx * dt) / n, b.z + (vz * dt) / n, b.alt, dims);
    b.x = p.x;
    b.z = p.z;
  }
  if (launched) {
    // 벽에 막힘: 날아가는 쪽으로 '가려던 곳'보다 절반 넘게 덜 갔으면 멈춤 (걷는 속도와 상관없이 — 벽에 붙어 미끄러지지 않게)
    const ks = Math.hypot(kvx, kvz);
    const short = ((sx + vx * dt - b.x) * kvx + (sz + vz * dt - b.z) * kvz) / ks;
    if (short > ks * dt * 0.5) {
      b.kvx = 0;
      b.kvz = 0;
    }
  }
  let vy = b.vy ?? 0;
  if (vy === 0) {
    // 서 있음: 계단 높이 안이면 오르내리며 붙어 간다
    const floor = groundHeight(map, b.x, b.z, cfg.radius, b.alt, cfg.stepHeight);
    if (floor >= b.alt - cfg.stepHeight) {
      b.alt = floor;
      if (!intent.jump || pose !== POSE_STAND) {
        slowLaunch(b, cfg, dt);
        return false;
      }
      // 점프 높이 ×jumpMul (중력 구독 해지 5·날개 2) → 속도는 √배
      vy = cfg.jumpSpeed * Math.sqrt(intent.jumpMul ?? 1);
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
  if (vy === 0) slowLaunch(b, cfg, dt);
  return false;
}

/** 땅에 닿아 있으면 날아가는 속도가 빠르게 줄어든다 (S3) */
function slowLaunch(b: Body, cfg: MatchConfig['player'], dt: number): void {
  if ((b.kvx ?? 0) === 0 && (b.kvz ?? 0) === 0) return;
  const f = Math.exp(-(cfg.launchFriction ?? 8) * dt);
  b.kvx = (b.kvx ?? 0) * f;
  b.kvz = (b.kvz ?? 0) * f;
  if (Math.hypot(b.kvx, b.kvz) < 0.5) {
    b.kvx = 0;
    b.kvz = 0;
  }
}
