import { describe, expect, it } from 'vitest';
import { DATA } from '../../src/core/data.ts';
import { createMatch, drainEvents, stepMatch, type Match } from '../../src/core/match.ts';
import { generateMap } from '../../src/core/map.ts';
import { moveDirMul, stepBody } from '../../src/core/movement.ts';

const cfg = DATA.match.player;
const dt = 1 / DATA.match.tickRate;

describe('움직이는 방향별 속도 (RC-058)', () => {
  it('앞 1 · 옆 0.85 · 뒤 0.6, 달리기는 앞쪽 50° 안에서만 (45° 대각선은 어깨 카메라로 조준이 조금 틀어져도 됨)', () => {
    const at = (deg: number) => moveDirMul(cfg, Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180), 0);
    expect(at(0)).toEqual({ mul: 1, canSprint: true });
    expect(at(45).mul).toBeCloseTo(1);
    expect(at(45).canSprint).toBe(true);
    expect(at(48).canSprint).toBe(true);
    expect(at(60).canSprint).toBe(false);
    expect(at(90).mul).toBeCloseTo(0.85);
    expect(at(180).mul).toBeCloseTo(0.6);
    expect(at(150).mul).toBeCloseTo(0.6);
    expect(moveDirMul(cfg, 1, 0, undefined)).toEqual({ mul: 1, canSprint: true }); // 바라보는 방향 모름
  });

  const empty = () => {
    const map = generateMap(1, { ...DATA.match.map, towns: 0, scatterBuildings: 0, trees: 0, rocks: 0, crates: 0, lootScatter: 0 });
    map.obstacles.length = 0;
    for (const c of map.cells) c.length = 0;
    return map;
  };
  const speed = (mx: number, mz: number, yaw: number, sprint: boolean, picking = false) => {
    const map = empty();
    const b = { life: 'ground' as 'ground' | 'air', x: 0, z: 0, alt: 0, vy: 0 };
    for (let i = 0; i < 30; i++) stepBody(b, { mx, mz, sprint, healing: false, yaw, picking }, map, cfg, dt);
    return Math.hypot(b.x, b.z);
  };
  it('나를 보면서 뒤로 달려도 달리기가 안 되고 걷기의 60%', () => {
    expect(speed(0, 1, 0, true)).toBeCloseTo(cfg.sprintSpeed, 1);
    expect(speed(0, -1, 0, true)).toBeCloseTo(cfg.walkSpeed * 0.6, 1);
    expect(speed(1, 0, 0, true)).toBeCloseTo(cfg.walkSpeed * 0.85, 1);
  });
  it('줍는 중엔 느리다', () => {
    expect(speed(0, 1, 0, false, true)).toBeCloseTo(cfg.walkSpeed * (cfg.pickupMoveMul ?? 1), 1);
  });
});

function landed(gear = DATA.match.features?.gear ?? false): Match {
  const data = { ...DATA, match: { ...DATA.match, features: { ...DATA.match.features, gear } } };
  const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], data);
  const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
  for (const p of [me, foe]) {
    p.life = 'ground';
    p.alt = 0;
    p.x = 0;
  }
  me.z = 0;
  foe.z = 10;
  foe.x = 0.1;
  foe.yaw = Math.PI;
  foe.hp = 1000;
  m.phase = 'playing';
  m.items = [];
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: Math.atan2(1.2 - cfg.eyeHeight, 10), fire: false, sprint: false };
  return m;
}

describe('줍는 시간 (RC-058)', () => {
  it('pickupSec 뒤에 줍고, 그 전엔 손에 없다', () => {
    const m = landed();
    const me = m.players[0]!;
    m.items.push({ id: 900, kind: 'heal', ref: Object.keys(DATA.items.heals)[0]!, amount: 1, x: 0.5, z: 0, y: 0 });
    me.actions.push('pickup');
    stepMatch(m, dt);
    expect(me.pickLeft).toBeGreaterThan(0);
    const n = Math.round((DATA.match.player.pickupSec ?? 0.5) / dt); // 줍는 틱 수 (RC-102: 0.25초)
    for (let i = 0; i < n - 3; i++) stepMatch(m, dt);
    expect(m.items.length).toBe(1);
    for (let i = 0; i < 5; i++) stepMatch(m, dt);
    expect(m.items.length).toBe(0);
    expect(me.pickLeft).toBe(0);
  });
  it('줍다가 멀어지면 취소', () => {
    const m = landed();
    const me = m.players[0]!;
    m.items.push({ id: 901, kind: 'heal', ref: Object.keys(DATA.items.heals)[0]!, amount: 1, x: 0.5, z: 0, y: 0 });
    me.actions.push('pickup');
    stepMatch(m, dt);
    me.x = 6; // 손이 닿지 않는 곳으로
    stepMatch(m, dt);
    expect(me.pickLeft).toBe(0);
    for (let i = 0; i < 20; i++) stepMatch(m, dt);
    expect(m.items.length).toBe(1);
  });
  it('더 낮은 방어구는 줍기 시작도 안 함 (장비 스위치 끔 — 켜면 F 로 바꿔 입기)', () => {
    const m = landed(false);
    const me = m.players[0]!;
    me.armor = 'vest2';
    const low = Object.entries(DATA.items.armor).find(([, a]) => a.level < DATA.items.armor.vest2!.level)![0];
    m.items.push({ id: 902, kind: 'armor', ref: low, amount: 1, x: 0.5, z: 0, y: 0 });
    me.actions.push('pickup');
    stepMatch(m, dt);
    expect(me.pickLeft).toBe(0);
  });
});

describe('무기 꺼내는 시간 (RC-058)', () => {
  const firstShotTick = (m: Match, ticks: number) => {
    for (let i = 0; i < ticks; i++) {
      m.players[0]!.input.fire = i % 2 === 0; // 한 발씩 쏘는 총은 눌렀다 떼야 다음 발 — 계속 눌렀다 뗐다
      stepMatch(m, dt);
      if (drainEvents(m).some((e) => e.e === 'shot')) return i;
    }
    return -1;
  };
  it('주운 총은 꺼내는 시간(소총 0.6초) 뒤에 첫 발', () => {
    const m = landed();
    const me = m.players[0]!;
    m.items.push({ id: 903, kind: 'weapon', ref: 'rifle', amount: 30, x: 0.5, z: 0, y: 0 });
    me.actions.push('pickup');
    for (let i = 0; i < 16; i++) stepMatch(m, dt);
    expect(me.weapons[0]?.id).toBe('rifle');
    drainEvents(m);
    const t = firstShotTick(m, 40);
    // 줍는 틱부터 0.6초: 이미 몇 틱 지났으니 남은 만큼
    expect(t).toBeGreaterThan(0);
    expect(t * dt).toBeLessThanOrEqual(DATA.items.weapons.rifle!.drawSec! + dt);
  });
  it('칸을 바꿔 총을 들면 다시 꺼내는 시간', () => {
    const m = landed();
    const me = m.players[0]!;
    me.weapons[0] = { id: 'sniper', mag: 5 };
    me.slot = 2;
    stepMatch(m, dt);
    me.actions.push('slot1');
    const t = firstShotTick(m, 40);
    expect(t).toBeGreaterThan(0);
    expect(t * dt).toBeGreaterThanOrEqual(DATA.items.weapons.sniper!.drawSec! - dt);
  });
  it('데이터: 무기별 꺼내는 시간 0.4~0.8초', () => {
    const w = DATA.items.weapons;
    expect([w.pistol!.drawSec, w.smg!.drawSec, w.rifle!.drawSec, w.shotgun!.drawSec, w.sniper!.drawSec]).toEqual([0.4, 0.5, 0.6, 0.7, 0.8]);
  });
});
