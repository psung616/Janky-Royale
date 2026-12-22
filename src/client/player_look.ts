/** 참가자 정보(서버 명단) → 화면에 그릴 옷·몸·얼굴 (RC-173 — 캐릭터와 옷을 나눔). world.ts 가 쓴다 */
import { characterOf } from '../core/characters.ts';
import { DATA, type SkinDef } from '../core/data.ts';
import type { RosterInfo } from '../core/protocol.ts';

export interface PlayerLook {
  /** 입은 옷 + 몸(남녀). 없으면 기본 스킨 */
  outfit?: SkinDef;
  /** 고른 얼굴 번호. 없으면 faces.ts 가 번호·스킨으로 정한다 */
  face?: number;
}

export function playerLook(r: Pick<RosterInfo, 'id' | 'bot' | 'skin' | 'character'>, newBody: boolean): PlayerLook {
  const basic = DATA.economy.skins[DATA.economy.defaultSkin]!;
  const outfit = r.skin ? DATA.economy.skins[r.skin] : undefined;
  const ch = characterOf(r.character);
  if (ch) return { outfit: { ...(outfit ?? basic), body: ch.body }, face: ch.face };
  // 봇이 기본 캐릭터면 티셔츠 색을 판마다 다르게 (100명이 모두 흰 티가 되지 않게, RC-029). 새 몸은 남녀도 섞는다 (번호 홀수 = 여, G3a)
  if (r.bot && (!outfit || outfit === basic)) return { outfit: { ...basic, topColor: null, ...(newBody && r.id % 2 ? { body: 'female' as const } : {}) } };
  return outfit ? { outfit } : {};
}
