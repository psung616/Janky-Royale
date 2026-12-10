import { describe, expect, it } from 'vitest';
import { botName, DATA } from '../../src/core/data.ts';
import { createMatch, drainEvents, forfeitPlayer, LEAVE_WEAPON, stepMatch, type Match } from '../../src/core/match.ts';
import { createZone, isOutsideZone, stepZone } from '../../src/core/zone.ts';
import { createRng } from '../../src/core/rng.ts';
import { stepBody } from '../../src/core/movement.ts';
import { generateMap } from '../../src/core/map.ts';
import { buildSnapshot, MAX_PITCH, parseClientMsg, PLAYER_FIELDS } from '../../src/core/protocol.ts';

const dt = 1 / DATA.match.tickRate;
/** 10m 앞 상대의 가슴(1m 높이)을 겨누는 각 */
const CHEST = Math.atan2(1 - DATA.match.player.eyeHeight, 10);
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
  }, 20_000); // 경기 인원 가득 찬 매치 두 판 시뮬레이션 — PC 가 바쁘면 5초를 넘길 수 있다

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
  function landedHuman(data = DATA): Match {
    const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], data);
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    for (const p of [me, foe]) {
      p.life = 'ground';
      p.alt = 0;
      p.fistTrait = 'fist.normal'; // 주먹 특성은 장비 난수(아이템 수에 따라 바뀜) — 규칙만 시험 (RC-106)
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
    m.items.push({ id: 999, kind: 'weapon', ref: 'rifle', amount: 30, x: 0.5, z: 0, y: 0 });
    me.actions.push('pickup');
    for (let i = 0; i < 16; i++) stepMatch(m, dt); // 줍는 데 0.5초 (RC-058)
    expect(me.weapons[0]?.id).toBe('rifle');
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: CHEST, fire: true, sprint: false };
    for (let i = 0; i < 30; i++) stepMatch(m, dt);
    expect(foe.hp).toBeLessThan(DATA.match.player.maxHp);
    expect(me.weapons[0]!.mag).toBeLessThan(30);
  });

  it('방어구는 피해를 줄인다', () => {
    // 탄 퍼짐 0 — 난수에 따라 팔에 맞으면(조끼 없음) 계산이 달라진다 (RC-106 에서 지도 난수가 바뀌며 드러남)
    const still = structuredClone(DATA);
    still.items.weapons.sniper!.spread = 0;
    const m = landedHuman(still);
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    me.weapons[0] = { id: 'sniper', mag: 5 };
    me.drawnId = 'sniper'; // 꺼내는 시간 없이 바로 (RC-058)
    foe.armor = 'vest2';
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: CHEST, fire: true, sprint: false };
    stepMatch(m, dt);
    // 가슴(몸통) 명중: 머리 피해 × 몸통 배율 × (1 − 조끼 감소) (RC-056)
    const dmg = DATA.items.weapons.sniper!.headDamage * DATA.match.player.hitbox!.zones.torso * (1 - DATA.items.armor.vest2!.reduction);
    expect(foe.hp).toBeCloseTo(DATA.match.player.maxHp - dmg);
  });

  it('죽으면 소지품을 떨어뜨리고 처치가 기록된다', () => {
    const m = landedHuman();
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    me.weapons[0] = { id: 'sniper', mag: 5 };
    me.drawnId = 'sniper'; // 꺼내는 시간 없이 바로 (RC-058)
    foe.weapons[0] = { id: 'smg', mag: 10 };
    foe.drawnId = 'smg'; // 꺼내는 시간 없이 바로 (RC-058)
    foe.hp = 10;
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: CHEST, fire: true, sprint: false };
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
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: CHEST, fire: true, sprint: false };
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
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: CHEST, fire: true, sprint: false };
    for (let i = 0; i < 30; i++) stepMatch(m, dt);
    expect(foe.hp).toBe(DATA.match.player.maxHp);
  });

  it('근접 무기를 주우면 3번 칸에 들고, 더 세게 친다. 죽으면 떨어뜨린다', () => {
    const m = landedHuman();
    const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
    m.items.push({ id: 998, kind: 'melee', ref: 'bat', amount: 1, x: 0.5, z: 0, y: 0 });
    me.actions.push('pickup');
    for (let i = 0; i < 16; i++) stepMatch(m, dt); // 줍는 데 0.5초 (RC-058)
    expect(me.melee).toBe('bat');
    expect(me.slot).toBe(2);
    foe.z = 1.8;
    foe.melee = 'pipe';
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: CHEST, fire: true, sprint: false };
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
    m.map.obstacles.push({ shape: 'box', type: 'crate', x: 0, z: 0.7, hw: 1, hd: 0.05, y0: 0, h: 2, style: 0 });
    const c = Math.floor((0 + m.map.half) / m.map.cellSize);
    m.map.cells[c * m.map.cols + c]!.push(m.map.obstacles.length - 1);
    me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: CHEST, fire: true, sprint: false };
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
    const ok = parseClientMsg(JSON.stringify({ t: 'input', seq: 3, mx: 5, mz: -0.5, yaw: 1, pitch: 9, fire: true, act: ['jump', 'hack'] }));
    expect(ok).toEqual({ t: 'input', seq: 3, mx: 1, mz: -0.5, yaw: 1, pitch: MAX_PITCH, fire: true, sprint: false, act: ['jump'] });
    const pc = { kind: 'web', device: 'pc' };
    expect(parseClientMsg(JSON.stringify({ t: 'hello', v: 1, name: '[BOT]7' }))).toEqual({ t: 'hello', v: 1, name: '7', client: pc });
    expect(parseClientMsg(JSON.stringify({ t: 'hello', v: 1, name: '<b>가나다라마바사아자차카타파</b>' }))).toEqual({ t: 'hello', v: 1, name: 'b가나다라마바사아자차카', client: pc });
  });

  it('hello 의 회원 토큰은 64자리 16진수만 받는다', () => {
    const tok = 'ab'.repeat(32);
    expect(parseClientMsg(JSON.stringify({ t: 'hello', v: 8, name: '가', token: tok }))).toMatchObject({ token: tok });
    expect(parseClientMsg(JSON.stringify({ t: 'hello', v: 8, name: '가', token: 'x' }))).not.toHaveProperty('token');
  });

  it('hello 의 접속 환경(웹/앱, PC/모바일)을 읽고, 모르는 값은 웹·PC 로 본다', () => {
    const hello = (client: unknown) => parseClientMsg(JSON.stringify({ t: 'hello', v: 5, name: '가', client }));
    expect(hello({ kind: 'app', device: 'mobile' })).toMatchObject({ client: { kind: 'app', device: 'mobile' } });
    expect(hello({ kind: 'web', device: 'mobile' })).toMatchObject({ client: { kind: 'web', device: 'mobile' } });
    expect(hello({ kind: 'hack', device: 9 })).toMatchObject({ client: { kind: 'web', device: 'pc' } });
    expect(hello('x')).toMatchObject({ client: { kind: 'web', device: 'pc' } });
  });

  it('첫 안전 구역은 시작 후 잠시 스냅숏에 보이지 않는다', () => {
    const m = createMatch(4, bots(5), DATA);
    const zc = DATA.match.zone;
    let z = buildSnapshot(m, []).zone;
    expect([z[3], z[4], z[5]]).toEqual([z[0], z[1], z[2]]);
    m.zone.timer = zc.phases[0]!.waitSec - zc.firstRevealSec - 0.1;
    z = buildSnapshot(m, []).zone;
    expect(z[5]).toBeLessThan(z[2]!);
  });

  it('스냅숏은 플레이어마다 고정 필드 수', () => {
    const m = createMatch(4, bots(5), DATA);
    const s = buildSnapshot(m, []);
    expect(s.p.length).toBe(5 * PLAYER_FIELDS);
  });

  it('스냅숏 마지막 필드는 조준 상하 각(다른 사람 화면의 머리·총 방향)', () => {
    const m = createMatch(4, bots(2), DATA);
    m.players[1]!.pitch = 0.4321;
    const s = buildSnapshot(m, []);
    expect(s.p[PLAYER_FIELDS + 9]).toBe(0.43);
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
    m.players[0]!.drawnId = 'smg'; // 꺼내는 시간 없이 바로 (RC-058)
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

describe('3D 판정', () => {
  function duel(): Match {
    const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], DATA);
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
  const fireAt = (m: Match, pitch: number) => {
    m.players[0]!.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch, fire: true, sprint: false };
    stepMatch(m, dt);
  };
  const sniper = DATA.items.weapons.sniper!.headDamage;
  const maxHp = DATA.match.player.maxHp;
  const eye = DATA.match.player.eyeHeight;

  it('저격총으로 맨머리를 맞히면 한 방 처치 (RC-056)', () => {
    const m = duel();
    fireAt(m, Math.atan2(1.62 - eye, 10));
    expect(m.players[1]!.hp).toBe(0);
    expect(sniper).toBe(100);
  });

  it('머리 위로 쏘면 빗나간다', () => {
    const m = duel();
    fireAt(m, Math.atan2(2.5 - eye, 10));
    expect(m.players[1]!.hp).toBe(maxHp);
  });

  it('높은 곳의 적은 위로 겨눠야 맞는다', () => {
    const m = duel();
    const foe = m.players[1]!;
    foe.alt = 6;
    fireAt(m, Math.atan2(1 - eye, 10)); // 수평 → 발밑
    expect(foe.hp).toBe(maxHp);
    m.players[0]!.cooldown = 0;
    m.players[0]!.prevFire = false;
    fireAt(m, Math.atan2(6 + 1 - eye, 10));
    expect(foe.hp).toBeLessThan(maxHp);
  });

  it('낮은 엄폐물 너머 서 있는 적은 머리가 보여 맞는다, 숙인 높이는 막힌다', () => {
    const m = duel();
    m.map.obstacles.push({ shape: 'box', type: 'crate', x: 0, z: 5, hw: 1, hd: 0.3, y0: 0, h: 1.2, style: 0 });
    const c = Math.floor((0 + m.map.half) / m.map.cellSize);
    m.map.cells[c * m.map.cols + c]!.push(m.map.obstacles.length - 1);
    fireAt(m, Math.atan2(0.6 - eye, 10)); // 상자에 막힘
    expect(m.players[1]!.hp).toBe(maxHp);
    m.players[0]!.cooldown = 0;
    m.players[0]!.prevFire = false;
    fireAt(m, Math.atan2(1.6 - eye, 10)); // 상자 위로 머리
    expect(m.players[1]!.hp).toBeLessThan(maxHp);
  });

  it('다른 층의 아이템은 주울 수 없다', () => {
    const m = duel();
    const me = m.players[0]!;
    m.items.push({ id: 900, kind: 'heal', ref: Object.keys(DATA.items.heals)[0]!, amount: 1, x: 0.5, z: 0, y: 3 });
    me.actions.push('pickup');
    stepMatch(m, dt);
    expect(m.items.some((it) => it.id === 900)).toBe(true);
  });
});

describe('건물 안: 계단으로 옥상까지', () => {
  it('아파트 문으로 들어가 계단을 따라 걸으면 층이 올라간다', () => {
    const map = generateMap(7, DATA.match.map);
    const b = map.buildings.find((x) => x.kind === 'apartment' && x.stair)!;
    expect(b).toBeDefined();
    const st = b.stair!;
    const toW = (a: number, c: number) => (b.axis === 'x' ? { x: b.x + a, z: b.z + c } : { x: b.x + c, z: b.z + a });
    const cfg = DATA.match.player;
    const body = { life: 'ground' as const, x: b.doors[0]!.ox, z: b.doors[0]!.oz, alt: 0 } as { life: 'ground'; x: number; z: number; alt: number };
    const walkTo = (x: number, z: number, maxSec = 20) => {
      for (let t = 0; t < maxSec * 30; t++) {
        const dx = x - body.x;
        const dz = z - body.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.15) return true;
        stepBody(body, { mx: dx / d, mz: dz / d, sprint: false, healing: false }, map, cfg, 1 / 30);
      }
      return false;
    };
    // 문 → 안 → 계단 아래 → 2층까지 2층 올라가기 (첫 두 줄)
    expect(walkTo(b.doors[0]!.ix, b.doors[0]!.iz)).toBe(true);
    const lane = (k: number): number => {
      const back = -b.front;
      const outer = back * ((b.axis === 'x' ? b.hd : b.hw) - 0.3);
      return outer - back * 1.15 * (k % 2 + 0.5);
    };
    for (let k = 0; k < 2; k++) {
      const up = k % 2 === 0 ? 1 : -1;
      const start = toW(-up * (st.a1 + 0.6), lane(k));
      const end = toW(up * (st.a1 + 0.6), lane(k));
      expect(walkTo(start.x, start.z)).toBe(true);
      expect(walkTo(end.x, end.z)).toBe(true);
      expect(body.alt).toBeCloseTo((k + 1) * b.floorH, 1);
    }
  });
});

describe('점프', () => {
  const cfg = DATA.match.player;
  const empty = (): ReturnType<typeof generateMap> => {
    const map = generateMap(1, { ...DATA.match.map, towns: 0, scatterBuildings: 0, trees: 0, rocks: 0, crates: 0, lootScatter: 0 });
    map.obstacles.length = 0;
    for (const c of map.cells) c.length = 0;
    return map;
  };
  const still = { mx: 0, mz: 0, sprint: false, healing: false };

  it('뛰어올랐다가 내려와 선다, 공중에서 다시 뛸 수 없다', () => {
    const map = empty();
    const body = { life: 'ground' as const, x: 0, z: 0, alt: 0, vy: 0 } as { life: 'ground'; x: number; z: number; alt: number; vy: number };
    stepBody(body, { ...still, jump: true }, map, cfg, dt);
    let top = body.alt;
    for (let i = 0; i < 60; i++) {
      stepBody(body, { ...still, jump: true }, map, cfg, dt); // 계속 눌러도 공중에선 무시
      top = Math.max(top, body.alt);
      if (body.vy === 0) break;
    }
    const expected = (cfg.jumpSpeed * cfg.jumpSpeed) / (2 * cfg.gravity);
    expect(top).toBeGreaterThan(expected * 0.85);
    expect(top).toBeLessThan(expected * 1.2); // 고정 틱 적분이라 조금 더 높다
    expect(body.alt).toBe(0);
    expect(body.vy).toBe(0);
  });

  it('천장에 머리를 부딪히면 더 못 올라간다', () => {
    const map = empty();
    map.obstacles.push({ shape: 'box', type: 'building', x: 0, z: 0, hw: 3, hd: 3, y0: 2.2, h: 2.5, style: 0 });
    const c = Math.floor(map.half / map.cellSize);
    map.cells[c * map.cols + c]!.push(0);
    const body = { life: 'ground' as const, x: 0, z: 0, alt: 0, vy: 0 } as { life: 'ground'; x: number; z: number; alt: number; vy: number };
    let top = 0;
    stepBody(body, { ...still, jump: true }, map, cfg, dt);
    for (let i = 0; i < 60; i++) {
      stepBody(body, still, map, cfg, dt);
      top = Math.max(top, body.alt);
    }
    expect(top + cfg.height).toBeLessThanOrEqual(2.2 + 0.25);
    expect(body.alt).toBe(0);
  });

  it('지붕 끝에서 걸어 나가면 떨어져 땅에 선다', () => {
    const map = empty();
    map.obstacles.push({ shape: 'box', type: 'building', x: 0, z: 0, hw: 2, hd: 2, y0: 0, h: 6, style: 0 });
    const c = Math.floor(map.half / map.cellSize);
    map.cells[c * map.cols + c]!.push(0);
    const body = { life: 'ground' as const, x: 1.5, z: 0, alt: 6, vy: 0 } as { life: 'ground'; x: number; z: number; alt: number; vy: number };
    for (let i = 0; i < 90; i++) stepBody(body, { ...still, mx: 1 }, map, cfg, dt);
    expect(body.x).toBeGreaterThan(2.5);
    expect(body.alt).toBe(0);
    expect(body.vy).toBe(0);
  });
});
