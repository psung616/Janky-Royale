import { describe, expect, it } from 'vitest';
import { DATA, validateData } from '../../src/core/data.ts';
import { createMatch, stepMatch, type Match } from '../../src/core/match.ts';
import { humanSpreadMulOf } from '../../src/core/movement.ts';
import { scopeOf } from '../../src/core/settings_scope.ts';

const dt = 1 / DATA.match.tickRate;

describe('사람 탄 퍼짐 배율 (RC-115)', () => {
  it('사람만 배율, 봇은 1 · 없으면 1', () => {
    const cfg = DATA.match.player;
    expect(cfg.humanSpreadMul).toBe(0.5);
    expect(humanSpreadMulOf(cfg, false)).toBe(0.5);
    expect(humanSpreadMulOf(cfg, true)).toBe(1);
    expect(humanSpreadMulOf({ ...cfg, humanSpreadMul: undefined }, false)).toBe(1);
  });

  it('데이터 검사 0~1 · 재배포 없이(live)', () => {
    const bad = structuredClone(DATA);
    bad.match.player.humanSpreadMul = 1.5;
    expect(validateData(bad).some((e) => e.includes('humanSpreadMul'))).toBe(true);
    expect(scopeOf('match', ['player', 'humanSpreadMul'])).toBe('live');
  });

  // 퍼짐을 크게(0.3 rad) 한 권총으로 10m 앞 가슴을 20번 쏴서 맞은 수를 센다
  function hits(mul: number): number {
    const D = structuredClone(DATA);
    for (const w of Object.values(D.items.weapons)) w.spread = 0.3;
    D.match.player.humanSpreadMul = mul;
    const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], D);
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    for (const p of [me, foe]) { p.life = 'ground'; p.alt = 0; }
    m.phase = 'playing';
    m.items = [];
    m.map.obstacles.length = 0;
    for (const c of m.map.cells) c.length = 0;
    me.x = 0; me.z = 0; foe.x = 0.1; foe.z = 10; foe.yaw = Math.PI; foe.slot = 2;
    foe.hp = 1e6;
    let n = 0;
    for (let i = 0; i < 20; i++) {
      me.weapons[0] = { id: 'pistol', mag: 30 };
      me.drawnId = 'pistol';
      me.slot = 0;
      me.cooldown = 0;
      me.prevFire = false;
      const before = foe.hp;
      me.input = { seq: i + 1, mx: 0, mz: 0, yaw: 0, pitch: Math.atan2(1.2 - D.match.player.eyeHeight, 10), fire: true, sprint: false };
      stepMatch(m, dt);
      me.input = { ...me.input, fire: false };
      stepMatch(m, dt);
      if (foe.hp < before) n++;
    }
    return n;
  }

  it('배율 0 이면 사람 총알이 모두 조준점으로, 1 이면 흩어진다', () => {
    expect(hits(0)).toBe(20);
    expect(hits(1)).toBeLessThan(15);
  });
});
