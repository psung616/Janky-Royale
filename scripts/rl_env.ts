// 강화학습(PPO, RC-109) 다리 — Python 학습기(training/ppo/train.py)가 이 스크립트를 작업자 프로세스로 여러 개 띄운다.
// 표준 입력으로 JSON 한 줄 명령을 받고, 표준 출력으로 JSON 한 줄 답을 보낸다(다른 출력 금지 — 로그는 stderr).
//   {"cmd":"rollout","brain":파일,"seed":n,"out":파일,"reward":{...}}  → 학습 봇(반)이 확률로 행동을 뽑으며 한 판, 경험을 out 에 이진으로
//   {"cmd":"eval","brain":파일,"seed":n,"flip":bool}                    → 두뇌 봇 반(가장 높은 행동) vs 규칙 봇 반, 양쪽 점수
//   {"cmd":"quit"}
// 게임 코드에는 들어가지 않는다(개발 PC 전용). 학습 결과는 같은 data/bot_brain.json 형식.
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { BRAIN_INPUTS, forward, loadNet, validateNet, type BrainNet } from '../src/core/bot_brain.ts';
import { setBotNet } from '../src/core/bots.ts';
import { botName } from '../src/core/data.ts';
import { createMatch, drainEvents, stepMatch, type Match, type Player } from '../src/core/match.ts';
import { createRng } from '../src/core/rng.ts';
import { botScore, LAB_DATA } from './bot_lab.ts';

/** 보상 무게 — 학습기가 보낸다(기본값은 train.py 와 같게) */
interface RewardCfg {
  /** 준 피해 1 당 */
  damage: number;
  /** 받은 피해 1 당(음수) */
  hurt: number;
  /** 처치 1 */
  kill: number;
  /** 죽음(음수) */
  death: number;
  /** 내가 살아 있는 동안 다른 사람이 한 명 빠질 때마다 — 순위 보상을 시간에 나눠 준 것. n 으로 나눠 쓴다 */
  survive: number;
  /** 0 이 아니면(켜고 끄기만) 처치·생존 보상에 성격 무게를 곱한다 — botScore 와 같게: 생존 × (0.5 + 신중함), 처치 × (0.5 + 공격성) */
  persona?: number;
  /** 자기장 밖에서 생각할 때마다(음수) */
  outside: number;
}

/** 경험 한 줄 = 상황 35 + [행동, logp, 보상, 끝, 봇 번호] */
const META = 5;
const OBS = BRAIN_INPUTS.length;

const nets = new Map<string, BrainNet>();
function netOf(file: string): BrainNet {
  let n = nets.get(file);
  if (!n) {
    const loaded = loadNet(JSON.parse(readFileSync(file, 'utf8')));
    if (!loaded) throw new Error(`${file}: 두뇌 층이 비어 있음`);
    const errs = validateNet(loaded);
    if (errs.length) throw new Error(errs.join('; '));
    n = loaded;
    nets.set(file, n);
  }
  return n;
}

function makeMatch(seed: number, isLearner: (i: number) => boolean, net: BrainNet): Match {
  const N = LAB_DATA.match.maxPlayers;
  const roster = Array.from({ length: N }, (_, i) => ({ name: botName(LAB_DATA, i + 1), bot: true }));
  const m = createMatch(seed, roster, LAB_DATA);
  m.players.forEach((p, i) => setBotNet(m, p, isLearner(i) ? net : null, null));
  return m;
}

function alive(m: Match): number {
  let n = 0;
  for (const p of m.players) if (p.life !== 'dead') n++;
  return n;
}

function softmaxSample(logits: number[], u: number): { act: number; logp: number } {
  let mx = -Infinity;
  for (const v of logits) if (v > mx) mx = v;
  let sum = 0;
  const e = logits.map((v) => {
    const x = Math.exp(v - mx);
    sum += x;
    return x;
  });
  let acc = 0;
  let act = logits.length - 1;
  for (let i = 0; i < e.length; i++) {
    acc += e[i]! / sum;
    if (u < acc) {
      act = i;
      break;
    }
  }
  return { act, logp: Math.log(e[act]! / sum) };
}

interface Track {
  /** 아직 보상을 받는 중인 마지막 경험 (null = 아직 생각 안 함) */
  open: number[] | null;
  dmg: number;
  hp: number;
  kills: number;
  alive: number;
  done: boolean;
}

function rollout(brainFile: string, seed: number, out: string, rw: RewardCfg): Record<string, number> {
  const net = netOf(brainFile);
  const isLearner = (i: number) => (i + seed) % 2 === 0;
  const m = makeMatch(seed, isLearner, net);
  const N = m.players.length;
  const rng = createRng((seed ^ 0x5eed_9109) >>> 0); // 행동 뽑기 전용 — m.rng 순서는 건드리지 않는다
  const rows: number[][] = [];
  const tracks = new Map<number, Track>();
  const surviveEach = rw.survive / Math.max(1, N - 1);

  /** 지난 생각 뒤로 쌓인 보상을 열린 경험에 더한다 */
  const settle = (p: Player, t: Track): void => {
    const nowAlive = alive(m);
    if (!t.open) {
      // 첫 생각 전(착지 전)에 생긴 일은 보상에 넣지 않고 기준값만 맞춘다
      t.dmg = p.damageDealt;
      t.hp = p.hp;
      t.kills = p.kills;
      t.alive = nowAlive - (p.life === 'dead' && !t.done ? 1 : 0);
      return;
    }
    let r = 0;
    r += rw.damage * (p.damageDealt - t.dmg);
    r += rw.hurt * Math.max(0, t.hp - p.hp);
    const pw = rw.persona ? p.brain!.persona : null;
    r += rw.kill * (pw ? 0.5 + pw.aggression : 1) * (p.kills - t.kills);
    // 내가 빠진 것은 빼고 센다
    const gone = t.alive - nowAlive - (p.life === 'dead' && !t.done ? 1 : 0);
    r += surviveEach * (pw ? 0.5 + pw.caution : 1) * Math.max(0, gone);
    t.open[OBS + 2]! += r;
    t.dmg = p.damageDealt;
    t.hp = p.hp;
    t.kills = p.kills;
    t.alive = nowAlive;
  };

  m.players.forEach((p, i) => {
    if (!isLearner(i) || !p.brain) return;
    const t: Track = { open: null, dmg: 0, hp: p.hp, kills: 0, alive: N, done: false };
    tracks.set(i, t);
    p.brain.policy = (obs) => {
      settle(p, t);
      if (t.open) rows.push(t.open);
      const { act, logp } = softmaxSample(forward(net, obs), rng.next());
      const row = obs.slice();
      row.push(act, logp, 0, 0, i);
      // 자기장 밖 벌점은 이 행동의 결과로 본다(다음 생각까지)
      const outsideIdx = BRAIN_INPUTS.indexOf('outsideZone');
      if (obs[outsideIdx]! > 0) row[OBS + 2]! += rw.outside;
      t.open = row;
      return act;
    };
  });

  const dt = 1 / LAB_DATA.match.tickRate;
  while (m.phase !== 'ended' && m.time < 900) {
    stepMatch(m, dt);
    drainEvents(m);
    for (const [i, t] of tracks) {
      const p = m.players[i]!;
      if (t.done || p.life !== 'dead') continue;
      settle(p, t);
      t.done = true;
      if (t.open) {
        t.open[OBS + 2]! += rw.death;
        t.open[OBS + 3] = 1;
        rows.push(t.open);
        t.open = null;
      }
    }
  }
  // 끝까지 산 학습 봇(1등 또는 시간 끝)
  for (const [i, t] of tracks) {
    if (t.done) continue;
    settle(m.players[i]!, t);
    if (t.open) {
      t.open[OBS + 3] = 1;
      rows.push(t.open);
    }
  }

  const W = OBS + META;
  const buf = new Float32Array(rows.length * W);
  rows.forEach((r, k) => buf.set(r, k * W));
  writeFileSync(out, Buffer.from(buf.buffer));

  let place = 0;
  let kills = 0;
  let n = 0;
  for (const [i] of tracks) {
    const p = m.players[i]!;
    place += p.placement || 1;
    kills += p.kills;
    n++;
  }
  return { steps: rows.length, width: W, place: place / n, kills: kills / n, minutes: m.time / 60 };
}

/** bench 와 같은 방식(두뇌 반·규칙 반)으로 한 판. flip = 같은 시드에서 자리를 맞바꿈 — 두 번 돌려 착지 운을 지운다 */
function evaluate(brainFile: string, seed: number, flip: boolean): Record<string, number> {
  const net = netOf(brainFile);
  const isBrain = (i: number) => (i + seed + (flip ? 1 : 0)) % 2 === 0;
  const m = makeMatch(seed, isBrain, net);
  const dt = 1 / LAB_DATA.match.tickRate;
  const zoneDead = new Set<number>();
  while (m.phase !== 'ended' && m.time < 900) {
    stepMatch(m, dt);
    for (const e of drainEvents(m)) if (e.e === 'kill' && e.killer === null) zoneDead.add(e.victim);
  }
  const N = m.players.length;
  const s = { brainScore: 0, ruleScore: 0, brainPlace: 0, rulePlace: 0, brainKills: 0, ruleKills: 0, nb: 0, nr: 0 };
  m.players.forEach((p, i) => {
    const r = { placement: p.placement || 1, kills: p.kills, damage: p.damageDealt, aggression: p.brain!.persona.aggression, caution: p.brain!.persona.caution, zoneDeath: zoneDead.has(p.id), typeId: null };
    const sc = botScore(r, N);
    if (isBrain(i)) {
      s.brainScore += sc;
      s.brainPlace += r.placement;
      s.brainKills += r.kills;
      s.nb++;
    } else {
      s.ruleScore += sc;
      s.rulePlace += r.placement;
      s.ruleKills += r.kills;
      s.nr++;
    }
  });
  return s;
}

const send = (o: unknown) => process.stdout.write(JSON.stringify(o) + '\n');
const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg: { cmd: string; brain?: string; seed?: number; out?: string; reward?: RewardCfg; flip?: boolean };
  try {
    msg = JSON.parse(line);
  } catch {
    send({ ok: false, error: 'JSON 아님' });
    return;
  }
  try {
    if (msg.cmd === 'quit') process.exit(0);
    if (msg.cmd === 'rollout') send({ ok: true, ...rollout(msg.brain!, msg.seed!, msg.out!, msg.reward!) });
    else if (msg.cmd === 'eval') send({ ok: true, ...evaluate(msg.brain!, msg.seed!, msg.flip === true) });
    else if (msg.cmd === 'forget') {
      nets.clear();
      send({ ok: true });
    } else send({ ok: false, error: `모르는 명령 ${msg.cmd}` });
  } catch (e) {
    send({ ok: false, error: String((e as Error).stack ?? e) });
  }
});
