import { describe, expect, it } from 'vitest';
import { DATA, type GameData } from '../../src/core/data.ts';
import { createMatch, drainEvents, forfeitPlayer, queueInv, stepMatch, wornHelmets, type GameEvent, type Match, type Player } from '../../src/core/match.ts';

/** 헬멧 쓰기·벗기 사건 (G2c-2a, RC-158) — 머리 위 모양을 모두의 화면에 그리려고 */
const dt = 1 / DATA.match.tickRate;

function arena(gear = true): { m: Match; me: Player; other: Player } {
  const d = structuredClone(DATA) as GameData;
  d.match.features = { ...d.match.features, gear };
  const m = createMatch(5, [{ name: '나', bot: false }, { name: '남', bot: false }], d);
  const [me, other] = m.players as [Player, Player];
  for (const p of [me, other]) {
    p.life = 'ground';
    p.alt = 0;
    p.hp = 100;
    p.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false };
  }
  me.x = 0;
  me.z = 0;
  other.x = 60;
  other.z = 60;
  m.phase = 'playing';
  m.items = [];
  m.traits.clear();
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  drainEvents(m);
  return { m, me, other };
}

const helmetEvents = (m: Match) => drainEvents(m).filter((e): e is Extract<GameEvent, { e: 'helmet' }> => e.e === 'helmet');

function pickHelmet(m: Match, p: Player, id: number, trait: string): void {
  m.items.push({ id, kind: 'helmet', ref: 'helmet', amount: 1, x: p.x + 0.5, z: p.z, y: 0 });
  m.traits.set(id, trait);
  p.actions.push('pickup');
  for (let i = 0; i < 20; i++) stepMatch(m, dt);
}

describe('헬멧 사건 (G2c-2a)', () => {
  it('주우면 모두에게 쓰기 사건(특성 포함), 바꿔 쓰면 새 특성으로 한 번 더', () => {
    const { m, me } = arena();
    pickHelmet(m, me, 900, 'helmet.pot');
    expect(helmetEvents(m)).toEqual([{ e: 'helmet', id: me.id, on: true, t: 'helmet.pot' }]);
    pickHelmet(m, me, 901, 'helmet.party_hat');
    expect(helmetEvents(m)).toEqual([{ e: 'helmet', id: me.id, on: true, t: 'helmet.party_hat' }]);
    expect(me.helmetTrait).toBe('helmet.party_hat');
  });

  it('가방에서 버리면 벗기 사건', () => {
    const { m, me } = arena();
    pickHelmet(m, me, 900, 'helmet.golden');
    helmetEvents(m);
    queueInv(me, { op: 'drop', slot: 'helmet' });
    stepMatch(m, dt);
    expect(helmetEvents(m)).toEqual([{ e: 'helmet', id: me.id, on: false }]);
    expect(me.helmet).toBeNull();
  });

  it('죽거나 나가면 벗기 사건, 헬멧이 없던 사람은 사건 없음', () => {
    const { m, me, other } = arena();
    pickHelmet(m, me, 900, 'helmet.safety');
    helmetEvents(m);
    forfeitPlayer(m, me);
    forfeitPlayer(m, other);
    stepMatch(m, dt);
    expect(helmetEvents(m)).toEqual([{ e: 'helmet', id: me.id, on: false }]);
  });

  it('시작 메시지 목록 = 살아서 헬멧을 쓴 사람만', () => {
    const { m, me, other } = arena();
    expect(wornHelmets(m)).toEqual([]);
    pickHelmet(m, me, 900, 'helmet.headset');
    expect(wornHelmets(m)).toEqual([[me.id, 'helmet.headset']]);
    other.helmet = 'helmet';
    other.helmetTrait = 'helmet.pot';
    other.life = 'dead';
    expect(wornHelmets(m)).toEqual([[me.id, 'helmet.headset']]);
  });

  it('장비 스위치가 꺼지면 헬멧이 안 나와 사건도 없다', () => {
    const { m } = arena(false);
    for (let i = 0; i < 30; i++) stepMatch(m, dt);
    expect(helmetEvents(m)).toEqual([]);
  });
});
