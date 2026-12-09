import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import { DATA } from '../../src/core/data.ts';
import { PROTOCOL_VERSION, type ServerMsg } from '../../src/core/protocol.ts';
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
  return { phase: 'lobby', humanCount: 0, matchTime: null, lobbyHasRoom: () => false, planeSeatOpen: () => false, ...over };
}

describe('빠른 매칭 방 고르기 (RC-066)', () => {
  it('대기실에 자리가 있으면 사람이 가장 많은 대기실', () => {
    const a = fake({ id: 'a', humanCount: 1, lobbyHasRoom: () => true });
    const b = fake({ id: 'b', humanCount: 3, lobbyHasRoom: () => true });
    const c = fake({ id: 'c', phase: 'match', planeSeatOpen: () => true });
    expect(chooseRoom([a, b, c], 3)?.id).toBe('b');
  });
  it('대기실이 없으면 수송기가 날고 있는 방', () => {
    const a = fake({ id: 'a', phase: 'match', matchTime: 200 });
    const b = fake({ id: 'b', phase: 'match', matchTime: 5, planeSeatOpen: () => true });
    expect(chooseRoom([a, b], 3)?.id).toBe('b');
  });
  it('들어갈 곳이 없고 방 수가 한도 아래면 새 방(null)', () => {
    const a = fake({ id: 'a', phase: 'match', matchTime: 200 });
    expect(chooseRoom([a], 3)).toBeNull();
    expect(chooseRoom([], 3)).toBeNull();
  });
  it('방 수가 한도면 결과 화면 방 → 가장 오래 진행된 경기 방에서 기다림', () => {
    const a = fake({ id: 'a', phase: 'match', matchTime: 100 });
    const b = fake({ id: 'b', phase: 'match', matchTime: 400 });
    expect(chooseRoom([a, b], 2)?.id).toBe('b');
    const c = fake({ id: 'c', phase: 'post' });
    expect(chooseRoom([a, b, c], 3)?.id).toBe('c');
  });
  it('한도는 최소 1', () => {
    const a = fake({ id: 'a', phase: 'match', matchTime: 1 });
    expect(chooseRoom([a], 0)?.id).toBe('a');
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
});
