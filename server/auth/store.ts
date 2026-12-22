/**
 * 계정 저장소. 서비스 코드는 동기식 AccountStore 만 본다.
 * - MemoryAccountStore: 계정·로그인을 메모리에 들고 있는 공통 부분. 바뀐 것을 accountChanged / sessionsChanged 로 알린다.
 * - JsonAccountStore: 바뀔 때마다 JSON 파일(기본 `.data/accounts.json`)에 통째로 쓴다. path 가 null 이면 메모리만 (테스트용).
 * - PgAccountStore(pg_store.ts): 시작할 때 Postgres(Neon)에서 다 읽고, 바뀐 행만 뒤에서 DB 에 쓴다 (RC-041).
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
  /** 고른 캐릭터 id ('' = 안 고름, RC-173) */
  character: string;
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

/** 코인 원장 이유 (database.md §4.9) */
export type CoinReason = 'match_reward' | 'skin_purchase' | 'signup_bonus' | 'admin_adjust' | 'migration';

/** 경기 한 판 (jr_matches 한 줄, RC-063) — 시각은 ms */
export interface MatchInfo {
  seed: number;
  startedAt: number;
  endedAt: number;
  humanCount: number;
  botCount: number;
  endReason: string | null;
  winnerAccountId: number | null;
  serverVersion?: string;
  meta?: Record<string, unknown>;
}

/** 경기 한 판의 회원 결과 (jr_match_results 한 줄) */
export interface MatchResultRow {
  accountId: number;
  placement: number;
  kills: number;
  damage: number;
  survivedSec: number;
  coins: number;
  skin: string | null;
}

/**
 * DB 원장·경기 표로 가는 일 (RC-063). 계정(메모리)은 그대로 원본이고, 이것은 '무슨 일이 있었나' 기록.
 * PgAccountStore 만 쓴다 — 파일 저장소(개발·테스트)는 버린다.
 */
export type LedgerEvent =
  | { type: 'coin'; accountId: number; delta: number; balanceAfter: number; reason: CoinReason; refType?: 'match' | 'skin'; refId?: string; matchKey?: number; meta?: Record<string, unknown>; at: number }
  | { type: 'skin'; accountId: number; skinId: string; price: number; at: number }
  | { type: 'match'; key: number; info: MatchInfo; results: MatchResultRow[] };

/** 코인을 바꿀 때 원장에 같이 남길 것 */
export interface CoinRef {
  reason?: CoinReason;
  /** 같은 저장소의 recordMatchSet 이 돌려준 번호 (DB 에서 jr_matches.id 로 바뀐다) */
  matchKey?: number;
  meta?: Record<string, unknown>;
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
  create(a: Omit<Account, 'id' | 'character' | 'stats' | 'recent' | 'lastLoginAt' | 'pwResetAt'>): Account;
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
  /** 코인을 더하고(음수면 뺀다) 새 잔액을 돌려준다. ref = 원장 이유(기본 경기 보상) */
  addCoins(id: number, delta: number, ref?: CoinRef): number;
  /** 경기 한 판을 기록할 번호를 받는다 (DB 면 jr_matches·jr_match_results 로, RC-063) */
  recordMatchSet(info: MatchInfo, results: MatchResultRow[]): number;
  /** 랜덤 상자 (RC-171): price 를 내고 skin 을 얻는다. 이미 있으면 refund 를 돌려받는다. 잔액이 모자라면 null */
  openBox(id: number, skin: string, price: number, refund: number): { duplicate: boolean } | null;
  setSkin(id: number, skin: string): void;
  setCharacter(id: number, character: string): void;
  addSession(s: Session): void;
  session(hash: string): Session | undefined;
  removeSession(hash: string): void;
  /** 한 계정의 로그인을 모두 끊는다 (비밀번호 바꿀 때) */
  removeSessionsOf(accountId: number): void;
  /** 어디에 저장하는지 (관리자 화면 안내용) */
  info?(): StoreInfo;
}

export interface StoreInfo {
  kind: 'postgres' | 'file' | 'memory';
  /** DB 에 아직 못 쓴 계정·로그인 수 */
  pending?: number;
  /** 마지막 DB 쓰기 실패 (성공하면 지워짐) */
  lastError?: string;
}

export interface StoreData {
  accounts: Account[];
  sessions: Session[];
}

/** 옛 계정(필드가 없던 때 만든 것)에 기본값을 채우고, 끝난 로그인은 버린다 */
export function normalizeData(d: { accounts?: Partial<Account>[]; sessions?: Session[] } | null | undefined, now = Date.now()): StoreData {
  return {
    // RC-021 전 계정은 재화 필드가, RC-040 전 계정은 기록 필드가 없다
    accounts: (d?.accounts ?? []).map((a) => ({ ...(a as Account), coins: a.coins ?? 0, skins: a.skins ?? [], skin: a.skin ?? '', character: a.character ?? '', stats: { ...emptyStats(), ...(a.stats ?? {}) }, recent: a.recent ?? [], lastLoginAt: a.lastLoginAt ?? 0, pwResetAt: a.pwResetAt ?? 0 })),
    sessions: (d?.sessions ?? []).filter((s) => s.expires > now),
  };
}

/** JSON 파일을 읽는다. 없거나 깨졌으면 null */
export function readStoreFile(path: string): StoreData | null {
  try {
    return normalizeData(JSON.parse(readFileSync(path, 'utf8')) as Partial<StoreData>);
  } catch {
    return null;
  }
}

export abstract class MemoryAccountStore implements AccountStore {
  protected data: StoreData;

  constructor(data: StoreData | null) {
    this.data = data ?? { accounts: [], sessions: [] };
  }

  /** 계정 하나가 새로 생기거나 바뀌었다 */
  protected abstract accountChanged(a: Account): void;
  /** 이 로그인(해시)들이 새로 생기거나 없어졌다 */
  protected abstract sessionsChanged(hashes: readonly string[]): void;
  /** 원장·경기 기록 (RC-063). 기본은 버린다 — DB 저장소만 덮어쓴다 */
  protected ledger(_e: LedgerEvent): void {}
  private matchKeys = 0;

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
  create(a: Omit<Account, 'id' | 'character' | 'stats' | 'recent' | 'lastLoginAt' | 'pwResetAt'>): Account {
    const acc: Account = { ...a, id: this.data.accounts.reduce((m, x) => Math.max(m, x.id), 0) + 1, character: '', stats: emptyStats(), recent: [], lastLoginAt: 0, pwResetAt: 0 };
    this.data.accounts.push(acc);
    this.accountChanged(acc);
    if (acc.coins > 0) this.ledger({ type: 'coin', accountId: acc.id, delta: acc.coins, balanceAfter: acc.coins, reason: 'signup_bonus', at: Date.now() });
    return acc;
  }
  setPassword(id: number, passHash: string): void {
    const a = this.byId(id);
    if (!a) return;
    a.passHash = passHash;
    a.pwResetAt = 0;
    delete a.resetHash;
    delete a.resetExpires;
    this.accountChanged(a);
  }
  clearPassword(id: number, at: number, resetHash: string, resetExpires: number): void {
    const a = this.byId(id);
    if (!a) return;
    a.passHash = '';
    a.pwResetAt = at;
    a.resetHash = resetHash;
    a.resetExpires = resetExpires;
    this.accountChanged(a);
  }
  byResetHash(hash: string, now: number) {
    return this.data.accounts.find((a) => a.resetHash === hash && (a.resetExpires ?? 0) > now);
  }
  recordMatch(id: number, r: MatchRecord): void {
    const a = this.byId(id);
    if (!a) return;
    a.stats = addToStats(a.stats, r);
    a.recent = [r, ...a.recent].slice(0, RECENT_MATCHES);
    this.accountChanged(a);
  }
  touchLogin(id: number, at: number): void {
    const a = this.byId(id);
    if (!a) return;
    a.lastLoginAt = at;
    this.accountChanged(a);
  }
  all(): readonly Account[] {
    return this.data.accounts;
  }
  sessionCount(accountId: number): number {
    const now = Date.now();
    return this.data.sessions.filter((s) => s.accountId === accountId && s.expires > now).length;
  }
  addCoins(id: number, delta: number, ref: CoinRef = {}): number {
    const a = this.byId(id);
    if (!a) return 0;
    const before = a.coins;
    a.coins = Math.max(0, a.coins + delta);
    this.accountChanged(a);
    if (a.coins !== before) {
      this.ledger({
        type: 'coin', accountId: id, delta: a.coins - before, balanceAfter: a.coins, reason: ref.reason ?? 'match_reward',
        ...(ref.matchKey !== undefined ? { refType: 'match' as const, matchKey: ref.matchKey } : {}), ...(ref.meta ? { meta: ref.meta } : {}), at: Date.now(),
      });
    }
    return a.coins;
  }
  recordMatchSet(info: MatchInfo, results: MatchResultRow[]): number {
    const key = ++this.matchKeys;
    this.ledger({ type: 'match', key, info, results });
    return key;
  }
  openBox(id: number, skin: string, price: number, refund: number): { duplicate: boolean } | null {
    const a = this.byId(id);
    if (!a || a.coins < price) return null;
    const duplicate = a.skins.includes(skin);
    const delta = -price + (duplicate ? refund : 0);
    a.coins += delta;
    if (!duplicate) a.skins.push(skin);
    this.accountChanged(a);
    const at = Date.now();
    // 원장은 한 줄로(값 − 돌려받은 것) — 무슨 일이었는지는 meta 에 (이유 목록을 늘리지 않아 DB 표는 그대로)
    if (delta !== 0) this.ledger({ type: 'coin', accountId: id, delta, balanceAfter: a.coins, reason: 'skin_purchase', refType: 'skin', refId: skin, meta: { box: true, price, ...(duplicate ? { duplicate: true, refund } : {}) }, at });
    if (!duplicate) this.ledger({ type: 'skin', accountId: id, skinId: skin, price, at });
    return { duplicate };
  }
  setSkin(id: number, skin: string): void {
    const a = this.byId(id);
    if (!a) return;
    a.skin = skin;
    this.accountChanged(a);
  }
  setCharacter(id: number, character: string): void {
    const a = this.byId(id);
    if (!a) return;
    a.character = character;
    this.accountChanged(a);
  }
  addSession(s: Session): void {
    const now = Date.now();
    const gone = this.data.sessions.filter((x) => x.expires <= now).map((x) => x.hash);
    this.data.sessions = this.data.sessions.filter((x) => x.expires > now);
    this.data.sessions.push(s);
    this.sessionsChanged([...gone, s.hash]);
  }
  session(hash: string) {
    return this.data.sessions.find((s) => s.hash === hash);
  }
  removeSession(hash: string): void {
    this.data.sessions = this.data.sessions.filter((s) => s.hash !== hash);
    this.sessionsChanged([hash]);
  }
  removeSessionsOf(accountId: number): void {
    const gone = this.data.sessions.filter((s) => s.accountId === accountId).map((s) => s.hash);
    this.data.sessions = this.data.sessions.filter((s) => s.accountId !== accountId);
    if (gone.length) this.sessionsChanged(gone);
  }
}

/** JSON 파일 저장소 (DATABASE_URL 이 없을 때 — 개발·테스트). 바뀔 때마다 파일 전체를 다시 쓴다 */
export class JsonAccountStore extends MemoryAccountStore {
  private readonly path: string | null;

  constructor(path: string | null) {
    super(path ? readStoreFile(path) : null);
    this.path = path;
  }

  protected accountChanged(): void {
    this.save();
  }
  protected sessionsChanged(): void {
    this.save();
  }
  info(): StoreInfo {
    return { kind: this.path ? 'file' : 'memory' };
  }

  private save(): void {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    // 쓰다가 꺼져도 파일이 깨지지 않게 임시 파일에 쓰고 바꿔치기
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    renameSync(tmp, this.path);
  }
}
