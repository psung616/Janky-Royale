import { describe, expect, it } from 'vitest';
import { DATA, type GameData } from '../../src/core/data.ts';
import { createMatch, stepMatch, type Match } from '../../src/core/match.ts';
import { stepBody } from '../../src/core/movement.ts';
import { generateMap } from '../../src/core/map.ts';
import { poseChangeSec, poseDims, posturesOn, resolvePose, POSE_CROUCH, POSE_PRONE, POSE_STAND, validatePostures } from '../../src/core/posture.ts';
import { parseClientMsg } from '../../src/core/protocol.ts';

const cfg = DATA.match.player;
const dt = 1 / DATA.match.tickRate;
const pc = cfg.postures!;

describe('자세 수치 (RC-054, gear_design §12)', () => {
  it('데이터가 설계서 확정값과 같다', () => {
    expect(pc.crouch).toMatchObject({ speed: 2.7, eyeHeight: 1.1, height: 1.2, spreadMul: 0.8, enterSec: 0.25 });
    expect(pc.prone).toMatchObject({ speed: 1.2, eyeHeight: 0.35, height: 0.5, spreadMul: 0.6, enterSec: 0.6 });
    expect(pc.proneStandSec).toBe(0.7);
    expect(validatePostures(pc)).toEqual([]);
    expect(posturesOn(DATA.match)).toBe(true);
  });

  it('서기는 기존 값 그대로', () => {
    expect(poseDims(cfg, POSE_STAND)).toEqual({ speed: cfg.walkSpeed, eye: cfg.eyeHeight, height: cfg.height, spreadMul: 1, footstepMul: 1 });
  });

  it('바꾸는 시간: 앉기 0.25 · 엎드리기 0.6 · 엎드림에서 일어서기 0.7', () => {
    expect(poseChangeSec(cfg, 0, 1)).toBe(0.25);
    expect(poseChangeSec(cfg, 1, 0)).toBe(0.25);
    expect(poseChangeSec(cfg, 0, 2)).toBe(0.6);
    expect(poseChangeSec(cfg, 2, 0)).toBe(0.7);
    expect(poseChangeSec(cfg, 2, 2)).toBe(0);
  });

  it('잘못된 수치는 검사가 잡는다', () => {
    expect(validatePostures({ ...pc, prone: { ...pc.prone, eyeHeight: 2 } }).length).toBeGreaterThan(0);
    expect(validatePostures({ crouch: pc.crouch })).not.toEqual([]);
  });
});

describe('자세 규칙', () => {
  const base = { enabled: true, onGround: true, sprint: false, jump: false };
  it('땅에서만 앉거나 엎드린다', () => {
    expect(resolvePose(0, 1, base)).toBe(POSE_CROUCH);
    expect(resolvePose(0, 2, base)).toBe(POSE_PRONE);
    expect(resolvePose(0, 2, { ...base, onGround: false })).toBe(POSE_STAND);
    expect(resolvePose(0, 2, { ...base, enabled: false })).toBe(POSE_STAND);
  });
  it('달리기·점프를 누르면 일어선다', () => {
    expect(resolvePose(2, 2, { ...base, sprint: true })).toBe(POSE_STAND);
    expect(resolvePose(1, 1, { ...base, jump: true })).toBe(POSE_STAND);
  });
  it('입력 자세는 0~2 만 받는다', () => {
    const m = (pose: unknown) => parseClientMsg(JSON.stringify({ t: 'input', seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false, pose }));
    expect(m(2)).toMatchObject({ pose: 2 });
    expect(m(7)).not.toHaveProperty('pose');
    expect(m('1')).not.toHaveProperty('pose');
  });
});

describe('자세별 이동', () => {
  const empty = () => {
    const map = generateMap(1, { ...DATA.match.map, towns: 0, scatterBuildings: 0, trees: 0, rocks: 0, crates: 0, lootScatter: 0 });
    map.obstacles.length = 0;
    for (const c of map.cells) c.length = 0;
    return map;
  };
  const speedOf = (pose: number, sprint = false) => {
    const map = empty();
    const b = { life: 'ground' as 'ground' | 'air', x: 0, z: 0, alt: 0, vy: 0 };
    for (let i = 0; i < 30; i++) stepBody(b, { mx: 1, mz: 0, sprint, healing: false, pose }, map, cfg, dt);
    return Math.hypot(b.x, b.z);
  };
  it('앉으면 2.7 m/s, 엎드리면 1.2 m/s (달리기 무시)', () => {
    expect(speedOf(1)).toBeCloseTo(2.7, 1);
    expect(speedOf(2)).toBeCloseTo(1.2, 1);
    expect(speedOf(1, true)).toBeCloseTo(2.7, 1);
    expect(speedOf(0)).toBeCloseTo(cfg.walkSpeed, 1);
  });
  it('앉거나 엎드린 채로는 점프하지 않는다', () => {
    const map = empty();
    const b = { life: 'ground' as 'ground' | 'air', x: 0, z: 0, alt: 0, vy: 0 };
    stepBody(b, { mx: 0, mz: 0, sprint: false, healing: false, jump: true, pose: 1 }, map, cfg, dt);
    expect(b.alt).toBe(0);
    expect(b.vy).toBe(0);
  });
});

describe('경기 안 자세', () => {
  function duel(data: GameData = DATA): Match {
    const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], data);
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    for (const p of [me, foe]) {
      p.life = 'ground';
      p.alt = 0;
    }
    m.phase = 'playing';
    m.items = [];
    me.x = 0; me.z = 0; foe.x = 0; foe.z = 10;
    m.map.obstacles.length = 0;
    for (const c of m.map.cells) c.length = 0;
    me.weapons[0] = { id: 'sniper', mag: 5 };
    me.drawnId = 'sniper'; // 꺼내는 시간 없이 바로 (RC-058)
    return m;
  }
  const inp = (o: Partial<Match['players'][0]['input']> = {}) => ({ seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false, ...o });

  it('입력대로 앉고, 바꾸는 동안은 쏠 수 없다', () => {
    const m = duel();
    const me = m.players[0]!;
    me.input = inp({ pose: 1 });
    stepMatch(m, dt);
    expect(me.pose).toBe(1);
    expect(me.cooldown).toBeGreaterThan(0.2);
  });

  it('엎드려 있다가 점프 키 → 그 틱엔 일어서기만, 달리기도 일어서기', () => {
    const m = duel();
    const me = m.players[0]!;
    me.input = inp({ pose: 2 });
    stepMatch(m, dt);
    expect(me.pose).toBe(2);
    me.input = inp({ pose: 0 });
    me.actions = ['jump'];
    stepMatch(m, dt);
    expect(me.pose).toBe(0);
    expect(me.alt).toBe(0);
    me.input = inp({ pose: 1 });
    stepMatch(m, dt);
    expect(me.pose).toBe(1);
    me.input = inp({ pose: 1, sprint: true });
    stepMatch(m, dt);
    expect(me.pose).toBe(0);
  });

  it('기능 스위치를 끄면 자세를 무시한다', () => {
    const off: GameData = { ...DATA, match: { ...DATA.match, features: { ...DATA.match.features, postures: false } } };
    const m = duel(off);
    m.players[0]!.input = inp({ pose: 2 });
    stepMatch(m, dt);
    expect(m.players[0]!.pose).toBe(0);
  });

  it('엎드린 적은 가슴 높이로 쏘면 빗나가고, 낮게 겨누면 맞는다', () => {
    const shoot = (aimY: number) => {
      const m = duel();
      const foe = m.players[1]!;
      foe.input = inp({ pose: 2 });
      stepMatch(m, dt);
      expect(foe.pose).toBe(2);
      const hp = foe.hp;
      m.players[0]!.input = inp({ fire: true, pitch: Math.atan2(aimY - cfg.eyeHeight, 10) });
      stepMatch(m, dt);
      return hp - foe.hp;
    };
    expect(shoot(1.2)).toBe(0);
    expect(shoot(0.25)).toBeGreaterThan(0);
  });

  it('엎드리면 눈높이도 낮다 — 낮은 상자 뒤에서 앞이 막힌다', () => {
    const m = duel();
    const me = m.players[0]!;
    m.map.obstacles.push({ shape: 'box', type: 'crate', x: 0, z: 5, hw: 1, hd: 0.3, y0: 0, h: 0.6, style: 0 });
    const c = Math.floor((0 + m.map.half) / m.map.cellSize);
    m.map.cells[c * m.map.cols + c]!.push(m.map.obstacles.length - 1);
    me.input = inp({ pose: 2 });
    stepMatch(m, dt);
    me.cooldown = 0;
    const foe = m.players[1]!;
    const hp = foe.hp;
    me.input = inp({ pose: 2, fire: true, pitch: Math.atan2(0.5 - poseDims(cfg, 2).eye, 10) }); // 막히지 않으면 다리에 맞는 각
    stepMatch(m, dt);
    expect(foe.hp).toBe(hp); // 총알이 엎드린 눈높이(0.35m)에서 나가 0.6m 상자에 막힌다
    // 같은 조준을 서서 쏘면 상자 위로 넘어가 맞는다
    me.input = inp({ pose: 0 });
    stepMatch(m, dt);
    me.cooldown = 0;
    me.prevFire = false;
    me.input = inp({ pose: 0, fire: true, pitch: Math.atan2(1.2 - cfg.eyeHeight, 10) });
    stepMatch(m, dt);
    expect(foe.hp).toBeLessThan(hp);
  });
});
