/**
 * 방 여러 개 + 빠른 매칭 (RC-066).
 * 접속(WebSocket)은 먼저 여기로 온다. 첫 메시지 hello 를 읽고 방을 고른 뒤 그 방(Room)에 넘긴다.
 *
 * 빠른 매칭 순서 (chooseRoom):
 *  1. 대기실에 자리가 있는 방 — 사람이 가장 많은 곳 (한 방에 모이게)
 *  2. 수송기가 아직 날고 있는 방 — 봇 자리를 이어받아 같이 뛰어내림 (Room.takeOver)
 *  3. 방 수가 '동시 방 수 최대'(match.maxRooms, 어드민 전역 설정) 아래면 새 방
 *  4. 꽉 찼으면 곧 끝날 방(결과 화면 → 가장 오래 진행된 경기)의 대기실에서 다음 판을 기다림 (관전 가능)
 * 사람이 모두 나간 방은 닫는다. 어드민·/api/status 에는 모든 방을 합친 통계를 준다 (AdminRoomView).
 */
import type { WebSocket } from 'ws';
import { DATA } from '../src/core/data.ts';
import { parseClientMsg, PROTOCOL_VERSION, type ClientMsg } from '../src/core/protocol.ts';
import type { AuthService } from './auth/service.ts';
import { Room, type RoomStats, type SettingsSource } from './room.ts';

/** match.maxRooms 가 없을 때 기본값 (Render 무료 서버 기준) */
export const DEFAULT_MAX_ROOMS = 3;
/** 어드민 '예상 행동 분포'에 넘길 표본 상한 (방 하나와 같음) */
const SAMPLE_MAX = 1500;

type Hello = Extract<ClientMsg, { t: 'hello' }>;

/** 방 고르기에 필요한 것만 (테스트에서 가짜 방으로 검사) */
export interface RoomLike {
  readonly phase: 'lobby' | 'match' | 'post';
  readonly humanCount: number;
  readonly matchTime: number | null;
  lobbyHasRoom(): boolean;
  planeSeatOpen(): boolean;
}

/**
 * 빠른 매칭: 들어갈 방을 고른다. null = 새 방을 연다.
 * maxRooms 는 동시에 열 수 있는 방 수 (1 이상).
 */
export function chooseRoom<R extends RoomLike>(rooms: readonly R[], maxRooms: number): R | null {
  const lobbies = rooms.filter((r) => r.lobbyHasRoom());
  if (lobbies.length) return lobbies.reduce((a, b) => (b.humanCount > a.humanCount ? b : a));
  const plane = rooms.find((r) => r.planeSeatOpen());
  if (plane) return plane;
  if (rooms.length < Math.max(1, maxRooms)) return null;
  // 꽉 참: 결과 화면인 방(곧 대기실) → 가장 오래 진행된 경기 → 아무 방
  const post = rooms.find((r) => r.phase === 'post');
  if (post) return post;
  const running = rooms.filter((r) => r.phase === 'match');
  if (running.length) return running.reduce((a, b) => ((b.matchTime ?? 0) > (a.matchTime ?? 0) ? b : a));
  return rooms.reduce((a, b) => (b.humanCount < a.humanCount ? b : a));
}

export class RoomManager {
  private readonly rooms: Room[] = [];
  private nextClientId = 1;
  private readonly matchEndListeners: (() => void)[] = [];
  private lastSamples: number[][] = [];

  private readonly auth: AuthService | null;
  private readonly settings: SettingsSource;

  constructor(auth: AuthService | null = null, settings: SettingsSource = { current: () => DATA }) {
    this.auth = auth;
    this.settings = settings;
  }

  /** 동시 방 수 최대 (어드민 전역 설정, 다음 방 만들 때부터) */
  get maxRooms(): number {
    const v = this.settings.current().match.maxRooms;
    return typeof v === 'number' && v >= 1 ? Math.floor(v) : DEFAULT_MAX_ROOMS;
  }

  get roomCount(): number {
    return this.rooms.length;
  }

  connect(ws: WebSocket): void {
    const onFirst = (data: unknown) => {
      const msg = parseClientMsg(String(data));
      if (!msg || msg.t !== 'hello') return; // hello 전의 다른 메시지는 버린다
      if (msg.v !== PROTOCOL_VERSION) {
        ws.send(JSON.stringify({ t: 'error', message: '게임 버전이 서버와 다릅니다. 새로고침 해 주세요.' }));
        return;
      }
      ws.off('message', onFirst);
      this.place(ws, msg);
    };
    ws.on('message', onFirst);
    ws.on('error', () => ws.close());
  }

  private place(ws: WebSocket, hello: Hello): void {
    // 같은 계정이 다른 방에 있으면 그쪽을 끊는다 (보상 중복 방지 — 방 안에서는 Room 도 막는다)
    const acc = this.auth?.accountFor(hello.token);
    if (acc) for (const r of this.rooms) r.kickAccount(acc.id, ws);
    let room = chooseRoom(this.rooms, this.maxRooms);
    if (!room) room = this.open();
    room.adopt(ws, this.nextClientId++, hello);
  }

  private open(): Room {
    const used = new Set(this.rooms.map((r) => r.id));
    let id = 1;
    while (used.has(id)) id++;
    const room = new Room(this.auth, this.settings, id);
    room.onMatchEnd(() => {
      this.lastSamples = room.brainSamples();
      for (const fn of this.matchEndListeners) fn();
    });
    room.onEmpty = () => this.close(room);
    this.rooms.push(room);
    console.log(`[rooms] 방 ${id} 열림 — 열린 방 ${this.rooms.length}/${this.maxRooms}`);
    return room;
  }

  private close(room: Room): void {
    const i = this.rooms.indexOf(room);
    if (i < 0) return;
    if (room.brainSamples().length) this.lastSamples = room.brainSamples();
    room.dispose();
    this.rooms.splice(i, 1);
    console.log(`[rooms] 방 ${room.id} 닫힘 (사람 없음) — 열린 방 ${this.rooms.length}`);
  }

  // ---------- 어드민·/api/status (AdminRoomView): 모든 방을 합친 값 ----------

  /** 어느 방이든 경기 중이면 true (재배포 커밋은 모든 방이 경기 중이 아닐 때) */
  get matchRunning(): boolean {
    return this.rooms.some((r) => r.matchRunning);
  }

  /** 어느 방의 경기가 끝날 때마다 */
  onMatchEnd(fn: () => void): void {
    this.matchEndListeners.push(fn);
  }

  stats(): RoomStats {
    const all = this.rooms.map((r) => r.stats());
    const sum = (k: 'humans' | 'alive' | 'brainBots' | 'ruleBots' | 'samples') => all.reduce((n, s) => n + s[k], 0);
    const addRec = (k: 'actions' | 'actionsSeen') => {
      const out: Record<string, number> = {};
      for (const s of all) for (const [a, v] of Object.entries(s[k])) out[a] = (out[a] ?? 0) + v;
      return out;
    };
    const times = all.map((s) => s.matchTime).filter((t): t is number => t !== null);
    return {
      state: all.some((s) => s.state === 'match') ? 'match' : all.some((s) => s.state === 'post') ? 'post' : 'lobby',
      humans: sum('humans'),
      matchTime: times.length ? Math.max(...times) : null,
      alive: sum('alive'),
      brainBots: sum('brainBots'),
      ruleBots: sum('ruleBots'),
      actions: addRec('actions'),
      actionsSeen: addRec('actionsSeen'),
      samples: sum('samples'),
      rooms: this.rooms.length,
    };
  }

  /** 두뇌 봇 입력 표본: 지금 열린 방들 것을 합쳐(상한까지), 없으면 마지막으로 끝난 경기 것 */
  brainSamples(): number[][] {
    const now = this.rooms.flatMap((r) => r.brainSamples());
    return (now.length ? now : this.lastSamples).slice(0, SAMPLE_MAX);
  }
}
