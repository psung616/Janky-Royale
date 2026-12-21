// 죽을 때 날아가기 (래그돌, 2026-12-21 병맛 업그레이드 S1): 화면에서만 계산하는 연출 — 서버 판정·봇과 무관.
// 몸통 한 점이 포물선으로 날고(중력), 땅·지붕에 닿으면 튕기다 미끄러져 멈추고, 벽에 막히면 튕겨 나온다.
// 팔다리 허우적거림은 humanoid 'ragdoll' 자세, 몸 전체 구르기는 world 가 rx(앞뒤로 넘어가는 각)로 그린다.
// 기획: docs/design/quality_plan.md 기획 결정 모음 맨 위 갱신 줄(2026-12-21 — 타격·죽음 연출 허용)
import { groundHeight, isBlocked, type MapData } from '../core/map.ts';

/** 날아가는 세기 — 화면 연출 값(판정 아님) */
export const RAGDOLL = {
  gravity: 18,
  /** 몸 가운데(골반) 높이 — 서 있을 때 발에서 */
  centerY: 0.9,
  /** 총: 머리 피해(headDamage)에 따라 수평 속도 min~max (m/s) */
  gunSpeed: [3, 7] as const,
  meleeSpeed: 4.5,
  boomSpeed: 12,
  gunUp: 2.5,
  boomUp: 7,
  /** 죽은 자리(= 소지품이 떨어진 곳)에서 최대 이만큼만 (시체 옆에 아이템이 없는 혼란 줄이기) */
  maxGun: 4,
  maxBoom: 8,
  /** 땅에 닿을 때: 튀어 오르는 비율, 미끄러짐 마찰(초당), 이 속도 아래면 멈춤 */
  bounce: 0.3,
  friction: 6,
  restSpeed: 0.6,
  /** 한 번에 움직이는 최대 거리 (벽을 뚫지 않게 나눠 검사) */
  substep: 0.3,
  /** 구르는 빠르기 (rad/s, 날아가는 속도에 비례) */
  spinPerSpeed: 0.4,
};

export interface Ragdoll {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** 날아가는 방향 기준 넘어가는 각 (0 = 서 있음, −π/2 = 등으로 누움) · 각속도 */
  rx: number;
  wx: number;
  /** 몸이 보는 방향(처치한 쪽) */
  yaw: number;
  x0: number;
  z0: number;
  max: number;
  t: number;
  rest: boolean;
}

/** 시작: (x,y,z) 에서 방향 (dx,dz) 로 수평 speed, 위로 up (m/s) */
export function startRagdoll(x: number, y: number, z: number, dx: number, dz: number, speed: number, up: number, max: number, rx0 = 0): Ragdoll {
  const l = Math.hypot(dx, dz) || 1;
  const ux = dx / l;
  const uz = dz / l;
  return {
    x, y, z,
    vx: ux * speed,
    vy: up,
    vz: uz * speed,
    rx: rx0,
    // 맞은 쪽을 보고 뒤로 넘어간다 (등 쪽으로 돈다)
    wx: -RAGDOLL.spinPerSpeed * Math.hypot(speed, up),
    yaw: Math.atan2(-ux, -uz),
    x0: x,
    z0: z,
    max,
    t: 0,
    rest: false,
  };
}

/** 한 프레임 진행. 멈추면 rest = true (그 뒤로는 그대로) */
export function stepRagdoll(r: Ragdoll, dt: number, map: MapData | null): void {
  if (r.rest) return;
  r.t += dt;
  const sp = Math.hypot(r.vx, r.vz, r.vy);
  const n = Math.max(1, Math.ceil((sp * dt) / RAGDOLL.substep));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    r.vy -= RAGDOLL.gravity * h;
    let nx = r.x + r.vx * h;
    let nz = r.z + r.vz * h;
    // 죽은 자리에서 너무 멀리 가지 않게
    const ox = nx - r.x0;
    const oz = nz - r.z0;
    const od = Math.hypot(ox, oz);
    if (od > r.max) {
      nx = r.x0 + (ox / od) * r.max;
      nz = r.z0 + (oz / od) * r.max;
      r.vx *= 0.2;
      r.vz *= 0.2;
    }
    // 벽: 막히면 그 축 속도를 뒤집어 줄임 (몸 가운데 아래위 0.3~0.7m, 굵기 0.25m)
    // 발 높이는 딛고 있는 바닥 위로 (누운 몸이 지붕·층 바닥판을 벽으로 잡지 않게)
    const wf = Math.max(r.y - 0.3, floorAt(r, map) - liftOf(r) + 0.06);
    if (map && isBlocked(map, nx, nz, 0.25, wf, 1)) {
      if (!isBlocked(map, nx, r.z, 0.25, wf, 1)) {
        r.vz = -r.vz * 0.3;
        nz = r.z;
      } else if (!isBlocked(map, r.x, nz, 0.25, wf, 1)) {
        r.vx = -r.vx * 0.3;
        nx = r.x;
      } else {
        r.vx = -r.vx * 0.3;
        r.vz = -r.vz * 0.3;
        nx = r.x;
        nz = r.z;
      }
    }
    r.x = nx;
    r.z = nz;
    r.y += r.vy * h;
    // 바닥: 몸 가운데가 내려갈 수 있는 높이 = 발밑 면 + (서 있으면 centerY, 누우면 0.15)
    const floor = floorAt(r, map);
    if (r.y <= floor) {
      r.y = floor;
      r.vy = r.vy < -2 ? -r.vy * RAGDOLL.bounce : 0;
      const f = Math.exp(-RAGDOLL.friction * h);
      r.vx *= f;
      r.vz *= f;
      r.wx *= f;
    }
  }
  // 구르기: 공중에선 돌고, 땅에선 가까운 눕는 각(등 −π/2 · 배 +π/2)으로 가라앉는다
  r.rx += r.wx * dt;
  const grounded = r.y <= floorAt(r, map) + 0.02;
  if (grounded) {
    const a = Math.atan2(Math.sin(r.rx), Math.cos(r.rx));
    const target = a <= 0 ? -Math.PI / 2 : Math.PI / 2;
    r.rx = a + (target - a) * Math.min(1, dt * 8);
    if (Math.hypot(r.vx, r.vz) < RAGDOLL.restSpeed && Math.abs(r.vy) < 0.5 && r.t > 0.4) {
      r.rest = true;
      r.rx = target;
      r.y = floorAt(r, map);
    }
  }
  // 아주 오래 날면(바다 위 등) 끝냄
  if (r.t > 4) r.rest = true;
}

function liftOf(r: Ragdoll): number {
  return 0.15 + (RAGDOLL.centerY - 0.15) * Math.abs(Math.cos(r.rx));
}

function floorAt(r: Ragdoll, map: MapData | null): number {
  const lift = liftOf(r);
  return (map ? groundHeight(map, r.x, r.z, 0.25, r.y - lift + 0.05, 0) : 0) + lift;
}
