import { describe, expect, it } from 'vitest';
import { BRAIN_INPUTS } from '../../src/core/bot_brain.ts';
import SAMPLES from '../../src/client/ai_lab_samples.json';

/** AI 연구소 체험 상황(RC-110)은 두뇌 입력과 같은 길이·순서여야 한다 — 입력을 바꾸면 node scripts/make_ai_lab_samples.ts */
describe('AI 연구소 체험 상황', () => {
  it('입력 목록이 지금 두뇌와 같다', () => {
    expect(SAMPLES.inputs).toEqual([...BRAIN_INPUTS]);
    for (const s of SAMPLES.samples) expect(s.obs.length).toBe(BRAIN_INPUTS.length);
  });
});
