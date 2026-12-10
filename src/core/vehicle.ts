/**
 * 병맛 차량 (RC-085, V1 — docs/design/terrain_vehicle_plan.md §5). 움직임은 서버와 운전자 화면 예측이 같이 쓰는 순수 함수.
 * 조작 = 걷기와 같은 입력: 운전자의 이동 방향(카메라 기준)을 '가고 싶은 방향'으로 보고 차가 회전 한도 안에서 그쪽으로 돌며 가속,
 * 반대쪽이면 감속 → 후진. 맨땅 경사는 중력 성분으로 오르막은 힘이 딸리고 내리막은 밀려 내려간다.
 * 미끄러짐 없음(바퀴 방향으로만 감) — 속도는 방향 × 앞뒤 속도 하나.
 */
import { groundHeight, resolveCollision, terrainAt, type MapData } from './map.ts';

/** 차종 하나의 수치 (data/match.json match.vehicles.kinds) */
export interface VehicleKindConfig {
  name: string;
  /** 자리 수 (0 = 운전) */
  seats: number;
  hp: number;
  /** 판정 원 반지름(장애물·치임) */
  radius: number;
  /** 몸체 상자 반 길이(앞뒤)·반 폭·높이 — 총알을 막는 부분 */
  halfLength: number;
  halfWidth: number;
  bodyH: number;
  /** 앞으로 최고 속도·뒤로 최고 속도(m/s), 가속·제동(m/s²), 굴러가는 저항(m/s²), 회전(rad/s) */
  maxSpeed: number;
  reverseSpeed: number;
  accel: number;
  brake: number;
  rollDrag: number;
  turnRate: number;
  /** 경사 1(45°) 당 앞뒤 가속(m/s²) — 오르막 감속·내리막 밀림 */
  slopeGravity: number;
  /** 치임: 이 속도(m/s) 넘으면 피해 = (속도 − 문턱) × ramDamagePerMs, 밀려나는 거리 최대 ramKnockM */
  ramMinSpeed: number;
  ramDamagePerMs: number;
  ramKnockM: number;
  /** 벽에 이 속도 넘게 박으면 차 체력 −(속도 − 문턱) × crashDamagePerMs */
  crashMinSpeed: number;
  crashDamagePerMs: number;
  /** 폭발 반경·가운데 피해 */
  explodeRadius: number;
  explodeDamage: number;
  /** 자리 위치: 차 중심 기준 앞(+)뒤 거리·높이·자세(0 서기·1 앉기) */
  seatsAt: { forward: number; up: number; pose: number }[];
  /** 배치 비율 */
  weight: number;
}

export interface VehiclesConfig {
  /** 섬에 놓는 차 수 */
  count: number;
  /** 타기: 이 거리(m) 안의 차 */
  enterRange: number;
  /** 동승자가 쏠 수 있는 총 */
  passengerGuns: string[];
  /** 총알이 차에 주는 피해 = 무기 머리 피해 × bulletMul */
  bulletMul: number;
  /** 같은 사람을 다시 칠 수 있을 때까지(초) */
  ramCooldownSec: number;
  /** 배치: 마을 반지름의 몇 배 거리 (가장자리·길가) */
  spawnRing: [number, number];
  kinds: Record<string, VehicleKindConfig>;
}

/** 차의 움직이는 상태 (서버 Vehicle 과 화면 예측이 같이 씀) */
export interface VehicleBody {
  x: number;
  z: number;
  /** 바퀴가 닿은 땅 높이 */
  y: number;
  yaw: number;
  /** 앞(+)뒤(−) 속도 m/s */
  speed: number;
}

/** 이번 틱 결과: 벽에 박힌 속도(0 = 안 박힘) */
export interface VehicleStepResult {
  crash: number;
}

/** 한 번에 이만큼보다 멀리 가면 나눠서 충돌 검사 */
const SUBSTEP_M = 0.4;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * 차를 dt 만큼 움직인다. (mx, mz) = 운전자가 가고 싶은 방향(길이 0~1, 0 이면 손 뗌). 운전자가 없으면 손 뗀 것과 같다.
 */
export function stepVehicle(v: VehicleBody, mx: number, mz: number, map: MapData, k: VehicleKindConfig, dt: number): VehicleStepResult {
  const len = Math.min(1, Math.hypot(mx, mz));
  let fx = Math.sin(v.yaw);
  let fz = Math.cos(v.yaw);
  if (len > 0.1) {
    const want = Math.atan2(mx, mz);
    const diff = wrap(want - v.yaw);
    // 앞쪽(±100°)이면 앞으로, 뒤쪽이면 후진하며 엉덩이를 그쪽으로
    const forward = Math.abs(diff) < (100 * Math.PI) / 180;
    // 서 있을 때도 조금은 돈다(손으로 미는 카트) — 속도가 붙을수록 회전 한도까지
    const turn = k.turnRate * Math.min(1, 0.35 + Math.abs(v.speed) / 3) * dt;
    const target = forward ? diff : wrap(diff + Math.PI);
    v.yaw = wrap(v.yaw + Math.max(-turn, Math.min(turn, target)));
    if (forward) v.speed = v.speed < 0 ? Math.min(0, v.speed + k.brake * dt) : Math.min(k.maxSpeed, v.speed + k.accel * len * dt);
    else v.speed = v.speed > 0 ? Math.max(0, v.speed - k.brake * dt) : Math.max(-k.reverseSpeed, v.speed - k.accel * len * dt);
  } else {
    // 손 뗌: 굴러가며 천천히 멈춤
    v.speed = Math.sign(v.speed) * Math.max(0, Math.abs(v.speed) - k.rollDrag * dt);
  }
  fx = Math.sin(v.yaw);
  fz = Math.cos(v.yaw);
  // 맨땅 경사: 앞쪽이 높으면 느려지고 낮으면 빨라진다 (최고 속도를 조금 넘을 수 있음)
  if (map.heights && v.y <= terrainAt(map, v.x, v.z) + 0.1) {
    const grade = terrainAt(map, v.x + fx, v.z + fz) - terrainAt(map, v.x, v.z);
    v.speed -= k.slopeGravity * grade * dt;
  }
  const cap = k.maxSpeed * 1.5;
  v.speed = Math.max(-cap, Math.min(cap, v.speed));
  // 이동 + 충돌 (원 하나). 막혀서 덜 간 만큼 속도를 잃는다
  const dist = Math.abs(v.speed) * dt;
  const n = Math.max(1, Math.ceil(dist / SUBSTEP_M));
  const dims = { r: k.radius, height: k.bodyH, step: 0.45 };
  let crash = 0;
  for (let i = 0; i < n; i++) {
    const sx = (fx * v.speed * dt) / n;
    const sz = (fz * v.speed * dt) / n;
    const p = resolveCollision(map, v.x + sx, v.z + sz, v.y, dims);
    const want = Math.hypot(sx, sz);
    const got = (p.x - v.x) * Math.sign(v.speed) * fx + (p.z - v.z) * Math.sign(v.speed) * fz;
    v.x = p.x;
    v.z = p.z;
    if (want > 1e-6 && got < want * 0.5) {
      crash = Math.max(crash, Math.abs(v.speed));
      v.speed *= 0.2;
      break;
    }
  }
  // 바퀴는 땅·낮은 턱(계단 높이)을 따라간다 — 공중에 뜨지 않는다(떨어지면 바로 아래 땅)
  v.y = groundHeight(map, v.x, v.z, 0.3, v.y + 0.45, 0.45);
  return { crash };
}

/** 자리 위치 (세계 좌표 x, z, 발 높이) */
export function seatPos(v: VehicleBody, k: VehicleKindConfig, seat: number): { x: number; z: number; alt: number; pose: number } {
  const s = k.seatsAt[seat] ?? k.seatsAt[0]!;
  return { x: v.x + Math.sin(v.yaw) * s.forward, z: v.z + Math.cos(v.yaw) * s.forward, alt: v.y + s.up, pose: s.pose };
}

/** 광선과 차 몸체(방향 있는 상자, 바닥 y ~ y+bodyH)의 첫 교차 거리 (없으면 Infinity) */
export function rayVehicle(v: VehicleBody, k: VehicleKindConfig, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
  // 차 기준 좌표로 돌린다: a = 앞뒤(방향 yaw), c = 옆
  const s = Math.sin(v.yaw);
  const c = Math.cos(v.yaw);
  const rx = ox - v.x;
  const rz = oz - v.z;
  const o = [rx * s + rz * c, oy - v.y, rx * c - rz * s] as const;
  const d = [dx * s + dz * c, dy, dx * c - dz * s] as const;
  const lo = [-k.halfLength, 0, -k.halfWidth];
  const hi = [k.halfLength, k.bodyH, k.halfWidth];
  let t0 = 0;
  let t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]!) < 1e-12) {
      if (o[i]! < lo[i]! || o[i]! > hi[i]!) return Infinity;
      continue;
    }
    let a = (lo[i]! - o[i]!) / d[i]!;
    let b = (hi[i]! - o[i]!) / d[i]!;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return Infinity;
  }
  return t0;
}
