import { describe, expect, it } from 'vitest';
import { DATA } from '../../src/core/data.ts';
import { createMatch, drainEvents, rewindFor, stepMatch, type Match } from '../../src/core/match.ts';
import { parseClientMsg } from '../../src/core/protocol.ts';

const dt = 1 / DATA.match.tickRate;
const cfg = DATA.match.player;
const lc = DATA.match.lagComp!;
// 탄 퍼짐 0 (부위가 운에 달리지 않게)
const D = structuredClone(DATA);
for (const w of Object.values(D.items.weapons)) w.spread = 0;

/** 나는 (0,0), 적은 10m 앞에서 +x 쪽으로 걷는다 (4.5 m/s) */
function setup(): Match {
  const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], D);
  const [me, foe] = m.players as [Match['players'][0], Match['players'][0]];
  for (const p of [me, foe]) {
    p.life = 'ground';
    p.alt = 0;
  }
  m.phase = 'playing';
  m.items = [];
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  me.x = 0;
  me.z = 0;
  foe.x = -3;
  foe.z = 10;
  foe.hp = 1000;
  foe.slot = 2;
  foe.input = { seq: 1, mx: 1, mz: 0, yaw: Math.PI / 2, pitch: 0, fire: false, sprint: false };
  me.weapons[0] = { id: 'sniper', mag: 30 };
  me.drawnId = 'sniper';
  me.input = { seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false };
  for (let i = 0; i < 20; i++) stepMatch(m, dt); // 걷기 시작 + 기록 쌓기
  drainEvents(m);
  return m;
}

/** 적의 '몇 초 전' x 위치 가슴을 겨눠 쏜다. vt = 화면이 보던 시각 */
function shootAt(m: Match, ago: number, vt: number | undefined, rtt: number): boolean {
  const me = m.players[0]!;
  const foe = m.players[1]!;
  const speed = cfg.walkSpeed;
  // 쏘는 사람이 먼저 처리돼 적은 이번 틱엔 아직 안 움직였다 — 마지막 기록(한 틱 전 시각)이 지금 x
  const x = foe.x - speed * Math.max(0, ago - dt);
  me.rtt = rtt;
  me.cooldown = 0;
  me.prevFire = false;
  me.input = { seq: 2, mx: 0, mz: 0, yaw: Math.atan2(x, 10), pitch: Math.atan2(1.2 - cfg.eyeHeight, 10), fire: true, sprint: false, ...(vt !== undefined ? { vt } : {}) };
  const hp = foe.hp;
  stepMatch(m, dt);
  me.input = { ...me.input, fire: false };
  return foe.hp < hp;
}

describe('지연 보정 (RC-059)', () => {
  it('데이터: 최대 되돌림 0.45초 · 보간 0.12~0.25초(RC-079 자동) · 기록 0.5초', () => {
    expect(lc).toEqual({ maxRewindSec: 0.45, interpSec: 0.12, interpMaxSec: 0.25, slackSec: 0.06, historySec: 0.5 });
  });

  it('보정이 없으면 0.3초 전 위치를 쏘면 빗나가고, 보던 시각(vt)을 보내면 맞는다', () => {
    const a = setup();
    expect(shootAt(a, 0.3, undefined, 0.2)).toBe(false);
    const b = setup();
    expect(shootAt(b, 0.3, b.time + dt - 0.3, 0.2)).toBe(true);
  });

  it('지금 위치를 쏘면 (vt = 지금) 그대로 맞는다', () => {
    const m = setup();
    expect(shootAt(m, 0, m.time + dt, 0.1)).toBe(true);
  });

  it('상한: 잰 지연이 짧으면 아주 옛날 vt 를 보내도 (지연 + 보간 최대 0.25 + 0.06) 까지만 되돌린다', () => {
    const m = setup();
    // 핑 50ms → 상한 0.36초. 0.45초 전 위치는 못 맞힘
    expect(shootAt(m, 0.45, m.time + dt - 0.45, 0.05)).toBe(false);
    const n = setup();
    expect(shootAt(n, 0.34, n.time + dt - 0.45, 0.05)).toBe(true);
  });

  it('상한: 지연이 커도 최대 0.45초', () => {
    const m = setup();
    const me = m.players[0]!;
    me.rtt = 1;
    me.input = { ...me.input, vt: m.time - 2 };
    expect(rewindFor(m, me)).toBeCloseTo(lc.maxRewindSec);
  });

  it('봇은 되돌리지 않는다', () => {
    const m = setup();
    const bot = m.players[1]!;
    bot.bot = true;
    bot.rtt = 0.3;
    bot.input = { ...bot.input, vt: m.time - 0.3 };
    expect(rewindFor(m, bot)).toBe(0);
  });

  it('기록은 historySec 만큼만 남는다', () => {
    const m = setup();
    for (let i = 0; i < 100; i++) stepMatch(m, dt);
    expect(m.hist.length).toBeLessThanOrEqual(Math.ceil(lc.historySec * DATA.match.tickRate) + 2);
    expect(m.hist.at(-1)!.t).toBeCloseTo(m.time);
  });

  it('통신: vt·pong 검사', () => {
    const base = { t: 'input', seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false };
    expect(parseClientMsg(JSON.stringify({ ...base, vt: 12.5 }))).toMatchObject({ vt: 12.5 });
    expect(parseClientMsg(JSON.stringify({ ...base, vt: 'x' }))).not.toHaveProperty('vt'); // 이상한 값은 버림(보정 없음)
    expect(parseClientMsg(JSON.stringify(base))).not.toHaveProperty('vt');
    expect(parseClientMsg(JSON.stringify({ t: 'pong', n: 3 }))).toEqual({ t: 'pong', n: 3 });
  });
});
