/**
 * 방 하나: 로비 → 매치 → 결과 → 로비 순환. 매치는 서버 권위로 고정 틱 진행한다.
 * 빈 자리는 봇으로 채우고, 매치 중 연결이 끊긴 사람은 봇이 이어받는다.
 * 방은 여러 개일 수 있다 (RC-066): 접속·방 고르기는 server/rooms.ts(RoomManager), 이 파일은 방 하나의 경기만.
 * 수송기가 아직 날고 있으면 늦게 온 사람이 봇 자리를 이어받아 같이 뛰어내린다 (takeOver).
 * 친구 방 (RC-067): 코드가 있는 방. 빠른 매칭에 안 나오고, 대기실 카운트다운 없이 방장이 시작(begin)한다.
 *   방장이 나가면 다음 사람이 방장. 빈 자리 봇 채우기는 방장이 켜고 끈다 (끄면 2명 이상이어야 시작).
 */
import { perf } from './perf.ts';
import { randomInt } from 'node:crypto';
import type { WebSocket } from 'ws';
import { BRAIN_ACTIONS } from '../src/core/bot_brain.ts';
import { botName, DATA, type GameData } from '../src/core/data.ts';
import { createBrain } from '../src/core/bots.ts';
import { addRoster, prepareMatch, drainEvents, wornHelmets, drainGearReveals, forfeitPlayer, gearOn, lootReport, queueInv, stepMatch, type Action, type Match, type PlayerInput } from '../src/core/match.ts';
import { chosenCharacter, equippedSkin, type AuthService } from './auth/service.ts';
import { matchReward } from '../src/core/economy.ts';
import { buildSnapshot, parseClientMsg, PROTOCOL_VERSION, results, selfState, vehicleList, type ClientMsg, type LobbyInfo, type ClientInfo, type LobbyState, type RosterInfo, type ServerMsg } from '../src/core/protocol.ts';

interface QueuedInput {
  input: PlayerInput;
  act: Action[];
}

/** 왕복 지연을 재는 간격 (RC-059) */
const PING_EVERY_MS = 2000;

interface Client {
  ws: WebSocket;
  /** 접속 번호 (대기실 목록에서 '나' 표시용) */
  id: number;
  name: string | null;
  /** 대기실 준비 완료 (다음 판 시작 때 초기화) */
  ready: boolean;
  playerId: number | null;
  queue: QueuedInput[];
  ack: number;
  /** 접속 환경 (hello 에서 받음, 서버 로그용) */
  client: ClientInfo | null;
  /** 로그인한 회원이면 계정 번호 (게스트는 null) — 나중에 전적 저장에 쓴다 */
  accountId: number | null;
  /** 왕복 지연 재기 (RC-059): 마지막 ping 번호·보낸 시각(ms), 부드럽게 한 왕복 지연(초, 0 = 아직 모름) */
  pingN: number;
  pingAt: number;
  rtt: number;
}

/** 서버 로그용 접속 환경 글자: 예) '앱·모바일' */
export function clientLabel(ci: ClientInfo | null): string {
  if (!ci) return '알 수 없음';
  return `${ci.kind === 'app' ? '앱' : '웹'}·${ci.device === 'mobile' ? '모바일' : 'PC'}`;
}

const MAX_QUEUE = 6;
/** 수송기 이어 타기 (RC-066): 수송기가 이 시간(초) 넘게 더 날아야 늦게 온 사람을 태운다 (화면 준비·뛰어내릴 틈) */
export const PLANE_JOIN_MIN_LEFT_SEC = 8;
/** 어드민 화면의 '예상 행동 분포' 계산에 쓰는 두뇌 입력 표본 수 */
const SAMPLE_MAX = 1500;

/** 어드민 화면에 보여 줄 방·봇 현황 */
/** 이번 경기 봇 수 (RC-080): 빈 자리(free)를 채우되, 서버 전체 목표(budget)에서 다른 방 봇(elsewhere)을 뺀 만큼까지 — 최소 minBots */
export function botTarget(free: number, elsewhere: number, budget?: number, minBots = 0): number {
  if (free <= 0) return 0;
  if (budget === undefined) return free;
  return Math.min(free, Math.max(minBots, budget - elsewhere));
}

export interface RoomStats {
  state: 'lobby' | 'match' | 'post';
  humans: number;
  matchTime: number | null;
  alive: number;
  brainBots: number;
  ruleBots: number;
  /** 이번(또는 지난) 경기 두뇌 봇이 고른 행동 횟수 · 적이 보일 때만 */
  actions: Record<string, number>;
  actionsSeen: Record<string, number>;
  samples: number;
  /** 열린 방 수 (RC-066, 여러 방을 합친 통계에서만) */
  rooms?: number;
}

/** 어드민 방별 현황 한 줄 (RC-068) — 사람 이름은 관리자 화면에만 */
export interface RoomSummary {
  id: number;
  /** 친구 방 코드 (빠른 매칭 방은 null) */
  code: string | null;
  state: 'lobby' | 'match' | 'post';
  humans: number;
  names: string[];
  host: string | null;
  /** 대기실 카운트다운(초, 없으면 null) */
  countdown: number | null;
  matchTime: number | null;
  aliveHumans: number;
  aliveBots: number;
  /** 수송기 이어 타기가 열려 있나 */
  planeOpen: boolean;
  /** 친구 방: 빈 자리 봇 채우기 */
  bots: boolean;
}

/** 방이 쓰는 설정 공급자 (어드민이 바꾸면 다음 경기부터 새 값) */
export interface SettingsSource {
  current(): GameData;
}

export class Room {
  /** 방 번호 (1부터, 화면·로그에 표시) */
  readonly id: number;
  /** 친구 방 코드 (빠른 매칭 방은 null) */
  readonly code: string | null;
  /** 친구 방: 빈 자리를 봇으로 채울지 (빠른 매칭 방은 항상 true — 실제로는 match.fillWithBots 도 켜져 있어야) */
  private fillBots = true;
  /** 친구 방 방장의 접속 번호 */
  private hostId: number | null = null;
  private readonly clients = new Set<Client>();
  private state: 'lobby' | 'match' | 'post' = 'lobby';
  private countdown: number | null = null;
  private match: Match | null = null;
  private tickCount = 0;
  private accumulator = 0;
  private last = performance.now();
  private postTimer = 0;
  private lobbySent = 0;
  /** 이번 경기 참가자 번호(1부터) → 접속 환경. 봇은 null */
  private matchClients: (ClientInfo | null)[] = [];
  /** 이번 경기 참가자 번호(1부터) → 회원 계정 번호 · 장착 스킨. 게스트·봇은 null */
  private matchAccounts: (number | null)[] = [];
  private matchSkins: (string | null)[] = [];
  private matchCharacters: (string | null)[] = [];
  /** 경기 시작 시각 (ms, jr_matches.started_at — RC-063) */
  private matchStartedAt = 0;
  private matchHumans = 0;
  private readonly dt = 1 / DATA.match.tickRate;
  private readonly snapEvery = Math.max(1, Math.round(DATA.match.tickRate / DATA.match.snapshotRate));

  private readonly auth: AuthService | null;
  private readonly settings: SettingsSource;
  private readonly matchEndListeners: (() => void)[] = [];
  private actionCounts = new Array<number>(BRAIN_ACTIONS.length).fill(0);
  private actionSeenCounts = new Array<number>(BRAIN_ACTIONS.length).fill(0);
  private samples: number[][] = [];
  private samplesSeen = 0;
  private readonly timers: ReturnType<typeof setInterval>[] = [];
  /** 대기실에서 미리 만든 다음 경기 (RC-080) */
  private prepared: { data: GameData; match: Match } | null = null;
  /** 마지막 사람이 나가 방이 비었을 때 (RoomManager 가 방을 닫는다) */
  onEmpty: (() => void) | null = null;
  /** 새 경기를 지금 시작해도 되나. 아니면 그 이유 (RC-068: 어드민 재배포 커밋 대기 — RoomManager 가 넣는다) */
  holdReason: () => string | null = () => null;

  constructor(auth: AuthService | null = null, settings: SettingsSource = { current: () => DATA }, id = 1, friend: { code: string; bots: boolean } | null = null) {
    this.auth = auth;
    this.settings = settings;
    this.id = id;
    this.code = friend?.code ?? null;
    if (friend) this.fillBots = friend.bots;
    this.timers.push(setInterval(() => this.update(), 1000 / DATA.match.tickRate / 2));
    this.timers.push(setInterval(() => this.pingAll(), PING_EVERY_MS));
  }

  /** 방을 닫는다 (빈 방만 — RoomManager) */
  dispose(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers.length = 0;
  }

  /** 방 상태 (RoomManager 가 빠른 매칭에 씀) */
  get phase(): 'lobby' | 'match' | 'post' {
    return this.state;
  }

  /** 접속 중인 사람 수 */
  get humanCount(): number {
    return this.humans().length;
  }

  /** 진행 중인 경기 시간(초). 경기가 없으면 null */
  get matchTime(): number | null {
    return this.match ? this.match.time : null;
  }

  /** 대기실 정보를 지금 다시 보낸다 (RC-068: 경기 시작 멈춤/풀림을 바로 알림) */
  refreshLobby(): void {
    this.broadcastLobby();
  }

  /** 어드민 방별 현황 (RC-068) */
  summary(): RoomSummary {
    const m = this.match;
    const alive = m ? m.players.filter((p) => p.life !== 'dead') : [];
    const aliveHumans = alive.filter((p) => !p.bot).length;
    const humans = this.humans();
    return {
      id: this.id,
      code: this.code,
      state: this.state,
      humans: humans.length,
      names: humans.map((c) => c.name!),
      host: this.code ? (humans.find((c) => c.id === this.hostId)?.name ?? null) : null,
      countdown: this.countdown === null ? null : Math.max(0, Math.ceil(this.countdown)),
      matchTime: m ? Math.floor(m.time) : null,
      aliveHumans,
      aliveBots: alive.length - aliveHumans,
      planeOpen: this.planeSeatOpen(),
      bots: this.fillBots,
    };
  }

  /** 친구 방인가 (빠른 매칭에서 빼고, 코드로만 들어온다) */
  get isPrivate(): boolean {
    return this.code !== null;
  }

  /** 사람 자리가 남았나 (코드로 참가) */
  hasSpace(): boolean {
    return this.humans().length < this.data.match.maxPlayers;
  }

  /** 대기실에 자리가 있나 (빠른 매칭) */
  lobbyHasRoom(): boolean {
    return this.state === 'lobby' && this.humans().length < this.data.match.maxPlayers;
  }

  /** 수송기가 아직 충분히 날고 있고, 이어받을 봇이 비행기에 남아 있나 (RC-066) */
  planeSeatOpen(): boolean {
    const m = this.match;
    if (this.state !== 'match' || !m || m.phase !== 'plane') return false;
    if (m.plane.duration - m.plane.t < PLANE_JOIN_MIN_LEFT_SEC) return false;
    return m.players.some((p) => p.bot && p.life === 'plane');
  }

  /** 같은 계정의 접속을 끊는다 (다른 방에 같은 계정이 들어올 때 — 보상 중복 방지) */
  kickAccount(accountId: number, except?: WebSocket): void {
    for (const other of this.clients) {
      if (other.ws !== except && other.accountId === accountId) {
        this.send(other, { t: 'error', message: '다른 곳에서 같은 계정으로 접속해 연결을 끊었습니다.' });
        other.ws.close();
      }
    }
  }

  /** 다음 경기 설정 (진행 중인 경기는 시작할 때의 값 this.match.data) */
  private get data(): GameData {
    return this.settings.current();
  }

  get matchRunning(): boolean {
    return this.state === 'match';
  }

  /** 경기가 끝나 대기실·결과 화면으로 넘어갈 때마다 (재배포가 필요한 설정 커밋을 여기까지 미룬다) */
  onMatchEnd(fn: () => void): void {
    this.matchEndListeners.push(fn);
  }

  private setState(s: 'lobby' | 'match' | 'post'): void {
    const wasMatch = this.state === 'match';
    this.state = s;
    if (wasMatch && s !== 'match') for (const fn of this.matchEndListeners) fn();
  }

  stats(): RoomStats {
    const m = this.match;
    const alive = m ? m.players.filter((p) => p.life !== 'dead') : [];
    const toRec = (v: number[]) => Object.fromEntries(BRAIN_ACTIONS.map((a, i) => [a, v[i]!]));
    return {
      state: this.state,
      humans: this.humans().length,
      matchTime: m ? Math.floor(m.time) : null,
      alive: alive.length,
      brainBots: alive.filter((p) => p.bot && p.brain?.net).length,
      ruleBots: alive.filter((p) => p.bot && p.brain && !p.brain.net).length,
      actions: toRec(this.actionCounts),
      actionsSeen: toRec(this.actionSeenCounts),
      samples: this.samples.length,
    };
  }

  /** 최근 경기 두뇌 봇 입력 표본 (어드민이 손잡이를 바꿨을 때 행동 분포를 미리 계산) */
  brainSamples(): number[][] {
    return this.samples;
  }

  /** 두뇌 봇의 생각을 엿봐 통계·표본을 모은다 (저수지 표본 추출 — 경기 전체에서 고르게) */
  private watchBrains(m: Match): void {
    this.actionCounts.fill(0);
    this.actionSeenCounts.fill(0);
    this.samples = [];
    this.samplesSeen = 0;
    const seenIdx = m.data.brain ? m.data.brain.inputs.indexOf('enemySeen') : -1;
    for (const p of m.players) {
      if (!p.brain?.net) continue;
      p.brain.trace = (obs, act) => {
        this.actionCounts[act]!++;
        if (obs[seenIdx] === 1) this.actionSeenCounts[act]!++;
        this.samplesSeen++;
        if (this.samples.length < SAMPLE_MAX) this.samples.push(obs.map((v) => Math.round(v * 1000) / 1000));
        else {
          const j = Math.floor(Math.random() * this.samplesSeen);
          if (j < SAMPLE_MAX) this.samples[j] = obs.map((v) => Math.round(v * 1000) / 1000);
        }
      };
    }
  }

  /**
   * RoomManager 가 방을 정한 접속을 넘겨받는다. 첫 메시지(hello)는 매니저가 이미 읽었으니 같이 받는다.
   * clientId 는 서버 전체에서 겹치지 않는 접속 번호.
   */
  adopt(ws: WebSocket, clientId: number, hello: Extract<ClientMsg, { t: 'hello' }>): void {
    const c: Client = { ws, id: clientId, name: null, ready: false, playerId: null, queue: [], ack: 0, client: null, accountId: null, pingN: 0, pingAt: 0, rtt: 0 };
    this.clients.add(c);
    ws.on('message', (data) => this.onMessage(c, data.toString()));
    ws.on('close', () => this.disconnect(c));
    ws.on('error', () => ws.close());
    this.send(c, { t: 'welcome', v: PROTOCOL_VERSION, id: c.id });
    this.handle(c, hello);
    if (this.isPrivate && this.hostId === null && c.name !== null) {
      this.hostId = c.id;
      this.broadcastLobby();
    }
    if (c.name !== null && this.planeSeatOpen()) this.takeOver(c);
  }

  /** 늦게 온 사람이 수송기에 남은 봇 자리를 이어받는다 (RC-066). 번호가 가장 큰 봇부터 */
  private takeOver(c: Client): void {
    const m = this.match!;
    const p = [...m.players].reverse().find((q) => q.bot && q.life === 'plane');
    if (!p || c.name === null) return;
    p.bot = false;
    p.brain = null;
    p.name = c.name;
    p.input = { seq: 0, mx: 0, mz: 0, yaw: p.yaw, pitch: 0, fire: false, sprint: false };
    p.actions = [];
    this.matchClients[p.id - 1] = c.client;
    this.matchAccounts[p.id - 1] = c.accountId;
    this.matchSkins[p.id - 1] = this.skinOf(c.accountId);
    this.matchCharacters[p.id - 1] = this.characterFor(c.accountId);
    this.matchHumans++;
    c.playerId = p.id;
    c.queue = [];
    c.ack = 0;
    c.ready = false;
    this.sendStart(c);
    // 이미 화면을 띄운 사람들에게: 그 자리는 이제 사람 (이름표·처치 알림 이름·스킨)
    const entry = this.rosterEntry(p.id);
    for (const o of this.clients) if (o !== c && o.name !== null) this.send(o, { t: 'roster', entry });
    this.broadcastLobby();
    console.log(`[room ${this.id}] 수송기 합류: ${c.name} → ${p.id}번 자리 (비행 ${(m.plane.duration - m.plane.t).toFixed(0)}초 남음)`);
  }

  /** 모든 접속에 ping (RC-059) — 답(pong)이 오면 왕복 지연을 잰다 */
  private pingAll(): void {
    const now = performance.now();
    for (const c of this.clients) {
      c.pingN++;
      c.pingAt = now;
      this.send(c, { t: 'ping', n: c.pingN, rtt: Math.round(c.rtt * 1000) });
    }
  }

  private send(c: Client, msg: ServerMsg): void {
    if (c.ws.readyState !== c.ws.OPEN) return;
    this.sendText(c, JSON.stringify(msg), msg.t === 'snap');
  }

  private sendText(c: Client, text: string, snap: boolean): void {
    if (c.ws.readyState !== c.ws.OPEN) return;
    perf.sent(text.length, snap);
    c.ws.send(text);
  }

  /** 이번 경기에 참가 중인(나가지 않은) 사람 */
  private playing(): Client[] {
    return [...this.clients].filter((c) => c.playerId !== null);
  }

  private humans(): Client[] {
    return [...this.clients].filter((c) => c.name !== null);
  }

  private onMessage(c: Client, raw: string): void {
    const msg = parseClientMsg(raw);
    if (msg) this.handle(c, msg);
  }

  private handle(c: Client, msg: ClientMsg): void {
    if (msg.t === 'hello') {
      if (msg.v !== PROTOCOL_VERSION) {
        this.send(c, { t: 'error', message: '게임 버전이 서버와 다릅니다. 새로고침 해 주세요.' });
        return;
      }
      const first = c.name === null;
      // 회원이면 이름은 계정의 닉네임 (토큰이 없거나 만료면 게스트로 보낸 이름)
      const acc = this.auth?.accountFor(msg.token);
      // 같은 계정으로 다른 곳에서 접속 중이면 그쪽을 끊는다 (보상 중복 방지)
      if (acc) {
        for (const other of this.clients) {
          if (other !== c && other.accountId === acc.id) {
            this.send(other, { t: 'error', message: '다른 곳에서 같은 계정으로 접속해 연결을 끊었습니다.' });
            other.ws.close();
          }
        }
      }
      c.name = acc ? acc.nickname : msg.name;
      c.accountId = acc ? acc.id : null;
      c.client = msg.client;
      if (first) console.log(`[room ${this.id}] 접속: ${c.name} (${clientLabel(c.client)}${acc ? `, 회원 ${acc.loginId}` : ', 게스트'}) — 접속 중 ${this.humans().length}명`);
      // 자동 시작 없음 (RC-102): 대기실의 사람이 모두 준비해야 시작 — 새로 온 사람은 준비 전이라 카운트가 멈춘다. 친구 방은 방장이 시작
      this.checkAllReady();
      this.broadcastLobby();
    } else if (msg.t === 'ready') {
      if (c.name === null) return;
      c.ready = msg.ready;
      this.checkAllReady();
      this.broadcastLobby();
    } else if (msg.t === 'begin') {
      // 친구 방: 방장만, 대기실에서만. 봇 없이는 2명 이상
      if (!this.isPrivate || c.id !== this.hostId || this.state !== 'lobby' || this.countdown !== null) return;
      if (!this.botsOn() && this.humans().length < 2) {
        this.send(c, { t: 'notice', message: '봇 없이 시작하려면 2명 이상 있어야 합니다. 친구를 부르거나 봇 채우기를 켜세요' });
        return;
      }
      this.countdown = this.data.match.readyCountdownSec;
      this.broadcastLobby();
    } else if (msg.t === 'roomBots') {
      if (!this.isPrivate || c.id !== this.hostId || this.state !== 'lobby' || this.countdown !== null) return;
      this.fillBots = msg.bots;
      this.broadcastLobby();
    } else if (msg.t === 'spectate') {
      if (c.name !== null && c.playerId === null && this.state === 'match' && this.match) this.sendStart(c);
    } else if (msg.t === 'leave') {
      if (this.match && c.playerId !== null) {
        const p = this.match.players[c.playerId - 1];
        if (p) forfeitPlayer(this.match, p);
      }
      c.playerId = null;
      c.queue = [];
      // 경기가 끝난 뒤 결과 화면에서 모두 나갔으면 기다리지 않고 대기실로
      if (this.state === 'post' && this.playing().length === 0) this.toLobby();
      else this.broadcastLobby();
    } else if (msg.t === 'pong') {
      // 지난 ping 의 답만 (늦게 온 옛 답은 버림). 튀는 값에 덜 흔들리게 부드럽게
      if (msg.n !== c.pingN) return;
      const sample = Math.min(2, (performance.now() - c.pingAt) / 1000);
      c.rtt = c.rtt === 0 ? sample : c.rtt * 0.7 + sample * 0.3;
    } else if (msg.t === 'inv' && c.playerId !== null) {
      // 가방 요청 (F 단계): 다음 틱에 서버가 검사해 처리
      const p = this.match?.players[c.playerId - 1];
      if (p && !p.bot) {
        const { t: _t, ...req } = msg;
        queueInv(p, req);
      }
    } else if (msg.t === 'input' && c.playerId !== null) {
      const { t: _t, act, ...input } = msg;
      if (input.seq <= c.ack) return;
      if (c.queue.length >= MAX_QUEUE) {
        const dropped = c.queue.shift()!;
        c.queue[0]!.act.push(...dropped.act);
      }
      c.queue.push({ input, act: act ?? [] });
    }
  }

  private disconnect(c: Client): void {
    this.clients.delete(c);
    if (c.name !== null) console.log(`[room ${this.id}] 나감: ${c.name} (${clientLabel(c.client)}) — 접속 중 ${this.humans().length}명`);
    if (this.match && c.playerId !== null) {
      const p = this.match.players[c.playerId - 1];
      if (p && p.life !== 'dead') {
        p.bot = true;
        p.brain = createBrain(this.match, p);
        p.brain.tx = p.x;
        p.brain.tz = p.z;
      }
    }
    if (c.id === this.hostId) this.hostId = this.humans()[0]?.id ?? null; // 방장이 나가면 다음 사람
    if (this.humans().length === 0) {
      this.countdown = null;
      if (this.state !== 'lobby') this.toLobby();
    }
    this.checkAllReady(); // 준비 안 한 사람이 나가면 남은 사람이 모두 준비일 수 있다 (RC-102)
    this.broadcastLobby();
    if (this.clients.size === 0) this.onEmpty?.();
  }

  /** 대기실의 사람이 모두 준비하면 곧바로(readyCountdownSec 뒤) 시작. 한 명이라도 준비 전이면 카운트를 멈춘다 (RC-102 — 자동 시작 없음) */
  private checkAllReady(): void {
    if (this.state !== 'lobby' || this.isPrivate) return;
    const humans = this.humans();
    if (humans.length > 0 && humans.every((c) => c.ready)) this.countdown = Math.min(this.countdown ?? this.data.match.readyCountdownSec, this.data.match.readyCountdownSec);
    else this.countdown = null;
  }

  private lobbyState(c: Client): LobbyState {
    const p = this.match && c.playerId !== null ? this.match.players[c.playerId - 1] : undefined;
    if (p) return p.life === 'dead' ? 'dead' : 'alive';
    return c.ready ? 'ready' : 'waiting';
  }

  private lobbyInfo(): ServerMsg {
    const m = this.match;
    let match: LobbyInfo['match'] = null;
    if (m) {
      const alive = m.players.filter((p) => p.life !== 'dead');
      const aliveHumans = alive.filter((p) => !p.bot).length;
      match = { time: Math.floor(m.time), aliveHumans, aliveBots: alive.length - aliveHumans, ended: m.phase === 'ended' };
    }
    return {
      t: 'lobby',
      players: this.humans().map((c) => ({ id: c.id, name: c.name!, state: this.lobbyState(c), ...(c.client ? { client: c.client } : {}) })),
      countdown: this.countdown === null ? null : Math.ceil(this.countdown),
      matchRunning: this.state !== 'lobby',
      room: this.id,
      ...(this.code ? { friend: { code: this.code, hostId: this.hostId, bots: this.fillBots } } : {}),
      ...(this.state === 'lobby' && this.holdReason() ? { hold: this.holdReason()! } : {}),
      maxPlayers: this.data.match.maxPlayers,
      match,
    };
  }

  private broadcastLobby(): void {
    const msg = this.lobbyInfo();
    for (const c of this.clients) if (c.name !== null) this.send(c, msg);
  }

  private sendStart(c: Client): void {
    const m = this.match!;
    this.send(c, {
      t: 'start',
      seed: m.seed,
      // 접속 환경은 경기 시작 때 기록한 것 (나중에 나가서 봇이 이어받아도 원래 사람의 기기를 보여 준다)
      roster: m.players.map((p) => this.rosterEntry(p.id)),
      // 좌표는 cm 까지만 (시작 메시지가 아이템 수천 개라 크다)
      items: m.items.map((it) => ({ ...it, x: Math.round(it.x * 100) / 100, z: Math.round(it.z * 100) / 100, y: Math.round(it.y * 100) / 100 })),
      you: c.playerId,
      plane: [m.plane.x0, m.plane.z0, m.plane.x1, m.plane.z1],
      ...(m.ufos.length ? { ufos: m.ufos.map((u) => ({ ...u })) } : {}),
      ...(m.vehicles.length ? { vehicles: vehicleList(m) } : {}),
      // 이미 터진 가스통 (경기 중에 들어온 사람·관전자 — 화면이 같은 시드로 놓은 통에서 뺀다)
      ...(m.barrels.some((b) => !b.alive) ? { barrelsGone: m.barrels.filter((b) => !b.alive).map((b) => b.id) } : {}),
      // 지금 헬멧을 쓴 사람 (G2c-2a — 쓰는 순간의 helmet 사건을 못 받은 사람용)
      ...(wornHelmets(m).length ? { helmets: wornHelmets(m) } : {}),
    });
  }

  private rosterEntry(id: number): RosterInfo {
    const p = this.match!.players[id - 1]!;
    const ci = this.matchClients[p.id - 1];
    const skin = this.matchSkins[p.id - 1];
    const character = this.matchCharacters[p.id - 1];
    return { id: p.id, name: p.name, color: p.color, bot: p.bot, ...(ci ? { client: ci } : {}), ...(skin ? { skin } : {}), ...(character ? { character } : {}), ...(p.fistTrait ? { fist: p.fistTrait } : {}) };
  }

  /** 회원이 장착한 스킨 (기본 스킨·게스트는 null) */
  private skinOf(accountId: number | null): string | null {
    const acc = accountId !== null ? this.auth?.accountById(accountId) : undefined;
    const skin = acc ? equippedSkin(acc) : null;
    return skin && skin !== this.data.economy.defaultSkin ? skin : null;
  }

  /** 회원이 고른 캐릭터 (안 고름·게스트는 null, RC-173) */
  private characterFor(accountId: number | null): string | null {
    const acc = accountId !== null ? this.auth?.accountById(accountId) : undefined;
    return (acc && chosenCharacter(acc)) || null;
  }

  private startMatch(): void {
    const data = this.data;
    const humans = this.humans().slice(0, data.match.maxPlayers);
    const roster = humans.map((c) => ({ name: c.name!, bot: false }));
    const bots = this.botsOn() ? botTarget(data.match.maxPlayers - roster.length, this.botsElsewhere(), data.match.botBudget, data.match.minRoomBots) : 0;
    for (let n = 1; n <= bots; n++) roster.push({ name: botName(data, n), bot: true });
    // 미리 만든 경기가 있고 설정이 그대로면 그걸 쓴다 (RC-080)
    const pre = this.prepared && this.prepared.data === data ? this.prepared.match : prepareMatch(randomInt(1, 2 ** 31), data);
    this.prepared = null;
    this.match = addRoster(pre, roster);
    this.matchStartedAt = Date.now();
    this.matchHumans = humans.length;
    this.watchBrains(this.match);
    if (gearOn(this.match)) {
      // 바닥 생성 규칙 점검 (§1.4): 어기면 경고만 (경기는 그대로)
      const lr = lootReport(this.match);
      if (lr.problems.length) console.warn(`[room ${this.id}] 바닥 아이템 규칙 경고: ${lr.problems.join(', ')}`);
    }
    this.matchClients = roster.map((_, i) => humans[i]?.client ?? null);
    this.matchAccounts = roster.map((_, i) => humans[i]?.accountId ?? null);
    this.matchSkins = this.matchAccounts.map((id) => this.skinOf(id));
    this.matchCharacters = this.matchAccounts.map((id) => this.characterFor(id));
    humans.forEach((c, i) => {
      c.playerId = i + 1;
      c.queue = [];
      c.ack = 0;
    });
    for (const c of this.clients) c.ready = false;
    this.setState('match');
    this.countdown = null;
    this.tickCount = 0;
    for (const c of humans) this.sendStart(c);
    this.broadcastLobby();
    const apps = humans.filter((c) => c.client?.kind === 'app').length;
    const mobiles = humans.filter((c) => c.client?.device === 'mobile').length;
    console.log(`[room ${this.id}] 매치 시작: 사람 ${humans.length}명(웹 ${humans.length - apps} · 앱 ${apps}, 모바일 ${mobiles}) + 봇 ${roster.length - humans.length}명, 시드 ${this.match.seed}`);
  }

  /** 이번 경기에 빈 자리를 봇으로 채우나: 서버 설정(match.fillWithBots)과 친구 방 선택 둘 다 */
  /** 다른 방에 살아 있는 봇 수 (RoomManager 가 연결, RC-080) */
  botsElsewhere: () => number = () => 0;

  /** 이 방에 살아 있는 봇 수 (경기 중일 때만) */
  liveBots(): number {
    return this.state === 'match' && this.match ? this.match.players.reduce((n, p) => n + (p.bot && p.life !== 'dead' ? 1 : 0), 0) : 0;
  }

  /** 대기실 카운트다운이 돌기 시작하면 무거운 경기 생성(섬·아이템)을 미리 해 둔다 (RC-080 — 무료 서버에서 수송기 시작 2초 멈춤 방지) */
  private prepare(): void {
    if (this.prepared && this.prepared.data === this.data) return;
    const t0 = performance.now();
    this.prepared = { data: this.data, match: prepareMatch(randomInt(1, 2 ** 31), this.data) };
    console.log(`[room ${this.id}] 다음 경기 미리 생성 ${(performance.now() - t0).toFixed(0)}ms`);
  }

  private botsOn(): boolean {
    return this.data.match.fillWithBots && this.fillBots;
  }

  /** 회원에게 경기 보상(코인) 지급. 중간에 나갔어도 최종 순위로 받는다 */
  private giveRewards(rows: ReturnType<typeof results>): void {
    if (!this.auth) return;
    const m = this.match;
    const now = Date.now();
    const entries = [];
    for (const row of rows) {
      const accountId = this.matchAccounts[row.id - 1];
      if (accountId === null || accountId === undefined) continue;
      const survived = m?.players[row.id - 1]?.outAt ?? 0;
      const r = matchReward(m?.data.economy ?? this.data.economy, row.placement, row.kills, survived);
      entries.push({
        reward: r,
        name: row.name,
        // 경기 기록 (RC-040): 판수·순위·처치·딜·생존 시간 — 회원만. RC-063 부터 DB 면 jr_match_results·코인 원장에도
        result: { accountId, placement: row.placement, kills: row.kills, damage: Math.round(row.damage), survivedSec: Math.round(survived), coins: r.total, skin: this.matchSkins[row.id - 1] ?? null },
        record: { at: now, placement: row.placement, players: m?.players.length ?? 0, kills: row.kills, damage: Math.round(row.damage), survivedSec: Math.round(survived), coins: r.total },
        rewardMeta: { participation: r.participation, kills: r.kills, placement: r.placement },
      });
    }
    if (entries.length === 0) return;
    const winner = m?.winner ? (this.matchAccounts[m.winner - 1] ?? null) : null;
    const balances = this.auth.finishMatch(
      {
        seed: m?.seed ?? 0,
        startedAt: this.matchStartedAt || now,
        endedAt: now,
        humanCount: this.matchHumans,
        botCount: Math.max(0, (m?.players.length ?? 0) - this.matchHumans),
        endReason: m?.endReason ?? null,
        winnerAccountId: winner,
      },
      entries,
    );
    for (const e of entries) {
      const id = e.result.accountId;
      const total = balances.get(id) ?? 0;
      console.log(`[room ${this.id}] 보상: ${e.name} #${e.result.placement} 처치 ${e.result.kills} ${e.result.survivedSec}초 → +${e.reward.total} (잔액 ${total})`);
      for (const c of this.clients) if (c.accountId === id) this.send(c, { t: 'reward', coins: e.reward.total, participation: e.reward.participation, kills: e.reward.kills, placement: e.reward.placement, total });
    }
  }

  private toLobby(): void {
    this.setState('lobby');
    this.match = null;
    for (const c of this.clients) {
      c.playerId = null;
      c.queue = [];
    }
    this.countdown = null; // 자동 시작 없음 (RC-102) — 모두 준비하면 checkAllReady 가 짧은 카운트를 건다
    this.checkAllReady();
    this.broadcastLobby();
  }

  private update(): void {
    const now = performance.now();
    const rawElapsed = (now - this.last) / 1000;
    const elapsed = Math.min(0.25, rawElapsed);
    if (rawElapsed > 0.25 && this.state === 'match') perf.stall(); // 서버가 밀려 경기 시간이 잘림 (RC-078)
    this.last = now;

    if (this.state === 'lobby') {
      if (this.countdown !== null) {
        this.countdown = Math.max(0, this.countdown - elapsed);
        // 서버 업데이트를 기다리는 중이면 0 에서 멈춘다 (RC-068) — 풀리면 바로 시작
        if (this.countdown > 0.5) this.prepare();
        if (this.countdown <= 0 && !this.holdReason()) this.startMatch();
        else if (now - this.lobbySent > 1000) {
          this.lobbySent = now;
          this.broadcastLobby();
        }
      }
      return;
    }
    // 경기 중에도 대기실 사람들에게 진행 상황을 1초마다 알린다
    if (now - this.lobbySent > 1000) {
      this.lobbySent = now;
      this.broadcastLobby();
    }
    if (this.state === 'post') {
      this.postTimer -= elapsed;
      if (this.postTimer <= 0) this.toLobby();
      return;
    }
    this.accumulator += elapsed;
    while (this.accumulator >= this.dt && this.state === 'match') {
      this.accumulator -= this.dt;
      const t0 = performance.now();
      this.tick();
      perf.tick(performance.now() - t0);
    }
  }

  private tick(): void {
    const m = this.match!;
    for (const c of this.clients) {
      if (c.playerId === null) continue;
      const p = m.players[c.playerId - 1];
      if (!p || p.bot) continue;
      p.rtt = c.rtt; // 지연 보정 상한 (RC-059)
      const q = c.queue.shift();
      if (q) {
        p.input = q.input;
        p.actions.push(...q.act);
        c.ack = q.input.seq;
      }
    }
    stepMatch(m, this.dt);
    this.tickCount++;
    // 주운 장비의 정체는 주운 사람에게만 (RC-062) — 스냅숏과 따로, 그 사람 연결로만
    for (const r of drainGearReveals(m)) {
      for (const c of this.clients) if (c.playerId === r.to) this.send(c, { t: 'gear', kind: r.kind, ref: r.ref, trait: r.trait });
    }
    const ended = m.phase === 'ended';
    if (this.tickCount % this.snapEvery === 0 || ended) {
      // 공통 부분은 한 번만 문자열로 (RC-080 — 사람마다 다시 만들지 않음), 사람마다 me 만 붙인다
      const baseText = JSON.stringify(buildSnapshot(m, drainEvents(m)));
      for (const c of this.clients) {
        const p = c.playerId !== null ? m.players[c.playerId - 1] : undefined;
        this.sendText(c, p ? `${baseText.slice(0, -1)},"me":${JSON.stringify(selfState(p, c.ack, m))}}` : baseText, true);
      }
    }
    if (ended) {
      const rows = results(m);
      const msg: ServerMsg = { t: 'end', winner: m.winner, reason: m.endReason ?? 'last', results: rows };
      for (const c of this.clients) this.send(c, msg);
      this.giveRewards(rows);
      this.setState('post');
      this.postTimer = DATA.match.postMatchSec;
      if (this.playing().length === 0) this.toLobby();
      console.log(`[room ${this.id}] 매치 종료(${m.endReason}): 우승 ${m.players[(m.winner ?? 0) - 1]?.name ?? '없음'}, ${m.time.toFixed(0)}초`);
    }
  }
}
