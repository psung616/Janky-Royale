import { describe, expect, it } from 'vitest';
import { BRAIN_ACTIONS, BRAIN_INPUTS, type BrainNet } from '../../src/core/bot_brain.ts';
import { setBotNet } from '../../src/core/bots.ts';
import { DATA } from '../../src/core/data.ts';
import { createMatch, stepMatch } from '../../src/core/match.ts';

/** 강화학습 다리(RC-109): 학습 스크립트가 policy 로 두뇌 대신 행동을 고른다 — 게임에선 null */
function fixedNet(action: (typeof BRAIN_ACTIONS)[number]): BrainNet {
  const b = BRAIN_ACTIONS.map((a) => (a === action ? 10 : 0));
  return { version: 1, inputs: [...BRAIN_INPUTS], actions: [...BRAIN_ACTIONS], layers: [{ inSize: BRAIN_INPUTS.length, outSize: BRAIN_ACTIONS.length, w: new Array(BRAIN_INPUTS.length * BRAIN_ACTIONS.length).fill(0), b }] };
}

describe('봇 policy 훅', () => {
  it('게임에서 만든 봇은 policy 가 없다', () => {
    const m = createMatch(3, [{ name: 'b', bot: true }], DATA);
    expect(m.players[0]!.brain!.policy).toBeNull();
  });

  it('policy 가 있으면 두뇌 대신 그 행동을 쓰고 상황 숫자를 모두 받는다', () => {
    const m = createMatch(3, [{ name: 'b', bot: true }, { name: 'c', bot: true }], DATA);
    const p = m.players[0]!;
    p.life = 'ground';
    p.alt = 0;
    m.phase = 'playing';
    setBotNet(m, p, fixedNet('loot'));
    const seen: number[] = [];
    const heal = BRAIN_ACTIONS.indexOf('heal');
    p.brain!.policy = (obs) => {
      seen.push(obs.length);
      return heal;
    };
    p.brain!.thinkLeft = 0;
    stepMatch(m, 1 / DATA.match.tickRate);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]).toBe(BRAIN_INPUTS.length);
    expect(p.brain!.lastAction).toBe(heal);
  });
});
