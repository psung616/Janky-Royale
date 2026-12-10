import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DATA, FISTS, validateData, type GameData } from '../../src/core/data.ts';
import { traitDisplayName, traitShares, traitsFor, validateGear } from '../../src/core/gear.ts';
import { createMatch, drainEvents, drainGearReveals, lootReport, stepMatch, forfeitPlayer, type Item, type Match } from '../../src/core/match.ts';
import { buildSnapshot } from '../../src/core/protocol.ts';
import { scopeOf } from '../../src/core/settings_scope.ts';

const dt = 1 / DATA.match.tickRate;
const GEAR_ON: GameData = { ...DATA, match: { ...DATA.match, features: { ...DATA.match.features, gear: true } } };
const GEAR_OFF: GameData = { ...DATA, match: { ...DATA.match, features: { ...DATA.match.features, gear: false } } };
const roster = (n: number, humans = 0) => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, bot: i >= humans }));
const key = (it: Item) => `${it.kind}:${it.ref}:${it.x.toFixed(3)}:${it.z.toFixed(3)}:${it.y}`;

describe('gear.json (RC-062)', () => {
  it('데이터 검사 통과 · 장비마다 정상 50% 이상 · 꽝 1% 미만', () => {
    expect(validateData(DATA)).toEqual([]);
    for (const ref of Object.keys(DATA.items.weapons)) {
      const s = traitShares(DATA.gear, 'gun', ref);
      expect(s.normal).toBeGreaterThanOrEqual(0.5);
      expect(s.dud).toBeLessThan(0.01);
    }
    // 붙는 총 제한: 저격총엔 알잘딱깔센이 안 붙는다
    expect(traitsFor(DATA.gear, 'gun', 'sniper').some(([id]) => id === 'gun.alzal')).toBe(false);
    expect(traitsFor(DATA.gear, 'gun', 'rifle').some(([id]) => id === 'gun.alzal')).toBe(true);
  });

  it('잘못된 정의는 검사가 잡는다', () => {
    const refs = { gun: Object.keys(DATA.items.weapons), melee: ['pipe', 'bat', 'machete'], fist: [FISTS], vest: ['vest1', 'vest2'], helmet: ['helmet'], shoes: ['shoes'], heal: Object.keys(DATA.items.heals), ammo: Object.keys(DATA.items.ammo) };
    const kinds = { weapon: DATA.items.weapons, ammo: DATA.items.ammo, armor: DATA.items.armor, heal: DATA.items.heals, melee: DATA.items.melee } as Record<string, Record<string, unknown>>;
    const bad = structuredClone(DATA.gear);
    bad.traits['gun.normal']!.weight = 1; // 정상이 거의 없음
    bad.traits['gun.kingbat']!.effects = { laser: 1 } as never;
    bad.traits['gun.gym_rat']!.refs = ['railgun'];
    bad.loot.bundleWeights['weapon:rifle'] = 3; // 덤으로 총은 안 됨
    const e = validateGear(bad, refs, kinds).join('\n');
    expect(e).toMatch(/정상 비율/);
    expect(e).toMatch(/효과 부품 laser/);
    expect(e).toMatch(/railgun/);
    expect(e).toMatch(/weapon:rifle/);
  });

  it('이름: 접두사 + 원래 이름, 정상은 그대로, 주먹은 완성형', () => {
    expect(traitDisplayName(DATA.gear, 'gun.defense_scandal', 'K2 소총')).toBe('방산비리 K2 소총');
    expect(traitDisplayName(DATA.gear, 'gun.normal', 'K2 소총')).toBe('K2 소총');
    expect(traitDisplayName(DATA.gear, undefined, 'K2 소총')).toBe('K2 소총');
    expect(traitDisplayName(DATA.gear, 'fist.nyang', '주먹')).toBe('냥냥펀치');
  });

  it('어드민 범위: 이름·설명은 재배포, 무게·효과·파밍은 다음 경기', () => {
    expect(scopeOf('gear', ['traits', 'gun.kingbat', 'name'])).toBe('deploy');
    expect(scopeOf('gear', ['traits', 'gun.kingbat', 'desc'])).toBe('deploy');
    expect(scopeOf('gear', ['traits', 'gun.kingbat', 'weight'])).toBe('live');
    expect(scopeOf('gear', ['traits', 'gun.kingbat', 'botValue'])).toBe('live'); // RC-073 봇만 읽음
    expect(scopeOf('gear', ['traits', 'gun.kingbat', 'effects', 'damageMul'])).toBe('live');
    expect(scopeOf('gear', ['traits', 'gun.new'])).toBe('deploy');
    expect(scopeOf('gear', ['loot', 'autoAmmoRange'])).toBe('live');
    expect(scopeOf('gear', ['rarities', 'dud', 'color'])).toBe('deploy');
  });
});

describe('장비 스위치와 바닥 생성 (RC-062)', () => {
  it('스위치가 꺼져 있으면 예전과 똑같다 (특성 없음)', () => {
    const m = createMatch(7, roster(50), GEAR_OFF);
    expect(m.traits.size).toBe(0);
    expect(m.players.every((p) => p.fistTrait === null)).toBe(true);
  });

  it('켜도 매치 난수로 뽑은 아이템 위치·종류·자기장·수송기는 그대로 (특성·덤만 더해짐)', () => {
    const off = createMatch(7, roster(50), GEAR_OFF);
    const on = createMatch(7, roster(50), GEAR_ON);
    const onKeys = new Set(on.items.map(key));
    expect(off.items.every((it) => onKeys.has(key(it)))).toBe(true);
    expect(on.items.length).toBeGreaterThan(off.items.length * 1.3);
    expect(on.plane).toEqual(off.plane);
    expect(on.zone).toEqual(off.zone);
  });

  it('같은 시드 = 같은 특성 (결정론)', () => {
    const a = createMatch(11, roster(50), GEAR_ON);
    const b = createMatch(11, roster(50), GEAR_ON);
    expect([...a.traits]).toEqual([...b.traits]);
    expect(a.players.map((p) => p.fistTrait)).toEqual(b.players.map((p) => p.fistTrait));
  });

  it('규칙: 정상 50%+ · 꽝 1% 미만 · 1인당 총 8·회복 6·방어구 2 이상 · 총 옆엔 탄약', () => {
    for (const seed of [1, 2, 3]) {
      const m = createMatch(seed, roster(50), GEAR_ON);
      const r = lootReport(m);
      expect(r.problems, `시드 ${seed}`).toEqual([]);
      expect(r.normalShare).toBeGreaterThanOrEqual(0.5);
      expect(r.dudShare).toBeLessThan(0.01);
      expect(r.gunsWithoutAmmo).toBe(0);
      expect(m.players.every((p) => p.fistTrait?.startsWith('fist.'))).toBe(true);
    }
  });

  it('봇 코드는 숨은 특성을 읽지 않는다 (줍기 전 정체를 봇도 모름)', () => {
    for (const f of ['src/core/bots.ts', 'src/core/bot_brain.ts']) {
      const src = readFileSync(f, 'utf8');
      expect(src).not.toMatch(/\.traits\b|gearReveals|gearRng/);
      // RC-104: 바닥 아이템의 공개 특성(Item.trait)도 안 읽는다 (B15 — 쓸지는 재학습 때 결정)
      expect(src).not.toMatch(/\b(it|item|x|best|target|cand)\.trait\b/);
    }
  });

  it('바닥 특성은 모두에게 공개 — 시작 아이템의 trait = 판정 원본(m.traits)과 같음 (RC-104)', () => {
    const m = createMatch(5, roster(10, 1), GEAR_ON);
    expect(m.traits.size).toBeGreaterThan(100);
    for (const it of m.items) expect(it.trait).toBe(m.traits.get(it.id));
    expect(JSON.stringify(m.items)).toMatch(/"trait":"gun\./);
    // 스냅숏(15Hz)에는 아이템을 싣지 않는다 — 특성은 시작 메시지·itemAdd 로만
    for (let i = 0; i < 60; i++) stepMatch(m, dt);
    expect(JSON.stringify(buildSnapshot(m, drainEvents(m)))).not.toMatch(/gun\.|melee\.\w/);
  });

  it('특성을 공개해도 탄약 처음 줍기 배율은 바닥에서 생긴 묶음에만 (죽어서 떨어진 묶음은 아님)', () => {
    const m = landedOn();
    const me = m.players[0]!;
    const grab = (id: number, death: boolean): number => {
      me.ammo.light = 0;
      m.items.push({ id, kind: 'ammo', ref: 'light', amount: 60, x: 0.5, z: 0, y: 0, trait: 'ammo.discount' });
      m.traits.set(id, 'ammo.discount');
      if (death) m.deathDrops.add(id);
      me.actions.push('pickup');
      for (let i = 0; i < 20; i++) stepMatch(m, dt);
      return me.ammo.light;
    };
    expect(grab(930, false)).not.toBe(60); // 할인 탄약은 처음 주울 때 수량 배율
    expect(grab(931, true)).toBe(60);
  });
});

function landedOn(): Match {
  const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }, { name: '봇', bot: true }], GEAR_ON);
  for (const p of m.players) {
    p.life = 'ground';
    p.alt = 0;
    p.x = 0;
    p.z = 0;
    p.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false };
  }
  m.players[1]!.z = 30;
  m.players[2]!.z = -30;
  m.phase = 'playing';
  m.items = [];
  m.traits.clear();
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  return m;
}

describe('줍기·떨어뜨리기·공개 (RC-062)', () => {
  it('주우면 내 칸에 특성, 정체는 나에게만, 맞는 탄약 자동 줍기', () => {
    const m = landedOn();
    const me = m.players[0]!;
    m.items.push({ id: 900, kind: 'weapon', ref: 'rifle', amount: 30, x: 0.5, z: 0, y: 0 });
    m.traits.set(900, 'gun.defense_scandal');
    m.items.push({ id: 901, kind: 'ammo', ref: 'heavy', amount: 30, x: 1.2, z: 0.5, y: 0 }); // 총에서 약 0.86m
    m.items.push({ id: 902, kind: 'ammo', ref: 'light', amount: 30, x: 0.6, z: 0, y: 0 }); // 다른 탄약은 그대로
    m.items.push({ id: 903, kind: 'ammo', ref: 'heavy', amount: 30, x: 4, z: 0, y: 0 }); // 멀면 그대로
    me.actions.push('pickup');
    for (let i = 0; i < 20; i++) stepMatch(m, dt);
    expect(me.weapons[0]).toMatchObject({ id: 'rifle', trait: 'gun.defense_scandal' });
    expect(me.ammo.heavy).toBe(30);
    expect(m.items.map((i) => i.id).sort()).toEqual([902, 903]);
    expect(m.traits.has(900)).toBe(false);
    expect(drainGearReveals(m)).toEqual([{ to: me.id, kind: 'weapon', ref: 'rifle', trait: 'gun.defense_scandal' }]);
  });

  it('봇이 주우면 정체 메시지는 없다', () => {
    const m = landedOn();
    const bot = m.players[2]!;
    m.items.push({ id: 910, kind: 'melee', ref: 'bat', amount: 1, x: 0.5, z: -30, y: 0 });
    m.traits.set(910, 'melee.gym_rat');
    bot.actions.push('pickup');
    for (let i = 0; i < 20; i++) stepMatch(m, dt);
    expect(bot.melee).toBe('bat');
    expect(bot.meleeTrait).toBe('melee.gym_rat');
    expect(drainGearReveals(m)).toEqual([]);
  });

  it('바꾸며 내려놓은 장비도, 죽어서 떨어진 장비도 특성 공개 (RC-104)', () => {
    const m = landedOn();
    const me = m.players[0]!;
    me.weapons = [{ id: 'pistol', mag: 5, trait: 'gun.kingbat' }, { id: 'smg', mag: 9, trait: 'gun.budget' }];
    me.slot = 0;
    m.items.push({ id: 920, kind: 'weapon', ref: 'rifle', amount: 30, x: 0.5, z: 0, y: 0 });
    m.traits.set(920, 'gun.normal');
    me.actions.push('pickup');
    for (let i = 0; i < 20; i++) stepMatch(m, dt);
    drainEvents(m);
    const swapped = m.items.find((i) => i.ref === 'pistol')!;
    expect(swapped.trait).toBe('gun.kingbat');
    expect(m.traits.get(swapped.id)).toBe('gun.kingbat');
    // 죽음
    m.items = [];
    me.melee = 'pipe';
    me.meleeTrait = 'melee.peak_form';
    forfeitPlayer(m, me);
    const dropped = m.items.filter((i) => i.kind === 'weapon' || i.kind === 'melee');
    expect(dropped.map((i) => i.trait).sort()).toEqual(['gun.budget', 'gun.normal', 'melee.peak_form']);
    expect(JSON.stringify(drainEvents(m))).toMatch(/gun\.budget/); // itemAdd 로 모두에게
  });
});
