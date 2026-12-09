// 봇 MLP 두뇌 학습 (RC-036, 유형별 RC-039)
//
//   node scripts/train_bots.ts                      기본 두뇌: 규칙 봇 따라 하기 → 진화 → data/bot_brain.json
//   node scripts/train_bots.ts --type aggressive    유형 두뇌: 그 유형의 지금 두뇌에서 출발 → 지금 게임 구성 상대로 진화
//                                                   → 그 유형 목표(bots.json types[].goal)로 점수 → data/bot_type_brains.json
//   공통: [--gens 150] [--pop 16] [--matches 6] [--seed 1] [--report 결과.json] [--no-save]
//   기본값(세대·개체·판)은 data/bots.json 의 training. GitHub Actions(.github/workflows/train_bots.yml)는
//   --type X --report ... --no-save 로 돌려 결과를 training-results 브랜치에 올리고, 어드민에서 비교 후 적용한다.
//
// 진화: 두뇌 여러 개를 섞어 싸우게 하고 점수가 좋은 두뇌를 조금씩 바꿔 다음 세대로.
// 확인: 처음 보는 시드에서 같은 자리를 후보 두뇌 / 지금 두뇌로 각각 맡겨 비교한다(짝 비교 — 착지 운이 같다).
//   적이 보일 때 교전 비율이 목표 minEngage 보다 낮은 두뇌는 고르지 않는다 (도망만 다니는 봇 방지).
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { BRAIN_ACTIONS, createNet, flatten, paramCount, unflatten, type BrainNet, type TrainGoal } from '../src/core/bot_brain.ts';
import { DATA } from '../src/core/data.ts';
import { createRng } from '../src/core/rng.ts';
import { accuracy, botScore, DEFAULT_GOAL, gaussian, imitate, LAB_DATA, runMatch, toJson, type BotResult } from './bot_lab.ts';
import { GAME, RULE, type Job, type JobResult } from './bot_worker.ts';

const arg = (name: string, def: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : def;
};
const flag = (name: string) => process.argv.includes(`--${name}`);
const tr = DATA.bots.training ?? { gens: 150, pop: 16, matches: 6 };
const GENS = Number(arg('gens', String(tr.gens)));
const POP = Number(arg('pop', String(tr.pop)));
const MATCHES = Number(arg('matches', String(tr.matches)));
const SEED = Number(arg('seed', '1'));
const HIDDEN = arg('hidden', '32,32').split(',').map(Number);
const TYPE_ID = arg('type', '');
const REPORT = arg('report', '');
const SAVE = !flag('no-save');
const SIGMA = Number(arg('sigma', '0.03'));
const N = DATA.match.maxPlayers;
const HOLDOUT_SEEDS = Array.from({ length: Number(arg('holdout', '24')) }, (_, i) => 900001 + i);
/** 순위 지킴(RC-073): 기본 학습은 평균 순위가 규칙 봇보다 이만큼 넘게 나쁜 후보를 고르지 않는다 — 처치 점수만 노리고 일찍 죽는 돌격형 방지 */
const PLACE_SLACK = Number(arg('place-slack', '1'));

const type = TYPE_ID ? DATA.bots.types?.find((t) => t.id === TYPE_ID) : undefined;
if (TYPE_ID && !type) {
  console.error(`유형 ${TYPE_ID} 가 data/bots.json types 에 없습니다 (있는 것: ${(DATA.bots.types ?? []).map((t) => t.id).join(', ') || '없음'})`);
  process.exit(1);
}
const goal: TrainGoal = type?.goal ?? { ...DEFAULT_GOAL, minEngage: Number(arg('engage', String(DEFAULT_GOAL.minEngage))) };
const MODE: 'lab' | 'game' = type ? 'game' : 'lab';
/** 한 판에서 후보 두뇌들이 맡는 자리 비율 (기본 학습은 나머지가 규칙 봇, 유형 학습은 나머지가 지금 게임 그대로) */
const SHARE = Number(arg('brain', type ? '0.4' : '0.8'));
const PER_GENOME = Math.max(1, Math.floor((N * SHARE) / POP));
const ELITE = Math.max(2, Math.round(POP / 4));
const OTHER = type ? GAME : RULE;

const rng = createRng(SEED);
const t0 = performance.now();
const startedAt = new Date().toISOString();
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

interface Stats {
  score: number;
  place: number;
  kills: number;
  damage: number;
  wins: number;
  zoneDeaths: number;
  engage: number;
  bots: number;
}

function stats(rows: BotResult[], seen: number[]): Stats {
  const n = Math.max(1, rows.length);
  const seenTotal = seen.reduce((a, b) => a + b, 0) || 1;
  return {
    score: rows.reduce((s, r) => s + botScore(r, N, goal), 0) / n,
    place: rows.reduce((s, r) => s + r.placement, 0) / n,
    kills: rows.reduce((s, r) => s + r.kills, 0) / n,
    damage: rows.reduce((s, r) => s + r.damage, 0) / n,
    wins: rows.filter((r) => r.placement === 1).length,
    zoneDeaths: rows.filter((r) => r.zoneDeath).length / n,
    engage: (seen[BRAIN_ACTIONS.indexOf('fight')]! + seen[BRAIN_ACTIONS.indexOf('charge')]!) / seenTotal,
    bots: rows.length,
  };
}

/**
 * 처음 보는 시드에서 두뇌 하나를 시험한다.
 * 기본 학습: 후보 vs 규칙 봇 반반(시드마다 홀짝 바꿈). 유형 학습: 정해진 자리(3번째마다)를 후보가 맡고 나머지는 지금 게임 그대로.
 */
async function benchmark(shape: BrainNet, genome: number[]): Promise<{ mine: Stats; others: Stats }> {
  const jobs: Job[] = HOLDOUT_SEEDS.map((seed, k) => ({
    id: k,
    seed,
    shape,
    genomes: [genome],
    mode: MODE,
    typeId: type?.id ?? null,
    countSeen: true,
    slots: Array.from({ length: N }, (_, i) => (type ? (i % 3 === 0 ? 0 : GAME) : (i + k) % 2 === 0 ? 0 : RULE)),
  }));
  const res = await runJobs(jobs);
  const seen = new Array<number>(BRAIN_ACTIONS.length).fill(0);
  for (const r of res) r.seen?.forEach((c, a) => (seen[a]! += c));
  const mine = res.flatMap((r) => r.results.filter((_, i) => r.slots[i]! >= 0));
  const others = res.flatMap((r) => r.results.filter((_, i) => r.slots[i]! < 0));
  return { mine: stats(mine, seen), others: stats(others, new Array(BRAIN_ACTIONS.length).fill(0)) };
}

const fmt = (s: Stats) => `점수 ${s.score.toFixed(3)} · 순위 ${s.place.toFixed(1)} · 처치 ${s.kills.toFixed(2)} · 딜 ${s.damage.toFixed(0)} · 우승 ${s.wins} · 자기장 사망 ${(s.zoneDeaths * 100).toFixed(0)}% · 교전 ${(s.engage * 100).toFixed(0)}%`;

// ---------- 출발점 ----------
log(
  `${type ? `유형 '${type.name}'(${type.id})` : '기본 두뇌'} 학습 · 개체 ${POP}, 세대 ${GENS}, 세대당 ${MATCHES}판, 두뇌당 봇 ${PER_GENOME}명/판, 작업자 ${workers.length} · 목표 순위 ${goal.placement} 처치 ${goal.kills} 딜 ${goal.damage} 자기장 −${goal.zoneDeath} 최소 교전 ${goal.minEngage * 100}%`,
);
let base: BrainNet;
if (type) {
  const start = DATA.typeBrains[type.id] ?? DATA.brain;
  if (!start) {
    console.error('출발점 두뇌가 없습니다 — 기본 두뇌(data/bot_brain.json)를 먼저 학습하세요: node scripts/train_bots.ts');
    process.exit(1);
  }
  base = structuredClone(start);
  log(`출발점: ${DATA.typeBrains[type.id] ? '이 유형의 지금 두뇌' : '기본 두뇌'} (가중치 ${paramCount(base)}개)`);
} else {
  const xs: number[][] = [];
  const ys: number[] = [];
  for (let k = 0; k < 6; k++) {
    runMatch(1000 + k, new Array(N).fill({ net: null, typeId: null }), LAB_DATA, (_i, obs, act) => {
      if (rng.next() < 0.1) {
        xs.push(obs);
        ys.push(act);
      }
    });
  }
  log(`규칙 봇 판단 ${xs.length}개 수집`);
  const split = Math.floor(xs.length * 0.9);
  base = createNet(HIDDEN, () => rng.next());
  imitate(base, xs.slice(0, split), ys.slice(0, split), { epochs: 6, lr: 0.003, batch: 256, seed: SEED, log });
  log(`따라 하기 정확도(처음 보는 데이터) ${(accuracy(base, xs.slice(split), ys.slice(split)) * 100).toFixed(1)}%`);
}

// ---------- 진화 ----------
interface Genome {
  w: number[];
  sum: number;
  n: number;
  born: number;
}
const baseFlat = flatten(base);
let pop: Genome[] = Array.from({ length: POP }, (_, i) => ({ w: i === 0 ? [...baseFlat] : baseFlat.map((v) => v + SIGMA * gaussian(rng)), sum: 0, n: 0, born: 0 }));
const mean = (g: Genome) => (g.n > 0 ? g.sum / g.n : -Infinity);

for (let gen = 1; gen <= GENS; gen++) {
  const jobs: Job[] = [];
  for (let k = 0; k < MATCHES; k++) {
    const order = shuffled(N);
    const slots = new Array<number>(N).fill(OTHER);
    let c = 0;
    for (let g = 0; g < POP; g++) for (let r = 0; r < PER_GENOME; r++) slots[order[c++]!] = g;
    jobs.push({ id: k, seed: rng.int(1, 2 ** 31), shape: base, genomes: pop.map((g) => g.w), slots, mode: MODE, typeId: type?.id ?? null });
  }
  let refSum = 0;
  let refN = 0;
  let genSum = 0;
  let genN = 0;
  for (const r of await runJobs(jobs)) {
    r.results.forEach((b, i) => {
      const s = botScore(b, N, goal);
      const gi = r.slots[i]!;
      if (gi >= 0) {
        pop[gi]!.sum += s;
        pop[gi]!.n++;
        genSum += s;
        genN++;
      } else if (!type || b.typeId === type.id) {
        // 비교 대상: 기본 학습은 규칙 봇, 유형 학습은 같은 유형의 지금 두뇌 봇
        refSum += s;
        refN++;
      }
    });
  }
  pop.sort((a, b) => mean(b) - mean(a));
  const best = pop[0]!;
  log(`세대 ${String(gen).padStart(3)} · 후보 평균 ${(genSum / genN).toFixed(3)} vs ${type ? '지금 두뇌' : '규칙'} ${(refSum / Math.max(1, refN)).toFixed(3)} · 최고 ${mean(best).toFixed(3)} (${best.n}표본)`);
  if (gen === GENS) break;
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
    children.push({ w: a.w.map((v, i) => (b && rng.next() < 0.5 ? b.w[i]! : v) + SIGMA * gaussian(rng)), sum: 0, n: 0, born: gen });
  }
  pop = [...pop.slice(0, ELITE), ...children];
}

// ---------- 확인·저장 ----------
const minSamples = Math.min(PER_GENOME * MATCHES * 3, PER_GENOME * MATCHES * GENS);
const candidates = pop.filter((g) => g.n >= minSamples).slice(0, 6);
if (candidates.length === 0) candidates.push(pop[0]!);
log(`후보 ${candidates.length}개 + 출발점을 처음 보는 시드 ${HOLDOUT_SEEDS.length}판에서 시험`);
const baseRes = await benchmark(base, baseFlat);
log(`  출발점: ${fmt(baseRes.mine)} (상대 순위 ${baseRes.others.place.toFixed(1)})`);
let chosen: { w: number[]; res: Awaited<ReturnType<typeof benchmark>> } | null = null;
// 교전 기준: 목표 minEngage. 출발점이 이미 그보다 낮으면 '출발점보다 덜 싸우지만 않으면' 통과 (조금씩 목표로)
const engageFloor = Math.min(goal.minEngage, baseRes.mine.engage - 0.02);
const placeOk = (res: Awaited<ReturnType<typeof benchmark>>) => type !== undefined || res.mine.place <= res.others.place + PLACE_SLACK;
// 출발점도 후보 (기본 학습: 따라 하기 결과가 진화 후보보다 나을 수 있다)
if (!type && baseRes.mine.engage >= engageFloor && placeOk(baseRes)) chosen = { w: baseFlat, res: baseRes };
for (const [i, c] of candidates.entries()) {
  const res = await benchmark(base, c.w);
  const ok = res.mine.engage >= engageFloor && placeOk(res);
  log(`  후보 ${i + 1}: ${fmt(res.mine)} (상대 순위 ${res.others.place.toFixed(1)})${res.mine.engage < engageFloor ? ' — 교전 부족, 제외' : !placeOk(res) ? ' — 순위가 규칙 봇보다 나쁨, 제외' : ''}`);
  if (ok && (!chosen || res.mine.score > chosen.res.mine.score)) chosen = { w: c.w, res };
}
// 유형 학습은 출발점보다 나아야 '개선'. 기본 학습은 규칙 봇보다 나아야 한다
const reference = type ? baseRes.mine : baseRes.others;
const improved = chosen !== null && chosen.res.mine.score > reference.score;
const finalW = chosen?.w ?? baseFlat;
const final = chosen?.res ?? baseRes;
const net = unflatten(base, finalW);
const durationSec = Math.round((performance.now() - t0) / 1000);
const note = `${type ? `유형 '${type.name}'` : '기본'} 학습 ${startedAt.slice(0, 10)} · 진화 ${GENS}세대(개체 ${POP}, 세대당 ${MATCHES}판) · 처음 보는 ${HOLDOUT_SEEDS.length}판: 점수 ${final.mine.score.toFixed(3)} vs ${type ? '이전 두뇌' : '규칙'} ${reference.score.toFixed(3)}, 순위 ${final.mine.place.toFixed(1)} vs ${reference.place.toFixed(1)}, 교전 ${(final.mine.engage * 100).toFixed(0)}%`;
log(improved ? `개선됨 → ${note}` : '출발점보다 나은 후보가 없습니다 (그대로 두는 것을 권장)');

if (REPORT) {
  const report = {
    version: 1,
    kind: type ? 'type' : 'default',
    typeId: type?.id ?? null,
    typeName: type?.name ?? '기본 두뇌',
    goal,
    settings: { gens: GENS, pop: POP, matches: MATCHES, seed: SEED },
    startedAt,
    finishedAt: new Date().toISOString(),
    durationSec,
    before: reference,
    after: final.mine,
    improved,
    note,
    net: JSON.parse(toJson(net, note)) as BrainNet,
  };
  writeFileSync(REPORT, JSON.stringify(report) + '\n');
  log(`결과 보고서: ${REPORT}`);
}
if (SAVE && improved) {
  if (type) {
    const file = 'data/bot_type_brains.json';
    const all = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    all[type.id] = JSON.parse(toJson(net, note));
    const entries = Object.entries(all);
    writeFileSync(file, `{\n${entries.map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`);
    log(`저장: ${file} (${type.id})`);
  } else {
    writeFileSync(arg('out', 'data/bot_brain.json'), toJson(net, note));
    log(`저장: ${arg('out', 'data/bot_brain.json')}`);
  }
}
for (const w of workers) await w.terminate();
