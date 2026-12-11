// 'AI 연구소' 탭(RC-110)의 체험용 상황 — 실제 경기에서 두뇌 봇이 겪은 상황(입력 35개)을 종류별로 하나씩 뽑는다.
// node scripts/make_ai_lab_samples.ts → src/client/ai_lab_samples.json (입력 목록·정규화를 바꾸면 다시 실행 — 테스트가 길이를 잡음)
import { writeFileSync } from 'node:fs';
import { BRAIN_INPUTS } from '../src/core/bot_brain.ts';
import { DATA } from '../src/core/data.ts';
import { LAB_DATA, runMatch } from './bot_lab.ts';

const I = Object.fromEntries(BRAIN_INPUTS.map((n, i) => [n, i])) as Record<(typeof BRAIN_INPUTS)[number], number>;
type Obs = number[];
const KINDS: { id: string; label: string; test: (o: Obs) => boolean }[] = [
  { id: 'gun_seen', label: '총을 들고 적을 발견', test: (o) => o[I.hasGun] === 1 && o[I.enemySeen] === 1 && o[I.hp]! > 0.7 && o[I.enemyDist]! > 0.3 },
  { id: 'hurt_seen', label: '크게 다친 채 적과 마주침', test: (o) => o[I.hasGun] === 1 && o[I.enemySeen] === 1 && o[I.hp]! < 0.35 },
  { id: 'unarmed', label: '맨손으로 적을 봄', test: (o) => o[I.hasGun] === 0 && o[I.hasMelee] === 0 && o[I.enemySeen] === 1 },
  { id: 'outside', label: '자기장 밖에 있음', test: (o) => o[I.enemySeen] === 0 && o[I.outsideZone]! > 0.1 },
  { id: 'loot', label: '조용히 파밍 중', test: (o) => o[I.enemySeen] === 0 && o[I.lootNear]! > 0.5 && o[I.outsideZone]! < 0 },
  { id: 'lost', label: '숨은 적을 놓침', test: (o) => o[I.enemySeen] === 0 && o[I.memDist]! < 0.6 && o[I.memAge]! < 0.5 && o[I.hasGun] === 1 },
];

const brain = DATA.brain;
if (!brain) throw new Error('data/bot_brain.json 이 비어 있음');
const found = new Map<string, Obs[]>(KINDS.map((k) => [k.id, []]));
const SEED = 424242;
const N = LAB_DATA.match.maxPlayers;
runMatch(SEED, Array.from({ length: N }, () => ({ net: brain, typeId: null })), LAB_DATA, (_i, obs) => {
  for (const k of KINDS) if (k.test(obs)) found.get(k.id)!.push(obs.slice());
});
const out = KINDS.map((k) => {
  const list = found.get(k.id)!;
  if (list.length === 0) throw new Error(`${k.label}: 상황을 못 찾음 — 시드를 바꿀 것`);
  const obs = list[Math.floor(list.length / 2)]!; // 가운데 것(처음·끝은 특이한 경우가 많음)
  return { id: k.id, label: k.label, obs: obs.map((v) => Math.round(v * 1000) / 1000) };
});
writeFileSync('src/client/ai_lab_samples.json', JSON.stringify({ seed: SEED, inputs: BRAIN_INPUTS, samples: out }, null, 1) + '\n');
console.log(out.map((s) => `${s.label}: ${found.get(s.id)!.length}개 중 하나`).join('\n'));
