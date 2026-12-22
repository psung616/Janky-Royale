import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import { DATA } from '../../src/core/data.ts';
import { PROTOCOL_VERSION, type ServerMsg } from '../../src/core/protocol.ts';
import type { AuthService } from '../../server/auth/service.ts';
import { Room } from '../../server/room.ts';
import { chooseRoom, RoomManager, type RoomLike } from '../../server/rooms.ts';

/** ws 흉내: 서버가 보낸 메시지를 모은다 */
class FakeWs extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  sent: ServerMsg[] = [];
  send(s: string): void {
    this.sent.push(JSON.parse(s) as ServerMsg);
  }
  close(): void {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.emit('close');
  }
  hello(name: string): void {
    this.emit('message', Buffer.from(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, client: { kind: 'web', device: 'pc' } })));
  }
  last<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> | undefined {
    return [...this.sent].reverse().find((m) => m.t === t) as Extract<ServerMsg, { t: T }> | undefined;
  }
}
const asWs = (f: FakeWs) => f as unknown as WebSocket;

function fake(over: Partial<RoomLike> & { id: string }): RoomLike & { id: string } {
  return { isPrivate: false, phase: 'lobby', humanCount: 0, matchTime: null, lobbyHasRoom: () => false, planeSeatOpen: () => false, ...over };
}

const pick = (r: 'new' | 'full' | { id: string }) => (typeof r === 'string' ? r : r.id);

describe('빠른 매칭 방 고르기 (RC-066)', () => {
  it('대기실에 자리가 있으면 사람이 가장 많은 대기실', () => {
    const a = fake({ id: 'a', humanCount: 1, lobbyHasRoom: () => true });
    const b = fake({ id: 'b', humanCount: 3, lobbyHasRoom: () => true });
    const c = fake({ id: 'c', phase: 'match', planeSeatOpen: () => true });
    expect(pick(chooseRoom([a, b, c], 3))).toBe('b');
  });
  it('대기실이 없으면 수송기가 날고 있는 방', () => {
    const a = fake({ id: 'a', phase: 'match', matchTime: 200 });
    const b = fake({ id: 'b', phase: 'match', matchTime: 5, planeSeatOpen: () => true });
    expect(pick(chooseRoom([a, b], 3))).toBe('b');
  });
  it('들어갈 곳이 없고 방 수가 한도 아래면 새 방(null)', () => {
    const a = fake({ id: 'a', phase: 'match', matchTime: 200 });
    expect(chooseRoom([a], 3)).toBe('new');
    expect(chooseRoom([], 3)).toBe('new');
  });
  it('방 수가 한도면 결과 화면 방 → 가장 오래 진행된 경기 방에서 기다림', () => {
    const a = fake({ id: 'a', phase: 'match', matchTime: 100 });
    const b = fake({ id: 'b', phase: 'match', matchTime: 400 });
    expect(pick(chooseRoom([a, b], 2))).toBe('b');
    const c = fake({ id: 'c', phase: 'post' });
    expect(pick(chooseRoom([a, b, c], 3))).toBe('c');
  });
  it('친구 방에는 넣지 않고, 친구 방만 꽉 차 있으면 full (RC-067)', () => {
    const f = fake({ id: 'f', isPrivate: true, humanCount: 2, lobbyHasRoom: () => true, planeSeatOpen: () => true });
    expect(chooseRoom([f], 3)).toBe('new');
    expect(chooseRoom([f], 1)).toBe('full');
    const a = fake({ id: 'a', phase: 'match', matchTime: 9 });
    expect(pick(chooseRoom([f, a], 2))).toBe('a');
  });
  it('한도는 최소 1', () => {
    const a = fake({ id: 'a', phase: 'match', matchTime: 1 });
    expect(pick(chooseRoom([a], 0))).toBe('a');
  });
});

describe('방 여러 개 (RC-066)', () => {
  const opened: { dispose(): void }[] = [];
  afterEach(() => {
    for (const r of opened.splice(0)) r.dispose();
  });

  it('대기실 방이 있으면 같은 방, 사람이 모두 나가면 방을 닫는다', () => {
    const mgr = new RoomManager();
    const a = new FakeWs();
    const b = new FakeWs();
    mgr.connect(asWs(a));
    mgr.connect(asWs(b));
    a.hello('가');
    b.hello('나');
    expect(mgr.roomCount).toBe(1);
    expect(a.last('lobby')?.room).toBe(1);
    expect(b.last('lobby')?.players.length).toBe(2);
    expect(mgr.stats().humans).toBe(2);
    expect(a.last('welcome')!.id).not.toBe(b.last('welcome')!.id);
    a.close();
    b.close();
    expect(mgr.roomCount).toBe(0);
  });

  it('버전이 다르면 방에 넣지 않는다', () => {
    const mgr = new RoomManager();
    const a = new FakeWs();
    mgr.connect(asWs(a));
    a.emit('message', Buffer.from(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION - 1, name: '옛날', client: { kind: 'web', device: 'pc' } })));
    expect(mgr.roomCount).toBe(0);
    expect(a.last('error')).toBeTruthy();
  });

  it('경기가 수송기 단계를 지나면 새 방, 한도에 닿으면 기다리는 방으로', () => {
    const mgr = new RoomManager(null, { current: () => ({ ...DATA, match: { ...DATA.match, maxRooms: 2 } }) });
    const rooms = (mgr as unknown as { rooms: Room[] }).rooms;
    const join = (name: string) => {
      const w = new FakeWs();
      mgr.connect(asWs(w));
      w.hello(name);
      return w;
    };
    const a = join('가');
    // 방 1 경기를 시작하고 수송기를 다 지나게 한다
    const r1 = rooms[0]!;
    (r1 as unknown as { startMatch(): void }).startMatch();
    const m1 = (r1 as unknown as { match: { plane: { t: number; duration: number } } }).match;
    m1.plane.t = m1.plane.duration;
    expect(r1.planeSeatOpen()).toBe(false);
    const b = join('나');
    expect(mgr.roomCount).toBe(2);
    expect(b.last('lobby')?.room).toBe(2);
    const r2 = rooms[1]!;
    (r2 as unknown as { startMatch(): void }).startMatch();
    (r2 as unknown as { match: { plane: { t: number; duration: number } } }).match.plane.t = 1e9;
    const c = join('다');
    expect(mgr.roomCount).toBe(2); // 한도 2
    expect(c.last('lobby')?.matchRunning).toBe(true);
    expect(c.last('start')).toBeUndefined(); // 기다리기만 (관전은 버튼으로)
    for (const w of [a, b, c]) w.close();
    expect(mgr.roomCount).toBe(0);
  });

  it('수송기가 날고 있으면 늦게 온 사람이 봇 자리를 이어받는다', () => {
    const room = new Room(null, undefined, 7);
    opened.push(room);
    const a = new FakeWs();
    room.adopt(asWs(a), 1, { t: 'hello', v: PROTOCOL_VERSION, name: '먼저', client: { kind: 'web', device: 'pc' } });
    (room as unknown as { startMatch(): void }).startMatch();
    expect(a.last('start')?.you).toBe(1);
    expect(room.planeSeatOpen()).toBe(true);
    const b = new FakeWs();
    room.adopt(asWs(b), 2, { t: 'hello', v: PROTOCOL_VERSION, name: '늦게', client: { kind: 'app', device: 'mobile' } });
    const start = b.last('start')!;
    expect(start.you).toBe(DATA.match.maxPlayers); // 번호가 가장 큰 봇 자리
    const mine = start.roster.find((r) => r.id === start.you)!;
    expect(mine).toMatchObject({ name: '늦게', bot: false, client: { kind: 'app', device: 'mobile' } });
    // 먼저 온 사람 화면에도 알린다
    expect(a.last('roster')?.entry).toMatchObject({ id: start.you, name: '늦게', bot: false });
    const m = (room as unknown as { match: { players: { bot: boolean; brain: unknown; name: string }[] } }).match;
    expect(m.players[start.you! - 1]).toMatchObject({ bot: false, brain: null, name: '늦게' });
    expect(room.stats().humans).toBe(2);
  });

  it('고른 캐릭터가 명단에 실린다 — 시작한 사람·수송기에 합류한 사람 모두, 안 고르면 없음 (RC-173)', () => {
    const accounts: Record<string, { id: number; nickname: string; skins: string[]; skin: string; character: string }> = {
      a: { id: 1, nickname: '가회원', skins: ['hoodie'], skin: 'hoodie', character: 'f2' },
      b: { id: 2, nickname: '나회원', skins: [], skin: '', character: 'm6' },
      c: { id: 3, nickname: '다회원', skins: [], skin: '', character: '' },
    };
    const auth = { accountFor: (t: string) => accounts[t], accountById: (id: number) => Object.values(accounts).find((x) => x.id === id) } as unknown as AuthService;
    const room = new Room(auth, undefined, 8);
    opened.push(room);
    const join = (id: number, token: string) => {
      const w = new FakeWs();
      room.adopt(asWs(w), id, { t: 'hello', v: PROTOCOL_VERSION, name: 'x', token, client: { kind: 'web', device: 'pc' } });
      return w;
    };
    const a = join(1, 'a');
    const c = join(2, 'c');
    (room as unknown as { startMatch(): void }).startMatch();
    const roster = c.last('start')!.roster;
    expect(roster[0]).toMatchObject({ name: '가회원', skin: 'hoodie', character: 'f2' });
    expect(roster[1]!.name).toBe('다회원');
    expect(roster.slice(1).some((r) => 'character' in r)).toBe(false);
    const b = join(3, 'b');
    expect(a.last('roster')?.entry).toMatchObject({ id: b.last('start')!.you, name: '나회원', character: 'm6' });
  });

  it('비행이 8초도 안 남았으면 이어 타지 않는다', () => {
    const room = new Room(null, undefined, 1);
    opened.push(room);
    const a = new FakeWs();
    room.adopt(asWs(a), 1, { t: 'hello', v: PROTOCOL_VERSION, name: '먼저', client: { kind: 'web', device: 'pc' } });
    (room as unknown as { startMatch(): void }).startMatch();
    const pl = (room as unknown as { match: { plane: { t: number; duration: number } } }).match.plane;
    pl.t = pl.duration - 7;
    expect(room.planeSeatOpen()).toBe(false);
  });

  it('여러 방 통계를 합친다 (어드민·/api/status)', () => {
    const mgr = new RoomManager(null, { current: () => ({ ...DATA, match: { ...DATA.match, maxRooms: 3 } }) });
    expect(mgr.stats()).toMatchObject({ humans: 0, rooms: 0, state: 'lobby', matchTime: null });
    expect(mgr.matchRunning).toBe(false);
    expect(mgr.maxRooms).toBe(3);
  });

  it('친구 방: 만들기 → 코드로 참가 → 방장 시작 (RC-067)', () => {
    const mgr = new RoomManager();
    const host = new FakeWs();
    mgr.connect(asWs(host));
    host.emit('message', Buffer.from(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: '방장', client: { kind: 'web', device: 'pc' }, join: { mode: 'create', bots: false } })));
    const fr = host.last('lobby')!.friend!;
    expect(fr.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(fr.hostId).toBe(host.last('welcome')!.id);
    expect(fr.bots).toBe(false);
    expect(host.last('lobby')!.countdown).toBeNull(); // 카운트다운 없이 방장을 기다림
    // 빠른 매칭은 친구 방에 들어가지 않는다
    const q = new FakeWs();
    mgr.connect(asWs(q));
    q.hello('모르는사람');
    expect(q.last('lobby')!.friend).toBeUndefined();
    expect(mgr.roomCount).toBe(2);
    // 봇 없이 혼자면 시작 못 함
    host.emit('message', Buffer.from(JSON.stringify({ t: 'begin' })));
    expect(host.last('notice')).toBeTruthy();
    expect(host.last('lobby')!.countdown).toBeNull();
    // 친구가 소문자·공백 섞인 코드로 참가
    const friend = new FakeWs();
    mgr.connect(asWs(friend));
    friend.emit('message', Buffer.from(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: '친구', client: { kind: 'web', device: 'mobile' }, join: { mode: 'code', code: fr.code.toLowerCase().slice(0, 3) + ' ' + fr.code.slice(3) } })));
    expect(friend.last('lobby')!.friend!.code).toBe(fr.code);
    expect(friend.last('lobby')!.players.length).toBe(2);
    // 방장 아닌 사람의 시작·봇 설정은 무시
    friend.emit('message', Buffer.from(JSON.stringify({ t: 'roomBots', bots: true })));
    expect(friend.last('lobby')!.friend!.bots).toBe(false);
    host.emit('message', Buffer.from(JSON.stringify({ t: 'begin' })));
    expect(host.last('lobby')!.countdown).toBe(DATA.match.readyCountdownSec);
    // 방장이 나가면 친구가 방장
    host.close();
    expect(friend.last('lobby')!.friend!.hostId).toBe(friend.last('welcome')!.id);
    friend.close();
    q.close();
    expect(mgr.roomCount).toBe(0);
  });

  it('친구 방: 없는 코드·한도 초과는 오류, 같은 접속으로 다시 시도 가능 (RC-067)', () => {
    const mgr = new RoomManager(null, { current: () => ({ ...DATA, match: { ...DATA.match, maxRooms: 1 } }) });
    const a = new FakeWs();
    mgr.connect(asWs(a));
    a.emit('message', Buffer.from(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: '가', client: { kind: 'web', device: 'pc' }, join: { mode: 'code', code: 'ZZZZZZ' } })));
    expect(a.last('error')!.message).toContain('없는 방 코드');
    expect(mgr.roomCount).toBe(0);
    a.hello('가'); // 같은 연결로 빠른 매칭
    expect(mgr.roomCount).toBe(1);
    const b = new FakeWs();
    mgr.connect(asWs(b));
    b.emit('message', Buffer.from(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: '나', client: { kind: 'web', device: 'pc' }, join: { mode: 'create', bots: true } })));
    expect(b.last('error')!.message).toContain('방을 더 만들 수 없습니다');
    a.close();
  });

  it('친구 방: 봇 채우기를 끄면 사람만으로 경기 (RC-067)', () => {
    const room = new Room(null, undefined, 1, { code: 'ABCDEF', bots: false });
    opened.push(room);
    const ws = [new FakeWs(), new FakeWs()];
    ws.forEach((w, i) => room.adopt(asWs(w), i + 1, { t: 'hello', v: PROTOCOL_VERSION, name: `사람${i}`, client: { kind: 'web', device: 'pc' } }));
    (room as unknown as { startMatch(): void }).startMatch();
    expect(ws[0]!.last('start')!.roster.length).toBe(2);
    expect(room.planeSeatOpen()).toBe(false); // 이어받을 봇이 없다
  });

  it('새 경기 시작 멈춤: 카운트다운이 0 에서 멈추고 대기실에 이유를 보낸다, 풀면 시작 (RC-068)', async () => {
    const mgr = new RoomManager();
    const a = new FakeWs();
    mgr.connect(asWs(a));
    a.hello('가');
    const room = (mgr as unknown as { rooms: Room[] }).rooms[0]!;
    mgr.holdStarts('업데이트 대기');
    expect(a.last('lobby')!.hold).toBe('업데이트 대기');
    (room as unknown as { countdown: number }).countdown = 0.01;
    await new Promise((r) => setTimeout(r, 120));
    expect(room.phase).toBe('lobby');
    expect(a.last('start')).toBeUndefined();
    expect(mgr.roomList()[0]).toMatchObject({ id: 1, code: null, state: 'lobby', humans: 1, names: ['가'], countdown: 0 });
    mgr.holdStarts(null);
    await new Promise((r) => setTimeout(r, 120));
    expect(room.phase).toBe('match');
    expect(a.last('start')?.you).toBe(1);
    expect(mgr.roomList()[0]).toMatchObject({ state: 'match', aliveHumans: 1 });
    a.close();
  });

  it('방별 현황: 친구 방 코드·방장 (RC-068)', () => {
    const mgr = new RoomManager();
    const h1 = new FakeWs();
    mgr.connect(asWs(h1));
    h1.emit('message', Buffer.from(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: '왕', client: { kind: 'web', device: 'pc' }, join: { mode: 'create', bots: false } })));
    const s = mgr.roomList()[0]!;
    expect(s.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(s).toMatchObject({ host: '왕', bots: false, humans: 1, matchTime: null });
    h1.close();
  });
});

describe('대기실 자동 시작 없음 (RC-102)', () => {
  it('모두 준비해야 카운트가 생기고, 한 명이 취소하거나 준비 안 한 사람이 오면 멈춘다', () => {
    const mgr = new RoomManager();
    const a = new FakeWs();
    mgr.connect(asWs(a));
    a.hello('가');
    expect(a.last('lobby')!.countdown).toBeNull(); // 들어와도 자동 카운트 없음
    const ready = (w: FakeWs, v: boolean) => w.emit('message', Buffer.from(JSON.stringify({ t: 'ready', ready: v })));
    ready(a, true);
    expect(a.last('lobby')!.countdown).toBe(DATA.match.readyCountdownSec);
    const b = new FakeWs();
    mgr.connect(asWs(b));
    b.hello('나');
    expect(b.last('lobby')!.players.length).toBe(2);
    expect(a.last('lobby')!.countdown).toBeNull(); // 준비 안 한 사람이 들어옴 → 멈춤
    ready(b, true);
    expect(a.last('lobby')!.countdown).toBe(DATA.match.readyCountdownSec);
    ready(a, false);
    expect(a.last('lobby')!.countdown).toBeNull(); // 준비 취소 → 멈춤
    b.close(); // 준비한 사람이 나가도 남은 a 는 준비 전이라 그대로 멈춤
    expect(a.last('lobby')!.countdown).toBeNull();
    a.close();
  });
});
