import { describe, expect, it } from 'vitest';
import { DATA, validateData } from '../../src/core/data.ts';
import { createMatch, isProtected, stepMatch, type Match } from '../../src/core/match.ts';
import { scopeOf } from '../../src/core/settings_scope.ts';

const dt = 1 / DATA.match.tickRate;
type P = Match['players'][0];

// 평지에 둘을 10m 거리로 세워 두고 나(me)가 적(foe)의 가슴을 쏜다
function setup(gear = false): { m: Match; me: P; foe: P } {
  const D = structuredClone(DATA);
  D.match.features = { ...D.match.features, gear };
  for (const w of Object.values(D.items.weapons)) w.spread = 0;
  const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], D);
  const [me, foe] = m.players as [P, P];
  for (const p of [me, foe]) { p.life = 'ground'; p.alt = 0; }
  m.phase = 'playing';
  m.items = [];
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  me.x = 0; me.z = 0; foe.x = 0.1; foe.z = 10; foe.yaw = Math.PI; foe.slot = 2;
  return { m, me, foe };
}

function shoot(m: Match, p: P): void {
  p.weapons[0] = { id: 'pistol', mag: 30 };
  p.drawnId = 'pistol';
  p.slot = 0;
  p.cooldown = 0;
  p.prevFire = false;
  p.input = { seq: p.input.seq + 1, mx: 0, mz: 0, yaw: 0, pitch: Math.atan2(1.2 - m.data.match.player.eyeHeight, 10), fire: true, sprint: false };
  stepMatch(m, dt);
  p.input = { ...p.input, fire: false };
  stepMatch(m, dt);
}

describe('착지 보호 (RC-125)', () => {
  it('기본 5초 · 어드민 값은 재배포 범위(화면도 읽음)', () => {
    expect(DATA.match.player.landProtectSec).toBe(5);
    expect(scopeOf('match', ['player', 'landProtectSec'])).toBe('deploy');
  });

  it('낙하산으로 착지하면 보호가 켜진다', () => {
    const { m, me } = setup();
    me.life = 'air';
    me.alt = 0.5;
    for (let i = 0; i < 30 && me.life === 'air'; i++) stepMatch(m, dt);
    expect(me.life).toBe('ground');
    expect(isProtected(m, me)).toBe(true);
    expect(m.events.some((e) => e.e === 'land') || me.protectUntil > m.time).toBe(true);
  });

  it('보호 중이면 총에 맞아도 체력이 그대로, 끝나면 맞는다', () => {
    const { m, me, foe } = setup();
    foe.protectUntil = m.time + 5;
    shoot(m, me);
    expect(foe.hp).toBe(100);
    foe.protectUntil = 0;
    shoot(m, me);
    expect(foe.hp).toBeLessThan(100);
  });

  it('보호 중에 내가 쏘면 보호가 바로 끝난다', () => {
    const { m, me } = setup();
    me.protectUntil = m.time + 5;
    shoot(m, me);
    expect(isProtected(m, me)).toBe(false);
  });

  it('자기장 피해는 보호와 상관없이 받는다', () => {
    const { m, foe } = setup();
    foe.protectUntil = m.time + 5;
    m.zone.r = 1;
    m.zone.x = 500;
    m.zone.z = 500;
    const hp = foe.hp;
    for (let i = 0; i < 10; i++) stepMatch(m, dt);
    expect(foe.hp).toBeLessThan(hp);
  });

  it('보호 중이면 근접에도 무피해, 휘두르면 내 보호가 끝난다', () => {
    const { m, me, foe } = setup();
    foe.x = 0; foe.z = 1;
    foe.protectUntil = m.time + 5;
    me.protectUntil = m.time + 5;
    me.slot = 2;
    me.cooldown = 0;
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false };
    me.actions.push('attack');
    for (let i = 0; i < 3; i++) stepMatch(m, dt);
    expect(foe.hp).toBe(100);
    expect(isProtected(m, me)).toBe(false);
  });

  it('장비를 켠 판: 보호 중엔 조끼 내구·뽁뽁이도 그대로', () => {
    const { m, me, foe } = setup(true);
    foe.armor = Object.keys(m.data.items.armor)[0]!;
    foe.negateLeft = 2;
    foe.armorHits = 0;
    foe.protectUntil = m.time + 5;
    for (let i = 0; i < 3; i++) shoot(m, me);
    expect(foe.negateLeft).toBe(2);
    expect(foe.armorHits).toBe(0);
    expect(foe.hp).toBe(100);
    // 보호가 끝나면 같은 사격이 뽁뽁이를 깎는다 (위 검사가 빗나가서 통과한 게 아님)
    foe.protectUntil = 0;
    shoot(m, me);
    expect(foe.negateLeft).toBeLessThan(2);
  });

  it('데이터 검사 0~15', () => {
    const bad = structuredClone(DATA);
    bad.match.player.landProtectSec = 20;
    expect(validateData(bad).some((e) => e.includes('landProtectSec'))).toBe(true);
  });
});
