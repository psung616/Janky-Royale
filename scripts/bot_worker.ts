// 학습용 작업자 스레드: 받은 두뇌 배치로 경기를 돌리고 봇별 결과를 돌려준다
import { parentPort } from 'node:worker_threads';
import { BRAIN_ACTIONS, BRAIN_INPUTS, unflatten, type BrainNet } from '../src/core/bot_brain.ts';
import { runMatch, type BotResult } from './bot_lab.ts';

export interface Job {
  id: number;
  seed: number;
  shape: BrainNet;
  /** 봇별 두뇌 번호 (-1 = 규칙 봇) */
  slots: number[];
  genomes: number[][];
  /** 두뇌 봇이 적을 봤을 때 고른 행동 수를 센다 */
  countSeen?: boolean;
}

export interface JobResult {
  id: number;
  slots: number[];
  results: BotResult[];
  /** 행동별 횟수 (countSeen 일 때) */
  seen?: number[];
}

const SEEN = BRAIN_INPUTS.indexOf('enemySeen');

parentPort!.on('message', (job: Job) => {
  const nets = job.genomes.map((g) => unflatten(job.shape, g));
  const seen = job.countSeen ? new Array<number>(BRAIN_ACTIONS.length).fill(0) : undefined;
  const trace = seen
    ? (i: number, obs: number[], act: number) => {
        if (job.slots[i]! >= 0 && obs[SEEN] === 1) seen[act]!++;
      }
    : undefined;
  const results = runMatch(job.seed, job.slots.map((s) => (s >= 0 ? nets[s]! : null)), trace);
  parentPort!.postMessage({ id: job.id, slots: job.slots, results, seen } satisfies JobResult);
});
