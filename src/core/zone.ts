/**
 * 자기장(안전 구역): 대기 → 축소를 단계별로 반복하며 원이 줄어든다. 밖에 있으면 초당 피해.
 */
import type { MatchConfig } from './data.ts';
import type { Rng } from './rng.ts';

export interface ZoneState {
  /** 현재 단계 (phases 인덱스). phases.length 이면 끝 */
  phase: number;
  stage: 'wait' | 'shrink' | 'done';
  /** 현재 stage 의 남은 시간(초) */
  timer: number;
  x: number;
  z: number;
  r: number;
  fromX: number;
  fromZ: number;
  fromR: number;
  toX: number;
  toZ: number;
  toR: number;
  dps: number;
}

function chooseTarget(z: ZoneState, cfg: MatchConfig['zone'], rng: Rng, half: number): void {
  const p = cfg.phases[z.phase];
  if (!p) return;
  const maxOff = Math.max(0, z.r - p.radius);
  const ang = rng.range(0, Math.PI * 2);
  const dist = Math.sqrt(rng.next()) * maxOff;
  const lim = half * 0.8;
  z.fromX = z.x;
  z.fromZ = z.z;
  z.fromR = z.r;
  z.toX = Math.max(-lim, Math.min(lim, z.x + Math.cos(ang) * dist));
  z.toZ = Math.max(-lim, Math.min(lim, z.z + Math.sin(ang) * dist));
  z.toR = p.radius;
  z.dps = p.dps;
}

export function createZone(cfg: MatchConfig['zone'], rng: Rng, half: number): ZoneState {
  const first = cfg.phases[0];
  const z: ZoneState = {
    phase: 0,
    stage: first ? 'wait' : 'done',
    timer: first?.waitSec ?? 0,
    x: 0,
    z: 0,
    r: cfg.startRadius,
    fromX: 0,
    fromZ: 0,
    fromR: cfg.startRadius,
    toX: 0,
    toZ: 0,
    toR: cfg.startRadius,
    dps: first?.dps ?? 0,
  };
  chooseTarget(z, cfg, rng, half);
  return z;
}

export function stepZone(z: ZoneState, cfg: MatchConfig['zone'], rng: Rng, half: number, dt: number): void {
  if (z.stage === 'done') return;
  z.timer -= dt;
  const p = cfg.phases[z.phase];
  if (!p) {
    z.stage = 'done';
    return;
  }
  if (z.stage === 'shrink') {
    const k = Math.min(1, Math.max(0, 1 - z.timer / p.shrinkSec));
    z.x = z.fromX + (z.toX - z.fromX) * k;
    z.z = z.fromZ + (z.toZ - z.fromZ) * k;
    z.r = z.fromR + (z.toR - z.fromR) * k;
  }
  if (z.timer > 0) return;
  if (z.stage === 'wait') {
    z.stage = 'shrink';
    z.timer += p.shrinkSec;
    return;
  }
  // 축소 완료 → 다음 단계
  z.x = z.toX;
  z.z = z.toZ;
  z.r = z.toR;
  z.phase++;
  const next = cfg.phases[z.phase];
  if (!next) {
    z.stage = 'done';
    z.timer = 0;
    return;
  }
  z.stage = 'wait';
  z.timer += next.waitSec;
  chooseTarget(z, cfg, rng, half);
}

export function isOutsideZone(z: ZoneState, x: number, zz: number): boolean {
  return (x - z.x) ** 2 + (zz - z.z) ** 2 > z.r * z.r;
}
