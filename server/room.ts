/**
 * 방 하나: 로비 → 매치 → 결과 → 로비 순환. 매치는 서버 권위로 고정 틱 진행한다.
 * 빈 자리는 봇으로 채우고, 매치 중 연결이 끊긴 사람은 봇이 이어받는다.
 */
import { randomInt } from 'node:crypto';
import type { WebSocket } from 'ws';
import { botName, DATA } from '../src/core/data.ts';
import { createBrain } from '../src/core/bots.ts';
import { createMatch, drainEvents, forfeitPlayer, stepMatch, type Action, type Match, type PlayerInput } from '../src/core/match.ts';
import { equippedSkin, type AuthService } from './auth/service.ts';
import { matchReward } from '../src/core/economy.ts';
import { buildSnapshot, parseClientMsg, PROTOCOL_VERSION, results, selfState, type LobbyInfo, type ClientInfo, type LobbyState, type ServerMsg } from '../src/core/protocol.ts';

interface QueuedInput {
  input: PlayerInput;
  act: Action[];
}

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
}

/** 서버 로그용 접속 환경 글자: 예) '앱·모바일' */
export function clientLabel(ci: ClientInfo | null): string {
  if (!ci) return '알 수 없음';
  return `${ci.kind === 'app' ? '앱' : '웹'}·${ci.device === 'mobile' ? '모바일' : 'PC'}`;
}

const MAX_QUEUE = 6;

export class Room {
  private readonly clients = new Set<Client>();
  private state: 'lobby' | 'match' | 'post' = 'lobby';
  private countdown: number | null = null;
  private match: Match | null = null;
  private tickCount = 0;
  private accumulator = 0;
  private last = performance.now();
  private postTimer = 0;
  private lobbySent = 0;
  private nextClientId = 1;
  /** 이번 경기 참가자 번호(1부터) → 접속 환경. 봇은 null */
  private matchClients: (ClientInfo | null)[] = [];
  /** 이번 경기 참가자 번호(1부터) → 회원 계정 번호 · 장착 스킨. 게스트·봇은 null */
  private matchAccounts: (number | null)[] = [];
  private matchSkins: (string | null)[] = [];
  private readonly dt = 1 / DATA.match.tickRate;
  private readonly snapEvery = Math.max(1, Math.round(DATA.match.tickRate / DATA.match.snapshotRate));

  private readonly auth: AuthService | null;

  constructor(auth: AuthService | null = null) {
    this.auth = auth;
    setInterval(() => this.update(), 1000 / DATA.match.tickRate / 2);
  }

  connect(ws: WebSocket): void {
    const c: Client = { ws, id: this.nextClientId++, name: null, ready: false, playerId: null, queue: [], ack: 0, client: null, accountId: null };
    this.clients.add(c);
    ws.on('message', (data) => this.onMessage(c, data.toString()));
    ws.on('close', () => this.disconnect(c));
    ws.on('error', () => ws.close());
    this.send(c, { t: 'welcome', v: PROTOCOL_VERSION, id: c.id });
  }

  private send(c: Client, msg: ServerMsg): void {
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(msg));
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
    if (!msg) return;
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
      if (first) console.log(`[room] 접속: ${c.name} (${clientLabel(c.client)}${acc ? `, 회원 ${acc.loginId}` : ', 게스트'}) — 접속 중 ${this.humans().length}명`);
      if (this.state === 'lobby' && this.countdown === null) this.countdown = DATA.match.lobbyCountdownSec;
      this.broadcastLobby();
    } else if (msg.t === 'ready') {
      if (c.name === null) return;
      c.ready = msg.ready;
      this.checkAllReady();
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
    if (c.name !== null) console.log(`[room] 나감: ${c.name} (${clientLabel(c.client)}) — 접속 중 ${this.humans().length}명`);
    if (this.match && c.playerId !== null) {
      const p = this.match.players[c.playerId - 1];
      if (p && p.life !== 'dead') {
        p.bot = true;
        p.brain = createBrain(this.match, p);
        p.brain.tx = p.x;
        p.brain.tz = p.z;
      }
    }
    if (this.humans().length === 0) {
      this.countdown = null;
      if (this.state !== 'lobby') this.toLobby();
    }
    this.broadcastLobby();
  }

  /** 대기실의 사람이 모두 준비하면 곧바로(3초 뒤) 시작 */
  private checkAllReady(): void {
    if (this.state !== 'lobby') return;
    const humans = this.humans();
    if (humans.length > 0 && humans.every((c) => c.ready)) this.countdown = Math.min(this.countdown ?? DATA.match.readyCountdownSec, DATA.match.readyCountdownSec);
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
      maxPlayers: DATA.match.maxPlayers,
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
      roster: m.players.map((p) => {
        const ci = this.matchClients[p.id - 1];
        const skin = this.matchSkins[p.id - 1];
        return { id: p.id, name: p.name, color: p.color, bot: p.bot, ...(ci ? { client: ci } : {}), ...(skin ? { skin } : {}) };
      }),
      // 좌표는 cm 까지만 (시작 메시지가 아이템 수천 개라 크다)
      items: m.items.map((it) => ({ ...it, x: Math.round(it.x * 100) / 100, z: Math.round(it.z * 100) / 100, y: Math.round(it.y * 100) / 100 })),
      you: c.playerId,
      plane: [m.plane.x0, m.plane.z0, m.plane.x1, m.plane.z1],
    });
  }

  private startMatch(): void {
    const humans = this.humans().slice(0, DATA.match.maxPlayers);
    const roster = humans.map((c) => ({ name: c.name!, bot: false }));
    for (let n = 1; DATA.match.fillWithBots && roster.length < DATA.match.maxPlayers; n++) roster.push({ name: botName(DATA, n), bot: true });
    this.match = createMatch(randomInt(1, 2 ** 31), roster, DATA);
    this.matchClients = roster.map((_, i) => humans[i]?.client ?? null);
    this.matchAccounts = roster.map((_, i) => humans[i]?.accountId ?? null);
    this.matchSkins = this.matchAccounts.map((id) => {
      const acc = id !== null ? this.auth?.accountById(id) : undefined;
      const skin = acc ? equippedSkin(acc) : null;
      return skin && skin !== DATA.economy.defaultSkin ? skin : null;
    });
    humans.forEach((c, i) => {
      c.playerId = i + 1;
      c.queue = [];
      c.ack = 0;
    });
    for (const c of this.clients) c.ready = false;
    this.state = 'match';
    this.countdown = null;
    this.tickCount = 0;
    for (const c of humans) this.sendStart(c);
    this.broadcastLobby();
    const apps = humans.filter((c) => c.client?.kind === 'app').length;
    const mobiles = humans.filter((c) => c.client?.device === 'mobile').length;
    console.log(`[room] 매치 시작: 사람 ${humans.length}명(웹 ${humans.length - apps} · 앱 ${apps}, 모바일 ${mobiles}) + 봇 ${roster.length - humans.length}명, 시드 ${this.match.seed}`);
  }

  /** 회원에게 경기 보상(코인) 지급. 중간에 나갔어도 최종 순위로 받는다 */
  private giveRewards(rows: ReturnType<typeof results>): void {
    if (!this.auth) return;
    for (const row of rows) {
      const accountId = this.matchAccounts[row.id - 1];
      if (accountId === null || accountId === undefined) continue;
      const survived = this.match?.players[row.id - 1]?.outAt ?? 0;
      const r = matchReward(DATA.economy, row.placement, row.kills, survived);
      const total = r.total > 0 ? this.auth.grantCoins(accountId, r.total) : (this.auth.accountById(accountId)?.coins ?? 0);
      console.log(`[room] 보상: ${row.name} #${row.placement} 처치 ${row.kills} ${Math.round(survived)}초 → +${r.total} (잔액 ${total})`);
      for (const c of this.clients) if (c.accountId === accountId) this.send(c, { t: 'reward', coins: r.total, participation: r.participation, kills: r.kills, placement: r.placement, total });
    }
  }

  private toLobby(): void {
    this.state = 'lobby';
    this.match = null;
    for (const c of this.clients) {
      c.playerId = null;
      c.queue = [];
    }
    this.countdown = this.humans().length > 0 ? DATA.match.lobbyCountdownSec : null;
    this.checkAllReady();
    this.broadcastLobby();
  }

  private update(): void {
    const now = performance.now();
    const elapsed = Math.min(0.25, (now - this.last) / 1000);
    this.last = now;

    if (this.state === 'lobby') {
      if (this.countdown !== null) {
        this.countdown -= elapsed;
        if (this.countdown <= 0) this.startMatch();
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
      this.tick();
    }
  }

  private tick(): void {
    const m = this.match!;
    for (const c of this.clients) {
      if (c.playerId === null) continue;
      const p = m.players[c.playerId - 1];
      if (!p || p.bot) continue;
      const q = c.queue.shift();
      if (q) {
        p.input = q.input;
        p.actions.push(...q.act);
        c.ack = q.input.seq;
      }
    }
    stepMatch(m, this.dt);
    this.tickCount++;
    const ended = m.phase === 'ended';
    if (this.tickCount % this.snapEvery === 0 || ended) {
      const base = buildSnapshot(m, drainEvents(m));
      for (const c of this.clients) {
        const p = c.playerId !== null ? m.players[c.playerId - 1] : undefined;
        this.send(c, p ? { ...base, me: selfState(p, c.ack) } : base);
      }
    }
    if (ended) {
      const rows = results(m);
      const msg: ServerMsg = { t: 'end', winner: m.winner, reason: m.endReason ?? 'last', results: rows };
      for (const c of this.clients) this.send(c, msg);
      this.giveRewards(rows);
      this.state = 'post';
      this.postTimer = DATA.match.postMatchSec;
      if (this.playing().length === 0) this.toLobby();
      console.log(`[room] 매치 종료(${m.endReason}): 우승 ${m.players[(m.winner ?? 0) - 1]?.name ?? '없음'}, ${m.time.toFixed(0)}초`);
    }
  }
}
