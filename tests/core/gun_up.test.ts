import { describe, expect, it } from 'vitest';
import { DATA, validateData } from '../../src/core/data.ts';
import { scopeOf } from '../../src/core/settings_scope.ts';
import { bodyCapsules, gunShape, hitboxConfig, PART_ARM } from '../../src/core/hitbox.ts';
import { createMatch, currentWeapon, isGunUp, stepMatch, type Match, type Player } from '../../src/core/match.ts';
import { AIM_BIT, buildSnapshot, PLAYER_FIELDS } from '../../src/core/protocol.ts';

/** 앞에총 ↔ 총 내밀기 (RC-167): 견착·조준이면 바로, 그냥 쏘면 쏜 뒤 gunUpSec 동안 */
function duel(): { m: Match; p: Player } {
  const D = structuredClone(DATA);
  D.match.player.landProtectSec = 0;
  const m = createMatch(9, [{ name: '나', bot: false }, { name: '남', bot: false }], D);
  m.phase = 'playing';
  m.items = [];
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  m.players.forEach((q, i) => { q.life = 'ground'; q.alt = 0; q.slot = 2; q.x = i * 40; q.z = 0; });
  const p = m.players[0]!;
  p.weapons[0] = { id: 'rifle', mag: 30 };
  p.slot = 0;
  p.drawnId = 'rifle';
  p.input = { seq: 1, mx: 0, mz: 0, yaw: Math.PI, pitch: 0, fire: false, sprint: false };
  return { m, p };
}
const put = (p: Player, o: Partial<Player['input']>) => { p.input = { ...p.input, ...o, seq: p.input.seq + 1 }; };
const run = (m: Match, sec: number) => { for (let i = 0; i < Math.round(sec * DATA.match.tickRate); i++) stepMatch(m, 1 / DATA.match.tickRate); };
const bit = (m: Match, p: Player) => { const s = buildSnapshot(m, []); const i = s.p.indexOf(p.id); return (s.p[i - (i % PLAYER_FIELDS) + PLAYER_FIELDS - 1]! & AIM_BIT) !== 0; };

describe('총 내밀기', () => {
  it('어드민 수치: 기본 1.5초, 0~10, 서버만 읽어 재배포 없이', () => {
    expect(DATA.match.player.gunUpSec).toBe(1.5);
    expect(scopeOf('match', ['player', 'gunUpSec'])).toBe('live');
    const bad = structuredClone(DATA);
    bad.match.player.gunUpSec = 11;
    expect(validateData(bad).some((e) => e.includes('gunUpSec'))).toBe(true);
  });

  it('평소엔 앞에총, 견착·조준하면 바로 내밀고 떼면 바로 내린다', () => {
    const { m, p } = duel();
    run(m, 0.1);
    expect(currentWeapon(p)).toBeTruthy();
    expect(isGunUp(m, p)).toBe(false);
    for (const ads of [1, 2]) {
      put(p, { ads });
      run(m, 0.1);
      expect(isGunUp(m, p)).toBe(true);
      expect(bit(m, p)).toBe(true);
      put(p, { ads: 0 });
      run(m, 0.1);
      expect(isGunUp(m, p)).toBe(false);
      expect(bit(m, p)).toBe(false);
    }
  });

  it('그냥 쏘면 쏜 뒤 1.5초 동안 내밀고 있다가 내린다', () => {
    const { m, p } = duel();
    put(p, { fire: true });
    run(m, 0.2);
    put(p, { fire: false });
    run(m, 1.2);
    expect(isGunUp(m, p)).toBe(true);
    run(m, 0.5);
    expect(isGunUp(m, p)).toBe(false);
  });

  it('맞는 범위: 앞에총이면 팔이 가슴 앞에, 겨누면 앞으로 뻗는다. 엎드리면 늘 앞에', () => {
    const hb = hitboxConfig(DATA.match.player);
    const reach = (pose: number, up: boolean) => Math.max(...bodyCapsules([], 0, 0, 0, 0, 0, pose, gunShape(up, pose), hb).filter((c) => c.part === PART_ARM).map((c) => Math.max(c.az, c.bz)));
    for (const pose of [0, 1]) {
      expect(reach(pose, true)).toBeGreaterThan(0.44);
      expect(reach(pose, false)).toBeLessThan(0.32);
    }
    expect(reach(2, false)).toBe(reach(2, true));
  });
});
