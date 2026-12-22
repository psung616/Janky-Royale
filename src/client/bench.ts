/**
 * 성능 측정 모드 (RC-077, 개선 계획 8단계): 주소에 ?bench (화질 고정은 ?bench=high|medium|low).
 * 서버 없이 브라우저 안에서 100명(나 + 봇 99) 경기를 돌리고(LocalNet — 서버 room.ts 의 틱·스냅숏을 흉내),
 * 고정 장면 4개를 차례로 보며 프레임 시간을 잰다. 화면 그리기 경로는 실제 경기와 같다.
 * 실제 경기와 다른 점: 경기 계산(봇 99명)도 이 브라우저가 한다 → 결과 표에 따로 적는다.
 */
import type * as THREE from 'three';
import { DATA } from '../core/data.ts';
import { isBlocked, buildingAt, terrainAt, type MapData } from '../core/map.ts';
import { createMatch, drainEvents, drainGearReveals, stepMatch, wornHelmets, type Action, type Match, type PlayerInput } from '../core/match.ts';
import { buildSnapshot, PROTOCOL_VERSION, selfState, vehicleList, type ClientMsg, type ServerMsg } from '../core/protocol.ts';

const params = new URLSearchParams(location.search);
export const BENCH = params.has('bench');
const BENCH_SEED = 20261210;
const WARM_SEC = 2;
const MEASURE_SEC = 10;

/** 서버 대신 브라우저 안에서 경기를 돌리는 연결 (Net 과 같은 모양) */
export class LocalNet {
  onMessage: (msg: ServerMsg) => void = () => {};
  onClose: () => void = () => {};
  match: Match | null = null;
  private latest: (PlayerInput & { seq: number }) | null = null;
  private acts: Action[] = [];
  private ack = 0;
  private ticks = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** 경기 계산에 쓴 시간(ms) 누적 — 측정기가 가져가며 0 으로 */
  simMs = 0;
  /** 스냅숏을 화면이 처리한 시간(ms) 누적·최대, 틱 하나의 최대(ms) */
  snapMs = 0;
  snapMax = 0;
  tickMax = 0;
  /** 매 틱 경기 계산 뒤에 부른다 (장면 조작) */
  onTick: (m: Match) => void = () => {};

  async connect(): Promise<void> {
    const n = DATA.match.maxPlayers;
    const roster = [{ name: '측정', bot: false }, ...Array.from({ length: Math.max(1, n - 1) }, (_, i) => ({ name: `[BOT]${i + 1}`, bot: true }))];
    const m = createMatch(BENCH_SEED, roster, DATA);
    this.match = m;
    this.onMessage({ t: 'welcome', v: PROTOCOL_VERSION, id: 1 });
    this.onMessage({
      t: 'start',
      seed: m.seed,
      roster: m.players.map((p) => ({ id: p.id, name: p.name, color: p.color, bot: p.bot, ...(p.fistTrait ? { fist: p.fistTrait } : {}) })),
      items: m.items.map((it) => ({ ...it })),
      you: 1,
      plane: [m.plane.x0, m.plane.z0, m.plane.x1, m.plane.z1],
      ...(m.ufos.length ? { ufos: m.ufos.map((u) => ({ ...u })) } : {}),
      ...(m.vehicles.length ? { vehicles: vehicleList(m) } : {}),
    });
    const dt = 1 / DATA.match.tickRate;
    this.timer = setInterval(() => this.tick(dt), dt * 1000);
  }

  /** 나가기 버튼(RC-102)과 같은 모양 — 측정 모드는 끊을 연결이 없다 */
  close(): void {}

  send(msg: ClientMsg): void {
    if (msg.t === 'input') {
      const { t: _t, act, ...input } = msg;
      if (input.seq <= this.ack) return;
      this.latest = input;
      if (act) this.acts.push(...act);
    }
  }

  /** 시간을 빨리 감는다 (화면에는 사건을 보내지 않음) */
  fastForward(sec: number, stop: (m: Match) => boolean): void {
    const m = this.match;
    if (!m) return;
    const dt = 1 / DATA.match.tickRate;
    for (let i = 0; i < sec / dt && m.phase !== 'ended' && !stop(m); i++) {
      stepMatch(m, dt);
      this.onTick(m);
      drainEvents(m);
      drainGearReveals(m);
    }
    // 빨리 감는 동안 버린 헬멧 사건 대신 지금 상태를 한 번에 (머리 위 헬멧도 그리기 부담에 들어가게 — G2c-2b)
    const worn = new Map(wornHelmets(m));
    for (const p of m.players) {
      const t = worn.get(p.id);
      m.events.push(worn.has(p.id) ? { e: 'helmet', id: p.id, on: true, ...(t ? { t } : {}) } : { e: 'helmet', id: p.id, on: false });
    }
  }

  private tick(dt: number): void {
    const m = this.match;
    if (!m || m.phase === 'ended') return;
    const t0 = performance.now();
    const me = m.players[0]!;
    if (this.latest) {
      me.input = this.latest;
      this.ack = this.latest.seq;
      this.latest = null;
    }
    me.actions.push(...this.acts);
    this.acts = [];
    stepMatch(m, dt);
    this.onTick(m);
    drainGearReveals(m);
    this.ticks++;
    const every = Math.max(1, Math.round(DATA.match.tickRate / DATA.match.snapshotRate));
    if (this.ticks % every === 0) {
      const base = buildSnapshot(m, drainEvents(m));
      this.simMs += performance.now() - t0;
      const t1 = performance.now();
      this.onMessage({ ...base, me: selfState(me, this.ack, m) });
      const sn = performance.now() - t1;
      this.snapMs += sn;
      this.snapMax = Math.max(this.snapMax, sn);
    } else this.simMs += performance.now() - t0;
    this.tickMax = Math.max(this.tickMax, performance.now() - t0);
  }
}

interface Scene {
  id: string;
  name: string;
  /** 장면 시작 때 경기 조작 (나를 옮기기 등) */
  enter: (net: LocalNet, m: Match) => void;
  /** 시점 회전 (초당 라디안, 0 = 그대로) */
  spin: number;
}

interface Sample {
  intervals: number[];
  /** 50ms 넘은 프레임: [간격, JS, 그리기] */
  spikes: [number, number, number][];
  jsMs: number;
  renderMs: number;
  playersMs: number;
  simMs: number;
  calls: number;
  tris: number;
  frames: number;
}

export interface SceneResult {
  id: string;
  name: string;
  fps: number;
  low1: number;
  frameMs: number;
  jsMs: number;
  renderMs: number;
  playersMs: number;
  simMs: number;
  calls: number;
  trisK: number;
  snapMs: number;
  snapMax: number;
  tickMax: number;
  spikes: number;
  /** 멈춘 프레임의 평균 간격·JS·그리기 (ms) */
  spikeAvg: [number, number, number];
}

/** 길·광장처럼 막히지 않은 땅을 중심 근처에서 찾는다 */
function openSpot(map: MapData, cx: number, cz: number, maxR: number): { x: number; z: number } {
  for (let r = 0; r <= maxR; r += 3) {
    for (let a = 0; a < 16; a++) {
      const x = cx + Math.cos((a / 16) * Math.PI * 2) * r;
      const z = cz + Math.sin((a / 16) * Math.PI * 2) * r;
      if (!isBlocked(map, x, z, 1.2) && buildingAt(map, x, z, 2) < 0) return { x, z };
    }
  }
  return { x: cx, z: cz };
}

function placeMe(m: Match, x: number, z: number): void {
  const me = m.players[0]!;
  me.life = 'ground';
  me.x = x;
  me.z = z;
  me.alt = terrainAt(m.map, x, z);
  me.vy = 0;
}

function scenes(map: MapData): Scene[] {
  const town = [...map.towns].sort((a, b) => b.r - a.r)[0];
  // 마을에서 가장 먼 들판 (섬 안쪽 60% 안에서)
  let field = { x: 0, z: 0, d: -1 };
  const lim = map.half * 0.6;
  for (let x = -lim; x <= lim; x += 40) {
    for (let z = -lim; z <= lim; z += 40) {
      const d = Math.min(...map.towns.map((t) => Math.hypot(t.x - x, t.z - z) - t.r));
      if (d > field.d && !isBlocked(map, x, z, 1.5)) field = { x, z, d };
    }
  }
  return [
    { id: 'plane', name: '수송기', spin: 0, enter: () => {} },
    {
      id: 'city',
      name: `도시 한가운데${town ? ` (${town.name})` : ''}`,
      spin: (Math.PI * 2) / MEASURE_SEC,
      enter: (_n, m) => {
        const s = openSpot(map, town?.x ?? 0, town?.z ?? 0, 80);
        placeMe(m, s.x, s.z);
      },
    },
    { id: 'field', name: '숲·들판', spin: (Math.PI * 2) / MEASURE_SEC, enter: (_n, m) => placeMe(m, field.x, field.z) },
    {
      id: 'fight',
      name: '후반 교전 (봇이 모인 곳)',
      spin: (Math.PI * 2) / MEASURE_SEC,
      enter: (net, m) => {
        // 자기장 4단계쯤까지 빨리 감기 → 살아 있는 봇이 가장 많이 모인 곳으로
        net.fastForward(600, (mm) => mm.zone.phase >= 3 || mm.players.filter((p) => p.life !== 'dead').length <= 30);
        const alive = m.players.filter((p) => p.bot && p.life === 'ground');
        let best = { x: m.zone.x, z: m.zone.z, n: -1 };
        for (const a of alive) {
          const n = alive.filter((b) => Math.hypot(a.x - b.x, a.z - b.z) < 60).length;
          if (n > best.n) best = { x: a.x, z: a.z, n };
        }
        const s = openSpot(map, best.x, best.z, 30);
        placeMe(m, s.x, s.z);
      },
    },
  ];
}

/** 측정 진행 + 결과 표 */
export class Bench {
  private readonly net: LocalNet;
  private list: Scene[] = [];
  private idx = -1;
  private sceneT = 0;
  private cur: Sample | null = null;
  readonly results: SceneResult[] = [];
  done = false;
  private baseYaw = 0;
  private gpu = '';
  private snap: [number, number, number] = [0, 0, 0];

  constructor(net: LocalNet) {
    this.net = net;
    net.onTick = (m) => {
      // 나는 죽지 않는다 (측정 중 화면이 관전으로 바뀌지 않게)
      const me = m.players[0]!;
      if (me.life !== 'dead') me.hp = DATA.match.player.maxHp;
    };
  }

  /** 경기 시작 직후 (지도가 생긴 뒤) */
  begin(map: MapData, renderer: THREE.WebGLRenderer): void {
    this.list = scenes(map);
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    this.gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '알 수 없음';
    this.next();
  }

  private next(): void {
    if (this.cur && this.idx >= 0) this.finish();
    this.idx++;
    this.sceneT = 0;
    this.cur = null;
    const s = this.list[this.idx];
    if (!s) {
      this.done = true;
      return;
    }
    const m = this.net.match!;
    s.enter(this.net, m);
    this.resetNet();
  }

  /** 시점 회전값 (null = 손대지 않음) */
  yaw(curYaw: number): number | null {
    const s = this.list[this.idx];
    if (!s || this.done || s.spin === 0) return null;
    if (this.sceneT === 0) this.baseYaw = curYaw;
    return this.baseYaw + s.spin * Math.max(0, this.sceneT - WARM_SEC);
  }

  label(): string {
    const s = this.list[this.idx];
    if (this.done || !s) return '측정 끝';
    const left = Math.max(0, WARM_SEC + MEASURE_SEC - this.sceneT);
    return `성능 측정 ${this.idx + 1}/${this.list.length} · ${s.name} · ${this.sceneT < WARM_SEC ? '준비' : '측정'} ${left.toFixed(0)}초`;
  }

  /** 매 프레임 (dt = 프레임 간격 초, 나머지는 이 프레임에 쓴 ms) */
  frame(dt: number, t: { jsMs: number; renderMs: number; playersMs: number }, info: THREE.WebGLInfo): void {
    if (this.done || this.idx < 0) return;
    this.sceneT += dt;
    if (this.sceneT < WARM_SEC) {
      this.resetNet();
      return;
    }
    const c = (this.cur ??= { intervals: [], spikes: [], jsMs: 0, renderMs: 0, playersMs: 0, simMs: 0, calls: 0, tris: 0, frames: 0 });
    c.intervals.push(dt * 1000);
    if (dt > 0.05) c.spikes.push([dt * 1000, t.jsMs, t.renderMs]);
    c.jsMs += t.jsMs;
    c.renderMs += t.renderMs;
    c.playersMs += t.playersMs;
    c.calls += info.render.calls;
    c.tris += info.render.triangles;
    c.frames++;
    if (this.sceneT >= WARM_SEC + MEASURE_SEC) {
      c.simMs = this.net.simMs;
      this.snap = [this.net.snapMs, this.net.snapMax, this.net.tickMax];
      this.next();
    }
  }

  private resetNet(): void {
    this.net.simMs = 0;
    this.net.snapMs = 0;
    this.net.snapMax = 0;
    this.net.tickMax = 0;
  }

  private finish(): void {
    const c = this.cur!;
    const s = this.list[this.idx]!;
    const total = c.intervals.reduce((a, b) => a + b, 0);
    const sorted = [...c.intervals].sort((a, b) => b - a);
    const worst = sorted.slice(0, Math.max(1, Math.floor(sorted.length / 100)));
    const f = c.frames || 1;
    this.results.push({
      id: s.id,
      name: s.name,
      fps: (c.frames / total) * 1000,
      low1: 1000 / (worst.reduce((a, b) => a + b, 0) / worst.length),
      frameMs: total / f,
      jsMs: c.jsMs / f,
      renderMs: c.renderMs / f,
      playersMs: c.playersMs / f,
      simMs: c.simMs / f,
      calls: Math.round(c.calls / f),
      trisK: Math.round(c.tris / f / 1000),
      snapMs: this.snap[0] / f,
      snapMax: this.snap[1],
      tickMax: this.snap[2],
      spikes: c.spikes.length,
      spikeAvg: c.spikes.length ? ([0, 1, 2].map((k) => +(c.spikes.reduce((a, x) => a + x[k]!, 0) / c.spikes.length).toFixed(1)) as [number, number, number]) : [0, 0, 0],
    });
  }

  /** 결과 표 (HTML) + 콘솔·window.__bench */
  report(preset: string, canvas: HTMLCanvasElement): HTMLElement {
    const env = { preset, gpu: this.gpu, dpr: devicePixelRatio, canvas: `${canvas.width}×${canvas.height}`, ua: navigator.userAgent };
    const out = { env, results: this.results.map((r) => ({ ...r, fps: +r.fps.toFixed(1), low1: +r.low1.toFixed(1), frameMs: +r.frameMs.toFixed(2), jsMs: +r.jsMs.toFixed(2), renderMs: +r.renderMs.toFixed(2), playersMs: +r.playersMs.toFixed(2), simMs: +r.simMs.toFixed(2), snapMs: +r.snapMs.toFixed(2), snapMax: +r.snapMax.toFixed(1), tickMax: +r.tickMax.toFixed(1) })) };
    (window as unknown as { __bench: unknown }).__bench = out;
    console.log('[bench]', JSON.stringify(out));
    const el = document.createElement('div');
    el.className = 'panel bench-report';
    const rows = out.results
      .map((r) => `<tr><td>${r.name}</td><td><b>${r.fps}</b></td><td>${r.low1}</td><td>${r.frameMs}</td><td>${r.jsMs}</td><td>${r.playersMs}</td><td>${r.renderMs}</td><td>${r.simMs}</td><td>${r.calls}</td><td>${r.trisK}k</td><td>${r.spikes}</td></tr>`)
      .join('');
    el.innerHTML = `<h2>성능 측정 결과 · 화질 ${preset}</h2>
      <p class="note">${env.gpu} · 화면 ${env.canvas} (배율 ${env.dpr})</p>
      <table><tr><th>장면</th><th>FPS</th><th>하위1%</th><th>프레임ms</th><th>JS ms</th><th>캐릭터</th><th>그리기</th><th>경기계산*</th><th>드로우</th><th>삼각형</th><th>멈춤</th></tr>${rows}</table>
      <p class="note">JS ms = 한 프레임의 자바스크립트 시간(캐릭터·그리기 포함). 프레임ms 가 JS ms 보다 훨씬 크면 그래픽 카드가 병목. 멈춤 = 50ms 넘은 프레임 수(10초 동안). *경기계산은 측정 모드에서만 이 기기가 하는 일(실제 경기는 서버).</p>
      <p><button class="btn" id="bench-copy">결과 복사</button> <a class="btn" href="?bench=low&mute">낮음</a> <a class="btn" href="?bench=medium&mute">중간</a> <a class="btn" href="?bench=high&mute">높음</a></p>`;
    el.querySelector('#bench-copy')?.addEventListener('click', () => void navigator.clipboard?.writeText(JSON.stringify(out)));
    return el;
  }
}
