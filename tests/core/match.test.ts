import { describe, expect, it } from 'vitest';
import { botName, DATA } from '../../src/core/data.ts';
import { createMatch, drainEvents, forfeitPlayer, LEAVE_WEAPON, stepMatch, type Match } from '../../src/core/match.ts';
import { createZone, isOutsideZone, stepZone } from '../../src/core/zone.ts';
import { createRng } from '../../src/core/rng.ts';
import { stepBody } from '../../src/core/movement.ts';
import { buildSnapshot, parseClientMsg, PLAYER_FIELDS } from '../../src/core/protocol.ts';

const dt = 1 / DATA.match.tickRate;
const bots = (n: number) => Array.from({ length: n }, (_, i) => ({ name: botName(DATA, i + 1), bot: true }));

function runToEnd(m: Match, maxSec = 900): void {
  while (m.phase !== 'ended' && m.time < maxSec) {
    stepMatch(m, dt);
    drainEvents(m);
  }
}

describe('매치 (봇만)', () => {
  it('봇은 탄이 없으면 주먹·근접 무기로도 싸운다', () => {
    let swings = 0;
    for (const seed of [1, 2]) {
      const m = createMatch(seed, bots(DATA.match.maxPlayers), DATA);
      while (m.phase !== 'ended' && m.time < 900) {
        stepMatch(m, dt);
        for (const e of drainEvents(m)) if (e.e === 'melee') swings++;
      }
    }
    expect(swings).toBeGreaterThan(0);
  });

  it('끝까지 진행하면 우승자 1명이 남는다', () => {
    const m = createMatch(3, bots(DATA.match.maxPlayers), DATA);
    runToEnd(m);
    expect(m.phase).toBe('ended');
    expect(m.players.filter((p) => p.life !== 'dead')).toHaveLength(1);
    const places = m.players.map((p) => p.placement).sort((a, b) => a - b);
    expect(places).toEqual(m.players.map((_, i) => i + 1));
  });

  it('결정론: 같은 시드·같은 입력이면 같은 결과', () => {
    const a = createMatch(11, bots(12), DATA);
    const b = createMatch(11, bots(12), DATA);
    runToEnd(a);
    runToEnd(b);
    expect(a.time).toBe(b.time);
    expect(a.winner).toBe(b.winner);
    expect(a.players.map((p) => p.kills)).toEqual(b.players.map((p) => p.kills));
  });

  it('수송기에서 안 뛰어내리면 경로 끝에서 자동으로 강하한다', () => {
    const m = createMatch(5, [{ name: '나', bot: false }, ...bots(3)], DATA);
    while (m.plane.t < m.plane.duration) stepMatch(m, dt);
    stepMatch(m, dt);
    expect(m.players[0]!.life).toBe('air');
  });
});

describe('사람 플레이어 행동', () => {
  function landedHuman(): Match {
    const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], DATA);
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    for (const p of [me, foe]) {
      p.life = 'ground';
      p.alt = 0;
    }
    m.phase = 'playing';
    m.items = [];
    // 빈 들판으로 옮긴다
    me.x = 0; me.z = 0; foe.x = 0; foe.z = 10;
    m.map.obstacles.length = 0;
    for (const c of m.map.cells) c.length = 0;
    return m;
  }

  it('무기를 주워서 쏘면 상대가 피해를 입는다', () => {
    const m = landedHuman();
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    m.items.push({ id: 999, kind: 'weapon', ref: 'rifle', amount: 30, x: 0.5, z: 0 });
    me.actions.push('pickup');
    stepMatch(m, dt);
    expect(me.weapons[0]?.id).toBe('rifle');
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, fire: true, sprint: false };
    for (let i = 0; i < 30; i++) stepMatch(m, dt);
    expect(foe.hp).toBeLessThan(DATA.match.player.maxHp);
    expect(me.weapons[0]!.mag).toBeLessThan(30);
  });

  it('방어구는 피해를 줄인다', () => {
    const m = landedHuman();
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    me.weapons[0] = { id: 'sniper', mag: 5 };
    foe.armor = 'vest2';
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, fire: true, sprint: false };
    stepMatch(m, dt);
    const dmg = DATA.items.weapons.sniper!.damage * (1 - DATA.items.armor.vest2!.reduction);
    expect(foe.hp).toBeCloseTo(DATA.match.player.maxHp - dmg);
  });

  it('죽으면 소지품을 떨어뜨리고 처치가 기록된다', () => {
    const m = landedHuman();
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    me.weapons[0] = { id: 'sniper', mag: 5 };
    foe.weapons[0] = { id: 'smg', mag: 10 };
    foe.hp = 10;
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, fire: true, sprint: false };
    stepMatch(m, dt);
    expect(foe.life).toBe('dead');
    expect(me.kills).toBe(1);
    expect(m.items.some((it) => it.ref === 'smg')).toBe(true);
    expect(m.phase).toBe('ended');
    expect(m.winner).toBe(me.id);
  });

  it('총이 없으면 주먹질: 앞의 적만 맞고 등 뒤는 안 맞는다', () => {
    const m = landedHuman();
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    foe.z = 1.4; // 바로 앞(+z)
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, fire: true, sprint: false };
    stepMatch(m, dt);
    const fists = DATA.items.melee.fists!;
    expect(foe.hp).toBeCloseTo(DATA.match.player.maxHp - fists.damage);
    // 쿨다운 동안은 다시 못 친다
    stepMatch(m, dt);
    expect(foe.hp).toBeCloseTo(DATA.match.player.maxHp - fists.damage);
    // 뒤로 돌면 안 맞는다
    const hp = foe.hp;
    me.input.yaw = Math.PI;
    for (let i = 0; i < 30; i++) stepMatch(m, dt);
    expect(foe.hp).toBe(hp);
  });

  it('주먹은 사거리 밖이면 안 맞는다', () => {
    const m = landedHuman();
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    foe.z = 5;
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, fire: true, sprint: false };
    for (let i = 0; i < 30; i++) stepMatch(m, dt);
    expect(foe.hp).toBe(DATA.match.player.maxHp);
  });

  it('근접 무기를 주우면 3번 칸에 들고, 더 세게 친다. 죽으면 떨어뜨린다', () => {
    const m = landedHuman();
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    m.items.push({ id: 998, kind: 'melee', ref: 'bat', amount: 1, x: 0.5, z: 0 });
    me.actions.push('pickup');
    stepMatch(m, dt);
    expect(me.melee).toBe('bat');
    expect(me.slot).toBe(2);
    foe.z = 1.8;
    foe.melee = 'pipe';
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, fire: true, sprint: false };
    stepMatch(m, dt);
    expect(foe.hp).toBeCloseTo(DATA.match.player.maxHp - DATA.items.melee.bat!.damage);
    foe.hp = 1;
    for (let i = 0; i < 40; i++) stepMatch(m, dt);
    expect(foe.life).toBe('dead');
    expect(m.items.some((it) => it.kind === 'melee' && it.ref === 'pipe')).toBe(true);
  });

  it('근접 공격은 벽 너머로 닿지 않는다', () => {
    const m = landedHuman();
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    foe.z = 1.4;
    m.map.obstacles.push({ shape: 'box', type: 'crate', x: 0, z: 0.7, hw: 1, hd: 0.05, h: 2, style: 0 });
    const c = Math.floor((0 + m.map.half) / m.map.cellSize);
    m.map.cells[c * m.map.cols + c]!.push(m.map.obstacles.length - 1);
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, fire: true, sprint: false };
    for (let i = 0; i < 30; i++) stepMatch(m, dt);
    expect(foe.hp).toBe(DATA.match.player.maxHp);
  });

  it('회복 아이템은 시간이 지나면 체력을 채운다', () => {
    const m = landedHuman();
    const me = m.players[0]!;
    me.hp = 40;
    me.heals.bandage = 1;
    me.actions.push('heal');
    const steps = Math.ceil(DATA.items.heals.bandage!.time / dt) + 2;
    for (let i = 0; i < steps; i++) stepMatch(m, dt);
    expect(me.hp).toBe(40 + DATA.items.heals.bandage!.heal);
    expect(me.heals.bandage).toBe(0);
  });
});

describe('자기장', () => {
  it('단계마다 작아지고 다음 원은 현재 원 안에 있다', () => {
    const cfg = DATA.match.zone;
    const z = createZone(cfg, createRng(1), 240);
    let lastR = z.r;
    let t = 0;
    while (z.stage !== 'done' && t < 2000) {
      expect(Math.hypot(z.toX - z.x, z.toZ - z.z) + z.toR).toBeLessThanOrEqual(z.r + 1e-6);
      stepZone(z, cfg, createRng(t), 240, 0.5);
      expect(z.r).toBeLessThanOrEqual(lastR + 1e-9);
      lastR = z.r;
      t += 0.5;
    }
    expect(z.r).toBe(cfg.phases.at(-1)!.radius);
    expect(isOutsideZone(z, z.x + 1, z.z)).toBe(true);
  });
});

describe('이동', () => {
  it('공중에서 고도가 줄어 착지한다', () => {
    const m = createMatch(2, bots(1), DATA);
    const b = { life: 'air' as const as 'air' | 'ground', x: 0, z: 0, alt: 100 };
    let landed = false;
    for (let i = 0; i < 2000 && !landed; i++) landed = stepBody(b, { mx: 1, mz: 0, sprint: false, healing: false }, m.map, DATA.match.player, dt);
    expect(landed).toBe(true);
    expect(b.life).toBe('ground');
    expect(b.alt).toBe(0);
  });
});

describe('프로토콜', () => {
  it('잘못된 클라이언트 메시지는 거른다', () => {
    expect(parseClientMsg('not json')).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'input', seq: 'x' }))).toBeNull();
    const ok = parseClientMsg(JSON.stringify({ t: 'input', seq: 3, mx: 5, mz: -0.5, yaw: 1, fire: true, act: ['jump', 'hack'] }));
    expect(ok).toEqual({ t: 'input', seq: 3, mx: 1, mz: -0.5, yaw: 1, fire: true, sprint: false, act: ['jump'] });
    expect(parseClientMsg(JSON.stringify({ t: 'hello', v: 1, name: '<b>가나다라마바사아자차카타파</b>' }))).toEqual({ t: 'hello', v: 1, name: 'b가나다라마바사아자차카' });
  });

  it('스냅숏은 플레이어마다 고정 필드 수', () => {
    const m = createMatch(4, bots(5), DATA);
    const s = buildSnapshot(m, []);
    expect(s.p.length).toBe(5 * PLAYER_FIELDS);
  });
});

describe('플레이어 탈락·나가기로 경기 종료', () => {
  function landed(roster: { name: string; bot: boolean }[]): Match {
    const m = createMatch(21, roster, DATA);
    m.players.forEach((p, i) => {
      p.life = 'ground';
      p.alt = 0;
      p.x = i * 30;
      p.z = 0;
    });
    m.phase = 'playing';
    return m;
  }

  it('플레이어가 모두 탈락하면 봇이 남아 있어도 바로 끝난다', () => {
    const m = landed([{ name: '나', bot: false }, ...bots(4)]);
    m.players[0]!.hp = 1;
    m.players[0]!.life = 'ground';
    forfeitPlayer(m, m.players[0]!);
    stepMatch(m, dt);
    expect(m.phase).toBe('ended');
    expect(m.endReason).toBe('humansOut');
    expect(m.winner).toBeNull();
    const survivors = m.players.filter((p) => p.life !== 'dead');
    expect(survivors).toHaveLength(4);
    expect(survivors.every((p) => p.bot && p.placement === 1)).toBe(true);
    expect(m.players[0]!.placement).toBe(5);
  });

  it('플레이어가 한 명이라도 살아 있으면 계속한다', () => {
    const m = landed([{ name: '나', bot: false }, { name: '친구', bot: false }, ...bots(3)]);
    forfeitPlayer(m, m.players[0]!);
    stepMatch(m, dt);
    expect(m.phase).toBe('playing');
  });

  it('나가기는 소지품을 떨어뜨리고 나감(leave)으로 기록된다', () => {
    const m = landed([{ name: '나', bot: false }, { name: '친구', bot: false }, ...bots(2)]);
    m.items = [];
    m.players[0]!.weapons[0] = { id: 'smg', mag: 10 };
    forfeitPlayer(m, m.players[0]!);
    const kill = drainEvents(m).find((e) => e.e === 'kill');
    expect(kill).toMatchObject({ victim: 1, killer: null, weapon: LEAVE_WEAPON });
    expect(m.items.some((it) => it.ref === 'smg')).toBe(true);
    forfeitPlayer(m, m.players[0]!); // 두 번 나가도 아무 일 없음
    expect(drainEvents(m)).toHaveLength(0);
  });

  it('봇만의 경기는 사람 탈락 규칙과 상관없이 최후의 1인까지 간다', () => {
    const m = createMatch(3, bots(12), DATA);
    runToEnd(m);
    expect(m.endReason).toBe('last');
    expect(m.players.filter((p) => p.life !== 'dead')).toHaveLength(1);
  });
});
