/**
 * 첫 화면 '새 소식' (RC-051). 사람이 손으로 관리하는 짧은 목록 — 변경 이력(CHANGES)을 그대로 보여 주지 않는다.
 * 플레이어가 알아들을 말로, 최신이 위. 3개만 보인다.
 */
export interface NewsItem {
  date: string;
  text: string;
}

export const NEWS: readonly NewsItem[] = [
  { date: '12.09', text: '휴대폰을 세로로 들고도 플레이할 수 있어요' },
  { date: '12.09', text: '경기 인원이 50명으로 바뀌어 한 판이 더 빨라졌어요' },
  { date: '12.08', text: '봇이 스스로 배운 두뇌로 싸워요 — 성격도 저마다 달라요' },
];
