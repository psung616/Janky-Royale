import { describe, expect, it } from 'vitest';
import { DATA } from '../../src/core/data.ts';
import { createMatch, stepMatch, type Match } from '../../src/core/match.ts';
import { aimModeMods, aimSpreadMode, AIM_ADS, AIM_HIP, AIM_SHOULDER } from '../../src/core/movement.ts';
import { parseClientMsg } from '../../src/core/protocol.ts';

const cfg = DATA.match.player;
const dt = 1 / DATA.match.tickRate;

describe('사격 방식 3가지 (RC-103)', () => {
  it('그냥 쏘기 ×1 · 견착·조준은 data 배율, 조준은 달리기 불가', () => {
    const a = cfg.aimModes!;
    expect(aimModeMods(cfg, AIM_HIP)).toEqual({ spreadMul: 1, speedMul: 1, canSprint: true });
    expect(aimModeMods(cfg, AIM_SHOULDER)).toEqual({ spreadMul: a.shoulderSpread, speedMul: a.shoulderMove, canSprint: true });
    expect(aimModeMods(cfg, AIM_ADS)).toEqual({ spreadMul: a.adsSpread, speedMul: a.adsMove, canSprint: false });
    expect(a.adsSpread).toBeLessThan(a.shoulderSpread);
    expect(a.shoulderSpread).toBeLessThan(1);
  });

  it('입력의 ads 는 1·2 만 받고 나머지는 버린다', () => {
    const base = { t: 'input', seq: 1, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false };
    expect(parseClientMsg(JSON.stringify({ ...base, ads: 2 }))).toMatchObject({ ads: 2 });
    expect(parseClientMsg(JSON.stringify({ ...base, ads: 1 }))).toMatchObject({ ads: 1 });
    expect(parseClientMsg(JSON.stringify({ ...base, ads: 7 }))).not.toHaveProperty('ads');
  });

  const run = (ads: number) => {
    const m = createMatch(9, [{ name: '나', bot: false }], DATA);
    const me = m.players[0] as Match['players'][0];
    me.life = 'ground';
    me.alt = 0;
    me.x = 0;
    me.z = 0;
    m.phase = 'playing';
    me.input = { seq: 1, mx: 0, mz: 1, yaw: 0, pitch: 0, fire: false, sprint: true, ads };
    for (let i = 0; i < 8; i++) stepMatch(m, dt);
    return { d: Math.hypot(me.x, me.z), ads: me.ads };
  };
  it('서버가 조준을 받아 걷기만, 견착은 조금 느리게', () => {
    const hip = run(0);
    const sh = run(1);
    const ads = run(2);
    expect(ads.ads).toBe(AIM_ADS);
    expect(sh.d).toBeCloseTo(hip.d * cfg.aimModes!.shoulderMove, 1);
    expect(ads.d).toBeCloseTo((hip.d * (cfg.walkSpeed * cfg.aimModes!.adsMove)) / cfg.sprintSpeed, 1);
  });

  it('퍼짐은 견착·조준을 settleSec 유지한 뒤부터 — 쏘는 순간에만 조준을 보내면 그냥 쏘기 (RC-105)', () => {
    const settle = cfg.aimModes!.settleSec!;
    expect(settle).toBeGreaterThan(0);
    expect(aimSpreadMode(cfg, AIM_ADS, 0)).toBe(AIM_HIP);
    expect(aimSpreadMode(cfg, AIM_ADS, settle)).toBe(AIM_ADS);
    expect(aimSpreadMode(cfg, AIM_SHOULDER, settle * 0.5)).toBe(AIM_HIP);
    expect(aimSpreadMode(cfg, AIM_HIP, 9)).toBe(AIM_HIP);
    // 서버: 견착 → 조준으로 바뀌어도 시작 시각은 이어짐, 끄면 다시 셈
    const m = createMatch(9, [{ name: '나', bot: false }, { name: '남', bot: false }], DATA);
    const me = m.players[0] as Match['players'][0];
    for (const p of m.players) {
      p.life = 'ground';
      p.alt = 0;
    }
    m.players[1]!.z = 40;
    m.phase = 'playing';
    let seq = 0;
    const go = (ads: number, ticks: number) => {
      me.input = { seq: ++seq, mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, sprint: false, ads };
      for (let i = 0; i < ticks; i++) stepMatch(m, dt);
    };
    go(AIM_SHOULDER, 3);
    const since = me.aimSince;
    go(AIM_ADS, 6);
    expect(me.aimSince).toBe(since);
    expect(aimSpreadMode(cfg, me.ads, m.time - me.aimSince)).toBe(AIM_ADS);
    go(AIM_HIP, 1);
    go(AIM_ADS, 1);
    expect(aimSpreadMode(cfg, me.ads, m.time - me.aimSince)).toBe(AIM_HIP);
  });
});
