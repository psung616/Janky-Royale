/**
 * 게임 재화: 경기 결과로 받는 코인, 상점 랜덤 상자의 확률·뽑기 (순수 함수 — 서버가 지급·추첨하고 화면은 확률을 보여 준다).
 */
import { RARITIES, type EconomyConfig, type SkinRarity } from './data.ts';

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

/** 상자에서 나올 확률: 등급마다(합 1)와 그 등급의 스킨들. 스킨이 없는 등급의 몫은 나머지가 나눠 갖는다. 기본 스킨은 안 나온다 */
export function boxOdds(eco: EconomyConfig): { rarity: SkinRarity; chance: number; skins: string[] }[] {
  const rows = RARITIES.map((rarity) => ({ rarity, chance: eco.box.odds[rarity], skins: Object.keys(eco.skins).filter((id) => id !== eco.defaultSkin && eco.skins[id]!.rarity === rarity) })).filter((r) => r.skins.length > 0 && r.chance > 0);
  const total = rows.reduce((s, r) => s + r.chance, 0);
  return rows.map((r) => ({ ...r, chance: r.chance / total }));
}

/** 상자 하나를 연다: roll·pick 은 0 이상 1 미만 난수(서버가 준다) — 등급을 고르고, 그 등급 안에서는 똑같은 확률 */
export function drawBox(eco: EconomyConfig, roll: number, pick: number): string {
  const rows = boxOdds(eco);
  let r = roll;
  let row = rows[rows.length - 1]!;
  for (const x of rows) {
    if (r < x.chance) { row = x; break; }
    r -= x.chance;
  }
  return row.skins[Math.min(row.skins.length - 1, Math.floor(pick * row.skins.length))]!;
}

/** 이미 가진 것이 나왔을 때 돌려주는 코인 */
export const boxRefund = (eco: EconomyConfig): number => Math.round(eco.box.price * eco.box.refundShare);
