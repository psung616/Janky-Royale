// 병맛 장비 밸런스 시뮬레이션 (RC-073, gear_design §9.3)
//
//   node scripts/gear_sim.ts [판 수=100] [인원=50] [시작 시드=1]
//
// 봇만으로 장비·UFO 보급상자를 켠 경기를 돌려 특성마다 센다:
//   주운 횟수 · 든(입은) 시간 · 그걸 들고 낸 처치·딜 · 착용자 평균 순위(헬멧·조끼·신발)
// 판정(Q3): 총·근접·주먹은 '든 1분당 처치'가 같은 종류 정상 특성의 0.5~1.5배 밖이면 조정 후보 (꽝·고정 피해 제외).
// 게임 코드에는 들어가지 않는다 (Node 전용).
import { botName, DATA, type GameData } from '../src/core/data.ts';
import { createMatch, drainEvents, stepMatch, type Player } from '../src/core/match.ts';

const GAMES = Number(process.argv[2] ?? 100);
const N = Number(process.argv[3] ?? DATA.match.maxPlayers);
const SEED0 = Number(process.argv[4] ?? 1);

const data: GameData = { ...DATA, match: { ...DATA.match, features: { ...DATA.match.features, gear: true, supplyDrop: true } } };
const gear = data.gear;
const dt = 1 / data.match.tickRate;

interface Row {
  picks: number;
  heldSec: number;
  kills: number;
  damage: number;
  /** 착용자(헬멧·조끼·신발)가 끝났을 때의 순위 합·수 */
  placeSum: number;
  placeN: number;
}
const rows = new Map<string, Row>();
const row = (id: string): Row => {
  let r = rows.get(id);
  if (!r) rows.set(id, (r = { picks: 0, heldSec: 0, kills: 0, damage: 0, placeSum: 0, placeN: 0 }));
  return r;
};

/** 지금 손에 든 장비의 특성 */
function heldTrait(p: Player): string | null {
  if (p.slot === 0 || p.slot === 1) return p.weapons[p.slot]?.trait ?? null;
  return p.melee ? p.meleeTrait : p.fistTrait;
}
/** 칸마다 특성 (줍기 = 칸의 특성이 새로 생기거나 바뀜) */
function slots(p: Player): (string | null)[] {
  return [p.weapons[0]?.trait ?? null, p.weapons[1]?.trait ?? null, p.meleeTrait, p.helmetTrait, p.armorTrait, p.shoesTrait];
}

const t0 = performance.now();
let ticks = 0;
let kills = 0;
let zoneDeaths = 0;
let startBytes = 0;
for (let g = 0; g < GAMES; g++) {
  const m = createMatch(SEED0 + g, Array.from({ length: N }, (_, i) => ({ name: botName(data, i + 1), bot: true })), data);
  startBytes += JSON.stringify(m.items).length;
  const prev = m.players.map(slots);
  const worn = new Map<number, (string | null)[]>();
  while (m.phase !== 'ended' && m.time < 1500) {
    stepMatch(m, dt);
    ticks++;
    for (const e of drainEvents(m)) {
      if (e.e === 'hit') {
        const by = m.players[e.by - 1];
        const t = by && heldTrait(by);
        if (t) row(t).damage += e.dmg;
      } else if (e.e === 'kill') {
        kills++;
        if (e.killer === null) zoneDeaths++;
        else {
          const k = m.players[e.killer - 1];
          const t = k && heldTrait(k);
          if (t) row(t).kills++;
        }
      }
    }
    m.players.forEach((p, i) => {
      if (p.life !== 'ground') return;
      const now = slots(p);
      now.forEach((t, k) => {
        if (t && t !== prev[i]![k]) row(t).picks++;
      });
      prev[i] = now;
      // 마지막으로 입고 있던 것 (죽으면 장비가 먼저 바닥에 떨어지므로 살아 있을 때 기억)
      worn.set(p.id, [p.helmetTrait, p.armorTrait, p.shoesTrait]);
      const h = heldTrait(p);
      if (h) row(h).heldSec += dt;
      for (const t of [p.helmetTrait, p.armorTrait, p.shoesTrait]) if (t) row(t).heldSec += dt;
    });
  }
  for (const p of m.players) {
    const w = worn.get(p.id) ?? [];
    for (const t of w) {
      if (!t) continue;
      row(t).placeSum += p.placement || 1;
      row(t).placeN++;
    }
  }
  if ((g + 1) % 10 === 0) console.error(`  ${g + 1}/${GAMES}판`);
}
const sec = (performance.now() - t0) / 1000;

const perMin = (r: Row) => (r.heldSec > 0 ? (r.kills / r.heldSec) * 60 : 0);
console.log(`병맛 장비 시뮬 · 봇 ${N}명 × ${GAMES}판 (시드 ${SEED0}~${SEED0 + GAMES - 1}) · ${sec.toFixed(0)}초 · 틱당 ${((sec * 1000) / ticks).toFixed(3)}ms`);
console.log(`판당 처치 ${(kills / GAMES).toFixed(1)} · 자기장 사망 ${(zoneDeaths / GAMES).toFixed(1)} · 시작 아이템 JSON 평균 ${(startBytes / GAMES / 1024).toFixed(0)}KB`);

for (const slot of ['gun', 'melee', 'fist'] as const) {
  const normal = rows.get(`${slot}.normal`);
  const base = normal ? perMin(normal) : 0;
  console.log(`\n[${slot}] 정상 기준 ${base.toFixed(3)} 처치/든 1분`);
  console.log('특성'.padEnd(22) + '주움'.padStart(6) + '든 분'.padStart(8) + '처치'.padStart(6) + '딜'.padStart(8) + '처치/분'.padStart(9) + '배율'.padStart(7) + '  판정');
  const ids = Object.keys(gear.traits).filter((id) => gear.traits[id]!.on === slot);
  for (const id of ids) {
    const r = rows.get(id) ?? { picks: 0, heldSec: 0, kills: 0, damage: 0, placeSum: 0, placeN: 0 };
    const t = gear.traits[id]!;
    const k = base > 0 ? perMin(r) / base : 0;
    const skip = t.rarity === 'dud' || t.effects.fixedDamage !== undefined;
    const flag = skip ? '(꽝·고정 피해 — 제외)' : r.heldSec < 600 ? '(표본 부족)' : k < 0.5 || k > 1.5 ? '⚠ 조정 후보' : '';
    console.log(`${(t.name || `정상(${id.split('.')[1]})`).padEnd(20)}${String(r.picks).padStart(6)}${(r.heldSec / 60).toFixed(0).padStart(8)}${String(r.kills).padStart(6)}${r.damage.toFixed(0).padStart(8)}${perMin(r).toFixed(3).padStart(9)}${k.toFixed(2).padStart(7)}  ${flag}`);
  }
}

for (const slot of ['helmet', 'vest', 'shoes'] as const) {
  console.log(`\n[${slot}] 착용자 평균 순위 (낮을수록 좋음)`);
  const ids = Object.keys(gear.traits).filter((id) => gear.traits[id]!.on === slot);
  const list = ids.map((id) => ({ id, r: rows.get(id) })).filter((x) => x.r && x.r.placeN > 0);
  list.sort((a, b) => a.r!.placeSum / a.r!.placeN - b.r!.placeSum / b.r!.placeN);
  for (const { id, r } of list) console.log(`${(gear.traits[id]!.name || `정상(${id.split('.')[1]})`).padEnd(20)} 순위 ${(r!.placeSum / r!.placeN).toFixed(1).padStart(5)} · 착용 ${String(r!.placeN).padStart(4)}명 · 주움 ${r!.picks}`);
}
