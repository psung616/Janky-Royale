// 봇만으로 한 판을 끝까지 돌려 밸런스를 잰다: node scripts/sim.ts [시드] [인원]
import { botName, DATA } from '../src/core/data.ts';
import { createMatch, drainEvents, stepMatch } from '../src/core/match.ts';
import { results } from '../src/core/protocol.ts';

const seed = Number(process.argv[2] ?? 1);
const n = Number(process.argv[3] ?? DATA.match.maxPlayers);
const roster = Array.from({ length: n }, (_, i) => ({ name: botName(DATA, i + 1), bot: true }));
const m = createMatch(seed, roster, DATA);
const dt = 1 / DATA.match.tickRate;
const t0 = performance.now();
let kills = 0;
let zoneKills = 0;
let shots = 0;
let landedAt = 0;
const byWeapon: Record<string, number> = {};
let swings = 0;
/** 맞은 부위 (RC-056): 머리·몸통·팔·다리 */
const parts = [0, 0, 0, 0];
while (m.phase !== 'ended' && m.time < 900) {
  stepMatch(m, dt);
  for (const e of drainEvents(m)) {
    if (e.e === 'kill') e.killer ? kills++ : zoneKills++;
    if (e.e === 'kill' && e.weapon) byWeapon[e.weapon] = (byWeapon[e.weapon] ?? 0) + 1;
    if (e.e === 'melee') swings++;
    if (e.e === 'shot') {
      shots++;
      if (e.part >= 0) parts[e.part]!++;
    }
  }
  if (!landedAt && m.players.every((p) => p.life !== 'plane' && p.life !== 'air')) landedAt = m.time;
}
const ms = performance.now() - t0;
const ticks = m.time / dt;
console.log(`시드 ${seed}, ${n}명 · 경기 시간 ${(m.time / 60).toFixed(1)}분 · 전원 착지 ${landedAt.toFixed(0)}초`);
console.log(`킬 ${kills} · 자기장 사망 ${zoneKills} · 사격 ${shots} · 아이템 ${m.map.lootPoints.length}지점 · 장애물 ${m.map.obstacles.length}`);
console.log(`무기별 처치: ${Object.entries(byWeapon).map(([w, n]) => `${w} ${n}`).join(', ')} · 근접 휘두르기 ${swings}`);
console.log(`틱당 ${(ms / ticks).toFixed(3)}ms`);
const hits = parts.reduce((a, b) => a + b, 0);
console.log(`명중 ${hits}/${shots}발 (${((hits / Math.max(1, shots)) * 100).toFixed(0)}%) · 부위 머리 ${parts[0]} · 몸통 ${parts[1]} · 팔 ${parts[2]} · 다리 ${parts[3]}`);
console.log(results(m).slice(0, 5).map((r) => `#${r.placement} ${r.name} ${r.kills}킬 ${r.damage}딜`).join('\n'));
