/**
 * 게임 재화: 경기 결과로 받는 코인 계산 (순수 함수 — 서버가 지급하고 테스트한다).
 */
import type { EconomyConfig } from './data.ts';

export interface MatchReward {
  total: number;
  participation: number;
  kills: number;
  placement: number;
}

/**
 * 한 판의 보상: 참가 + 처치(최대 maxKills) + 순위 보너스.
 * survivedSec(경기 시작부터 탈락까지)가 minSurviveSec 보다 짧으면 0 — 단, 우승(1위)은 언제나 받는다
 */
export function matchReward(eco: EconomyConfig, placement: number, kills: number, survivedSec = Infinity): MatchReward {
  const r = eco.rewards;
  if (survivedSec < r.minSurviveSec && placement !== 1) return { total: 0, participation: 0, kills: 0, placement: 0 };
  const killCoins = Math.min(Math.max(0, Math.floor(kills)), r.maxKills) * r.perKill;
  const bonus = r.placementBonus.find((b) => placement >= 1 && placement <= b.top)?.coins ?? 0;
  return { total: r.participation + killCoins + bonus, participation: r.participation, kills: killCoins, placement: bonus };
}
