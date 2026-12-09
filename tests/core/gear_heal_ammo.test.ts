import { describe, expect, it } from 'vitest';
import { DATA, type GameData } from '../../src/core/data.ts';
import { createMatch, drainEvents, drainGearReveals, forfeitPlayer, playerMoveMods, stepMatch, usableHeal, type GameEvent, type Match, type Player } from '../../src/core/match.ts';
import { selfState } from '../../src/core/protocol.ts';

/** 병맛 장비 E 단계 (RC-069): 회복·탄약 */
const dt = 1 / DATA.match.tickRate;
const cfg = DATA.match.player;
const HEAD = cfg.eyeHeight + 0.1;
const TORSO = 1.2;

function gearData(): GameData {
  const d = structuredClone(DATA) as GameData;
  d.match.features = { ...d.match.features, gear: true };
  for (const w of Object.values(d.items.weapons)) w.spread = 0;
  return d;
}

function arena(): { m: Match; me: Player; foe: Player } {
  // 셋째는 멀리 서 있기만 (한 명이 죽어도 경기가 끝나지 않게)
  const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }, { name: '구경', bot: false }], gearData());
  const [me, foe, by] = m.players as [Player, Player, Player];
  for (const p of [me, foe, by]) {
    p.life = 'ground';
    p.alt = 0;
    p.x = 0;
    p.hp = 100;
    p.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false };
  }
  me.z = 0;
  by.x = 60;
  by.z = -60;
  foe.z = 10;
  foe.x = 0.1;
  foe.yaw = Math.PI;
  foe.input.yaw = Math.PI;
  m.phase = 'playing';
  m.items = [];
  m.traits.clear();
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  return { m, me, foe };
}

function pick(m: Match, p: Player, kind: 'heal' | 'ammo', ref: string, trait: string | null, amount = kind === 'ammo' ? 30 : 1): void {
  const id = 7000 + m.nextItemId++;
  m.items.push({ id, kind, ref, amount, x: p.x, z: p.z, y: p.alt });
  if (trait) m.traits.set(id, trait);
  p.actions.push('pickup');
  for (let i = 0; i < 20; i++) stepMatch(m, dt);
  drainEvents(m);
}

const run = (m: Match, sec: number): void => {
  for (let i = 0; i < Math.round(sec / dt); i++) stepMatch(m, dt);
};

/** H 를 누르고 sec 초 */
function useHeal(m: Match, p: Player, sec: number): void {
  p.actions.push('heal');
  run(m, sec);
}

/** 총을 들고 장전한 뒤 적의 머리/몸통에 한 발 */
function loadGun(m: Match, me: Player, gun: string): void {
  me.weapons[0] = { id: gun, mag: 0 };
  me.slot = 0;
  me.drawnId = gun;
  me.actions.push('reload');
  run(m, DATA.items.weapons[gun]!.reload + 0.2);
  drainEvents(m);
}
function shoot(m: Match, me: Player, aimY: number): GameEvent[] {
  me.cooldown = 0;
  me.input.pitch = Math.atan2(aimY - cfg.eyeHeight, 10);
  me.input.fire = true;
  stepMatch(m, dt);
  me.input.fire = false;
  stepMatch(m, dt);
  return drainEvents(m);
}

describe('회복 아이템 (RC-069)', () => {
  it('병맛 회복은 특성 id 로 따로 세고, 정상 특성은 원래 아이템으로', () => {
    const { m, me } = arena();
    pick(m, me, 'heal', 'bandage', 'heal.tonic');
    pick(m, me, 'heal', 'bandage', 'heal.normal');
    expect(me.heals['heal.tonic']).toBe(1);
    expect(me.heals.bandage).toBe(1);
    expect(drainGearReveals(m).map((r) => r.trait)).toEqual(['heal.tonic', 'heal.normal']);
    expect(selfState(me, 0).heals['heal.tonic']).toBe(1);
  });

  it('H 자동 선택: 정상 회복 먼저 → 병맛 회복, 아직안죽음은 체력 10 이하만, 꽝은 안 고름, 카페인은 회복이 없을 때만', () => {
    const { m, me } = arena();
    me.hp = 50;
    me.heals.bandage = 1;
    me.heals['heal.panacea'] = 1;
    expect(usableHeal(m, me)).toBe('bandage');
    me.heals.bandage = 0;
    expect(usableHeal(m, me)).toBe('heal.panacea');
    me.heals['heal.panacea'] = 0;
    me.heals['heal.not_dead'] = 1;
    me.heals['heal.empty'] = 1;
    expect(usableHeal(m, me)).toBe(null);
    me.hp = 10;
    expect(usableHeal(m, me)).toBe('heal.not_dead');
    me.heals['heal.not_dead'] = 0;
    me.heals['heal.caffeine'] = 1;
    me.heals['heal.candy'] = 1;
    expect(usableHeal(m, me)).toBe('heal.candy');
    me.heals['heal.candy'] = 0;
    expect(usableHeal(m, me)).toBe('heal.caffeine');
    me.hp = 100;
    expect(usableHeal(m, me)).toBe('heal.caffeine'); // 체력이 가득이어도 버프는 쓸 수 있다
  });

  it('형님 보약: 8초 뒤 +50, 쓰는 동안엔 아직 그대로, 다 쓰면 하나 줄어듦', () => {
    const { m, me } = arena();
    me.hp = 30;
    me.heals['heal.tonic'] = 1;
    useHeal(m, me, 7.5);
    expect(me.hp).toBe(30);
    expect(selfState(me, 0).healRef).toBe('heal.tonic');
    run(m, 0.7);
    expect(me.hp).toBe(80);
    expect(me.heals['heal.tonic']).toBe(0);
  });

  it('모두에게 가는 heal 사건엔 병맛 회복의 정체가 없다', () => {
    const { m, me } = arena();
    me.hp = 30;
    me.heals['heal.tonic'] = 1;
    me.actions.push('heal');
    stepMatch(m, dt);
    const ev = drainEvents(m).find((e) => e.e === 'heal');
    expect(ev).toMatchObject({ ref: 'gear' });
  });

  it('5분만 더: 움직이면 취소되고 아이템은 남는다, 가만히 8초면 +60', () => {
    const { m, me } = arena();
    me.hp = 20;
    me.heals['heal.five_more'] = 1;
    useHeal(m, me, 2);
    me.input.mx = 1;
    stepMatch(m, dt);
    me.input.mx = 0;
    expect(me.healLeft).toBe(0);
    expect(me.heals['heal.five_more']).toBe(1);
    useHeal(m, me, 8.2);
    expect(me.hp).toBe(80);
  });

  it('1초당 +2HP: 20초 동안 +40, 움직이면서도', () => {
    const { m, me } = arena();
    me.hp = 40;
    me.heals['heal.hot'] = 1;
    useHeal(m, me, 0.6);
    me.input.mx = 1;
    run(m, 10);
    expect(me.hp).toBeGreaterThanOrEqual(59);
    expect(me.hp).toBeLessThanOrEqual(61);
    run(m, 11);
    expect(me.hp).toBe(80);
    expect(Number.isInteger(me.hp)).toBe(true);
  });

  it('카페인 수혈: 10초 이동 ×1.2, 끝나면 5초 ×0.9, 그 뒤 원래대로 (화면 예측도 SelfState.buff 로 같은 값)', () => {
    const { m, me } = arena();
    me.heals['heal.caffeine'] = 1;
    useHeal(m, me, 1.1);
    expect(playerMoveMods(m, me).speedMul).toBeCloseTo(1.2, 5);
    const b = selfState(me, 0).buff!;
    expect(b[1] > 0 ? b[0] : b[2]).toBeCloseTo(1.2, 5);
    run(m, 10);
    expect(playerMoveMods(m, me).speedMul).toBeCloseTo(0.9, 5);
    run(m, 5.1);
    expect(playerMoveMods(m, me).speedMul).toBe(1);
    expect(selfState(me, 0).buff).toBeUndefined();
  });

  it('디톡스 주스: 마시는 중 healRef 로 초록 화면, 2초 뒤 +20', () => {
    const { m, me } = arena();
    me.hp = 50;
    me.heals['heal.detox'] = 1;
    useHeal(m, me, 1);
    expect(selfState(me, 0).healRef).toBe('heal.detox');
    run(m, 1.2);
    expect(me.hp).toBe(70);
    expect(selfState(me, 0).healRef).toBeUndefined();
  });

  it('죽으면 병맛 회복은 특성 공개로 떨어진다', () => {
    const { m, me } = arena();
    me.heals['heal.panacea'] = 2;
    me.heals.bandage = 1;
    forfeitPlayer(m, me);
    const heals = m.items.filter((i) => i.kind === 'heal');
    expect(heals.find((i) => i.trait === 'heal.panacea')?.amount).toBe(2);
    expect(heals.find((i) => i.ref === 'bandage' && !i.trait)?.amount).toBe(1);
  });
});

describe('탄약 (RC-069)', () => {
  it('병맛 탄약을 주우면 탄 수는 그대로 더하고, 다음 장전 탄창에 특성이 붙는다', () => {
    const { m, me } = arena();
    pick(m, me, 'ammo', 'heavy', 'ammo.tracer');
    expect(me.ammo.heavy).toBe(30);
    expect(me.ammoQ.heavy).toEqual(['ammo.tracer']);
    expect(selfState(me, 0).ammoQ).toEqual({ heavy: ['ammo.tracer'] });
    loadGun(m, me, 'rifle');
    expect(me.weapons[0]!.magTrait).toBe('ammo.tracer');
    expect(me.ammoQ.heavy).toEqual([]);
    expect(selfState(me, 0).weapons[0]!.magTrait).toBe('ammo.tracer');
    expect(shoot(m, me, TORSO).find((e) => e.e === 'shot')).toMatchObject({ fx: 'tracer' });
    // 다음 장전은 보통 탄창
    me.weapons[0]!.mag = 0;
    me.ammo.heavy = 30;
    me.actions.push('reload');
    run(m, DATA.items.weapons.rifle!.reload + 0.2);
    expect(me.weapons[0]!.magTrait).toBeUndefined();
  });

  it('정상 특성 탄약은 줄에 안 들어간다, 할인 탄약은 묶음 수 2배', () => {
    const { m, me } = arena();
    pick(m, me, 'ammo', 'light', 'ammo.normal');
    expect(me.ammoQ.light).toEqual([]);
    pick(m, me, 'ammo', 'light', 'ammo.discount');
    expect(me.ammo.light).toBe(30 + 60);
  });

  it('공포탄: 맞혀도 피해 0', () => {
    const { m, me, foe } = arena();
    pick(m, me, 'ammo', 'heavy', 'ammo.blank');
    loadGun(m, me, 'rifle');
    expect(shoot(m, me, TORSO).some((e) => e.e === 'shot' && e.hit)).toBe(true);
    expect(foe.hp).toBe(100);
  });

  it('철갑탄: 헬멧·조끼 무시 (저격 머리 한 방도 헬멧이 못 막음)', () => {
    const { m, me, foe } = arena();
    foe.helmet = 'helmet';
    foe.helmetTrait = 'helmet.normal';
    pick(m, me, 'ammo', 'heavy', 'ammo.ap');
    loadGun(m, me, 'rifle');
    shoot(m, me, HEAD);
    expect(100 - foe.hp).toBeCloseTo(DATA.items.weapons.rifle!.headDamage, 3);
  });

  it('온김에 한발더: 한 번 쏘면 2발(탄도 2발 씀)', () => {
    const { m, me } = arena();
    pick(m, me, 'ammo', 'heavy', 'ammo.double');
    loadGun(m, me, 'rifle');
    const before = me.weapons[0]!.mag;
    const shots = shoot(m, me, TORSO).filter((e) => e.e === 'shot');
    expect(shots.length).toBe(2 * DATA.items.weapons.rifle!.pellets);
    expect(me.weapons[0]!.mag).toBe(before - 2);
  });

  it('불량 탄약: 일부는 불발(탄은 씀), 맞으면 피해 +20%', () => {
    const { m, me, foe } = arena();
    pick(m, me, 'ammo', 'heavy', 'ammo.faulty');
    loadGun(m, me, 'rifle');
    let dry = 0;
    let hit = 0;
    for (let i = 0; i < 20; i++) {
      foe.hp = 100;
      const ev = shoot(m, me, TORSO);
      if (ev.some((e) => e.e === 'gearFx' && e.fx === 'dry')) dry++;
      else if (ev.some((e) => e.e === 'shot' && e.hit)) {
        hit++;
        expect(100 - foe.hp).toBeCloseTo(DATA.items.weapons.rifle!.headDamage * 0.5 * 1.2, 3);
      }
    }
    expect(dry).toBeGreaterThan(0);
    expect(hit).toBeGreaterThan(0);
  });

  it('죽으면 병맛 탄약 줄은 한 묶음씩 특성 공개, 나머지는 보통 탄약 — 다시 주워도 할인 배율은 또 안 붙음', () => {
    const { m, me, foe } = arena();
    pick(m, me, 'ammo', 'light', 'ammo.discount'); // 60발 + 줄 1
    pick(m, me, 'ammo', 'light', null); // +30
    forfeitPlayer(m, me);
    const packs = m.items.filter((i) => i.kind === 'ammo' && i.ref === 'light');
    expect(packs.find((i) => i.trait === 'ammo.discount')?.amount).toBe(30);
    expect(packs.find((i) => !i.trait)?.amount).toBe(60);
    const it = packs.find((i) => i.trait === 'ammo.discount')!;
    foe.x = it.x;
    foe.z = it.z;
    m.items = [it];
    foe.actions.push('pickup');
    run(m, 0.7);
    expect(foe.ammo.light).toBe(30);
    expect(foe.ammoQ.light).toEqual(['ammo.discount']);
  });

  it('병맛 탄약이 든 총을 떨어뜨렸다 주우면 그 탄창 그대로 (특성 없는 총도)', () => {
    const { m, me, foe } = arena();
    pick(m, me, 'ammo', 'heavy', 'ammo.ap');
    loadGun(m, me, 'rifle');
    forfeitPlayer(m, me);
    const gun = m.items.find((i) => i.kind === 'weapon')!;
    m.items = [gun];
    foe.x = gun.x;
    foe.z = gun.z;
    foe.actions.push('pickup');
    run(m, 0.7);
    expect(foe.weapons[0]).toMatchObject({ id: 'rifle', magTrait: 'ammo.ap' });
    expect(foe.weapons[0]!.trait).toBeUndefined();
  });
});
