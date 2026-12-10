import { describe, expect, it } from 'vitest';
import { DATA } from '../../src/core/data.ts';
import { createMatch, drainEvents, stepMatch, type Match } from '../../src/core/match.ts';
import { parseClientMsg } from '../../src/core/protocol.ts';

const dt = 1 / DATA.match.tickRate;
const fists = DATA.items.melee.fists!;

/** 맨손 둘이 1.4m 앞에 마주 선 경기 */
function duel(): Match {
  const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], DATA);
  const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
  for (const p of [me, foe]) {
    p.life = 'ground';
    p.alt = 0;
    p.fistTrait = 'fist.normal'; // 주먹 특성은 장비 난수(아이템 수에 따라 바뀜) — 규칙만 시험 (RC-106)
    p.x = 0;
  }
  me.z = 0;
  foe.z = 1.4;
  foe.hp = 1000; // 오래 맞아도 안 죽게
  m.phase = 'playing';
  m.items = [];
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  me.slot = 2;
  me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: -0.1, fire: false, sprint: false };
  return m;
}
const swings = (m: Match) => drainEvents(m).filter((e) => e.e === 'melee').length;
/** n 틱 동안 진행 (각 틱에 click 이면 클릭 한 번) */
function run(m: Match, ticks: number, click: (i: number) => boolean): number {
  let n = 0;
  for (let i = 0; i < ticks; i++) {
    if (click(i)) m.players[0]!.actions.push('attack');
    stepMatch(m, dt);
    n += swings(m);
  }
  return n;
}

describe('주먹 연타 (RC-055)', () => {
  it('데이터: 클릭 간격 0.15초, 누르고 있기는 0.45초 그대로', () => {
    expect(fists.tapInterval).toBe(0.15);
    expect(fists.interval).toBe(0.45);
  });

  it('클릭하면 그 틱에 바로 나간다', () => {
    const m = duel();
    expect(run(m, 1, () => true)).toBe(1);
    expect(m.players[1]!.hp).toBe(1000 - fists.damage);
  });

  it('클릭마다 한 방씩 — 0.2초마다 10번 누르면 10방', () => {
    const m = duel();
    const every = Math.round(0.2 / dt); // 6틱
    expect(run(m, every * 10 + 10, (i) => i % every === 0 && i < every * 10)).toBe(10);
  });

  it('간격보다 빨리 누르면 1방까지 저장했다가 나간다 — 사라지지 않음', () => {
    const m = duel();
    // 0, 2틱(약 0.067초)에 클릭 → 두 번째는 저장 → 0.15초 뒤에 나감
    let n = 0;
    for (let i = 0; i < 12; i++) {
      if (i === 0 || i === 2) m.players[0]!.actions.push('attack');
      stepMatch(m, dt);
      const s = swings(m);
      if (s && n === 1) expect(i).toBe(Math.ceil(fists.tapInterval! / dt - 1e-9));
      n += s;
    }
    expect(n).toBe(2);
  });

  it('저장은 1방까지 — 한 틱에 5번 눌러도 2방(지금 1 + 저장 1)', () => {
    const m = duel();
    let n = 0;
    m.players[0]!.actions.push('attack', 'attack', 'attack', 'attack', 'attack');
    for (let i = 0; i < 30; i++) {
      stepMatch(m, dt);
      n += swings(m);
    }
    expect(n).toBe(2);
  });

  it('최대 속도는 0.15초에 한 방 (계속 연타해도)', () => {
    const m = duel();
    const ticks = 90; // 3초
    const n = run(m, ticks, () => true);
    expect(n).toBeGreaterThanOrEqual(Math.floor(3 / 0.15) - 1);
    expect(n).toBeLessThanOrEqual(Math.ceil(3 / 0.15) + 1);
  });

  it('누르고만 있으면 예전처럼 0.45초마다 (봇이 쓰는 방식 — 그대로)', () => {
    const m = duel();
    m.players[0]!.input.fire = true;
    const n = run(m, 90, () => false);
    expect(n).toBe(Math.ceil(3 / 0.45 - 1e-9));
  });

  it('클릭 뒤 계속 누르고 있으면 다음 자동 휘두르기는 0.45초 뒤', () => {
    const m = duel();
    m.players[0]!.input.fire = true;
    let first = -1;
    let second = -1;
    for (let i = 0; i < 30; i++) {
      if (i === 0) m.players[0]!.actions.push('attack');
      stepMatch(m, dt);
      if (swings(m)) {
        if (first < 0) first = i;
        else if (second < 0) second = i;
      }
    }
    expect(first).toBe(0);
    expect((second - first) * dt).toBeCloseTo(0.45, 1);
  });

  it('총을 들고 있으면 attack 은 아무것도 안 함', () => {
    const m = duel();
    const me = m.players[0]!;
    me.weapons[0] = { id: 'pistol', mag: 10 };
    me.drawnId = 'pistol'; // 꺼내는 시간 없이 바로 (RC-058)
    me.slot = 0;
    expect(run(m, 10, () => true)).toBe(0);
  });

  it('통신: attack 행동을 받는다', () => {
    const msg = parseClientMsg(JSON.stringify({ t: 'input', seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false, act: ['attack', 'attack', 'nope'] }));
    expect(msg).toMatchObject({ act: ['attack', 'attack'] });
  });
});
