/**
 * 자세: 서기 · 앉기(C) · 엎드리기(Z) (RC-054, gear_design.md §12).
 * 서버 판정(사격 눈높이·맞는 몸 높이·머리 높이·탄 퍼짐)과 화면 예측(이동 속도)이 같은 값을 쓴다.
 * 수치는 data/match.json player.postures, 켜고 끄기는 match.features.postures.
 */
import type { MatchConfig } from './data.ts';

export type Pose = 0 | 1 | 2;
export const POSE_STAND: Pose = 0;
export const POSE_CROUCH: Pose = 1;
export const POSE_PRONE: Pose = 2;
export const POSE_NAMES = ['서기', '앉기', '엎드리기'] as const;

export interface PostureDef {
  /** 이동 속도 (m/s) — 달리기 없음 */
  speed: number;
  eyeHeight: number;
  /** 맞는 몸 높이 (총알 판정 원기둥) */
  height: number;
  /** 이 높이 위를 맞으면 머리 (A2 피격 부위 전까지 임시) */
  headHeight: number;
  spreadMul: number;
  footstepMul: number;
  /** 이 자세로 바꾸는 데 걸리는 시간 (그동안 사격 불가) */
  enterSec: number;
}

export interface PostureConfig {
  crouch: PostureDef;
  prone: PostureDef;
  /** 일어서는 데 걸리는 시간 (엎드림 → 서기, 앉기 → 서기는 앉기 enterSec) */
  proneStandSec: number;
}

export interface PoseDims {
  speed: number;
  eye: number;
  height: number;
  head: number;
  spreadMul: number;
  footstepMul: number;
}

type PlayerCfg = MatchConfig['player'];

export const posturesOn = (m: Pick<MatchConfig, 'features'> & { player: PlayerCfg }): boolean => m.features?.postures !== false && !!m.player.postures;

/** 자세별 수치. 서기는 기존 player 값 그대로 */
export function poseDims(cfg: PlayerCfg, pose: number): PoseDims {
  const pc = cfg.postures;
  const d = pose === POSE_CROUCH ? pc?.crouch : pose === POSE_PRONE ? pc?.prone : undefined;
  if (!d) return { speed: cfg.walkSpeed, eye: cfg.eyeHeight, height: cfg.height, head: cfg.headHeight, spreadMul: 1, footstepMul: 1 };
  return { speed: d.speed, eye: d.eyeHeight, height: d.height, head: d.headHeight, spreadMul: d.spreadMul, footstepMul: d.footstepMul };
}

/** from → to 로 바꾸는 시간 (초) */
export function poseChangeSec(cfg: PlayerCfg, from: number, to: number): number {
  const pc = cfg.postures;
  if (!pc || from === to) return 0;
  if (to === POSE_PRONE) return pc.prone.enterSec;
  if (to === POSE_CROUCH) return pc.crouch.enterSec;
  return from === POSE_PRONE ? pc.proneStandSec : pc.crouch.enterSec;
}

/**
 * 이번 틱의 자세. want = 플레이어가 원하는 자세(입력), 땅에 서 있을 때만 앉거나 엎드릴 수 있다.
 * 달리기·점프를 누르면 일어선다 (점프 키는 그 틱엔 점프 대신 일어서기만).
 */
export function resolvePose(cur: number, want: number, s: { enabled: boolean; onGround: boolean; sprint: boolean; jump: boolean }): Pose {
  if (!s.enabled || !s.onGround) return POSE_STAND;
  if (s.sprint || (s.jump && cur !== POSE_STAND)) return POSE_STAND;
  return want === POSE_CROUCH || want === POSE_PRONE ? want : POSE_STAND;
}

export function validatePostures(pc: unknown): string[] {
  if (pc === undefined) return [];
  const o = pc as Partial<PostureConfig>;
  const errs: string[] = [];
  for (const k of ['crouch', 'prone'] as const) {
    const d = o?.[k];
    if (!d) {
      errs.push(`player.postures.${k} 없음`);
      continue;
    }
    for (const f of ['speed', 'eyeHeight', 'height', 'headHeight', 'spreadMul', 'footstepMul', 'enterSec'] as const) {
      if (typeof d[f] !== 'number' || !(d[f] >= 0)) errs.push(`player.postures.${k}.${f}: 0 이상의 숫자`);
    }
    if (d.eyeHeight > d.height || d.headHeight > d.height) errs.push(`player.postures.${k}: 눈·머리 높이가 몸 높이보다 높음`);
  }
  if (typeof o?.proneStandSec !== 'number' || o.proneStandSec < 0) errs.push('player.postures.proneStandSec: 0 이상의 숫자');
  return errs;
}
