/**
 * 맨손 싸움 동작 (RC-168): 왼발을 앞에 딛고 두 주먹을 올린 자세에서 **왼손 잽 → 왼손 잽 → 오른손 훅**.
 * 순서·박자는 여기 하나를 3인칭(humanoid.ts)과 1인칭(first_person.ts)이 같이 쓴다. 화면만 — 피해·간격은 서버(items.json fists) 그대로.
 * 직접 만든 동작이다 (다른 게임의 동작을 옮기지 않음 — D-007).
 */
import * as THREE from 'three';

export type PunchKind = 'jab' | 'hook';
export const COMBO: readonly PunchKind[] = ['jab', 'jab', 'hook'];
/** 이만큼(초) 쉬면 처음(잽)부터 */
const COMBO_RESET_SEC = 0.9;
/** 이보다 빨리 다시 누르면 앞 주먹이 끝까지 나간 뒤에 이어 친다 (서버도 0.15초 간격으로 줄 세움 — items.json fists.tapInterval) */
const MIN_GAP_SEC = 0.145;
/** 한 번의 길이(초) */
export const PUNCH_SEC: Record<PunchKind, number> = { jab: 0.2, hook: 0.42 };

type Key = 'guard' | 'jab' | 'wind' | 'mid' | 'hook' | 'follow';
/** [시각(초), 열쇠 자세] — 다시 누를 수 있는 가장 짧은 간격(0.15초) 안에 주먹이 닿는다 */
const TRACK: Record<PunchKind, readonly (readonly [number, Key])[]> = {
  jab: [[0, 'guard'], [0.06, 'jab'], [0.09, 'jab'], [0.2, 'guard']],
  hook: [[0, 'guard'], [0.06, 'wind'], [0.1, 'mid'], [0.145, 'hook'], [0.21, 'follow'], [0.42, 'guard']],
};

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** 3인칭 자세: 손 자리(몸 앞 기준, 몸통 높이 좌표) · turn 상체 돌림 · hips 골반 돌림 · lean 숙임(크면 머리가 맞는 범위 밖으로 나감) · bend 다리를 더 굽힘 · flare 오른 팔꿈치를 옆으로 듦 */
export interface FightPose { l: THREE.Vector3; r: THREE.Vector3; turn: number; hips: number; lean: number; bend: number; flare: number }
const POSES: Record<Key, FightPose> = {
  guard: { l: V(0.13, 0.36, 0.4), r: V(-0.16, 0.33, 0.27), turn: -0.4, hips: -0.15, lean: 0.03, bend: 0, flare: 0 },
  jab: { l: V(0, 0.39, 0.82), r: V(-0.17, 0.33, 0.26), turn: -0.72, hips: -0.25, lean: 0.07, bend: 0.03, flare: 0 },
  wind: { l: V(0.15, 0.37, 0.36), r: V(-0.38, 0.22, 0.04), turn: -0.85, hips: -0.35, lean: 0.03, bend: 0.14, flare: 0.3 },
  mid: { l: V(0.17, 0.36, 0.34), r: V(-0.44, 0.34, 0.36), turn: 0.15, hips: 0.1, lean: 0.06, bend: 0.1, flare: 1 },
  hook: { l: V(0.2, 0.35, 0.32), r: V(0.08, 0.35, 0.6), turn: 0.8, hips: 0.4, lean: 0.08, bend: 0.06, flare: 1 },
  follow: { l: V(0.2, 0.35, 0.32), r: V(0.3, 0.31, 0.46), turn: 1, hips: 0.5, lean: 0.07, bend: 0.04, flare: 0.8 },
};
/** 1인칭 자세: 두 손 자리(카메라 앞 rig 좌표) · turn 화면 팔 전체가 도는 각 */
export interface FightView { l: THREE.Vector3; r: THREE.Vector3; turn: number }
const VIEWS: Record<Key, FightView> = {
  guard: { l: V(0.11, -0.12, 0.42), r: V(-0.14, -0.14, 0.33), turn: 0 },
  jab: { l: V(0.02, -0.07, 0.6), r: V(-0.15, -0.14, 0.31), turn: -0.08 },
  wind: { l: V(0.12, -0.11, 0.38), r: V(-0.3, -0.2, 0.26), turn: -0.1 },
  mid: { l: V(0.13, -0.11, 0.36), r: V(-0.32, -0.1, 0.46), turn: 0 },
  hook: { l: V(0.15, -0.12, 0.34), r: V(0.03, -0.08, 0.56), turn: 0.14 },
  follow: { l: V(0.15, -0.13, 0.34), r: V(0.19, -0.13, 0.46), turn: 0.18 },
};

/** 지금 어느 두 자세 사이인가 */
function between(kind: PunchKind, t: number): [Key, Key, number] {
  const keys = TRACK[kind];
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1]![0]) i++;
  const [t0, a] = keys[i]!;
  const [t1, b] = keys[i + 1]!;
  const k = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
  return [a, b, k * k * (3 - 2 * k)];
}

/** 연타 순서와 진행: 3인칭·1인칭이 하나씩 갖는다 */
export class PunchCombo {
  kind: PunchKind = 'jab';
  /** 때리기 시작한 뒤 지난 시간(초) */
  t = Infinity;
  private next = 0;
  private queued = false;

  /** 한 번 때림 (진행 중이어도 다음 동작으로 — 연타 RC-055). 너무 빠르면 하나만 기다림 */
  start(): void {
    if (this.t < MIN_GAP_SEC) this.queued = true;
    else this.go();
  }
  private go(): void {
    this.queued = false;
    if (this.t > COMBO_RESET_SEC) this.next = 0;
    this.kind = COMBO[this.next]!;
    this.next = (this.next + 1) % COMBO.length;
    this.t = 0;
  }
  step(dt: number): void {
    this.t += dt;
    if (this.queued && this.t >= MIN_GAP_SEC) this.go();
  }
  get active(): boolean {
    return this.t < PUNCH_SEC[this.kind];
  }
  /** out 에 지금 3인칭 자세 */
  pose(out: FightPose): FightPose {
    const [ka, kb, k] = between(this.kind, this.t);
    const a = POSES[ka];
    const b = POSES[kb];
    out.l.lerpVectors(a.l, b.l, k);
    out.r.lerpVectors(a.r, b.r, k);
    for (const f of ['turn', 'hips', 'lean', 'bend', 'flare'] as const) out[f] = a[f] + (b[f] - a[f]) * k;
    return out;
  }
  /** out 에 지금 1인칭 자세 */
  view(out: FightView): FightView {
    const [ka, kb, k] = between(this.kind, this.t);
    out.l.lerpVectors(VIEWS[ka].l, VIEWS[kb].l, k);
    out.r.lerpVectors(VIEWS[ka].r, VIEWS[kb].r, k);
    out.turn = VIEWS[ka].turn + (VIEWS[kb].turn - VIEWS[ka].turn) * k;
    return out;
  }
}
export const newFightPose = (): FightPose => ({ l: V(0, 0, 0), r: V(0, 0, 0), turn: 0, hips: 0, lean: 0, bend: 0, flare: 0 });
export const newFightView = (): FightView => ({ l: V(0, 0, 0), r: V(0, 0, 0), turn: 0 });
