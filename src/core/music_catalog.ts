/**
 * 배경음악 목록 (RC-051). 음악은 파일이 아니라 화면 코드가 WebAudio 로 합성한다(D-005) — 여기는 이름표와 검사만.
 * 어떤 페이지에서 어떤 음악을 쓸지는 `data/match.json` 의 `audio.bgm` (어드민 '음악' 탭에서 고름, 다음 경기 범위 →
 * 서버가 `/api/status` 로 알려 줘서 재배포 없이 바로 적용).
 */

export interface MusicTrack {
  id: string;
  name: string;
  desc: string;
}

/** 콘셉트 6개 — 합성 방법은 src/client/music.ts 의 TRACKS (id 가 같아야 함) */
export const MUSIC_TRACKS: readonly MusicTrack[] = [
  { id: 'march', name: '군악 행진', desc: '스네어 북·큰북·금관 같은 저음, 씩씩한 행진' },
  { id: 'tension', name: '긴장 신스', desc: '두근거리는 베이스와 하이햇, 단조 아르페지오' },
  { id: 'retro', name: '레트로 8비트', desc: '네모파 멜로디·세모파 베이스의 옛날 게임 소리' },
  { id: 'circus', name: '병맛 서커스', desc: '쿵짝쿵짝 반주에 반음씩 미끄러지는 오르간' },
  { id: 'alien', name: '외계 신호', desc: '떨리는 패드와 삐용삐용 신호음, 북 없음' },
  { id: 'calm', name: '잔잔한 대기', desc: '느린 화음과 퉁기는 소리, 조용함' },
];

/** 음악이 나오는 페이지 (경기 중에는 음악 없음) */
export const BGM_PAGES = [
  { id: 'title', name: '첫 화면 (게스트)' },
  { id: 'home', name: '회원 메인·상점' },
  { id: 'lobby', name: '대기실' },
] as const;

export type BgmPage = (typeof BGM_PAGES)[number]['id'];
/** 'none' = 그 페이지는 조용히 */
export type BgmChoice = Record<BgmPage, string>;

export const DEFAULT_BGM: BgmChoice = { title: 'march', home: 'retro', lobby: 'tension' };

export const isMusicId = (v: unknown): v is string => v === 'none' || MUSIC_TRACKS.some((t) => t.id === v);

/** 아무 값이나 받아 올바른 선택으로 (모르는 값은 기본값) */
export function cleanBgm(raw: unknown): BgmChoice {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_BGM };
  for (const p of BGM_PAGES) if (isMusicId(o[p.id])) out[p.id] = o[p.id] as string;
  return out;
}

/** 데이터 검사용: 문제 목록 */
export function validateBgm(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!raw || typeof raw !== 'object') return ['match.audio.bgm: 객체여야 합니다'];
  const o = raw as Record<string, unknown>;
  const errs: string[] = [];
  for (const p of BGM_PAGES) if (o[p.id] !== undefined && !isMusicId(o[p.id])) errs.push(`match.audio.bgm.${p.id}: 모르는 음악 '${String(o[p.id])}'`);
  return errs;
}
