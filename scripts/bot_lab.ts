// 봇 두뇌 학습·비교에 쓰는 공용 함수 (Node 전용 스크립트 — 게임 코드에는 들어가지 않는다)
import { BRAIN_ACTIONS, forwardAll, type BrainNet } from '../src/core/bot_brain.ts';
import { setBotNet } from '../src/core/bots.ts';
import { botName, DATA, type GameData } from '../src/core/data.ts';
import { createMatch, drainEvents, stepMatch } from '../src/core/match.ts';
import { createRng, type Rng } from '../src/core/rng.ts';

/** 학습 중엔 data/bot_brain.json 과 상관없이 스크립트가 두뇌를 직접 정한다 */
export const LAB_DATA: GameData = { ...DATA, brain: null };

export interface BotResult {
  placement: number;
  kills: number;
  damage: number;
  aggression: number;
  caution: number;
}

/**
 * 봇만으로 한 판. nets[i] = i번 봇(0부터)의 두뇌, null = 규칙 봇.
 * trace 를 주면 생각할 때마다 (봇 번호, 상황, 행동)을 넘긴다.
 */
export function runMatch(seed: number, nets: (BrainNet | null)[], trace?: (i: number, obs: number[], act: number) => void): BotResult[] {
  const roster = nets.map((_, i) => ({ name: botName(LAB_DATA, i + 1), bot: true }));
  const m = createMatch(seed, roster, LAB_DATA);
  m.players.forEach((p, i) => {
    setBotNet(m, p, nets[i] ?? null);
    if (trace && p.brain) p.brain.trace = (obs, act) => trace(i, obs, act);
  });
  const dt = 1 / LAB_DATA.match.tickRate;
  while (m.phase !== 'ended' && m.time < 900) {
    stepMatch(m, dt);
    drainEvents(m);
  }
  return m.players.map((p) => ({
    placement: p.placement || 1,
    kills: p.kills,
    damage: p.damageDealt,
    aggression: p.brain!.persona.aggression,
    caution: p.brain!.persona.caution,
  }));
}

/**
 * 봇 한 명의 점수. 순위(최후의 1인 = 1) + 처치 + 딜.
 * 성격에 따라 무게가 다르다: 신중한 봇은 오래 사는 것, 공격적인 봇은 처치가 더 중요.
 * 그래서 같은 두뇌가 성격 입력에 따라 다른 스타일을 배운다.
 * 순위만 크게 치면 '보이면 도망'만 배운다(1차 학습에서 겪음) → 처치·딜을 순위만큼 친다.
 */
export function botScore(r: BotResult, n: number): number {
  const place = (n - r.placement) / Math.max(1, n - 1);
  return place * (0.3 + 0.5 * r.caution) + r.kills * 0.4 * (0.5 + r.aggression) + r.damage / 250;
}

export function gaussian(rng: Rng): number {
  const u = Math.max(1e-12, rng.next());
  const v = rng.next();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** 사람이 읽기 쉬운 크기로 반올림해 저장 형식으로 */
export function toJson(net: BrainNet, note: string): string {
  const r = (v: number) => Math.round(v * 1e5) / 1e5;
  const out: BrainNet = { ...net, note, layers: net.layers.map((L) => ({ inSize: L.inSize, outSize: L.outSize, w: L.w.map(r), b: L.b.map(r) })) };
  return JSON.stringify(out) + '\n';
}

/**
 * 따라 하기(지도 학습): (상황, 정답 행동) 쌍으로 소프트맥스 교차 엔트로피를 줄인다. Adam.
 * 규칙 봇을 흉내 낸 두뇌를 진화 학습의 출발점으로 쓴다.
 */
export function imitate(net: BrainNet, xs: number[][], ys: number[], opt: { epochs: number; lr: number; batch: number; seed: number; log?: (s: string) => void }): number {
  const rng = createRng(opt.seed);
  const L = net.layers;
  const nA = BRAIN_ACTIONS.length;
  // 드문 행동(회복·도망)도 배우도록 행동별 무게 = 1/√빈도
  const freq = new Array<number>(nA).fill(0);
  for (const y of ys) freq[y]!++;
  const cw = freq.map((f) => (f > 0 ? Math.sqrt(ys.length / (nA * f)) : 0));
  const mW = L.map((l) => new Float64Array(l.w.length));
  const vW = L.map((l) => new Float64Array(l.w.length));
  const mB = L.map((l) => new Float64Array(l.b.length));
  const vB = L.map((l) => new Float64Array(l.b.length));
  const b1 = 0.9;
  const b2 = 0.999;
  let step = 0;
  const idx = xs.map((_, i) => i);
  for (let ep = 0; ep < opt.epochs; ep++) {
    for (let i = idx.length - 1; i > 0; i--) {
      const j = rng.int(0, i + 1);
      [idx[i], idx[j]] = [idx[j]!, idx[i]!];
    }
    let lossSum = 0;
    for (let s = 0; s < idx.length; s += opt.batch) {
      const gW = L.map((l) => new Float64Array(l.w.length));
      const gB = L.map((l) => new Float64Array(l.b.length));
      const end = Math.min(idx.length, s + opt.batch);
      let wsum = 0;
      for (let k = s; k < end; k++) {
        const x = xs[idx[k]!]!;
        const y = ys[idx[k]!]!;
        const w = cw[y]!;
        wsum += w;
        const outs = forwardAll(net, x);
        const logits = outs[outs.length - 1]!;
        const mx = Math.max(...logits);
        const ex = logits.map((v) => Math.exp(v - mx));
        const sum = ex.reduce((a, b) => a + b, 0);
        lossSum += -Math.log(ex[y]! / sum) * w;
        let delta = ex.map((e, i) => (e / sum - (i === y ? 1 : 0)) * w);
        for (let li = L.length - 1; li >= 0; li--) {
          const l = L[li]!;
          const inp = li === 0 ? x : outs[li - 1]!;
          const prevDelta = new Array<number>(l.inSize).fill(0);
          for (let o = 0; o < l.outSize; o++) {
            const d = delta[o]!;
            if (d === 0) continue;
            gB[li]![o]! += d;
            const row = o * l.inSize;
            for (let i = 0; i < l.inSize; i++) {
              gW[li]![row + i]! += d * inp[i]!;
              prevDelta[i]! += d * l.w[row + i]!;
            }
          }
          if (li > 0) {
            const act = outs[li - 1]!;
            delta = prevDelta.map((d, i) => (act[i]! > 0 ? d : 0));
          }
        }
      }
      step++;
      const lr = opt.lr * Math.sqrt(1 - b2 ** step) / (1 - b1 ** step);
      for (let li = 0; li < L.length; li++) {
        const l = L[li]!;
        const upd = (p: number[], g: Float64Array, m: Float64Array, v: Float64Array) => {
          for (let i = 0; i < p.length; i++) {
            const gi = g[i]! / wsum;
            m[i] = b1 * m[i]! + (1 - b1) * gi;
            v[i] = b2 * v[i]! + (1 - b2) * gi * gi;
            p[i] = p[i]! - (lr * m[i]!) / (Math.sqrt(v[i]!) + 1e-8);
          }
        };
        upd(l.w, gW[li]!, mW[li]!, vW[li]!);
        upd(l.b, gB[li]!, mB[li]!, vB[li]!);
      }
    }
    opt.log?.(`  따라 하기 ${ep + 1}/${opt.epochs}회차 · 손실 ${(lossSum / idx.length).toFixed(4)}`);
  }
  return accuracy(net, xs, ys);
}

export function accuracy(net: BrainNet, xs: number[][], ys: number[]): number {
  let ok = 0;
  for (let i = 0; i < xs.length; i++) {
    const out = forwardAll(net, xs[i]!);
    const lg = out[out.length - 1]!;
    let best = 0;
    for (let a = 1; a < lg.length; a++) if (lg[a]! > lg[best]!) best = a;
    if (best === ys[i]) ok++;
  }
  return ok / Math.max(1, xs.length);
}
