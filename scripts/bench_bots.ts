// 두뇌 봇 vs 규칙 봇 반반 대결로 실력을 잰다: node scripts/bench_bots.ts [판 수=20] [가중치 파일=data/bot_brain.json]
// 시드마다 홀짝 자리를 바꿔 착지 운을 지우고, 판단 1회 계산 시간과 행동 분포도 보여 준다.
import { readFileSync } from 'node:fs';
import { BRAIN_ACTIONS, decide, loadNet, validateNet } from '../src/core/bot_brain.ts';
import { botScore, LAB_DATA, runMatch } from './bot_lab.ts';

const games = Number(process.argv[2] ?? 20);
const file = process.argv[3] ?? 'data/bot_brain.json';
const net = loadNet(JSON.parse(readFileSync(file, 'utf8')));
if (!net) {
  console.log(`${file}: 학습된 두뇌가 없다 (층이 비어 있음) — node scripts/train_bots.ts 먼저`);
  process.exit(1);
}
const errs = validateNet(net);
if (errs.length) {
  console.log(errs.join('\n'));
  process.exit(1);
}
// 첫 줄은 학습할 때 적은 기록(그때의 수치) — 지금 결과는 아래 줄 (bots B3)
if (net.note) console.log(`[학습 기록] ${net.note}`);
const N = LAB_DATA.match.maxPlayers;
const f = LAB_DATA.match.features;
console.log(`[지금 비교] ${N}명 · 두뇌 반·규칙 반 · 장비 ${f?.gear ? "켬" : "끔"} · 보급상자 ${f?.supplyDrop ? "켬" : "끔"} (끄려면 LAB_GEAR=0)`);
const g = { brain: { score: 0, place: 0, kills: 0, damage: 0, wins: 0, top10: 0, n: 0 }, rule: { score: 0, place: 0, kills: 0, damage: 0, wins: 0, top10: 0, n: 0 } };
const acts = new Array<number>(BRAIN_ACTIONS.length).fill(0);
/** 적이 보일 때(입력 enemySeen = 1)의 행동 */
const actsSeen = new Array<number>(BRAIN_ACTIONS.length).fill(0);
const SEEN = net.inputs.indexOf('enemySeen');
let sampleObs: number[] | null = null;
const t0 = performance.now();
for (let k = 0; k < games; k++) {
  const isBrain = (i: number) => (i + k) % 2 === 0;
  const res = runMatch(
    700001 + k,
    Array.from({ length: N }, (_, i) => ({ net: isBrain(i) ? net : null, typeId: null })),
    LAB_DATA,
    (i, obs, act) => {
      if (!isBrain(i)) return;
      acts[act]!++;
      if (obs[SEEN] === 1) actsSeen[act]!++;
      sampleObs ??= obs;
    },
  );
  res.forEach((b, i) => {
    const s = isBrain(i) ? g.brain : g.rule;
    s.score += botScore(b, N);
    s.place += b.placement;
    s.kills += b.kills;
    s.damage += b.damage;
    s.wins += b.placement === 1 ? 1 : 0;
    s.top10 += b.placement <= 10 ? 1 : 0;
    s.n++;
  });
  process.stdout.write(`\r${k + 1}/${games}판`);
}
console.log(` (${((performance.now() - t0) / 1000).toFixed(0)}초)`);
const row = (name: string, s: typeof g.brain) =>
  `${name}  점수 ${(s.score / s.n).toFixed(3)} · 평균 순위 ${(s.place / s.n).toFixed(1)} · 처치 ${(s.kills / s.n).toFixed(2)} · 딜 ${(s.damage / s.n).toFixed(0)} · 10위 안 ${((s.top10 / (games * 10)) * 100).toFixed(0)}% · 우승 ${s.wins}/${games}`;
console.log(row('두뇌 봇', g.brain));
console.log(row('규칙 봇', g.rule));
const dist = (v: number[]) => {
  const total = v.reduce((a, b) => a + b, 0) || 1;
  return BRAIN_ACTIONS.map((a, i) => `${a} ${((v[i]! / total) * 100).toFixed(1)}%`).join(' · ');
};
console.log(`두뇌 봇 행동 분포: ${dist(acts)}`);
console.log(`  적이 보일 때: ${dist(actsSeen)}`);
// 판단 1회 계산 시간 (상황 숫자 → 행동)
const obs = sampleObs ?? new Array<number>(net.inputs.length).fill(0.5);
const reps = 200_000;
const t1 = performance.now();
let sink = 0;
for (let i = 0; i < reps; i++) sink += decide(net, obs);
const us = ((performance.now() - t1) * 1000) / reps;
console.log(`판단 1회 MLP 계산 ${us.toFixed(2)}µs → 봇 ${N - 1}명 × 초당 5번 = 초당 ${((us * (N - 1) * 5) / 1000).toFixed(2)}ms (서버 1초 중)${sink < 0 ? '' : ''}`);
