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
}
