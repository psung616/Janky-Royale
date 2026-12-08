/**
 * 계정 저장소. 지금은 임시로 JSON 파일(기본 `.data/accounts.json`) 하나에 둔다 — DB 를 붙이면
 * 같은 AccountStore 를 구현하는 DB 판으로 바꾸기만 하면 된다 (서비스 코드는 그대로).
 * path 를 null 로 주면 메모리에만 둔다 (테스트용).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { addToStats, emptyStats, RECENT_MATCHES, type AccountStats, type MatchRecord } from '../../src/core/account.ts';

export interface Account {
  id: number;
  email: string;
  loginId: string;
  nickname: string;
  /** scrypt$솔트$해시 (hex). 빈 문자열 = 관리자가 초기화함(로그인 불가, 재설정해야 함) */
  passHash: string;
  createdAt: number;
  /** 게임 재화 · 가진 스킨 · 장착 스킨 (RC-021) */
  coins: number;
  skins: string[];
  skin: string;
  /** 경기 기록 누계 · 최근 경기 (RC-040) */
  stats: AccountStats;
  recent: MatchRecord[];
  /** 마지막 로그인 시각 (ms, 0 = 없음) */
  lastLoginAt: number;
  /** 관리자가 비밀번호를 초기화한 시각 (0 = 아님) */
  pwResetAt: number;
  /** 관리자 재설정 링크 표의 sha256 · 만료 (표 자체는 저장하지 않는다) */
  resetHash?: string;
  resetExpires?: number;
}

export interface Session {
  /** 토큰의 sha256 (토큰 자체는 저장하지 않는다) */
  hash: string;
  accountId: number;
  expires: number;
}

export interface AccountStore {
  byEmail(email: string): Account | undefined;
  byLoginId(loginId: string): Account | undefined;
  byNickname(nickname: string): Account | undefined;
  byId(id: number): Account | undefined;
  create(a: Omit<Account, 'id' | 'stats' | 'recent' | 'lastLoginAt' | 'pwResetAt'>): Account;
  /** 비밀번호 바꾸기 (관리자 초기화 표시도 지움) */
  setPassword(id: number, passHash: string): void;
  /** 관리자 비밀번호 초기화: 지금 비밀번호로는 로그인 불가 (RC-040) */
  clearPassword(id: number, at: number, resetHash: string, resetExpires: number): void;
  /** 재설정 링크 표 해시로 계정 찾기 (만료 안 된 것만) */
  byResetHash(hash: string, now: number): Account | undefined;
  /** 경기 하나를 기록 (누계 + 최근 경기) */
  recordMatch(id: number, r: MatchRecord): void;
  touchLogin(id: number, at: number): void;
  /** 전체 계정 (관리자 화면) */
  all(): readonly Account[];
  /** 이 계정의 살아 있는 로그인 수 */
  sessionCount(accountId: number): number;
  /** 코인을 더하고(음수면 뺀다) 새 잔액을 돌려준다 */
  addCoins(id: number, delta: number): number;
  /** 코인을 price 만큼 내고 스킨을 얻는다. 잔액이 모자라거나 이미 있으면 false */
  buySkin(id: number, skin: string, price: number): boolean;
  setSkin(id: number, skin: string): void;
  addSession(s: Session): void;
  session(hash: string): Session | undefined;
  removeSession(hash: string): void;
  /** 한 계정의 로그인을 모두 끊는다 (비밀번호 바꿀 때) */
  removeSessionsOf(accountId: number): void;
}

interface FileData {
  accounts: Account[];
  sessions: Session[];
}

export class JsonAccountStore implements AccountStore {
  private data: FileData = { accounts: [], sessions: [] };
  private readonly path: string | null;

  constructor(path: string | null) {
    this.path = path;
    if (!path) return;
    try {
      const d = JSON.parse(readFileSync(path, 'utf8')) as Partial<FileData>;
      // RC-021 전에 만든 계정은 재화 필드가 없다 → 기본값
      this.data = {
        accounts: (d.accounts ?? []).map((a) => ({ ...a, coins: a.coins ?? 0, skins: a.skins ?? [], skin: a.skin ?? '', stats: { ...emptyStats(), ...(a.stats ?? {}) }, recent: a.recent ?? [], lastLoginAt: a.lastLoginAt ?? 0, pwResetAt: a.pwResetAt ?? 0 })),
        sessions: d.sessions ?? [],
      };
    } catch {
      // 파일이 없으면 빈 저장소로 시작
    }
    const now = Date.now();
    this.data.sessions = this.data.sessions.filter((s) => s.expires > now);
  }

  private save(): void {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    // 쓰다가 꺼져도 파일이 깨지지 않게 임시 파일에 쓰고 바꿔치기
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    renameSync(tmp, this.path);
  }

  byEmail(email: string) {
    return this.data.accounts.find((a) => a.email === email);
  }
  byLoginId(loginId: string) {
    return this.data.accounts.find((a) => a.loginId === loginId);
  }
  byNickname(nickname: string) {
    const n = nickname.toLowerCase();
    return this.data.accounts.find((a) => a.nickname.toLowerCase() === n);
  }
  byId(id: number) {
    return this.data.accounts.find((a) => a.id === id);
  }
  create(a: Omit<Account, 'id' | 'stats' | 'recent' | 'lastLoginAt' | 'pwResetAt'>): Account {
    const acc: Account = { ...a, id: this.data.accounts.reduce((m, x) => Math.max(m, x.id), 0) + 1, stats: emptyStats(), recent: [], lastLoginAt: 0, pwResetAt: 0 };
    this.data.accounts.push(acc);
    this.save();
    return acc;
  }
  setPassword(id: number, passHash: string): void {
    const a = this.byId(id);
    if (!a) return;
    a.passHash = passHash;
    a.pwResetAt = 0;
    delete a.resetHash;
    delete a.resetExpires;
    this.save();
  }
  clearPassword(id: number, at: number, resetHash: string, resetExpires: number): void {
    const a = this.byId(id);
    if (!a) return;
    a.passHash = '';
    a.pwResetAt = at;
    a.resetHash = resetHash;
    a.resetExpires = resetExpires;
    this.save();
  }
  byResetHash(hash: string, now: number) {
    return this.data.accounts.find((a) => a.resetHash === hash && (a.resetExpires ?? 0) > now);
  }
  recordMatch(id: number, r: MatchRecord): void {
    const a = this.byId(id);
    if (!a) return;
    a.stats = addToStats(a.stats, r);
    a.recent = [r, ...a.recent].slice(0, RECENT_MATCHES);
    this.save();
  }
  touchLogin(id: number, at: number): void {
    const a = this.byId(id);
    if (!a) return;
    a.lastLoginAt = at;
    this.save();
  }
  all(): readonly Account[] {
    return this.data.accounts;
  }
  sessionCount(accountId: number): number {
    const now = Date.now();
    return this.data.sessions.filter((s) => s.accountId === accountId && s.expires > now).length;
  }
  addCoins(id: number, delta: number): number {
    const a = this.byId(id);
    if (!a) return 0;
    a.coins = Math.max(0, a.coins + delta);
    this.save();
    return a.coins;
  }
  buySkin(id: number, skin: string, price: number): boolean {
    const a = this.byId(id);
    if (!a || a.skins.includes(skin) || a.coins < price) return false;
    a.coins -= price;
    a.skins.push(skin);
    this.save();
    return true;
  }
  setSkin(id: number, skin: string): void {
    const a = this.byId(id);
    if (!a) return;
    a.skin = skin;
    this.save();
  }
  addSession(s: Session): void {
    const now = Date.now();
    this.data.sessions = this.data.sessions.filter((x) => x.expires > now);
    this.data.sessions.push(s);
    this.save();
  }
  session(hash: string) {
    return this.data.sessions.find((s) => s.hash === hash);
  }
  removeSession(hash: string): void {
    this.data.sessions = this.data.sessions.filter((s) => s.hash !== hash);
    this.save();
  }
  removeSessionsOf(accountId: number): void {
    this.data.sessions = this.data.sessions.filter((s) => s.accountId !== accountId);
    this.save();
  }
}
