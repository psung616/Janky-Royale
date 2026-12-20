/**
 * 조준 보조 (RC-114): 사람이 총을 들고 조준점을 적 근처로 가져가면
 *   ① 조준이 그 적 몸통 쪽으로 조금씩 끌려가고(끌림) ② 조준점이 몸 위에 있으면 시점 회전이 느려진다(감속).
 * 화면이 보내는 yaw·pitch 만 바꾼다 — 서버 판정·봇·프로토콜은 그대로(PRINCIPLES 5).
 * 순수 계산이라 core 에 둔다(DOM 없음, 테스트 가능). 수치는 data/match.json player.aimAssist,
 * 화면은 번들이 아니라 /api/status 로 받아 어드민 저장이 재배포 없이 적용된다(scope live).
 */

export interface AimAssistConfig {
  /** 전체 켜기 */
  enabled: boolean;
  /** 끌림 빠르기 (1/초) — 클수록 빨리 붙는다. 0 이면 끌림 없음 */
  pullRate: number;
  /** 조준점에서 이 각도(도) 안의 적만 끈다 */
  radiusDeg: number;
  /** 이 거리(m) 안의 적만 */
  maxRangeM: number;
  /** 조준점이 몸 위에 있을 때 회전 감속 (0 = 없음, 0.5 = 절반 속도) */
  slowdown: number;
  /** 감속을 거는 '몸 위' 판정 반지름 (m, 몸통 중심에서) */
  slowRadiusM: number;
  /** 견착·조준(우클릭) 중 세기 배율 */
  adsMul: number;
  /** 휴대폰(터치) 세기 배율 */
  mobileMul: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface AimCandidate extends Vec3 {
  id: number;
}

/** 감속을 걸어도 이보다 느려지지는 않는다 (조준점이 아예 안 움직이는 느낌 방지) */
const MIN_LOOK_MUL = 0.2;
const DEG = Math.PI / 180;

const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

/** 범위 (데이터 검사·어드민 입력·서버에서 받은 값 검사에 같이 씀) */
export const AIM_ASSIST_LIMITS = {
  pullRate: [0, 30],
  radiusDeg: [0, 20],
  maxRangeM: [0, 500],
  slowdown: [0, 0.8],
  slowRadiusM: [0, 2],
  adsMul: [0, 3],
  mobileMul: [0, 3],
} as const satisfies Record<Exclude<keyof AimAssistConfig, 'enabled'>, readonly [number, number]>;

/** 받은 값(서버 /api/status 등)을 검사해 설정으로. 틀린 곳이 있으면 null */
export function cleanAimAssist(raw: unknown): AimAssistConfig | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.enabled !== 'boolean') return null;
  const out: AimAssistConfig = { enabled: o.enabled, pullRate: 0, radiusDeg: 0, maxRangeM: 0, slowdown: 0, slowRadiusM: 0, adsMul: 0, mobileMul: 0 };
  for (const k of Object.keys(AIM_ASSIST_LIMITS) as (keyof typeof AIM_ASSIST_LIMITS)[]) {
    const [lo, hi] = AIM_ASSIST_LIMITS[k];
    const v = num(o[k], lo, hi);
    if (v === null) return null;
    out[k] = v;
  }
  return out;
}

/** 데이터 검사용 (data.ts validateData) */
export function validateAimAssist(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (cleanAimAssist(raw)) return [];
  const lim = Object.entries(AIM_ASSIST_LIMITS).map(([k, [lo, hi]]) => `${k} ${lo}~${hi}`).join(', ');
  return [`match.player.aimAssist: enabled(true/false), ${lim}`];
}

const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** yaw·pitch 방향 단위 벡터 (aimAt 과 같은 약속: yaw = atan2(dx, dz)) */
function dirOf(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return { x: Math.sin(yaw) * c, y: Math.sin(pitch), z: Math.cos(yaw) * c };
}

export interface AimPick {
  id: number;
  /** 조준 방향과 적 사이 각 (rad) */
  ang: number;
  dist: number;
  /** 적을 바로 겨누는 yaw·pitch */
  yaw: number;
  pitch: number;
}

/**
 * 끌 적 고르기: 범위 각·거리 안에서 조준 방향과 각이 가장 작은 적. 시야(`visible`)는 각이 작은 순서로 최대 3명만 검사(프레임 부담).
 * `from` = 조준 광선의 출발점(카메라), 후보 좌표 = 몸통 중심.
 */
export function pickAimTarget(cfg: AimAssistConfig, from: Vec3, yaw: number, pitch: number, cands: Iterable<AimCandidate>, visible: (c: AimCandidate) => boolean): AimPick | null {
  if (!cfg.enabled || cfg.radiusDeg <= 0) return null;
  const d = dirOf(yaw, pitch);
  const cosMax = Math.cos(cfg.radiusDeg * DEG);
  const list: { c: AimCandidate; ang: number; dist: number }[] = [];
  for (const c of cands) {
    const dx = c.x - from.x;
    const dy = c.y - from.y;
    const dz = c.z - from.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-3 || dist > cfg.maxRangeM) continue;
    const cos = (dx * d.x + dy * d.y + dz * d.z) / dist;
    if (cos < cosMax) continue;
    list.push({ c, ang: Math.acos(Math.min(1, cos)), dist });
  }
  list.sort((a, b) => a.ang - b.ang);
  for (let i = 0; i < list.length && i < 3; i++) {
    const e = list[i]!;
    if (!visible(e.c)) continue;
    const dx = e.c.x - from.x;
    const dz = e.c.z - from.z;
    return { id: e.c.id, ang: e.ang, dist: e.dist, yaw: Math.atan2(dx, dz), pitch: Math.atan2(e.c.y - from.y, Math.hypot(dx, dz)) };
  }
  return null;
}

export interface AimAssistResult {
  yaw: number;
  pitch: number;
  /** 시점 회전 감도에 곱할 값 (1 = 그대로) */
  lookMul: number;
}

/**
 * 한 프레임 보조: 고른 적 쪽으로 yaw·pitch 를 끌고, 몸 위면 감속.
 * strength = 개인 배율 × (견착·조준 adsMul) × (휴대폰 mobileMul). 끌림은 dt 에 대해 지수형이라 fps 와 무관.
 * 가까울수록(각이 작을수록) 세게 당긴다 — 범위 가장자리에선 거의 0 이라 갑자기 홱 돌지 않는다.
 */
export function aimAssistStep(cfg: AimAssistConfig, pick: AimPick | null, yaw: number, pitch: number, strength: number, dt: number): AimAssistResult {
  if (!pick || !cfg.enabled || strength <= 0 || dt <= 0) return { yaw, pitch, lookMul: 1 };
  const radius = cfg.radiusDeg * DEG;
  const falloff = radius > 0 ? Math.max(0, 1 - pick.ang / radius) : 0;
  const k = 1 - Math.exp(-cfg.pullRate * strength * falloff * dt);
  const ny = yaw + wrapAngle(pick.yaw - yaw) * k;
  const np = pitch + (pick.pitch - pitch) * k;
  const onBody = pick.ang <= Math.atan2(cfg.slowRadiusM, pick.dist);
  const lookMul = onBody ? Math.max(MIN_LOOK_MUL, 1 - cfg.slowdown * Math.min(1, strength)) : 1;
  return { yaw: ny, pitch: np, lookMul };
}
