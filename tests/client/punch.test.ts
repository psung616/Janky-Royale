import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DATA } from '../../src/core/data.ts';
import { Humanoid } from '../../src/client/humanoid.ts';
import { PUNCH_SEC, PunchCombo } from '../../src/client/punch.ts';
import { FirstPersonRig } from '../../src/client/first_person.ts';
import { preloadBodies, setNewBody } from '../../src/client/skinned_body.ts';

/** 맨손 연타 (RC-168): 왼손 잽 → 왼손 잽 → 오른손 훅 */
const G = globalThis as unknown as Record<string, unknown>;
beforeAll(() => {
  const ctx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} };
  G.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }) };
});
const DT = 1 / 60;
interface Inner { elbowL: THREE.Object3D; elbowR: THREE.Object3D; torso: THREE.Object3D }

function fighter(): { h: Humanoid; step: (n?: number, move?: number) => void; hand: (s: 'L' | 'R') => THREE.Vector3 } {
  const h = new Humanoid(0, 1);
  h.floppy = 0;
  h.setHeld('fists', 'fists', null);
  const step = (n = 1, move = 0) => { for (let i = 0; i < n; i++) h.animate(DT, move * DT, 'ground', 0); h.root.updateMatrixWorld(true); };
  const inner = h as unknown as Inner;
  const hand = (s: 'L' | 'R') => (s === 'L' ? inner.elbowL : inner.elbowR).localToWorld(new THREE.Vector3(0, -0.3, 0));
  step(60);
  return { h, step, hand };
}

describe('주먹 연타 순서', () => {
  it('이어서 치면 잽·잽·훅을 되풀이하고, 쉬면 잽부터 다시', () => {
    const c = new PunchCombo();
    const hit = (wait: number) => { c.start(); const k = c.kind; c.step(wait); return k; };
    expect([hit(0.15), hit(0.15), hit(0.15), hit(0.15), hit(0.15)]).toEqual(['jab', 'jab', 'hook', 'jab', 'jab']);
    c.step(1);
    expect(hit(0.45)).toBe('jab');
    expect(hit(0.45)).toBe('jab');
    expect(hit(0.45)).toBe('hook');
  });
  it('0.15초보다 빨리 눌러도 앞 주먹이 끝까지 나간 뒤 하나만 이어진다 (서버의 가장 빠른 간격과 같게)', () => {
    expect(DATA.items.melee.fists!.tapInterval).toBeGreaterThanOrEqual(0.145);
    const c = new PunchCombo();
    const seen: string[] = [];
    let last = Infinity;
    for (let i = 0; i < 60; i++) {
      if (i < 30 && i % 3 === 0) c.start(); // 0.05초마다 마구 누름
      if (c.t < last) seen.push(c.kind);
      last = c.t;
      c.step(DT);
    }
    expect(seen).toEqual(['jab', 'jab', 'hook', 'jab', 'jab']); // 0 · 0.15 · 0.3 · 0.45 · 기다리던 하나
  });
  it('1인칭: 안 보이는 동안 친 주먹은 시점을 바꿀 때 다시 나가지 않는다', () => {
    const fp = new FirstPersonRig();
    fp.setHeld(false, { kind: 'fists' });
    fp.attack();
    for (let i = 0; i < 60; i++) fp.tick(DT);
    expect((fp as unknown as { combo: PunchCombo }).combo.active).toBe(false);
  });
});

describe('주먹 동작', () => {
  /** 치는 동안 두 손이 가장 멀리 나간 앞쪽 거리·오른손의 가장 바깥 */
  const swing = (f: ReturnType<typeof fighter>, sec: number, move = 0) => {
    const out = { l: 0, r: 0, wide: 0 };
    f.h.attack();
    for (let t = 0; t < sec; t += DT) {
      f.step(1, move);
      const [l, r] = [f.hand('L'), f.hand('R')];
      out.l = Math.max(out.l, l.z);
      out.r = Math.max(out.r, r.z);
      out.wide = Math.min(out.wide, r.x);
    }
    return out;
  };
  for (const move of [0, 4.5])
    it(`${move ? '걸으며' : '서서'}: 잽은 왼손이, 훅은 오른손이 옆으로 돌아 앞으로 나간다`, () => {
      const f = fighter();
      f.step(30, move);
      swing(f, 0.3, move); // 자세를 잡는 첫 잽
      const jab = swing(f, 0.3, move);
      expect(jab.l).toBeGreaterThan(jab.r + 0.2);
      expect(jab.l).toBeGreaterThan(0.5);
      const hook = swing(f, 0.4, move);
      expect(hook.r).toBeGreaterThan(hook.l + 0.1);
      expect(hook.r).toBeGreaterThan(0.45);
      expect(hook.wide).toBeLessThan(-0.35);
    });

  it('훅은 어깨 높이로 돌고 도중에 아래로 꺾이지 않는다', () => {
    const f = fighter();
    swing(f, 0.2);
    swing(f, 0.2);
    f.h.attack();
    for (let t = DT; t < 0.3; t += DT) {
      f.step();
      if (t > 0.1) expect(f.hand('R').y, `${t.toFixed(2)}초`).toBeGreaterThan(1.3);
    }
  });

  it('왼손은 훅을 치는 동안 얼굴 앞에서 막고 있다', () => {
    const f = fighter();
    swing(f, 0.2);
    swing(f, 0.2);
    f.h.attack();
    for (let t = 0; t < PUNCH_SEC.hook; t += DT) {
      f.step();
      const l = f.hand('L');
      expect(l.y).toBeGreaterThan(1.35);
      expect(l.z).toBeGreaterThan(0.08);
    }
  });

  it('연타·쉬기·걷기를 섞어도 팔이 한 프레임에 튀지 않는다', () => {
    const f = fighter();
    let last = [f.hand('L'), f.hand('R')];
    let worst = 0;
    for (let i = 0; i < 600; i++) {
      if (i % 60 < 45 && i % 9 === 0) f.h.attack();
      f.step(1, i > 300 ? 4.5 : 0);
      const now = [f.hand('L'), f.hand('R')];
      now.forEach((p, k) => (worst = Math.max(worst, p.distanceTo(last[k]!))));
      last = now;
    }
    // 가장 빠른 곳: 훅이 0.045초에 약 0.57m — 부드럽게 가속하니 한 프레임 최대 약 0.32m
    expect(worst).toBeLessThan(0.34);
  });

  it('그만두면 팔을 내리고 처음 자세로 돌아온다', () => {
    const f = fighter();
    const before = f.hand('R').y;
    swing(f, 0.3);
    expect(f.hand('R').y).toBeGreaterThan(before + 0.3);
    f.step(240);
    expect(f.hand('R').y).toBeCloseTo(before, 1);
  });
});

describe('새 몸으로 재기 (RC-168 검증에서 찾은 것)', () => {
  const basic = DATA.economy.skins[DATA.economy.defaultSkin]!;
  beforeAll(async () => {
    const fsName = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsName)) as { readFileSync(p: string): BodyInit };
    G.self = globalThis;
    G.ProgressEvent ??= class {};
    G.Request = class { url: string; constructor(u: string) { this.url = u; } };
    G.fetch = async (q: { url: string }) => new Response(fs.readFileSync('public' + q.url.split('?')[0]));
    setNewBody(true);
    await preloadBodies();
    return () => setNewBody(false);
  }, 20000);

  for (const body of ['male', 'female'] as const) for (const stance of [0, 1] as const)
    it(`${body === 'male' ? '남' : '여'} · ${stance ? '앉아' : '서'}서 연타: 발이 땅에 묻히지 않고 주먹이 얼굴을 뚫지 않는다`, () => {
      const h = new Humanoid(0, 1, { ...basic, body });
      h.setLod(1);
      h.floppy = 0;
      h.stance = stance;
      h.setHeld('fists', 'fists', null);
      const step = () => { h.animate(DT, 0, 'ground', 0); h.root.updateMatrixWorld(true); };
      for (let i = 0; i < 60; i++) step();
      const mesh = (h as unknown as { newBody: { body: THREE.SkinnedMesh } }).newBody.body;
      const bone = (n: string) => mesh.skeleton.bones.find((b) => b.name === n)!;
      const low = () => { mesh.skeleton.update(); mesh.computeBoundingBox(); return mesh.boundingBox!.min.y; };
      const rest = low();
      const p = new THREE.Vector3();
      const q = new THREE.Vector3();
      for (let i = 0; i < 90; i++) {
        if (i % 27 === 0 && i < 81) h.attack();
        step();
        if (i % 3 === 0) expect(low(), `발 ${i}`).toBeGreaterThan(rest - (i < 9 ? 0.045 : 0.025)); // 자세를 잡는 첫 순간만 조금 더
        if (i < 12) continue; // 팔을 올리는 중
        // 머리 가운데(반지름 약 9cm × 1.2)에서 주먹(반지름 약 4cm)까지
        bone('Head').localToWorld(p.set(0, 0, 0));
        p.y += 0.09;
        for (const s of ['l', 'r']) for (const f of ['hand', 'middle_01', 'middle_02']) expect(bone(`${f}_${s}`).getWorldPosition(q).distanceTo(p), `${f}_${s} ${i}`).toBeGreaterThan(0.135);
      }
    });
});
