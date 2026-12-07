/**
 * 첫 화면 배경: 밝은 낮의 전장을 코드로 그린다 (외부 그림 없음 — D-005).
 * 하늘엔 양 진영 전투기, 뒤쪽엔 포를 쏘는 탱크, 앞쪽엔 양쪽 참호에서 군인들이 "으아아아!" 하며
 * 총검 단 소총과 군도를 들고 뛰쳐나와 가운데로 돌격한다. 진영은 색으로만 구분(실제 군대 표식 없음).
 * 움직이지 않는 땅·하늘은 화면 크기가 바뀔 때만 미리 그리고, 매 프레임엔 움직이는 것만 그린다.
 */

/** 그림 배치용 시드 난수 (매번 같은 풍경) */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Side {
  dir: 1 | -1;
  uniform: string;
  shade: string;
  pants: string;
  helmet: string;
  tank: string;
  tankShade: string;
  plane: string;
}
/** 왼쪽 진영(녹색)과 오른쪽 진영(청회색) */
const GREEN: Side = { dir: 1, uniform: '#6b8a3e', shade: '#55702f', pants: '#5a7234', helmet: '#4c6129', tank: '#6f8442', tankShade: '#556632', plane: '#6f8f45' };
const BLUE: Side = { dir: -1, uniform: '#5f7aa3', shade: '#4b6386', pants: '#4f6385', helmet: '#3f5274', tank: '#7d8ba0', tankShade: '#5f6c80', plane: '#6d86ad' };
const SKINS = ['#f1c9a5', '#e0ac85', '#c68c63', '#9c6a48'];

interface Soldier {
  side: Side;
  /** 0(먼 곳)~1(앞) 깊이 */
  k: number;
  speed: number;
  offset: number;
  skin: string;
  kind: 'rifle' | 'saber';
  /** 맨 앞줄: 머리 위에 "으아아아!" */
  shout: boolean;
}
interface Puff {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  kind: 'dirt' | 'smoke';
}
interface Blast {
  x: number;
  y: number;
  s: number;
  t: number;
}
interface Plane {
  side: Side;
  y: number;
  s: number;
  speed: number;
  offset: number;
}
interface Tracer {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

export class Splash {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private back: HTMLCanvasElement | null = null;
  private w = 0;
  private h = 0;
  private horizon = 0;
  private t = 0;
  private raf = 0;
  private last = 0;
  private readonly rand = rng(20261207);
  private readonly soldiers: Soldier[] = [];
  private readonly planes: Plane[] = [];
  private clouds: { x: number; y: number; s: number; speed: number }[] = [];
  private puffs: Puff[] = [];
  private blasts: Blast[] = [];
  private tracers: Tracer[] = [];
  private readonly tankFire = [0, 0, 0, 0];
  private readonly sprites = {
    white: Splash.makePuff('255,255,255', '245,248,252'),
    smoke: Splash.makePuff('150,150,150', '120,120,124'),
    dirt: Splash.makePuff('120,86,52', '96,68,40'),
  };

  /** 가장자리가 흐린 원 한 덩이 (구름·연기·흙) — 매번 그라디언트를 만들지 않으려고 한 번 그려 둔다 */
  private static makePuff(inner: string, outer: string): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, `rgba(${inner},1)`);
    grad.addColorStop(0.5, `rgba(${outer},.75)`);
    grad.addColorStop(1, `rgba(${outer},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    return c;
  }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    const r = rng(42);
    // 군인: 양쪽 각 13명 + 맨 앞에서 함성 지르는 2명
    for (const side of [GREEN, BLUE]) {
      for (let i = 0; i < 13; i++) {
        this.soldiers.push({ side, k: 0.12 + r() * 0.72, speed: 0.05 + r() * 0.03, offset: r(), skin: SKINS[Math.floor(r() * SKINS.length)]!, kind: r() < 0.12 ? 'saber' : 'rifle', shout: false });
      }
      for (let i = 0; i < 2; i++) {
        this.soldiers.push({ side, k: 0.9 + i * 0.07, speed: 0.045 + r() * 0.01, offset: i * 0.45 + r() * 0.1, skin: SKINS[Math.floor(r() * SKINS.length)]!, kind: i === 0 ? 'saber' : 'rifle', shout: true });
      }
    }
    this.soldiers.sort((a, b) => a.k - b.k);
    this.planes.push(
      { side: GREEN, y: 0.1, s: 1, speed: 0.045, offset: 0.1 },
      { side: GREEN, y: 0.2, s: 0.75, speed: 0.04, offset: 0.55 },
      { side: BLUE, y: 0.14, s: 0.9, speed: 0.05, offset: 0.3 },
      { side: BLUE, y: 0.26, s: 0.65, speed: 0.038, offset: 0.8 },
    );
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  start(): void {
    if (this.raf) return;
    this.canvas.hidden = false;
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.step(dt);
      this.draw();
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.canvas.hidden = true;
  }

  private resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.w = Math.max(1, window.innerWidth);
    this.h = Math.max(1, window.innerHeight);
    this.horizon = this.h * 0.5;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = rng(9);
    this.clouds = Array.from({ length: 7 }, () => ({ x: r() * this.w, y: this.h * (0.05 + r() * 0.28), s: 0.6 + r() * 0.9, speed: 4 + r() * 8 }));
    this.buildBack(dpr);
    if (!this.raf) this.draw();
  }

  // ---------- 원근 ----------
  /** 깊이 k(0 먼 곳 ~ 1 앞) → 화면 y */
  private yAt(k: number): number {
    const top = this.horizon + this.h * 0.06;
    return top + k * (this.h * 0.97 - top);
  }
  /** 깊이 k 에서 사람 키(px) */
  private sizeAt(k: number): number {
    return this.h * (0.045 + 0.2 * k * k);
  }
  /** 참호 위치 (먼 곳일수록 가운데로 모인다) */
  private trenchX(side: Side, k: number): number {
    const x = this.w * (0.36 - 0.27 * k);
    return side.dir === 1 ? x : this.w - x;
  }

  // ---------- 움직이지 않는 층 ----------
  private buildBack(dpr: number): void {
    const { w, h, horizon } = this;
    const r = rng(7);
    const c = document.createElement('canvas');
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 하늘
    const sky = g.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, '#4f9ee8');
    sky.addColorStop(0.6, '#8cc6f5');
    sky.addColorStop(1, '#d9eefc');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, horizon + 2);
    // 해
    const sx = w * 0.84;
    const sy = h * 0.12;
    const sun = g.createRadialGradient(sx, sy, 0, sx, sy, h * 0.3);
    sun.addColorStop(0, 'rgba(255,253,230,1)');
    sun.addColorStop(0.12, 'rgba(255,246,200,.95)');
    sun.addColorStop(0.4, 'rgba(255,240,190,.25)');
    sun.addColorStop(1, 'rgba(255,240,190,0)');
    g.fillStyle = sun;
    g.fillRect(0, 0, w, horizon);
    // 먼 산 (두 겹, 흐릿하게)
    for (const [col, amp, base] of [
      ['#a9c7d8', 0.07, horizon - h * 0.005],
      ['#8fb59a', 0.045, horizon + h * 0.01],
    ] as const) {
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(0, horizon + h * 0.05);
      for (let i = 0; i <= 30; i++) {
        const x = (w * i) / 30;
        g.lineTo(x, base - (Math.sin(i * 0.7 + amp * 40) * 0.5 + 0.5 + r() * 0.3) * h * amp);
      }
      g.lineTo(w, horizon + h * 0.05);
      g.closePath();
      g.fill();
    }
    // 들판: 양쪽은 풀밭, 가운데 무인지대는 흙
    const field = g.createLinearGradient(0, horizon, 0, h);
    field.addColorStop(0, '#9cc767');
    field.addColorStop(1, '#5f9a3a');
    g.fillStyle = field;
    g.fillRect(0, horizon + h * 0.01, w, h);
    g.fillStyle = 'rgba(150,110,62,.55)';
    g.beginPath();
    g.moveTo(w * 0.46, horizon + h * 0.02);
    g.lineTo(w * 0.54, horizon + h * 0.02);
    g.lineTo(w * 0.8, h);
    g.lineTo(w * 0.2, h);
    g.closePath();
    g.fill();
    // 포탄 구덩이
    for (let i = 0; i < 16; i++) {
      const k = r() * 0.85;
      const y = this.yAt(k);
      const x = w * (0.5 + (r() - 0.5) * (0.12 + 0.5 * k));
      const s = this.sizeAt(k) * (0.2 + r() * 0.22);
      g.fillStyle = 'rgba(92,64,38,.85)';
      g.beginPath();
      g.ellipse(x, y, s, s * 0.28, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(176,140,92,.7)';
      g.beginPath();
      g.ellipse(x, y - s * 0.08, s * 0.8, s * 0.12, 0, Math.PI, Math.PI * 2);
      g.fill();
    }
    // 무인지대 철조망
    g.strokeStyle = 'rgba(70,58,48,.8)';
    for (let i = 0; i < 9; i++) {
      const k = 0.1 + (i / 9) * 0.8;
      const y = this.yAt(k);
      const s = this.sizeAt(k);
      for (const dx of [-0.07, 0.07]) {
        const x = w * (0.5 + dx * (0.4 + k));
        g.lineWidth = Math.max(1, s * 0.03);
        g.beginPath();
        g.moveTo(x - s * 0.25, y);
        g.lineTo(x + s * 0.25, y - s * 0.35);
        g.moveTo(x + s * 0.25, y);
        g.lineTo(x - s * 0.25, y - s * 0.35);
        g.stroke();
      }
    }
    // 참호: 깊이 따라 이어진 흙 도랑 + 가운데 쪽 둑의 모래주머니
    for (const side of [GREEN, BLUE]) {
      const steps = 24;
      g.fillStyle = '#5b4126';
      g.beginPath();
      for (let i = 0; i <= steps; i++) {
        const k = i / steps;
        const x = this.trenchX(side, k) - side.dir * this.sizeAt(k) * 0.32;
        if (i === 0) g.moveTo(x, this.yAt(k));
        else g.lineTo(x, this.yAt(k));
      }
      for (let i = steps; i >= 0; i--) {
        const k = i / steps;
        g.lineTo(this.trenchX(side, k) + side.dir * this.sizeAt(k) * 0.32, this.yAt(k));
      }
      g.closePath();
      g.fill();
      // 안쪽 깊은 그늘 (도랑 바닥)
      g.fillStyle = '#3a2814';
      g.beginPath();
      for (let i = 0; i <= steps; i++) {
        const k = i / steps;
        const x = this.trenchX(side, k) - side.dir * this.sizeAt(k) * 0.12;
        if (i === 0) g.moveTo(x, this.yAt(k));
        else g.lineTo(x, this.yAt(k));
      }
      for (let i = steps; i >= 0; i--) {
        const k = i / steps;
        g.lineTo(this.trenchX(side, k) + side.dir * this.sizeAt(k) * 0.22, this.yAt(k));
      }
      g.closePath();
      g.fill();
      // 바깥쪽 흙 둑
      g.strokeStyle = '#8a6a42';
      g.lineWidth = 3;
      g.beginPath();
      for (let i = 0; i <= steps; i++) {
        const k = i / steps;
        const x = this.trenchX(side, k) - side.dir * this.sizeAt(k) * 0.34;
        if (i === 0) g.moveTo(x, this.yAt(k));
        else g.lineTo(x, this.yAt(k));
      }
      g.stroke();
      // 가운데 쪽 둑: 촘촘히 쌓은 모래주머니 (뒤에서 앞 순서로 겹쳐 그림)
      for (let k = 0; k <= 1; k += 0.012) {
        const s = this.sizeAt(k);
        g.fillStyle = Math.round(k * 160) % 3 === 0 ? '#c9b27e' : Math.round(k * 160) % 3 === 1 ? '#bba26c' : '#d4bf8c';
        g.beginPath();
        g.ellipse(this.trenchX(side, k) + side.dir * s * 0.36, this.yAt(k) - s * 0.05, s * 0.1, s * 0.055, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
    this.back = c;
  }

  // ---------- 움직임 ----------
  private step(dt: number): void {
    const { w } = this;
    const R = this.rand;
    this.t += dt;
    // 무인지대 포탄 폭발
    if (R() < dt * 1.1) {
      const k = 0.05 + R() * 0.75;
      this.blast(w * (0.5 + (R() - 0.5) * (0.1 + 0.35 * k)), this.yAt(k), this.sizeAt(k));
    }
    // 탱크 포격 (4대가 번갈아)
    for (let i = 0; i < 4; i++) {
      this.tankFire[i] = Math.max(0, this.tankFire[i]! - dt * 2.5);
      if (R() < dt * 0.25) this.tankFire[i] = 1;
    }
    // 두 진영이 맞부딪히는 가운데의 흙먼지
    if (R() < dt * 8) {
      const k = R() * 0.9;
      const s = this.sizeAt(k);
      this.puffs.push({ x: w * 0.5 + (R() - 0.5) * s * 3, y: this.yAt(k), r: s * 0.3, vx: (R() - 0.5) * 10, vy: -8 - R() * 10, life: 0, max: 3 + R() * 2, kind: 'smoke' });
    }
    for (const p of this.puffs) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'dirt') p.vy += 60 * dt;
      p.r += (p.kind === 'smoke' ? 10 : 4) * dt;
    }
    this.puffs = this.puffs.filter((p) => p.life < p.max);
    for (const b of this.blasts) b.t += dt;
    this.blasts = this.blasts.filter((b) => b.t < 0.35);
    // 전투기 기관총 예광탄
    if (R() < dt * 1.2) {
      const p = this.planes[Math.floor(R() * this.planes.length)]!;
      const pos = this.planePos(p);
      this.tracers.push({ x: pos.x + p.side.dir * 40 * p.s, y: pos.y, vx: p.side.dir * 700, vy: 30 + R() * 40, life: 0 });
    }
    for (const t of this.tracers) {
      t.life += dt;
      t.x += t.vx * dt;
      t.y += t.vy * dt;
    }
    this.tracers = this.tracers.filter((t) => t.life < 1.2);
    for (const c of this.clouds) {
      c.x += c.speed * dt;
      if (c.x > w + 200) c.x = -200;
    }
  }

  private blast(x: number, y: number, s: number): void {
    const R = this.rand;
    this.blasts.push({ x, y, s, t: 0 });
    for (let i = 0; i < 9; i++) this.puffs.push({ x: x + (R() - 0.5) * s * 0.3, y: y - s * 0.1, r: s * (0.12 + R() * 0.12), vx: (R() - 0.5) * s * 1.6, vy: -s * (1.2 + R() * 1.6), life: 0, max: 1.2 + R() * 0.6, kind: 'dirt' });
    for (let i = 0; i < 5; i++) this.puffs.push({ x: x + (R() - 0.5) * s * 0.4, y: y - s * 0.2, r: s * 0.25, vx: (R() - 0.5) * 12, vy: -12 - R() * 14, life: 0, max: 3 + R() * 2, kind: 'smoke' });
  }

  private planePos(p: Plane): { x: number; y: number } {
    const span = this.w + 400;
    const prog = (this.t * p.speed + p.offset) % 1;
    const x = p.side.dir === 1 ? -200 + prog * span : this.w + 200 - prog * span;
    return { x, y: this.h * p.y + Math.sin(this.t * 0.8 + p.offset * 9) * this.h * 0.015 };
  }

  // ---------- 그리기 ----------
  private draw(): void {
    const { ctx: c, w, h } = this;
    if (!this.back) return;
    c.drawImage(this.back, 0, 0, w, h);
    // 구름
    c.globalAlpha = 0.9;
    for (const cl of this.clouds) {
      const s = h * 0.09 * cl.s;
      for (const [dx, dy, rr] of [
        [0, 0, 1],
        [0.9, 0.15, 0.8],
        [-0.9, 0.18, 0.75],
        [0.4, -0.35, 0.8],
        [-0.4, -0.25, 0.7],
      ] as const) {
        const d = s * rr * 2.2;
        c.drawImage(this.sprites.white, cl.x + dx * s - d / 2, cl.y + dy * s - d / 2, d, d);
      }
    }
    c.globalAlpha = 1;
    // 전투기·예광탄
    for (const p of this.planes) {
      const pos = this.planePos(p);
      this.drawPlane(pos.x, pos.y, h * 0.035 * p.s, p.side);
    }
    c.lineCap = 'round';
    for (const t of this.tracers) {
      c.strokeStyle = 'rgba(255,214,90,.95)';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(t.x, t.y);
      c.lineTo(t.x - t.vx * 0.03, t.y - t.vy * 0.03);
      c.stroke();
    }
    // 탱크 (뒤쪽, 양 진영 2대씩)
    const tanks = [
      [GREEN, 0.1, 0.03],
      [GREEN, 0.24, 0.0],
      [BLUE, 0.9, 0.03],
      [BLUE, 0.76, 0.0],
    ] as const;
    tanks.forEach(([side, fx, k], i) => {
      const roll = Math.sin(this.t * 0.4 + i) * w * 0.006;
      this.drawTank(w * fx + roll * side.dir, this.yAt(k) - h * 0.01, this.sizeAt(k) * 1.4, side, this.tankFire[i]!);
    });
    // 폭발 섬광
    for (const b of this.blasts) {
      const a = 1 - b.t / 0.35;
      const g = c.createRadialGradient(b.x, b.y - b.s * 0.2, 0, b.x, b.y - b.s * 0.2, b.s * 1.2);
      g.addColorStop(0, `rgba(255,250,210,${a})`);
      g.addColorStop(0.35, `rgba(255,170,60,${a * 0.8})`);
      g.addColorStop(1, 'rgba(255,120,30,0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(b.x, b.y - b.s * 0.2, b.s * 1.2, 0, Math.PI * 2);
      c.fill();
    }
    // 흙·연기
    for (const p of this.puffs) {
      c.globalAlpha = p.kind === 'dirt' ? Math.max(0, 1 - p.life / p.max) : Math.min(1, p.life * 2) * Math.max(0, 1 - p.life / p.max) * 0.55;
      const d = p.r * 2.4;
      c.drawImage(p.kind === 'dirt' ? this.sprites.dirt : this.sprites.smoke, p.x - d / 2, p.y - d / 2, d, d);
    }
    c.globalAlpha = 1;
    // 군인 (먼 곳부터): 참호에서 기어올라 가운데로 돌격 → 흙먼지 속으로 사라지고 다음 물결이 나온다
    const shouts: { x: number; y: number; s: number; side: Side; text: string }[] = [];
    for (const s of this.soldiers) {
      const prog = (this.t * s.speed + s.offset) % 1;
      const y = this.yAt(s.k);
      const H = this.sizeAt(s.k);
      const x0 = this.trenchX(s.side, s.k);
      const x1 = w * 0.5 - s.side.dir * H * 0.35;
      const x = x0 + (x1 - x0) * prog;
      const climb = Math.max(0, 1 - prog / 0.1);
      const alpha = Math.min(1, prog / 0.04) * Math.min(1, (1 - prog) / 0.15);
      const phase = this.t * (9 + s.speed * 40) + s.offset * 20;
      c.save();
      if (climb > 0) {
        // 참호 속에 있는 아랫부분은 가린다
        c.beginPath();
        c.rect(x - H * 2, y - H * 2, H * 4, H * 2);
        c.clip();
      }
      this.drawSoldier(x, y + climb * H * 0.55, H, s, climb > 0 ? 0 : phase, alpha);
      c.restore();
      // 앞줄 두 명은 출발 시각이 반 바퀴 어긋나 있어 함성 글자가 겹치지 않는다
      if (s.shout && prog > 0.04 && prog < 0.4) shouts.push({ x, y: y - H * 1.15, s: H, side: s.side, text: s.kind === 'saber' ? '돌격!!' : '으아아아!' });
    }
    // 함성 "으아아아!"
    for (const sh of shouts) {
      const fs = Math.max(14, sh.s * 0.3) * (1 + Math.sin(this.t * 14) * 0.06);
      c.font = `900 ${fs}px 'Pretendard','Malgun Gothic',system-ui,sans-serif`;
      c.textAlign = 'center';
      c.lineJoin = 'round';
      c.lineWidth = fs * 0.18;
      c.strokeStyle = '#2b1d10';
      const tx = sh.x + sh.side.dir * sh.s * 0.15;
      c.strokeText(sh.text, tx, sh.y);
      c.fillStyle = '#fff6d8';
      c.fillText(sh.text, tx, sh.y);
    }
    // 가장자리를 살짝 어둡게 (글자가 잘 보이게)
    const vig = c.createRadialGradient(w / 2, h * 0.45, Math.min(w, h) * 0.35, w / 2, h * 0.45, Math.max(w, h) * 0.8);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,.28)');
    c.fillStyle = vig;
    c.fillRect(0, 0, w, h);
  }

  /** 군인 한 명: 발이 (x, y), 키 H. 자기 진영 방향으로 달린다 */
  private drawSoldier(x: number, y: number, H: number, s: Soldier, phase: number, alpha: number): void {
    const c = this.ctx;
    const side = s.side;
    c.save();
    c.globalAlpha = alpha;
    c.translate(x, y - Math.abs(Math.sin(phase)) * H * 0.04);
    c.scale(side.dir, 1);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    const sw = Math.sin(phase);
    const cw = Math.cos(phase);
    const hipY = -H * 0.47;
    const leg = (a: number, bend: number, color: string) => {
      const kx = Math.sin(a) * H * 0.25;
      const ky = hipY + Math.cos(a) * H * 0.25;
      const a2 = a - bend;
      const fx = kx + Math.sin(a2) * H * 0.24;
      const fy = ky + Math.cos(a2) * H * 0.24;
      c.strokeStyle = color;
      c.lineWidth = H * 0.085;
      c.beginPath();
      c.moveTo(0, hipY);
      c.lineTo(kx, ky);
      c.lineTo(fx, fy);
      c.stroke();
      c.fillStyle = '#3a2a1c';
      c.beginPath();
      c.ellipse(fx + H * 0.03, fy - H * 0.01, H * 0.06, H * 0.035, 0, 0, Math.PI * 2);
      c.fill();
    };
    leg(-0.8 * sw, 0.15 + Math.max(0, cw) * 1.1, side.shade);
    leg(0.8 * sw, 0.15 + Math.max(0, -cw) * 1.1, side.pants);
    // 몸통 (앞으로 숙이고 돌격)
    c.save();
    c.translate(0, hipY);
    c.rotate(0.32);
    c.fillStyle = side.shade; // 배낭
    c.beginPath();
    c.roundRect(-H * 0.19, -H * 0.36, H * 0.1, H * 0.24, H * 0.03);
    c.fill();
    c.fillStyle = side.uniform;
    c.beginPath();
    c.roundRect(-H * 0.1, -H * 0.38, H * 0.2, H * 0.4, H * 0.06);
    c.fill();
    c.fillStyle = '#4a3622'; // 허리띠
    c.fillRect(-H * 0.1, -H * 0.06, H * 0.2, H * 0.04);
    // 머리: 얼굴·크게 벌린 입(함성)·눈·헬멧
    c.fillStyle = s.skin;
    c.beginPath();
    c.arc(H * 0.03, -H * 0.47, H * 0.075, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#5a1a14';
    c.beginPath();
    c.ellipse(H * 0.085, -H * 0.435, H * 0.022, H * 0.03, 0, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#1e1a16';
    c.fillRect(H * 0.065, -H * 0.49, H * 0.015, H * 0.015);
    c.fillStyle = side.helmet;
    c.beginPath();
    c.ellipse(H * 0.02, -H * 0.505, H * 0.105, H * 0.07, 0, Math.PI, Math.PI * 2);
    c.fill();
    c.fillRect(-H * 0.1, -H * 0.51, H * 0.23, H * 0.022);
    // 팔과 무기
    const bob = sw * H * 0.015;
    const arm = (x2: number, y2: number) => {
      c.strokeStyle = side.uniform;
      c.lineWidth = H * 0.065;
      c.beginPath();
      c.moveTo(H * 0.02, -H * 0.32);
      c.lineTo(x2, y2);
      c.stroke();
      c.fillStyle = s.skin;
      c.beginPath();
      c.arc(x2, y2, H * 0.03, 0, Math.PI * 2);
      c.fill();
    };
    if (s.kind === 'rifle') {
      // 총검 단 소총을 앞으로 겨누고
      const bx = -H * 0.12;
      const by = -H * 0.14 + bob;
      const tx = H * 0.5;
      const ty = -H * 0.3 + bob;
      c.strokeStyle = '#7a4f2a';
      c.lineWidth = H * 0.045;
      c.beginPath();
      c.moveTo(bx, by);
      c.lineTo(tx, ty);
      c.stroke();
      c.strokeStyle = '#3d3d3d';
      c.lineWidth = H * 0.02;
      c.beginPath();
      c.moveTo(tx - H * 0.12, ty + H * 0.03);
      c.lineTo(tx + H * 0.06, ty - H * 0.015);
      c.stroke();
      c.strokeStyle = '#e6eaee'; // 총검
      c.lineWidth = H * 0.016;
      c.beginPath();
      c.moveTo(tx + H * 0.04, ty - H * 0.01);
      c.lineTo(tx + H * 0.2, ty - H * 0.05);
      c.stroke();
      arm(H * 0.05, -H * 0.18 + bob);
      arm(H * 0.28, -H * 0.25 + bob);
    } else {
      // 군도를 높이 치켜들고
      const hx = H * 0.16;
      const hy = -H * 0.66 + bob;
      arm(hx, hy);
      c.strokeStyle = '#e6eaee';
      c.lineWidth = H * 0.02;
      c.beginPath();
      c.moveTo(hx, hy);
      c.quadraticCurveTo(hx + H * 0.18, hy - H * 0.22, hx + H * 0.34, hy - H * 0.3);
      c.stroke();
      c.strokeStyle = '#b8922e'; // 손잡이
      c.lineWidth = H * 0.03;
      c.beginPath();
      c.moveTo(hx - H * 0.04, hy + H * 0.03);
      c.lineTo(hx + H * 0.04, hy - H * 0.03);
      c.stroke();
      arm(H * 0.2 - sw * H * 0.08, -H * 0.12);
    }
    c.restore();
    c.restore();
  }

  /** 탱크: 바닥 가운데가 (x, y), 길이 s. 자기 진영 방향으로 포신, 쏘면 반동·포구 섬광 */
  private drawTank(x: number, y: number, s: number, side: Side, fire: number): void {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.scale(side.dir, 1);
    c.fillStyle = '#3b3b38'; // 궤도
    c.beginPath();
    c.roundRect(-s * 0.55, -s * 0.18, s * 1.1, s * 0.18, s * 0.09);
    c.fill();
    c.fillStyle = '#6a6a64';
    for (let i = 0; i < 6; i++) {
      c.beginPath();
      c.arc(-s * 0.44 + i * s * 0.176, -s * 0.09, s * 0.055, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = side.tank; // 차체
    c.beginPath();
    c.moveTo(-s * 0.58, -s * 0.18);
    c.lineTo(-s * 0.5, -s * 0.32);
    c.lineTo(s * 0.45, -s * 0.32);
    c.lineTo(s * 0.62, -s * 0.18);
    c.closePath();
    c.fill();
    const recoil = fire * s * 0.08;
    c.fillStyle = side.tankShade; // 포신
    c.fillRect(s * 0.05 - recoil, -s * 0.46, s * 0.62, s * 0.05);
    c.fillStyle = side.tank; // 포탑
    c.beginPath();
    c.roundRect(-s * 0.25, -s * 0.5, s * 0.38, s * 0.19, s * 0.06);
    c.fill();
    if (fire > 0.6) {
      const mx = s * 0.7 - recoil;
      const g = c.createRadialGradient(mx, -s * 0.435, 0, mx, -s * 0.435, s * 0.25);
      g.addColorStop(0, 'rgba(255,250,200,1)');
      g.addColorStop(0.4, 'rgba(255,170,50,.8)');
      g.addColorStop(1, 'rgba(255,120,30,0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(mx, -s * 0.435, s * 0.25, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }

  /** 프로펠러 전투기: 가운데 (x, y), 크기 s. 자기 진영 방향으로 난다 */
  private drawPlane(x: number, y: number, s: number, side: Side): void {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.scale(side.dir, 1);
    c.fillStyle = side.plane;
    c.beginPath(); // 주날개 (위에서 비스듬히 본 모습)
    c.ellipse(-s * 0.15, s * 0.05, s * 0.32, s * 1.3, 0, 0, Math.PI * 2);
    c.fill();
    c.beginPath(); // 동체
    c.ellipse(0, 0, s * 1.4, s * 0.26, 0, 0, Math.PI * 2);
    c.fill();
    c.beginPath(); // 꼬리
    c.moveTo(-s * 1.1, 0);
    c.lineTo(-s * 1.45, -s * 0.55);
    c.lineTo(-s * 1.25, 0);
    c.fill();
    c.fillStyle = '#cfe9ff'; // 조종석
    c.beginPath();
    c.ellipse(s * 0.2, -s * 0.2, s * 0.28, s * 0.13, 0, Math.PI, Math.PI * 2);
    c.fill();
    c.fillStyle = 'rgba(255,255,255,.85)'; // 흰 띠 (실제 표식 대신)
    c.fillRect(-s * 0.7, -s * 0.24, s * 0.12, s * 0.48);
    c.fillStyle = 'rgba(60,60,60,.35)'; // 돌아가는 프로펠러
    c.beginPath();
    c.ellipse(s * 1.42, 0, s * 0.06, s * 0.5, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }
}
