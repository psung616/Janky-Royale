/**
 * 회원 계정 입력 규칙 (클라이언트 화면과 서버가 같은 규칙을 쓴다). 순수 함수만.
 */

export const CODE_LENGTH = 6;
/** 인증번호 유효 시간·다시 받기 대기 (초) */
export const CODE_TTL_SEC = 600;
export const CODE_RESEND_SEC = 60;

/** 인증번호를 받는 목적: 가입 / 아이디 찾기 / 비밀번호 재설정 */
export type CodePurpose = 'signup' | 'find-id' | 'reset-pw';
export const CODE_PURPOSES: readonly CodePurpose[] = ['signup', 'find-id', 'reset-pw'];

export function normalizeEmail(s: string): string {
  return s.trim().toLowerCase();
}

/** 이메일 형식이 맞으면 null, 아니면 화면에 보일 문구 */
export function checkEmail(s: string): string | null {
  const e = normalizeEmail(s);
  if (e.length === 0) return '이메일을 입력하세요';
  if (e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return '이메일 형식이 올바르지 않습니다';
  return null;
}

/** 아이디: 영문 소문자로 시작, 영문 소문자·숫자·_ 4~16자 */
export function checkLoginId(s: string): string | null {
  if (!/^[a-z][a-z0-9_]{3,15}$/.test(s)) return '아이디는 영문 소문자로 시작하는 4~16자 (영문 소문자·숫자·_)';
  return null;
}

/** 비밀번호: 8~64자, 영문과 숫자를 모두 포함 */
export function checkPassword(s: string): string | null {
  if (s.length < 8 || s.length > 64) return '비밀번호는 8~64자';
  if (!/[A-Za-z]/.test(s) || !/[0-9]/.test(s)) return '비밀번호에 영문과 숫자를 모두 넣으세요';
  return null;
}

/** 게임 닉네임 정리: 제어 문자·꺾쇠 제거, 봇 접두어([BOT]) 제거, 12자 (protocol 의 hello 이름 규칙과 같음) */
export function cleanNickname(s: string): string {
  return s
    .replace(/[\u0000-\u001f<>]/g, '')
    .replace(/^(\s*\[\s*bot\s*\]\s*)+/i, '')
    .trim()
    .slice(0, 12);
}

export function checkNickname(s: string): string | null {
  const n = cleanNickname(s);
  if (n.length < 2) return '닉네임은 2~12자';
  return null;
}

export function checkCode(s: string): string | null {
  if (!new RegExp(`^[0-9]{${CODE_LENGTH}}$`).test(s.trim())) return `인증번호 ${CODE_LENGTH}자리 숫자를 입력하세요`;
  return null;
}

/** 회원 경기 기록 누계 (RC-040). 게스트는 기록하지 않는다 */
export interface AccountStats {
  games: number;
  /** 1위(최후의 1인) 횟수 */
  wins: number;
  /** 10위 안 횟수 */
  top10: number;
  kills: number;
  damage: number;
  /** 가장 좋은 순위 (0 = 아직 경기 없음) */
  bestPlacement: number;
  /** 살아 있던 시간 합(초) */
  playSec: number;
  /** 경기 보상으로 받은 코인 합 */
  coinsEarned: number;
  /** 마지막 경기 시각 (ms, 0 = 없음) */
  lastPlayedAt: number;
}

/** 경기 하나의 기록 (계정마다 최근 것만 보관) */
export interface MatchRecord {
  at: number;
  placement: number;
  players: number;
  kills: number;
  damage: number;
  survivedSec: number;
  coins: number;
}

export const RECENT_MATCHES = 20;

export const emptyStats = (): AccountStats => ({ games: 0, wins: 0, top10: 0, kills: 0, damage: 0, bestPlacement: 0, playSec: 0, coinsEarned: 0, lastPlayedAt: 0 });

/** 기록 하나를 누계에 더한 새 누계 */
export function addToStats(s: AccountStats, r: MatchRecord): AccountStats {
  return {
    games: s.games + 1,
    wins: s.wins + (r.placement === 1 ? 1 : 0),
    top10: s.top10 + (r.placement <= 10 ? 1 : 0),
    kills: s.kills + r.kills,
    damage: s.damage + Math.round(r.damage),
    bestPlacement: s.bestPlacement === 0 ? r.placement : Math.min(s.bestPlacement, r.placement),
    playSec: s.playSec + Math.round(r.survivedSec),
    coinsEarned: s.coinsEarned + r.coins,
    lastPlayedAt: r.at,
  };
}

/** 로그인한 사람의 화면 표시용 정보 */
export interface AccountProfile {
  loginId: string;
  email: string;
  nickname: string;
  /** 게임 재화 (경기마다 서버가 지급) */
  coins: number;
  /** 가진 스킨 id 들 (기본 스킨 포함) */
  skins: string[];
  /** 장착한 스킨 id */
  skin: string;
  /** 고른 캐릭터 id (`characters.ts`, RC-173). '' = 안 고름 — 스킨·번호로 자동 */
  character: string;
  /** 경기 기록 누계 (RC-040, 옛 서버 응답엔 없을 수 있음) */
  stats?: AccountStats;
}
