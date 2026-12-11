// 봇 두뇌 행동의 한국어 이름 — 어드민(schema.ts 가 다시 내보냄)과 게임 'AI 연구소' 탭(RC-110)이 같이 쓴다.
// 따로 둔 이유: 게임 번들이 어드민 설명표(schema.ts) 전체를 싣지 않게.
export const ACTION_LABELS: Record<string, string> = {
  fight: '교전',
  charge: '돌격',
  flee: '후퇴',
  loot: '루팅',
  zone: '자기장 이동',
  heal: '회복',
  reload: '장전',
  roam: '배회',
  crouch: '앉아서 싸우기',
  prone: '엎드려 버티기',
};
