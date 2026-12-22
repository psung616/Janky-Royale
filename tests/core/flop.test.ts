import { describe, expect, it } from 'vitest';
import { DATA, validateData } from '../../src/core/data.ts';
import { createMatch, flopOn, stepMatch, type Action, type Match } from '../../src/core/match.ts';
import { POSE_PRONE, POSE_STAND } from '../../src/core/posture.ts';
import { FLOP_BIT, PROTOCOL_VERSION, buildSnapshot, parseClientMsg, selfState } from '../../src/core/protocol.ts';
import { flopTick, type FlopState } from '../../src/core/flop.ts';
import { scopeOf } from '../../src/core/settings_scope.ts';

const dt = 1 / DATA.match.tickRate;
type P = Match['players'][0];

// 평지에 둘을 10m 거리로 세운다 (스위치 켬)
function setup(on = true): { m: Match; me: P; foe: P } {
  const D = structuredClone(DATA);
  D.match.features = { ...D.match.features, flop: on };
  D.match.player.landProtectSec = 0;
  for (const w of Object.values(D.items.weapons)) w.spread = 0;
  const m = createMatch(9, [{ name: '나', bot: false }, { name: '적', bot: false }], D);
  const [me, foe] = m.players as [P, P];
  for (const p of [me, foe]) { p.life = 'ground'; p.alt = 0; p.slot = 2; }
  m.phase = 'playing';
  m.items = [];
  m.map.obstacles.length = 0;
  for (const c of m.map.cells) c.length = 0;
  me.x = 0; me.z = 0; foe.x = 0.1; foe.z = 10; foe.yaw = Math.PI;
  return { m, me, foe };
}

function act(m: Match, p: P, a: Action): void {
  p.actions.push(a);
  stepMatch(m, dt);
}

/** 나(me)가 h 높이를 겨눠 한 발 */
function shootAt(m: Match, p: P, h: number): void {
  p.weapons[0] = { id: 'pistol', mag: 30 };
  p.drawnId = 'pistol';
  p.slot = 0;
  p.cooldown = 0;
  p.prevFire = false;
  p.input = { seq: p.input.seq + 1, mx: 0, mz: 0, yaw: 0, pitch: Math.atan2(h - m.data.match.player.eyeHeight, 10), fire: true, sprint: false };
  stepMatch(m, dt);
  p.input = { ...p.input, fire: false };
  stepMatch(m, dt);
}

describe('스스로 쓰러지기 (RC-146 2a)', () => {
  it('수치·스위치: 최대 3초·다시 쓰기 5초·일어나며 0.6초, RC-149 에 켬, 재배포 범위, G 는 클라이언트 행동으로 통과', () => {
    expect(DATA.match.player.flop).toEqual({ maxSec: 3, cooldownSec: 5, standSec: 0.6 });
    expect(flopOn(DATA.match)).toBe(true); // RC-149 에 켬 (사용자 결정 'F4 먼저')
    expect(validateData(DATA)).toEqual([]);
    expect(scopeOf('match', ['features', 'flop'])).toBe('deploy');
    expect(scopeOf('match', ['player', 'flop', 'maxSec'])).toBe('deploy');
    const bad = structuredClone(DATA);
    bad.match.player.flop = { maxSec: 0, cooldownSec: -1, standSec: 9 };
    expect(validateData(bad).filter((e) => e.includes('flop')).length).toBe(3);
    const msg = parseClientMsg(JSON.stringify({ t: 'input', seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false, act: ['flop'] }));
    expect(msg && msg.t === 'input' ? msg.act : null).toEqual(['flop']);
  });

  it('스위치가 꺼져 있으면 아무 일 없음', () => {
    const { m, me } = setup(false);
    act(m, me, 'flop');
    expect(me.flopLeft).toBe(0);
    expect(me.pose).toBe(POSE_STAND);
  });

  it('누우면 엎드림 판정 · 못 움직이고 못 쏨 · 3초 뒤 저절로 일어남 · 일어나며 0.6초 못 쏨', () => {
    const { m, me } = setup();
    act(m, me, 'flop');
    expect(me.flopLeft).toBeGreaterThan(0);
    expect(me.pose).toBe(POSE_PRONE);
    me.weapons[0] = { id: 'pistol', mag: 30 };
    me.drawnId = 'pistol';
    me.slot = 0;
    me.cooldown = 0;
    me.input = { seq: 9, mx: 0, mz: 1, yaw: 0, pitch: 0, fire: true, sprint: true };
    const z0 = me.z;
    for (let i = 0; i < 30; i++) stepMatch(m, dt);
    expect(me.z).toBeCloseTo(z0, 6);
    expect(me.weapons[0]!.mag).toBe(30);
    me.input = { ...me.input, mz: 0, fire: false, sprint: false };
    let n = 0;
    while (me.flopLeft > 0 && n++ < 4 / dt) stepMatch(m, dt);
    expect(n * dt + 1).toBeCloseTo(3, 0); // 누운 뒤 31틱(≈1초)이 지난 다음부터 셈
    expect(me.flopLeft).toBe(0);
    expect(me.pose).toBe(POSE_STAND);
    expect(me.cooldown).toBeGreaterThan(0.4);
  });

  it('다시 누르면 바로 일어나고, 5초 동안은 다시 못 누움', () => {
    const { m, me } = setup();
    act(m, me, 'flop');
    act(m, me, 'flop');
    expect(me.flopLeft).toBe(0);
    act(m, me, 'flop');
    expect(me.flopLeft).toBe(0);
    for (let i = 0; i < 5 / dt; i++) stepMatch(m, dt);
    act(m, me, 'flop');
    expect(me.flopLeft).toBeGreaterThan(0);
  });

  it('누운 몸은 엎드린 모양으로 맞는다: 서 있을 때의 가슴 높이는 빗나감', () => {
    const { m, me, foe } = setup();
    act(m, foe, 'flop');
    shootAt(m, me, 1.2);
    expect(foe.hp).toBe(100);
    shootAt(m, me, 0.15); // 옆으로 누운 배 높이 (RC-162 새 몸 판정은 낮음)
    expect(foe.hp).toBeLessThan(100);
  });

  it('누우면 하던 장전·회복·줍기는 취소, 점프 중에도 누울 수 있음, 차 안은 안 됨', () => {
    const { m, me } = setup();
    me.reloadLeft = 1;
    me.healLeft = 1;
    me.vy = 3;
    act(m, me, 'flop');
    expect(me.flopLeft).toBeGreaterThan(0);
    expect(me.reloadLeft).toBe(0);
    expect(me.healLeft).toBe(0);
    const { m: m2, me: me2 } = setup();
    me2.vehicle = 1;
    act(m2, me2, 'flop');
    expect(me2.flopLeft).toBe(0);
  });

  it('통신 (F2): 누운 사람은 스냅숏 연출 비트 32 · 나에게 [남은 초, 다시 쓰기] · 프로토콜 30', () => {
    expect(PROTOCOL_VERSION).toBeGreaterThanOrEqual(30); // RC-149: 모양 같음 — 켜며 옛 탭 새로고침 강제 (RC-158 부터 31)
    const { m, me } = setup();
    act(m, me, 'flop');
    const snap = buildSnapshot(m, []);
    const i = snap.p.indexOf(me.id);
    expect((snap.p[i + 11]! & FLOP_BIT) !== 0).toBe(true);
    expect(selfState(me, 0, m).flop?.[0]).toBeGreaterThan(2.9);
    act(m, me, 'flop');
    expect((buildSnapshot(m, []).p[i + 11]! & FLOP_BIT) !== 0).toBe(false);
    expect(selfState(me, 0, m).flop).toEqual([0, 5]);
  });

  it('화면 예측(flopTick)은 서버와 틱마다 같다: 아무렇게나 누르기 600틱', () => {
    const { m, me } = setup();
    const st: FlopState = { left: 0, ready: 0 };
    let seed = 7;
    for (let i = 0; i < 600; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      const key = seed % 23 === 0;
      if (key) me.actions.push('flop');
      stepMatch(m, dt);
      flopTick(st, key, true, m.data.match.player.flop, dt);
      expect(st.left).toBeCloseTo(me.flopLeft, 9);
      expect(st.ready).toBeCloseTo(me.flopReady, 9);
    }
  });
});
