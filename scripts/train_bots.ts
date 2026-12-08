// 봇 MLP 두뇌 학습: node scripts/train_bots.ts [--gens 150] [--pop 16] [--matches 6] [--brain 0.8] [--engage 0.25] [--seed 1] [--hidden 32,32] [--out data/bot_brain.json]
// 1단계 따라 하기: 규칙 봇의 판단을 흉내 내는 두뇌를 만든다 (출발점)
// 2단계 진화: 두뇌 여러 개를 규칙 봇과 섞어 싸우게 하고, 점수가 좋은 두뇌를 조금씩 바꿔 다음 세대로
// 3단계 확인: 처음 보는 시드에서 규칙 봇과 반반 싸워 가장 나은 두뇌를 저장한다
//   단, 적이 보일 때 교전(fight·charge) 비율이 --engage 이상인 두뇌만 (도망만 다니는 봇은 재미없다)
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { BRAIN_ACTIONS, createNet, flatten, paramCount, unflatten, type BrainNet } from '../src/core/bot_brain.ts';
import { createRng } from '../src/core/rng.ts';
import { accuracy, botScore, gaussian, imitate, LAB_DATA, runMatch, toJson } from './bot_lab.ts';
import type { Job, JobResult } from './bot_worker.ts';

const arg = (name: string, def: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : def;
};
const GENS = Number(arg('gens', '150'));
const POP = Number(arg('pop', '16'));
const MATCHES = Number(arg('matches', '6'));
const BRAIN_SHARE = Number(arg('brain', '0.8'));
const MIN_ENGAGE = Number(arg('engage', '0.25'));
const SEED = Number(arg('seed', '1'));
const HIDDEN = arg('hidden', '32,32').split(',').map(Number);
const OUT = arg('out', 'data/bot_brain.json');
const N = LAB_DATA.match.maxPlayers;
const PER_GENOME = Math.max(1, Math.floor((N * BRAIN_SHARE) / POP)); // 한 판에 두뇌 하나가 맡는 봇 수 (나머지는 규칙 봇)
const ELITE = Math.max(2, Math.round(POP / 4));
const SIGMA = Number(arg('sigma', '0.03'));
const HOLDOUT_SEEDS = Array.from({ length: 12 }, (_, i) => 900001 + i);

const rng = createRng(SEED);
const t0 = performance.now();
const log = (s: string) => console.log(`[${((performance.now() - t0) / 1000).toFixed(0).padStart(4)}s] ${s}`);

// ---------- 작업자 ----------
const workers = Array.from({ length: Math.max(1, Math.min(availableParallelism(), 8)) }, () => new Worker(new URL('./bot_worker.ts', import.meta.url)));
async function runJobs(jobs: Job[]): Promise<JobResult[]> {
  const out: JobResult[] = [];
  let next = 0;
  await Promise.all(
    workers.map(
      (w) =>
        new Promise<void>((resolve, reject) => {
          const feed = () => {
            if (next >= jobs.length) return resolve();
            w.postMessage(jobs[next++]);
          };
          w.on('message', (r: JobResult) => {
            out.push(r);
            feed();
          });
          w.on('error', reject);
          feed();
        }),
    ),
  );
  for (const w of workers) w.removeAllListeners('message').removeAllListeners('error');
  return out;
}

function shuffled(n: number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = rng.int(0, i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** 처음 보는 시드에서 두뇌 vs 규칙 봇 반반. 시드마다 홀짝을 바꿔 자리 운을 지운다 */
async function benchmark(shape: BrainNet, genome: number[], seeds: number[]) {
  const jobs: Job[] = seeds.map((seed, k) => ({ id: k, seed, shape, genomes: [genome], countSeen: true, slots: Array.from({ length: N }, (_, i) => ((i + k) % 2 === 0 ? 0 : -1)) }));
  const res = await runJobs(jobs);
  const seen = new Array<number>(BRAIN_ACTIONS.length).fill(0);
  for (const r of res) r.seen?.forEach((c, a) => (seen[a]! += c));
  const seenTotal = seen.reduce((a, b) => a + b, 0) || 1;
  const engage = (seen[BRAIN_ACTIONS.indexOf('fight')]! + seen[BRAIN_ACTIONS.indexOf('charge')]!) / seenTotal;
  const g = { brain: { score: 0, place: 0, kills: 0, wins: 0, n: 0 }, rule: { score: 0, place: 0, kills: 0, wins: 0, n: 0 } };
  for (const r of res)
    r.results.forEach((b, i) => {
      const s = r.slots[i]! >= 0 ? g.brain : g.rule;
      s.score += botScore(b, N);
      s.place += b.placement;
      s.kills += b.kills;
      s.wins += b.placement === 1 ? 1 : 0;
      s.n++;
    });
  const f = (s: typeof g.brain) => ({ score: s.score / s.n, place: s.place / s.n, kills: s.kills / s.n, wins: s.wins });
  return { brain: f(g.brain), rule: f(g.rule), engage };
}

// ---------- 1단계: 따라 하기 ----------
log(`설정: 은닉층 ${HIDDEN.join('×')}, 개체 ${POP}, 세대 ${GENS}, 세대당 ${MATCHES}판, 두뇌당 봇 ${PER_GENOME}명/판(두뇌 ${POP * PER_GENOME}·규칙 ${N - POP * PER_GENOME}), 최소 교전 ${MIN_ENGAGE * 100}%, 작업자 ${workers.length}`);
const xs: number[][] = [];
const ys: number[] = [];
for (let k = 0; k < 6; k++) {
  runMatch(1000 + k, new Array(N).fill(null), (_i, obs, act) => {
    if (rng.next() < 0.1) {
      xs.push(obs);
      ys.push(act);
    }
  });
}
const hist = new Array<number>(8).fill(0);
for (const y of ys) hist[y]!++;
log(`규칙 봇 판단 ${xs.length}개 수집 · 행동 분포 ${hist.map((h) => ((h / ys.length) * 100).toFixed(1) + '%').join(' ')}`);
const split = Math.floor(xs.length * 0.9);
const base = createNet(HIDDEN, () => rng.next());
log(`두뇌 가중치 ${paramCount(base)}개`);
imitate(base, xs.slice(0, split), ys.slice(0, split), { epochs: 6, lr: 0.003, batch: 256, seed: SEED, log });
log(`따라 하기 정확도(처음 보는 데이터) ${(accuracy(base, xs.slice(split), ys.slice(split)) * 100).toFixed(1)}%`);
const imitationBench = await benchmark(base, flatten(base), HOLDOUT_SEEDS.slice(0, 4));
log(`따라 하기 두뇌 vs 규칙: 점수 ${imitationBench.brain.score.toFixed(3)} vs ${imitationBench.rule.score.toFixed(3)} · 평균 순위 ${imitationBench.brain.place.toFixed(1)} vs ${imitationBench.rule.place.toFixed(1)}`);

// ---------- 2단계: 진화 ----------
interface Genome {
  w: number[];
  sum: number;
  n: number;
  born: number;
}
const baseFlat = flatten(base);
let pop: Genome[] = Array.from({ length: POP }, (_, i) => ({
  w: i === 0 ? [...baseFlat] : baseFlat.map((v) => v + SIGMA * gaussian(rng)),
  sum: 0,
  n: 0,
  born: 0,
}));
const mean = (g: Genome) => (g.n > 0 ? g.sum / g.n : -Infinity);

for (let gen = 1; gen <= GENS; gen++) {
  const jobs: Job[] = [];
  for (let k = 0; k < MATCHES; k++) {
    const order = shuffled(N);
    const slots = new Array<number>(N).fill(-1);
    let c = 0;
    for (let g = 0; g < POP; g++) for (let r = 0; r < PER_GENOME; r++) slots[order[c++]!] = g;
    jobs.push({ id: k, seed: rng.int(1, 2 ** 31), shape: base, genomes: pop.map((g) => g.w), slots });
  }
  let ruleSum = 0;
  let ruleN = 0;
  let genSum = 0;
  let genN = 0;
  for (const r of await runJobs(jobs)) {
    r.results.forEach((b, i) => {
      const s = botScore(b, N);
      const gi = r.slots[i]!;
      if (gi >= 0) {
        pop[gi]!.sum += s;
        pop[gi]!.n++;
        genSum += s;
        genN++;
      } else {
        ruleSum += s;
        ruleN++;
      }
    });
  }
  pop.sort((a, b) => mean(b) - mean(a));
  const best = pop[0]!;
  log(`세대 ${String(gen).padStart(3)} · 두뇌 평균 ${(genSum / genN).toFixed(3)} vs 규칙 ${(ruleSum / ruleN).toFixed(3)} · 최고 ${mean(best).toFixed(3)} (${best.n}표본, ${best.born}세대생)`);
  if (gen === GENS) break;
  // 다음 세대: 상위 ELITE 개는 그대로(점수 누적), 나머지는 상위 절반에서 부모를 골라 섞고 흔든다
  const parents = pop.slice(0, Math.max(ELITE, Math.floor(POP / 2)));
  const pick = () => {
    let p = parents[rng.int(0, parents.length)]!;
    for (let t = 0; t < 2; t++) {
      const q = parents[rng.int(0, parents.length)]!;
      if (mean(q) > mean(p)) p = q;
    }
    return p;
  };
  const children: Genome[] = [];
  while (children.length < POP - ELITE) {
    const a = pick();
    const b = rng.next() < 0.3 ? pick() : null;
    const w = a.w.map((v, i) => (b && rng.next() < 0.5 ? b.w[i]! : v) + SIGMA * gaussian(rng));
    children.push({ w, sum: 0, n: 0, born: gen });
  }
  pop = [...pop.slice(0, ELITE), ...children];
}

// ---------- 3단계: 확인·저장 ----------
const candidates = pop.filter((g) => g.n >= PER_GENOME * MATCHES * 3).slice(0, 8);
if (candidates.length === 0) candidates.push(pop[0]!);
log(`후보 ${candidates.length}개를 처음 보는 시드 ${HOLDOUT_SEEDS.length}판에서 규칙 봇과 비교`);
type Pick = { w: number[]; edge: number; res: Awaited<ReturnType<typeof benchmark>> };
let chosen: Pick | null = null;
let fallback: Pick | null = null;
for (const [i, c] of [...candidates.map((g) => g.w), baseFlat].entries()) {
  const res = await benchmark(base, c, HOLDOUT_SEEDS);
  const edge = res.brain.score - res.rule.score;
  log(`  ${i < candidates.length ? `후보 ${i + 1}` : '따라 하기'}: 점수 ${res.brain.score.toFixed(3)} vs ${res.rule.score.toFixed(3)} · 순위 ${res.brain.place.toFixed(1)} vs ${res.rule.place.toFixed(1)} · 처치 ${res.brain.kills.toFixed(2)} vs ${res.rule.kills.toFixed(2)} · 우승 ${res.brain.wins} vs ${res.rule.wins} · 적이 보일 때 교전 ${(res.engage * 100).toFixed(0)}%`);
  if (!fallback || edge > fallback.edge) fallback = { w: c, edge, res };
  if (res.engage >= MIN_ENGAGE && (!chosen || edge > chosen.edge)) chosen = { w: c, edge, res };
}
if (!chosen) {
  log(`경고: 교전 ${MIN_ENGAGE * 100}% 이상인 후보가 없어 점수 1등을 저장한다`);
  chosen = fallback;
}
const net = unflatten(base, chosen!.w);
const r = chosen!.res;
const note = `RC-036 학습 ${new Date().toISOString().slice(0, 10)} · 따라 하기 + 진화 ${GENS}세대(개체 ${POP}) · 처음 보는 ${HOLDOUT_SEEDS.length}판 반반 대결: 점수 ${r.brain.score.toFixed(3)} vs 규칙 ${r.rule.score.toFixed(3)}, 평균 순위 ${r.brain.place.toFixed(1)} vs ${r.rule.place.toFixed(1)}, 처치 ${r.brain.kills.toFixed(2)} vs ${r.rule.kills.toFixed(2)}, 우승 ${r.brain.wins} vs ${r.rule.wins}, 적이 보일 때 교전 ${(r.engage * 100).toFixed(0)}%`;
writeFileSync(OUT, toJson(net, note));
log(`저장: ${OUT} — ${note}`);
for (const w of workers) await w.terminate();
