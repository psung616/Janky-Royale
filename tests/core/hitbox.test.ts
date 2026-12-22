import { describe, expect, it } from 'vitest';
import { DATA, validateData } from '../../src/core/data.ts';
import { bodyCapsules, hitboxConfig, PART_ARM, PART_HEAD, PART_LEG, PART_TORSO, rayBody, rayCapsule, torsoAimY, validateHitbox, type Capsule } from '../../src/core/hitbox.ts';
import { createMatch, drainEvents, stepMatch, type Match } from '../../src/core/match.ts';

const dt = 1 / DATA.match.tickRate;
const cfg = DATA.match.player;
const hb = hitboxConfig(cfg);
const W = DATA.items.weapons;

describe('캡슐 수학', () => {
  it('광선 vs 캡슐: 몸통·끝 구·빗나감·안에서 시작', () => {
    const c: Capsule = { ax: 0, ay: 0, az: 5, bx: 0, by: 2, bz: 5, r: 0.5, part: PART_TORSO };
    expect(rayCapsule(0, 1, 0, 0, 0, 1, c)).toBeCloseTo(4.5);
    expect(rayCapsule(0, 2.3, 0, 0, 0, 1, c)).toBeGreaterThan(4.5); // 위쪽 구
    expect(rayCapsule(0, 2.3, 0, 0, 0, 1, c)).toBeLessThan(5);
    expect(rayCapsule(0, 3, 0, 0, 0, 1, c)).toBe(Infinity);
    expect(rayCapsule(0, 1, 0, 0, 0, -1, c)).toBe(Infinity); // 반대 방향
    expect(rayCapsule(0, 1, 5, 0, 0, 1, c)).toBe(0); // 안에서
    // 캡슐 밖인데 축을 늘인 원기둥 안(끝 구 근처)에서 바깥쪽으로 쏘면 빗나감 (검증에서 찾은 경우)
    const s: Capsule = { ax: 0, ay: 0, az: 0, bx: 0, by: 1, bz: 0, r: 0.2, part: PART_TORSO };
    expect(rayCapsule(0.18, 1.1, 0, Math.sin(1.2), Math.cos(1.2), 0, s)).toBe(Infinity);
  });
  it('구(머리)', () => {
    const s: Capsule = { ax: 0, ay: 1.6, az: 3, bx: 0, by: 1.6, bz: 3, r: 0.14, part: PART_HEAD };
    expect(rayCapsule(0, 1.6, 0, 0, 0, 1, s)).toBeCloseTo(2.86);
  });
  it('데이터 검사', () => {
    expect(validateHitbox(cfg.hitbox)).toEqual([]);
    const old = structuredClone(DATA);
    delete (old.items.weapons.pistol as { headDamage?: number }).headDamage;
    expect(validateData(old).some((e) => e.includes('headDamage'))).toBe(true);
    expect(validateHitbox({ ...hb, headRadius: 0 }).length).toBeGreaterThan(0);
  });
});

/** 10m 앞에서 수평으로 높이 h 를 쏘면 맞는 부위 */
const partAt = (h: number, opts: { pose?: number; held?: 'gun' | 'other'; x?: number; dist?: number; yaw?: number } = {}) => {
  const caps = bodyCapsules([], 0, opts.dist ?? 10, 0, opts.yaw ?? Math.PI, 0, opts.pose ?? 0, opts.held ?? 'gun', hb);
  const r = rayBody(opts.x ?? 0, h, 0, 0, 0, 1, caps);
  return r.t === Infinity ? null : r.part;
};

describe('부위 (서 있을 때, 정면)', () => {
  it('머리 1.62 · 가슴 1.2 · 배 1.0 · 다리 0.5 · 머리 위 빗나감', () => {
    expect(partAt(1.62)).toBe(PART_HEAD);
    expect(partAt(1.2)).toBe(PART_TORSO);
    expect(partAt(1.0)).toBe(PART_TORSO);
    expect(partAt(0.5, { x: 0.1 })).toBe(PART_LEG);
    expect(partAt(0.5, { x: 0 })).toBeNull(); // 두 다리 사이
    expect(partAt(1.95)).toBeNull();
    // 새 몸(RC-162): 머리 구 중심 1.695·반지름 0.15 — 정수리 쪽 1.82 도 머리
    expect(partAt(1.82)).toBe(PART_HEAD);
  });
  it('총 든 팔은 몸 앞에 있어 가슴 높이를 정면에서 쏘면 팔이 먼저 맞을 수 있다 — 옆(몸통 바깥)은 빗나감', () => {
    expect([PART_ARM, PART_TORSO]).toContain(partAt(1.36));
    expect(partAt(1.2, { x: 0.6 })).toBeNull();
  });
  it('맨손이면 팔이 옆에 내려가 있다 (옆구리 바깥 높이 1.1)', () => {
    expect(partAt(1.1, { held: 'other', x: 0.25 })).toBe(PART_ARM);
  });
  it('봇·조준 보조가 겨누는 높이(torsoAimY)는 서기·앉기는 몸통, 엎드린 몸은 어느 쪽을 보든 맞는다 (허공을 겨누지 않게)', () => {
    const P = cfg.postures!;
    expect(partAt(torsoAimY(0, cfg.eyeHeight * 0.8), { held: 'other' })).toBe(PART_TORSO);
    expect(partAt(torsoAimY(1, P.crouch.eyeHeight * 0.8), { pose: 1, held: 'other' })).toBe(PART_TORSO);
    for (const y of [P.prone.eyeHeight * 0.8, P.prone.height * 0.6]) for (const yaw of [0, Math.PI / 2, Math.PI]) expect(partAt(torsoAimY(2, y), { pose: 2, held: 'other', yaw })).not.toBeNull();
  });
});

describe('부위 (앉기·엎드리기)', () => {
  it('앉으면 머리가 1.22 근처, 서 있을 때 머리 높이(1.62)는 빗나감', () => {
    expect(partAt(1.22, { pose: 1 })).toBe(PART_HEAD);
    expect(partAt(1.62, { pose: 1 })).toBeNull();
  });
  it('엎드리면 옆에서 본 몸이 앞뒤로 길다: 머리 쪽·발 쪽', () => {
    // 옆(+x 방향)에서 쏘기: 사람은 +z 를 보고 엎드림, 광선은 x 축
    const caps = bodyCapsules([], 0, 0, 0, 0, 0, 2, 'other', hb);
    const side = (z: number, h: number) => {
      const r = rayBody(-10, h, z, 1, 0, 0, caps);
      return r.t === Infinity ? null : r.part;
    };
    expect(side(0.62, 0.38)).toBe(PART_HEAD);
    expect(side(0.1, 0.26)).toBe(PART_TORSO);
    expect(side(-0.6, 0.11)).toBe(PART_LEG);
    expect(side(0.1, 0.8)).toBeNull();
  });
});

describe('경기 안 피해 (RC-056)', () => {
  // 탄 퍼짐이 있으면 10m 에서 수십 cm 흩어져 부위가 운에 달린다 → 시험용으로 퍼짐 0
  const D = structuredClone(DATA);
  for (const w of Object.values(D.items.weapons)) w.spread = 0;
  function duel(): Match {
    const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], D);
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    for (const p of [me, foe]) {
      p.life = 'ground';
      p.alt = 0;
    }
    m.phase = 'playing';
    m.items = [];
    me.x = 0; me.z = 0; foe.x = 0.1; foe.z = 10; // 0.1 비켜 서야 정면 광선이 두 다리 사이로 빠지지 않는다
    foe.yaw = Math.PI; // 나를 봄
    foe.slot = 2; // 맨손(팔 내림) — 가슴 앞에 팔이 없게
    m.map.obstacles.length = 0;
    for (const c of m.map.cells) c.length = 0;
    return m;
  }
  const shoot = (m: Match, weapon: string, h: number) => {
    const me = m.players[0]!;
    me.weapons[0] = { id: weapon, mag: 30 };
    me.drawnId = weapon; // 꺼내는 시간 없이 바로 (RC-058)
    me.slot = 0;
    me.cooldown = 0;
    me.prevFire = false;
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: Math.atan2(h - cfg.eyeHeight, 10), fire: true, sprint: false };
    stepMatch(m, dt);
    me.input = { ...me.input, fire: false };
    return drainEvents(m);
  };

  it('부위별 피해 = 머리 피해 × 배율 (권총 40 / 20 / 10)', () => {
    for (const [h, want] of [[1.62, 40], [1.2, 20], [0.45, 10]] as const) {
      const m = duel();
      m.players[1]!.hp = 1000;
      shoot(m, 'pistol', h);
      expect(1000 - m.players[1]!.hp).toBeCloseTo(want, 5);
    }
  });

  it('shot 사건에 부위, 머리 처치는 kill 사건에 head', () => {
    const m = duel();
    const ev = shoot(m, 'sniper', 1.62);
    const shot = ev.find((e) => e.e === 'shot') as { part: number };
    expect(shot.part).toBe(PART_HEAD);
    expect(ev.some((e) => e.e === 'kill' && (e as { head?: boolean }).head === true)).toBe(true);
  });

  it('저격총 몸통 2발 처치, 머리 한 방 (헬멧 없음)', () => {
    const m = duel();
    shoot(m, 'sniper', 1.2);
    expect(m.players[1]!.hp).toBe(50);
    shoot(m, 'sniper', 1.2);
    expect(m.players[1]!.life).toBe('dead');
  });

  it('머리 한 방 처치는 저격총만 — 소총 머리는 44', () => {
    const m = duel();
    shoot(m, 'rifle', 1.62);
    expect(m.players[1]!.hp).toBeCloseTo(100 - W.rifle!.headDamage);
  });

  it('조끼는 몸통만 막는다 (다리·머리는 그대로)', () => {
    const vest = DATA.items.armor.vest2!.reduction;
    const leg = duel();
    leg.players[1]!.armor = 'vest2';
    shoot(leg, 'pistol', 0.45);
    expect(100 - leg.players[1]!.hp).toBeCloseTo(10);
    const body = duel();
    body.players[1]!.armor = 'vest2';
    shoot(body, 'pistol', 1.2);
    expect(100 - body.players[1]!.hp).toBeCloseTo(20 * (1 - vest));
    const head = duel();
    head.players[1]!.armor = 'vest2';
    shoot(head, 'pistol', 1.62);
    expect(100 - head.players[1]!.hp).toBeCloseTo(40);
  });

  it('벽이 먼저면 피해 없음', () => {
    const m = duel();
    m.map.obstacles.push({ shape: 'box', type: 'crate', x: 0, z: 5, hw: 1, hd: 0.3, y0: 0, h: 2.5, style: 0 });
    const c = Math.floor((0 + m.map.half) / m.map.cellSize);
    m.map.cells[c * m.map.cols + c]!.push(m.map.obstacles.length - 1);
    shoot(m, 'sniper', 1.62);
    expect(m.players[1]!.hp).toBe(100);
  });

  it('데이터: 확정 수치 (gear_design §3.2)', () => {
    expect([W.pistol!.headDamage, W.smg!.headDamage, W.rifle!.headDamage, W.shotgun!.headDamage, W.sniper!.headDamage]).toEqual([40, 26, 44, 24, 100]);
    expect(W.sniper!.headshotKill).toBe(true);
    expect(hb.zones).toEqual({ head: 1, torso: 0.5, arm: 0.25, leg: 0.25 });
    expect([W.pistol!.name, W.smg!.name, W.rifle!.name, W.shotgun!.name, W.sniper!.name]).toEqual(['K5 권총', 'K7 기관단총', 'K2 소총', '펌프 산탄총', 'K14 저격총']);
  });
});
