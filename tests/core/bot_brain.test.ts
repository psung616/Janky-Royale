import { describe, expect, it } from 'vitest';
import {
  applyTuning,
  argmax,
  combineTuning,
  BRAIN_ACTIONS,
  BRAIN_INPUTS,
  createNet,
  decide,
  decideTuned,
  flatten,
  forward,
  loadNet,
  paramCount,
  personaFor,
  pickType,
  unflatten,
  validateNet,
  validateTuning,
  validateTypes,
  type BrainNet,
} from '../../src/core/bot_brain.ts';
import { observe, setBotNet, usesBrain } from '../../src/core/bots.ts';
import { botName, DATA, type GameData } from '../../src/core/data.ts';
import { createMatch, drainEvents, stepMatch, type Match } from '../../src/core/match.ts';
import { createRng } from '../../src/core/rng.ts';

const dt = 1 / DATA.match.tickRate;
const bots = (n: number) => Array.from({ length: n }, (_, i) => ({ name: botName(DATA, i + 1), bot: true }));
const seededNet = (seed: number): BrainNet => {
  const r = createRng(seed);
  return createNet([16, 16], () => r.next());
};
/** 항상 같은 행동만 고르는 두뇌 (출력층 치우침만 둔다) */
function constantNet(action: (typeof BRAIN_ACTIONS)[number]): BrainNet {
  const net = createNet([4], () => 0.5);
  for (const L of net.layers) L.w.fill(0);
  net.layers[1]!.b[BRAIN_ACTIONS.indexOf(action)] = 1;
  return net;
}
function runToEnd(m: Match): void {
  while (m.phase !== 'ended' && m.time < 900) {
    stepMatch(m, dt);
    drainEvents(m);
  }
}

describe('봇 두뇌 MLP 계산', () => {
  it('ReLU 은닉층 + 선형 출력, 가장 큰 출력의 행동을 고른다', () => {
    const net: BrainNet = {
      version: 1,
      inputs: [...BRAIN_INPUTS],
      actions: [...BRAIN_ACTIONS],
      layers: [
        // 은닉 2개: h0 = relu(x0 - x1), h1 = relu(x1 - x0)
        { inSize: BRAIN_INPUTS.length, outSize: 2, w: Array.from({ length: BRAIN_INPUTS.length * 2 }, (_, k) => (k === 0 ? 1 : k === 1 ? -1 : k === BRAIN_INPUTS.length ? -1 : k === BRAIN_INPUTS.length + 1 ? 1 : 0)), b: [0, 0] },
        // 출력: fight = h0, flee = h1, 나머지 0
        { inSize: 2, outSize: BRAIN_ACTIONS.length, w: Array.from({ length: 2 * BRAIN_ACTIONS.length }, (_, k) => (k === 0 ? 1 : k === 2 * 2 + 1 ? 1 : 0)), b: new Array(BRAIN_ACTIONS.length).fill(0) },
      ],
    };
    expect(validateNet(net)).toEqual([]);
    const x = new Array(BRAIN_INPUTS.length).fill(0);
    x[0] = 0.9;
    x[1] = 0.2;
    expect(forward(net, x)[0]).toBeCloseTo(0.7);
    expect(BRAIN_ACTIONS[decide(net, x)]).toBe('fight');
    x[0] = 0.1;
    expect(BRAIN_ACTIONS[decide(net, x)]).toBe('flee');
  });

  it('가중치 한 줄 펴기·되돌리기가 같은 두뇌를 만든다', () => {
    const net = seededNet(3);
    const back = unflatten(net, flatten(net));
    expect(flatten(back)).toEqual(flatten(net));
    expect(paramCount(net)).toBe(flatten(net).length);
  });

  it('입력·행동 목록이 코드와 다른 가중치 파일은 거부한다', () => {
    const net = seededNet(1);
    expect(validateNet({ ...net, inputs: ['hp'] })).not.toEqual([]);
    expect(validateNet({ ...net, actions: [...BRAIN_ACTIONS].reverse() })).not.toEqual([]);
    expect(loadNet({ version: 1, inputs: [], actions: [], layers: [] })).toBeNull();
  });

  it('성격은 시드·번호로 정해지고 0~1, 봇마다 다르다', () => {
    expect(personaFor(5, 3)).toEqual(personaFor(5, 3));
    const ps = Array.from({ length: 50 }, (_, i) => personaFor(5, i + 1));
    for (const p of ps) for (const v of Object.values(p)) expect(v >= 0 && v < 1).toBe(true);
    expect(new Set(ps.map((p) => p.aggression.toFixed(3))).size).toBeGreaterThan(40);
  });
});

describe('두뇌 봇 경기', () => {
  it('상황 입력은 개수가 맞고 -1~1 범위의 유한한 숫자다', () => {
    const m = createMatch(4, bots(30), DATA);
    let checked = 0;
    while (m.time < 240 && m.phase !== 'ended') {
      stepMatch(m, dt);
      drainEvents(m);
      if (Math.round(m.time / dt) % 90 !== 0) continue;
      for (const p of m.players) {
        if (p.life !== 'ground' || !p.brain) continue;
        const obs = observe(m, p, p.brain, null);
        expect(obs).toHaveLength(BRAIN_INPUTS.length);
        for (const v of obs) expect(Number.isFinite(v) && v >= -1 && v <= 1).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(50);
  }, 20_000); // 30명 240초 시뮬 — 혼자 약 3.3초, 전체 병렬 실행 중엔 5초를 넘길 수 있다

  it('두뇌 봇만으로 한 판(경기 인원 가득)도 끝까지 진행하고, 같은 시드면 같은 결과(결정론)', () => {
    const net = seededNet(9);
    const play = () => {
      const m = createMatch(13, bots(DATA.match.maxPlayers), DATA);
      for (const p of m.players) setBotNet(m, p, net);
      runToEnd(m);
      return m;
    };
    const a = play();
    const b = play();
    expect(a.phase).toBe('ended');
    expect(a.players.filter((p) => p.life !== 'dead')).toHaveLength(1);
    expect(a.time).toBe(b.time);
    expect(a.players.map((p) => p.kills)).toEqual(b.players.map((p) => p.kills));
  }, 20_000);

  it('회복을 고르면 회복을 시작하고 그동안 쏘지 않는다', () => {
    const m = createMatch(21, bots(2), DATA);
    m.players.forEach((p, i) => {
      p.life = 'ground';
      p.alt = 0;
      p.x = i * 8;
      p.z = 0;
      p.weapons[0] = { id: 'rifle', mag: 30 };
      p.slot = 0;
    });
    m.phase = 'playing';
    const healer = m.players[0]!;
    healer.hp = 30;
    healer.heals.bandage = 2;
    setBotNet(m, healer, constantNet('heal'), null);
    setBotNet(m, m.players[1]!, constantNet('roam'), null);
    let healing = false;
    let fired = false;
    for (let i = 0; i < 30; i++) {
      stepMatch(m, dt);
      for (const e of drainEvents(m)) if (e.e === 'shot' && e.id === healer.id) fired = true;
      if (healer.healLeft > 0) healing = true;
    }
    expect(healing).toBe(true);
    expect(fired).toBe(false);
  });

  it('brainShare 0 이거나 가중치가 없으면 모두 규칙 봇', () => {
    const net = seededNet(2);
    const none: GameData = { ...DATA, brain: net, bots: { ...DATA.bots, brainShare: 0 } };
    const m0 = createMatch(1, bots(20), none);
    expect(m0.players.every((p) => !usesBrain(m0, p) && p.brain!.net === null)).toBe(true);
    // 유형 두뇌(RC-111 공격형 PPO)는 따로 — 여기서는 기본 두뇌만 본다
    const all: GameData = { ...DATA, brain: net, typeBrains: {}, bots: { ...DATA.bots, brainShare: 1 } };
    const m1 = createMatch(1, bots(20), all);
    expect(m1.players.every((p) => p.brain!.net === net)).toBe(true);
    const empty: GameData = { ...DATA, brain: null };
    const m2 = createMatch(1, bots(20), empty);
    expect(m2.players.every((p) => p.brain!.net === null)).toBe(true);
  });

  it('두뇌 봇 실력 배율은 평균 1 근처(규칙 봇과 같은 평균 난이도)', () => {
    const all: GameData = { ...DATA, brain: seededNet(2), bots: { ...DATA.bots, brainShare: 1 } };
    const m = createMatch(8, bots(100), all);
    const avg = m.players.reduce((s, p) => s + p.brain!.aimScale, 0) / m.players.length;
    expect(avg).toBeGreaterThan(0.9);
    expect(avg).toBeLessThan(1.1);
    for (const p of m.players) expect(p.brain!.aimScale).toBeGreaterThanOrEqual(1 - DATA.bots.skillAimSpread - 1e-9);
  });
});

describe('두뇌 손잡이 (RC-037)', () => {
  const persona = { aggression: 0.5, caution: 0.5, skill: 0.5 };
  it('행동 점수 더하기로 고르는 행동이 바뀐다', () => {
    const net = constantNet('roam');
    const obs = new Array(BRAIN_INPUTS.length).fill(0.3);
    expect(BRAIN_ACTIONS[decideTuned(net, obs, undefined, persona)]).toBe('roam');
    expect(BRAIN_ACTIONS[decideTuned(net, obs, { actionBias: { fight: 2 }, personaStrength: { aggression: 0, caution: 0 } }, persona)]).toBe('fight');
  });

  it('성격 영향: 공격적인 봇은 교전 쪽, 신중한 봇은 후퇴 쪽으로', () => {
    const tuning = { actionBias: {}, personaStrength: { aggression: 3, caution: 3 } };
    const logits = () => new Array(BRAIN_ACTIONS.length).fill(0);
    const bold = applyTuning(logits(), tuning, { aggression: 1, caution: 0, skill: 0.5 });
    const shy = applyTuning(logits(), tuning, { aggression: 0, caution: 1, skill: 0.5 });
    expect(BRAIN_ACTIONS[argmax(bold)]).toBe('fight');
    expect(bold[BRAIN_ACTIONS.indexOf('flee')]!).toBeLessThan(0);
    expect(BRAIN_ACTIONS[argmax(shy)]).toBe('flee');
    // 보통 성격(0.5)은 영향 없음
    expect(applyTuning(logits(), tuning, persona).every((v) => v === 0)).toBe(true);
  });

  it('손잡이 값 검사', () => {
    expect(validateTuning({ actionBias: { fight: 3 }, personaStrength: { aggression: 1, caution: 0 } })).toEqual([]);
    expect(validateTuning({ actionBias: { dance: 1 } as never, personaStrength: { aggression: 0, caution: 0 } })).not.toEqual([]);
    expect(validateTuning({ actionBias: {}, personaStrength: { aggression: -1, caution: 0 } })).not.toEqual([]);
  });
});

describe('봇 유형 (RC-039)', () => {
  const goal = { placement: 0.4, kills: 0.4, damage: 0.004, zoneDeath: 0.3, minEngage: 0.3 };
  it('비율대로 유형을 고른다', () => {
    const types = [
      { id: 'a', name: 'A', share: 0.3, goal },
      { id: 'b', name: 'B', share: 0.6, goal },
      { id: 'c', name: 'C', share: 0.3, goal },
    ];
    expect(pickType(types, 0.1)?.id).toBe('a');
    expect(pickType(types, 0.5)?.id).toBe('b');
    expect(pickType(types, 0.99)?.id).toBe('c');
    expect(pickType([], 0.5)).toBeNull();
    expect(pickType([{ id: 'z', name: 'Z', share: 0, goal }], 0.5)).toBeNull();
  });

  it('전체 손잡이와 유형 손잡이를 더한다', () => {
    const t = combineTuning({ actionBias: { fight: 1 }, personaStrength: { aggression: 2, caution: 0 } }, { actionBias: { fight: 2, flee: -1 }, personaStrength: { caution: 1 } });
    expect(t).toEqual({ actionBias: { fight: 3, flee: -1 }, personaStrength: { aggression: 2, caution: 1 } });
  });

  it('유형 검사: id 모양·겹침·목표 범위·없는 유형의 두뇌', () => {
    expect(validateTypes([{ id: 'ok', name: '좋음', share: 1, goal }], {})).toEqual([]);
    expect(validateTypes([{ id: 'Bad Id', name: 'x', share: 1, goal }], {}).length).toBeGreaterThan(0);
    expect(validateTypes([{ id: 'a', name: 'x', share: 1, goal }, { id: 'a', name: 'y', share: 1, goal }], {}).length).toBeGreaterThan(0);
    expect(validateTypes([{ id: 'a', name: 'x', share: 1, goal: { ...goal, minEngage: 2 } }], {}).length).toBeGreaterThan(0);
    expect(validateTypes([{ id: 'a', name: 'x', share: 1, goal }], { ghost: seededNet(1) }).length).toBeGreaterThan(0);
  });

  it('경기에서 봇이 유형별로 나뉘고, 유형 두뇌가 있으면 그 두뇌를 쓴다', () => {
    const aggr = seededNet(5);
    const data: GameData = {
      ...DATA,
      brain: seededNet(4),
      typeBrains: { aggressive: aggr },
      bots: { ...DATA.bots, brainShare: 1, types: [{ id: 'aggressive', name: '공격형', share: 1, goal }, { id: 'calm', name: '침착', share: 1, goal, tuning: { actionBias: { flee: 2 } } }] },
    };
    const m = createMatch(3, bots(100), data);
    const a = m.players.filter((p) => p.brain!.typeId === 'aggressive');
    const c = m.players.filter((p) => p.brain!.typeId === 'calm');
    expect(a.length).toBeGreaterThan(30);
    expect(c.length).toBeGreaterThan(30);
    expect(a.every((p) => p.brain!.net === aggr)).toBe(true);
    expect(c.every((p) => p.brain!.net === data.brain)).toBe(true);
    expect(c[0]!.brain!.tuning?.actionBias.flee).toBe(2);
  });

  it('배포 데이터의 유형 설정이 검사를 통과한다', () => {
    expect(validateTypes(DATA.bots.types, DATA.typeBrains)).toEqual([]);
  });
});
