// 학습용 작업자 스레드: 받은 두뇌 배치로 경기를 돌리고 봇별 결과를 돌려준다
import { parentPort } from 'node:worker_threads';
import { BRAIN_ACTIONS, BRAIN_INPUTS, unflatten, type BrainNet } from '../src/core/bot_brain.ts';
import { GAME_DATA, LAB_DATA, runMatch, type BotResult, type Slot } from './bot_lab.ts';

/** 봇 자리 값: 0 이상 = genomes 번호의 두뇌, -1 = 규칙 봇, -2 = 지금 게임 설정 그대로 */
export const RULE = -1;
export const GAME = -2;

export interface Job {
  id: number;
  seed: number;
  shape: BrainNet;
  slots: number[];
  genomes: number[][];
  /** lab = 학습용 빈 설정(기본 학습), game = 지금 게임 설정(유형별 학습) */
  mode?: 'lab' | 'game';
  /** genomes 두뇌를 맡은 봇의 유형 (그 유형 손잡이가 붙는다) */
  typeId?: string | null;
  /** 두뇌 봇이 적을 봤을 때 고른 행동 수를 센다 */
  countSeen?: boolean;
}

export interface JobResult {
  id: number;
  slots: number[];
  results: BotResult[];
  /** 행동별 횟수 (countSeen 일 때, genomes 두뇌 봇만) */
  seen?: number[];
}

const SEEN = BRAIN_INPUTS.indexOf('enemySeen');

parentPort?.on('message', (job: Job) => {
  const nets = job.genomes.map((g) => unflatten(job.shape, g));
  const seen = job.countSeen ? new Array<number>(BRAIN_ACTIONS.length).fill(0) : undefined;
  const trace = seen
    ? (i: number, obs: number[], act: number) => {
        if (job.slots[i]! >= 0 && obs[SEEN] === 1) seen[act]!++;
      }
    : undefined;
  const slots: Slot[] = job.slots.map((s) => (s >= 0 ? { net: nets[s]!, typeId: job.typeId ?? null } : s === GAME ? 'game' : { net: null, typeId: null }));
  const results = runMatch(job.seed, slots, job.mode === 'game' ? GAME_DATA : LAB_DATA, trace);
  parentPort!.postMessage({ id: job.id, slots: job.slots, results, seen } satisfies JobResult);
});
