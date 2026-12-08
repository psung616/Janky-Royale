/**
 * 3인칭 숄더뷰 카메라 계산 (RC-026) — three·DOM 없이 숫자만 다루는 순수 함수라 테스트할 수 있다.
 * 좌표: 앞 = (sin yaw·cos pitch, sin pitch, cos yaw·cos pitch), 오른쪽 = (−cos yaw, 0, sin yaw) (input.move 와 같음).
 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** (원점, 방향, 최대 거리) → 처음 맞는 거리. 안 맞으면 최대 거리 이상 (core raycast 와 같은 모양) */
export type RayFn = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number) => number;

export function forward(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return { x: Math.sin(yaw) * cp, y: Math.sin(pitch), z: Math.cos(yaw) * cp };
}

export function right(yaw: number): Vec3 {
  return { x: -Math.cos(yaw), y: 0, z: Math.sin(yaw) };
}

export interface ShoulderInput {
  /** 회전 중심 (캐릭터 머리 높이) */
  pivot: Vec3;
  yaw: number;
  pitch: number;
  /** 원하는 뒤 거리 */
  distance: number;
  /** 원하는 어깨 오프셋 (+ 오른쪽, − 왼쪽) */
  shoulder: number;
  ray: RayFn;
  margin: number;
  probe: number;
  minDistance: number;
  groundClearance: number;
}

export interface ShoulderResult {
  /** 벽에 막혀 줄어든 어깨 오프셋 (부호 포함) */
  side: number;
  /** 벽에 막혀 줄어든 뒤 거리 (이번 프레임 목표) */
  distance: number;
}

/**
 * 벽을 고려한 어깨 오프셋·뒤 거리를 구한다.
 * 어깨: 중심에서 옆으로 광선. 거리: 어깨 점에서 뒤로 광선 5개(가운데 + 반지름 probe 의 위·아래·좌·우) 중 가장 짧은 것 − margin.
 */
export function solveShoulder(i: ShoulderInput): ShoulderResult {
  const r = right(i.yaw);
  const f = forward(i.yaw, i.pitch);
  const sign = i.shoulder < 0 ? -1 : 1;
  const want = Math.abs(i.shoulder);
  const sideHit = want > 0 ? i.ray(i.pivot.x, i.pivot.y, i.pivot.z, r.x * sign, 0, r.z * sign, want + i.margin) : 0;
  const side = sign * Math.max(0, Math.min(want, sideHit - i.margin));
  const sx = i.pivot.x + r.x * side;
  const sy = i.pivot.y;
  const sz = i.pivot.z + r.z * side;
  // 카메라 위쪽 축 = 오른쪽 × 앞 (앞·오른쪽에 수직)
  const up = { x: r.y * f.z - r.z * f.y, y: r.z * f.x - r.x * f.z, z: r.x * f.y - r.y * f.x };
  const ul = Math.hypot(up.x, up.y, up.z) || 1;
  const u = { x: up.x / ul, y: up.y / ul, z: up.z / ul };
  const offsets: [number, number][] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
  let best = i.distance;
  for (const [a, b] of offsets) {
    const ox = sx + (r.x * a + u.x * b) * i.probe;
    const oy = sy + (r.y * a + u.y * b) * i.probe;
    const oz = sz + (r.z * a + u.z * b) * i.probe;
    const t = i.ray(ox, oy, oz, -f.x, -f.y, -f.z, i.distance + i.margin) - i.margin;
    if (t < best) best = t;
  }
  let distance = Math.max(i.minDistance, Math.min(i.distance, best));
  // 땅 아래로 내려가지 않게 (위를 볼수록 카메라가 내려간다)
  const camY = sy - f.y * distance;
  if (camY < i.groundClearance && f.y > 0) distance = Math.max(i.minDistance, Math.min(distance, (sy - i.groundClearance) / f.y));
  return { side, distance };
}

/** 카메라 위치: 중심 + 오른쪽 × side − 앞 × distance (땅 위로 고정) */
export function cameraPosition(pivot: Vec3, yaw: number, pitch: number, side: number, distance: number, groundClearance: number): Vec3 {
  const r = right(yaw);
  const f = forward(yaw, pitch);
  return {
    x: pivot.x + r.x * side - f.x * distance,
    y: Math.max(groundClearance, pivot.y - f.y * distance),
    z: pivot.z + r.z * side - f.z * distance,
  };
}

/** 프레임 수와 상관없이 같은 속도로 목표에 다가가는 보간 계수 */
export const blend = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/** 가로 시야각 범위를 지키는 세로 fov (도). 세로 화면(RC-047)은 가로 하한까지 세로 fov 를 넓히되 maxVertical 을 넘지 않는다 */
export function clampVerticalFov(vfov: number, aspect: number, maxHorizontal: number, minHorizontal = 0, maxVertical = 180): number {
  const rad = Math.PI / 180;
  const toV = (h: number) => (2 * Math.atan(Math.tan((h * rad) / 2) / Math.max(aspect, 0.01))) / rad;
  const widened = minHorizontal > 0 ? Math.max(vfov, Math.min(toV(minHorizontal), maxVertical)) : vfov;
  return Math.min(widened, toV(maxHorizontal));
}

/** 눈 위치에서 목표 지점을 향하는 yaw·pitch (서버는 눈 위치에서 이 각으로 광선을 쏜다) */
export function aimAt(eye: Vec3, target: Vec3): { yaw: number; pitch: number } {
  const dx = target.x - eye.x;
  const dy = target.y - eye.y;
  const dz = target.z - eye.z;
  return { yaw: Math.atan2(dx, dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}
