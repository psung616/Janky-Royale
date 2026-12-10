import { describe, expect, it } from 'vitest';
import { botTarget } from '../../server/room.ts';
import { DATA } from '../../src/core/data.ts';
import { addRoster, createMatch, prepareMatch, stepMatch } from '../../src/core/match.ts';

describe('무료 서버 부담 (RC-080)', () => {
  it('봇 수: 빈 자리를 채우되 서버 전체 목표에서 다른 방 봇을 뺀 만큼, 최소 보장', () => {
    expect(botTarget(49, 0, 70, 20)).toBe(49);
    expect(botTarget(49, 40, 70, 20)).toBe(30);
    expect(botTarget(49, 69, 70, 20)).toBe(20);
    expect(botTarget(10, 69, 70, 20)).toBe(10); // 빈 자리보다 많이는 안 넣음
    expect(botTarget(49, 999)).toBe(49); // 목표가 없으면 제한 없음
    expect(botTarget(0, 0, 70, 20)).toBe(0);
  });

  it('미리 만든 경기에 참가자를 넣어도 바로 만든 경기와 똑같다 (결정론)', () => {
    const roster = [{ name: '나', bot: false }, ...Array.from({ length: 29 }, (_, i) => ({ name: `b${i}`, bot: true }))];
    const a = createMatch(42, roster, DATA);
    const b = addRoster(prepareMatch(42, DATA), roster);
    for (let i = 0; i < 300; i++) {
      stepMatch(a, 1 / 30);
      stepMatch(b, 1 / 30);
    }
    expect(b.items.length).toBe(a.items.length);
    expect(b.players.map((p) => [p.x, p.z, p.hp, p.life])).toEqual(a.players.map((p) => [p.x, p.z, p.hp, p.life]));
    expect(b.hadHumans).toBe(true);
    expect(() => addRoster(b, roster)).toThrow();
  });
});
