import { describe, expect, it } from 'vitest';
import { DATA, type GameData } from '../../src/core/data.ts';
import { effectsOf, moveMods } from '../../src/core/gear.ts';
import { createMatch, drainEvents, forfeitPlayer, playerMoveMods, stepMatch, type GameEvent, type Match, type Player } from '../../src/core/match.ts';
import { stepBody, type Body } from '../../src/core/movement.ts';
import { selfState } from '../../src/core/protocol.ts';

const dt = 1 / DATA.match.tickRate;
const cfg = DATA.match.player;
const HEAD = cfg.eyeHeight + 0.1;

function gearData(): GameData {
  const d = structuredClone(DATA) as GameData;
  d.match.features = { ...d.match.features, gear: true };
  for (const w of Object.values(d.items.weapons)) w.spread = 0;
  return d;
}

function arena(): { m: Match; me: Player; foe: Player } {
  const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], gearData());
  const [me, foe] = m.players as [Player, Player];
  for (const p of [me, foe]) {
    p.life = 'ground';
    p.alt = 0;
    p.x = 0;
    p.hp = 100;
    p.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false };
  }
  me.z = 0;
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

/** 바닥에 놓고 줍는다 */
function pick(m: Match, p: Player, kind: 'armor' | 'helmet' | 'shoes' | 'weapon', ref: string, trait: string): void {
  const id = 6000 + m.nextItemId++;
  m.items.push({ id, kind, ref, amount: kind === 'weapon' ? DATA.items.weapons[ref]!.mag : 1, x: p.x, z: p.z, y: p.alt });
  m.traits.set(id, trait);
  p.actions.push('pickup');
  for (let i = 0; i < 20; i++) stepMatch(m, dt);
  drainEvents(m);
}

/** 적의 머리(또는 몸통)를 겨눠 한 발 */
function shoot(m: Match, me: Player, gun: string, aimY: number): GameEvent[] {
  me.weapons[0] = { id: gun, mag: DATA.items.weapons[gun]!.mag };
  me.slot = 0;
  me.drawnId = gun;
  me.cooldown = 0;
  me.input.pitch = Math.atan2(aimY - cfg.eyeHeight, 10);
  me.input.fire = true;
  stepMatch(m, dt);
  me.input.fire = false;
  stepMatch(m, dt);
  return drainEvents(m);
}

describe('헬멧 (RC-065)', () => {
  it('그냥 헬멧: 머리 피해 −30%', () => {
    const { m, me, foe } = arena();
    pick(m, foe, 'helmet', 'helmet', 'helmet.normal');
    shoot(m, me, 'rifle', HEAD);
    expect(100 - foe.hp).toBeCloseTo(DATA.items.weapons.rifle!.headDamage * 0.7, 3);
  });

  it('저격 머리 한 방: 보호 헬멧이면 막고, 헤드셋이면 못 막음', () => {
    const a = arena();
    pick(a.m, a.foe, 'helmet', 'helmet', 'helmet.normal');
    shoot(a.m, a.me, 'sniper', HEAD);
    expect(a.foe.life).toBe('ground');
    const b = arena();
    pick(b.m, b.foe, 'helmet', 'helmet', 'helmet.headset');
    shoot(b.m, b.me, 'sniper', HEAD);
    expect(b.foe.life).toBe('dead');
  });

  it('냄비: 맞으면 모두에게 땡!', () => {
    const { m, me, foe } = arena();
    pick(m, foe, 'helmet', 'helmet', 'helmet.pot');
    expect(shoot(m, me, 'pistol', HEAD).some((e) => e.e === 'gearFx' && e.fx === 'ding' && e.id === foe.id)).toBe(true);
  });
});

describe('조끼 (RC-065)', () => {
  const TORSO = 1.2;
  it('정상 조끼 등급대로 몸통 −30%/−45%, F 로 더 낮은 조끼도 바꿔 입기(벗은 건 정체 유지)', () => {
    const { m, me, foe } = arena();
    pick(m, foe, 'armor', 'vest2', 'vest.normal_heavy');
    shoot(m, me, 'rifle', TORSO);
    expect(100 - foe.hp).toBeCloseTo(DATA.items.weapons.rifle!.headDamage * 0.5 * 0.55, 3);
    pick(m, foe, 'armor', 'vest1', 'vest.normal');
    expect(foe.armor).toBe('vest1');
    const old = m.items.find((i) => i.kind === 'armor')!;
    expect(old.trait).toBe('vest.normal_heavy'); // 바닥 특성 공개 (RC-104)
    expect(m.traits.get(old.id)).toBe('vest.normal_heavy');
  });

  it('뽁뽁이: 처음 2발은 몸통 피해 0, 그 뒤 사라짐', () => {
    const { m, me, foe } = arena();
    pick(m, foe, 'armor', 'vest1', 'vest.bubble');
    const ev = [...shoot(m, me, 'pistol', TORSO), ...shoot(m, me, 'pistol', TORSO)];
    expect(foe.hp).toBe(100);
    expect(ev.filter((e) => e.e === 'gearFx' && e.fx === 'pop')).toHaveLength(2);
    expect(foe.armor).toBeNull();
    shoot(m, me, 'pistol', TORSO);
    expect(foe.hp).toBeLessThan(100);
  });

  it('택배 상자: 3번 맞으면 찢어짐', () => {
    const { m, me, foe } = arena();
    foe.hp = 1000;
    pick(m, foe, 'armor', 'vest1', 'vest.box');
    for (let i = 0; i < 3; i++) shoot(m, me, 'pistol', TORSO);
    expect(foe.armor).toBeNull();
  });

  it('죽으면 헬멧·조끼·신발이 특성 공개로 떨어짐', () => {
    const { m, foe } = arena();
    pick(m, foe, 'armor', 'vest1', 'vest.whiny');
    pick(m, foe, 'helmet', 'helmet', 'helmet.golden');
    pick(m, foe, 'shoes', 'shoes', 'shoes.wings');
    m.items = [];
    forfeitPlayer(m, foe);
    expect(m.items.map((i) => i.trait).filter(Boolean).sort()).toEqual(['helmet.golden', 'shoes.wings', 'vest.whiny']);
  });
});

describe('신발 (RC-065)', () => {
  const walk = (m: Match, p: Player, ticks: number, sprint = false) => {
    p.input.mz = 1;
    p.input.sprint = sprint;
    const z0 = p.z;
    for (let i = 0; i < ticks; i++) stepMatch(m, dt);
    p.input.mz = 0;
    p.input.sprint = false;
    return p.z - z0;
  };

  it('그냥 운동화: 이동 +10%', () => {
    const { m, me } = arena();
    pick(m, me, 'shoes', 'shoes', 'shoes.normal');
    expect(walk(m, me, 30)).toBeCloseTo(cfg.walkSpeed * 1.1, 1);
  });

  it('퇴근 5분 전: 달리면 10초 동안 ×5 (그동안 사격 불가), 30초 재충전', () => {
    const { m, me } = arena();
    pick(m, me, 'shoes', 'shoes', 'shoes.quitting_time');
    const d = walk(m, me, 30, true);
    expect(d).toBeGreaterThan(cfg.sprintSpeed * 3);
    expect(me.burstLeft).toBeGreaterThan(0);
    // 폭주 중 달리며 쏘기 → 안 나감
    me.weapons[0] = { id: 'smg', mag: 30 };
    me.slot = 0;
    me.drawnId = 'smg';
    me.input.sprint = true;
    me.input.mz = 1;
    me.input.fire = true;
    stepMatch(m, dt);
    expect(drainEvents(m).some((e) => e.e === 'shot')).toBe(false);
    me.input.fire = false;
    me.input.mz = 0;
    for (let i = 0; i < 10 * 30; i++) stepMatch(m, dt);
    expect(me.burstLeft).toBe(0);
    expect(me.burstCd).toBeGreaterThan(20);
  });

  it('빠른 신발도 얇은 벽을 뚫지 않는다 (0.4m 걸음으로 나눠 검사)', () => {
    const { m, me } = arena();
    m.map.obstacles.push({ shape: 'box', type: 'crate', x: 0, z: 3, hw: 2, hd: 0.05, y0: 0, h: 3, style: 0 });
    const c = Math.floor(m.map.half / m.map.cellSize);
    m.map.cells[c * m.map.cols + c]!.push(m.map.obstacles.length - 1);
    pick(m, me, 'shoes', 'shoes', 'shoes.quitting_time');
    walk(m, me, 60, true);
    expect(me.z).toBeLessThan(3);
  });

  it('중력 구독 해지: 점프가 약 5배 높음', () => {
    const top = (trait: string | null) => {
      const { m, me } = arena();
      if (trait) pick(m, me, 'shoes', 'shoes', trait);
      me.actions.push('jump');
      let hi = 0;
      for (let i = 0; i < 120; i++) {
        stepMatch(m, dt);
        hi = Math.max(hi, me.alt);
      }
      return hi;
    };
    expect(top('shoes.no_gravity') / top(null)).toBeGreaterThan(4);
  });

  it('물걸레 양말: 멈춰도 조금 미끄러진다', () => {
    const { m, me } = arena();
    pick(m, me, 'shoes', 'shoes', 'shoes.wet_socks');
    walk(m, me, 30);
    const z = me.z;
    for (let i = 0; i < 10; i++) stepMatch(m, dt);
    expect(me.z - z).toBeGreaterThan(0.3);
  });

  it('만보기: 100m 마다 체력 +5', () => {
    const { m, me } = arena();
    me.hp = 50;
    pick(m, me, 'shoes', 'shoes', 'shoes.pedometer');
    walk(m, me, Math.ceil((105 / (cfg.walkSpeed * 0.95)) * 30));
    expect(me.hp).toBe(55);
  });

  it('형님 구두: 받는 피해 −10%', () => {
    const { m, me, foe } = arena();
    pick(m, foe, 'shoes', 'shoes', 'shoes.big_bro');
    shoot(m, me, 'rifle', 1.2);
    expect(100 - foe.hp).toBeCloseTo(DATA.items.weapons.rifle!.headDamage * 0.5 * 0.9, 3);
  });

  it('화면 예측은 내 SelfState 만으로 서버와 같은 이동 효과를 만든다', () => {
    const { m, me } = arena();
    pick(m, me, 'shoes', 'shoes', 'shoes.mood');
    pick(m, me, 'helmet', 'helmet', 'helmet.kickboard');
    pick(m, me, 'armor', 'vest1', 'vest.padding');
    const s = selfState(me, 0);
    const held = s.slot !== 2 ? s.weapons[s.slot] : null;
    expect(moveMods(m.data.gear, { heldTrait: held?.trait, helmetTrait: s.helmetTrait, armorTrait: s.armorTrait, shoesTrait: s.shoesTrait, shoeRoll: s.shoeRoll })).toEqual(playerMoveMods(m, me));
    expect(me.shoeRoll).toBeGreaterThanOrEqual(0.8);
    expect(me.shoeRoll).toBeLessThanOrEqual(1.2);
    expect(effectsOf(m.data.gear, 'shoes.mood').randomSpeed).toEqual([0.8, 1.2]);
  });

  it('폭주가 끝나는 틱까지 화면 예측(SelfState 로 다시 계산)이 서버와 같다', () => {
    const { m, me } = arena();
    pick(m, me, 'shoes', 'shoes', 'shoes.quitting_time');
    me.input = { ...me.input, mz: 1, sprint: true };
    let worst = 0;
    for (let t = 0; t < 400; t++) {
      // 화면: 지난 틱 서버 상태(SelfState) + 같은 입력으로 한 틱 예측
      const s = selfState(me, 0);
      const body: Body = { life: me.life, x: me.x, z: me.z, alt: me.alt, vy: s.vy };
      if (s.burst) [body.burstLeft, body.burstCd] = s.burst;
      if (s.mv) [body.mvx, body.mvz] = s.mv;
      const mods = moveMods(m.data.gear, { shoesTrait: s.shoesTrait, shoeRoll: s.shoeRoll });
      stepBody(body, { mx: 0, mz: 1, sprint: true, healing: false, pose: 0, yaw: 0, ...(mods.burst ? { burst: mods.burst } : {}), ...(mods.speedMul !== 1 ? { speedMul: mods.speedMul } : {}) }, m.map, cfg, dt);
      stepMatch(m, dt);
      worst = Math.max(worst, Math.hypot(body.x - me.x, body.z - me.z));
    }
    expect(worst).toBeLessThan(0.02);
  });

  it('가만히 서서 달리기 키만 누르면 폭주가 시작되지 않는다', () => {
    const { m, me } = arena();
    pick(m, me, 'shoes', 'shoes', 'shoes.quitting_time');
    me.input.sprint = true;
    for (let i = 0; i < 10; i++) stepMatch(m, dt);
    expect(me.burstLeft).toBe(0);
    expect(me.burstCd).toBe(0);
  });
});
