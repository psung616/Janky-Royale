// 아이템 종류 색 (RC-123, 플레이 리뷰 "아이템이 추상적 — 종류별 색 구분"): 바닥 고리와 이름표 왼쪽 띠가 같이 쓴다
import type { ItemKind } from '../core/match.ts';

export const KIND_COLOR: Record<ItemKind, string> = {
  weapon: '#ff8a5b', // 총: 주황
  melee: '#c9a0ff', // 근접 무기: 보라
  ammo: '#f2d16b', // 탄약: 노랑
  armor: '#5fa8ff', // 조끼·헬멧·신발: 파랑
  helmet: '#5fa8ff',
  shoes: '#5fa8ff',
  heal: '#6fdc8c', // 회복: 초록
};
