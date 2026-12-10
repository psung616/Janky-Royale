import { describe, expect, it } from 'vitest';
import { DATA, type GameData } from '../../src/core/data.ts';
import { effectsOf, NO_EFFECTS } from '../../src/core/gear.ts';
import { describeEffects } from '../../src/core/gear_text.ts';
import { createMatch, drainEvents, queueInv, stepMatch, type Match, type Player } from '../../src/core/match.ts';
import { parseClientMsg, selfState } from '../../src/core/protocol.ts';

/** 병맛 장비 F 단계 (RC-070): 효과 문장 자동 생성 · 가방 요청 */
const dt = 1 / DATA.match.tickRate;

describe('효과 문장 (수치 → 문장)', () => {
  it('JSON 수치로 문장을 만든다 — 수치를 바꾸면 문장도 바뀐다', () => {
    expect(describeEffects(effectsOf(DATA.gear, 'gun.defense_scandal'))).toEqual(['피해 +15%', '2~5발마다 탄 걸림 (1.5초 동안 못 쏨)']);
    const g = structuredClone(DATA.gear);
    g.traits['gun.defense_scandal']!.effects = { damageMul: 1.3, jamEvery: [4, 4], jamFixSec: 2 };
    expect(describeEffects(effectsOf(g, 'gun.defense_scandal'))).toEqual(['피해 +30%', '4발마다 탄 걸림 (2초 동안 못 쏨)']);
  });

  it('효과가 없으면 빈 목록, 회복은 쓰는 시간, 탄약은 범위를 앞에', () => {
    expect(describeEffects(NO_EFFECTS)).toEqual([]);
    expect(describeEffects(effectsOf(DATA.gear, 'heal.tonic'), 'heal')).toEqual(['체력 +50', '쓰는 시간 8초']);
    expect(describeEffects(effectsOf(DATA.gear, 'ammo.ap'), 'ammo')).toEqual(['장전한 탄창 하나에만:', '헬멧·조끼를 무시']);
  });

  it('효과가 있는 특성은 모두 한 줄 이상 나온다 (새 효과 부품을 문장에 빠뜨리지 않게)', () => {
    for (const [id, t] of Object.entries(DATA.gear.traits)) {
      if (Object.keys(t.effects).filter((k) => k !== 'useSec').length === 0) continue;
      expect(describeEffects(effectsOf(DATA.gear, id), t.on).length, id).toBeGreaterThan(0);
    }
  });
});

function gearData(on = true): GameData {
  const d = structuredClone(DATA) as GameData;
  d.match.features = { ...d.match.features, gear: on };
  return d;
}

function arena(on = true): { m: Match; me: Player } {
  const m = createMatch(5, [{ name: '나', bot: false }, { name: '구경', bot: false }], gearData(on));
  const [me, by] = m.players as [Player, Player];
  for (const p of [me, by]) {
    p.life = 'ground';
    p.alt = 0;
    p.hp = 100;
    p.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false };
  }
  me.x = 0;
  me.z = 0;
  by.x = 60;
  by.z = 60;
  m.phase = 'playing';
  m.items = [];
  m.traits.clear();
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  return { m, me };
}

describe('가방 요청 (RC-070)', () => {
  it('버린 장비는 특성을 단 채 바닥에 (RC-104 — 공개)', () => {
    const { m, me } = arena();
    me.weapons[0] = { id: 'rifle', mag: 10, trait: 'gun.budget' };
    me.helmet = 'helmet';
    me.helmetTrait = 'helmet.pot';
    queueInv(me, { op: 'drop', slot: 'gun0' });
    queueInv(me, { op: 'drop', slot: 'helmet' });
    stepMatch(m, dt);
    expect(me.weapons[0]).toBeNull();
    expect(me.helmet).toBeNull();
    const gun = m.items.find((i) => i.kind === 'weapon')!;
    expect(gun.trait).toBe('gun.budget');
    expect(m.traits.get(gun.id)).toBe('gun.budget');
    expect(gun.amount).toBe(10);
    expect(drainEvents(m).filter((e) => e.e === 'drop').length).toBe(2);
  });

  it('회복 바로 쓰기: 고른 것을 쓴다, 아직안죽음은 체력 조건, 정상 회복은 한도', () => {
    const { m, me } = arena();
    me.hp = 50;
    me.heals['heal.candy'] = 1;
    me.heals['heal.not_dead'] = 1;
    me.heals.bandage = 1;
    queueInv(me, { op: 'use', key: 'heal.not_dead' });
    stepMatch(m, dt);
    expect(me.healLeft).toBe(0);
    queueInv(me, { op: 'use', key: 'heal.candy' });
    stepMatch(m, dt);
    expect(me.healRef).toBe('heal.candy');
    for (let i = 0; i < 20; i++) stepMatch(m, dt);
    expect(me.hp).toBe(55);
    me.hp = 80;
    queueInv(me, { op: 'use', key: 'bandage' });
    stepMatch(m, dt);
    expect(me.healLeft).toBe(0); // 붕대는 75 까지
  });

  it('총 칸 바꾸기: 들고 있던 총을 계속 든다', () => {
    const { m, me } = arena();
    me.weapons = [{ id: 'pistol', mag: 5 }, { id: 'rifle', mag: 20 }];
    me.slot = 0;
    queueInv(me, { op: 'swap' });
    stepMatch(m, dt);
    expect(me.weapons.map((w) => w?.id)).toEqual(['rifle', 'pistol']);
    expect(me.slot).toBe(1);
  });

  it('탄약은 한 묶음씩 버리고, 병맛 탄약 줄의 맨 앞이 같이 나간다 — 다시 주워도 할인 배율은 안 붙음', () => {
    const { m, me } = arena();
    me.ammo.light = 70;
    me.ammoQ.light = ['ammo.discount'];
    queueInv(me, { op: 'drop', slot: 'ammo:light' });
    stepMatch(m, dt);
    expect(me.ammo.light).toBe(40);
    expect(me.ammoQ.light).toEqual([]);
    const it = m.items.find((i) => i.kind === 'ammo')!;
    expect(it.amount).toBe(30);
    me.x = it.x;
    me.z = it.z;
    me.actions.push('pickup');
    for (let i = 0; i < 25; i++) stepMatch(m, dt);
    expect(me.ammo.light).toBe(70);
    expect(me.ammoQ.light).toEqual(['ammo.discount']);
  });

  it('병맛 회복을 버리면 특성을 단 채, 줍는 사람은 다시 정체를 받는다', () => {
    const { m, me } = arena();
    me.heals['heal.panacea'] = 2;
    queueInv(me, { op: 'drop', slot: 'heal:heal.panacea' });
    stepMatch(m, dt);
    const it = m.items.find((i) => i.kind === 'heal')!;
    expect(it.trait).toBe('heal.panacea');
    expect(m.traits.get(it.id)).toBe('heal.panacea');
    expect(it.amount).toBe(2);
    expect(me.heals['heal.panacea']).toBe(0);
  });

  it('장비 스위치가 꺼져 있으면 가방 요청은 아무것도 안 한다', () => {
    const { m, me } = arena(false);
    me.weapons[0] = { id: 'rifle', mag: 10 };
    queueInv(me, { op: 'drop', slot: 'gun0' });
    stepMatch(m, dt);
    expect(me.weapons[0]).not.toBeNull();
    expect(m.items.length).toBe(0);
  });

  it('요청은 4개까지만 쌓인다', () => {
    const { me } = arena();
    for (let i = 0; i < 10; i++) queueInv(me, { op: 'swap' });
    expect(me.inv.length).toBe(4);
  });

  it('통신 검사: 잘못된 칸·종류는 버린다', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'inv', op: 'drop', slot: 'gun1' }))).toEqual({ t: 'inv', op: 'drop', slot: 'gun1' });
    expect(parseClientMsg(JSON.stringify({ t: 'inv', op: 'drop', slot: 'ammo:rocket' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'inv', op: 'drop', slot: 'gun9' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'inv', op: 'use', key: 'x'.repeat(60) }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'inv', op: 'explode' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'inv', op: 'swap', extra: 1 }))).toEqual({ t: 'inv', op: 'swap' });
  });

  it('가방 현재 상태: 고장까지 탄창 수·뽁뽁이 남은 무효는 나에게만 (SelfState)', () => {
    const { me } = arena();
    me.weapons[0] = { id: 'rifle', mag: 10, trait: 'gun.returned', breakAt: 4, magsUsed: 1 };
    me.armor = 'vest1';
    me.armorTrait = 'vest.bubble';
    me.negateLeft = 2;
    const s = selfState(me, 0);
    expect(s.weapons[0]).toMatchObject({ brk: 3, used: 1 });
    expect(s.negate).toBe(2);
  });
});
