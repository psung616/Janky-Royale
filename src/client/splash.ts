/**
 * 첫 화면 배경: 전장 풍경을 코드로 그린다 (외부 그림 없음 — D-005).
 * 노을빛 하늘 · 불타는 폐허 도시 · 연기 기둥 · 수송기와 낙하산 · 예광탄 · 폭발 섬광 · 불씨 · 언덕 위 병사 실루엣.
 * 움직이지 않는 층은 화면 크기가 바뀔 때만 미리 그려 두고, 매 프레임엔 연기·불·불씨·비행기만 그린다.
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

interface Fire {
  x: number;
  y: number;
  r: number;
  phase: number;
  /** 가까운 폐허의 불: 앞층 위에 그린다 */
  near: boolean;
}
interface Smoke {
  x: number;
  y: number;
  r: number;
  life: number;
  speed: number;
  col: number;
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
  private front: HTMLCanvasElement | null = null;
  private w = 0;
  private h = 0;
  private fires: Fire[] = [];
  private smokeSources: { x: number; y: number; size: number }[] = [];
  private smoke: Smoke[] = [];
  private embers: { x: number; y: number; vx: number; vy: number; life: number }[] = [];
  private tracers: Tracer[] = [];
  private flash = 0;
  private flashX = 0;
  private flashY = 0;
  private t = 0;
  private raf = 0;
  private last = 0;
  private readonly rand = rng(20261207);
  /** 부드러운 연기 한 덩이 (가장자리가 흐린 원) — 매번 그라디언트를 만들지 않으려고 한 번 그려 둔다 */
  private readonly puff = Splash.makePuff();

  private static makePuff(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(38,30,30,1)');
    grad.addColorStop(0.45, 'rgba(34,26,27,.7)');
    grad.addColorStop(1, 'rgba(30,22,24,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    return c;
  }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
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
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.buildLayers(dpr);
    if (!this.raf) this.draw();
  }

  /** 움직이지 않는 층: 하늘·먼 폐허(back), 가까운 폐허·언덕·병사(front) */
  private buildLayers(dpr: number): void {
    const { w, h } = this;
    const r = rng(7);
    const mk = () => {
      const c = document.createElement('canvas');
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { c, g };
    };
    const horizon = h * 0.66;

    // ---- 뒤층 ----
    const B = mk();
    const g = B.g;
    const sky = g.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, '#120a10');
    sky.addColorStop(0.45, '#3d1414');
    sky.addColorStop(0.8, '#9a3a14');
    sky.addColorStop(1, '#e0702a');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    // 지평선 너머 큰 불빛
    const glow = g.createRadialGradient(w * 0.62, horizon, 0, w * 0.62, horizon, w * 0.55);
    glow.addColorStop(0, 'rgba(255,170,70,.75)');
    glow.addColorStop(0.35, 'rgba(230,90,30,.35)');
    glow.addColorStop(1, 'rgba(120,20,10,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
    // 지평선 아래 땅: 불빛을 받아 붉게, 앞으로 올수록 어둡게
    const ground = g.createLinearGradient(0, horizon, 0, h);
    ground.addColorStop(0, '#6a2a14');
    ground.addColorStop(0.25, '#3a170e');
    ground.addColorStop(1, '#120807');
    g.fillStyle = ground;
    g.fillRect(0, horizon, w, h - horizon);
    // 연기에 가려진 흐린 해
    g.fillStyle = 'rgba(255,214,150,.55)';
    g.beginPath();
    g.arc(w * 0.3, h * 0.3, Math.min(w, h) * 0.05, 0, Math.PI * 2);
    g.fill();
    // 높은 하늘의 연기 띠
    for (let i = 0; i < 14; i++) {
      g.fillStyle = `rgba(20,10,12,${0.12 + r() * 0.15})`;
      g.beginPath();
      g.ellipse(r() * w, h * (0.08 + r() * 0.3), w * (0.15 + r() * 0.25), h * (0.03 + r() * 0.04), 0, 0, Math.PI * 2);
      g.fill();
    }
    // 먼 폐허 도시 (두 겹)
    this.fires = [];
    this.smokeSources = [];
    for (const [layer, color, base, hMin, hMax] of [
      [0, '#3a1a1c', horizon + 4, 0.06, 0.2],
      [1, '#24100f', horizon + 14, 0.08, 0.26],
    ] as const) {
      let x = -20;
      while (x < w + 20) {
        const bw = w * (0.025 + r() * 0.05);
        const bh = h * (hMin + r() * (hMax - hMin));
        const top = base - bh;
        g.fillStyle = color;
        g.beginPath();
        g.moveTo(x, base);
        g.lineTo(x, top + r() * bh * 0.2);
        // 부서진 지붕: 들쭉날쭉
        const steps = 3 + Math.floor(r() * 4);
        for (let s = 1; s <= steps; s++) g.lineTo(x + (bw * s) / steps, top + r() * bh * (r() < 0.3 ? 0.45 : 0.15));
        g.lineTo(x + bw, base);
        g.closePath();
        g.fill();
        // 창문 불빛 (불타는 건물)
        if (layer === 1) {
          for (let k = 0; k < bh / 14; k++) {
            if (r() < 0.12) {
              g.fillStyle = `rgba(255,${140 + Math.floor(r() * 80)},60,${0.5 + r() * 0.4})`;
              g.fillRect(x + 3 + r() * (bw - 8), top + bh * 0.25 + r() * bh * 0.65, 3, 4);
            }
          }
          if (r() < 0.35) this.fires.push({ x: x + bw * (0.2 + r() * 0.6), y: top + bh * (0.1 + r() * 0.5), r: 10 + r() * 22, phase: r() * 10, near: false });
          if (r() < 0.3) this.smokeSources.push({ x: x + bw / 2, y: top + bh * 0.2, size: 0.6 + r() * 0.9 });
        }
        x += bw + (r() < 0.25 ? r() * w * 0.04 : 0);
      }
    }
    this.back = B.c;

    // ---- 앞층: 무너진 벽·언덕·철조망·병사 ----
    const F = mk();
    const f = F.g;
    // 가까운 폐허 몇 채
    for (let i = 0; i < 4; i++) {
      const bx = w * (i < 2 ? 0.02 + i * 0.14 : 0.7 + (i - 2) * 0.18) + r() * w * 0.04;
      const bw = w * (0.07 + r() * 0.06);
      const bh = h * (0.22 + r() * 0.2);
      const base = h * 0.84;
      f.fillStyle = '#140909';
      f.beginPath();
      f.moveTo(bx, base);
      f.lineTo(bx, base - bh);
      f.lineTo(bx + bw * 0.3, base - bh * (0.75 + r() * 0.2));
      f.lineTo(bx + bw * 0.45, base - bh * 0.92);
      f.lineTo(bx + bw * 0.7, base - bh * 0.5);
      f.lineTo(bx + bw, base - bh * 0.6);
      f.lineTo(bx + bw, base);
      f.closePath();
      f.fill();
      // 뚫린 창 (뒤의 불빛이 비침)
      for (let k = 0; k < 6; k++) {
        if (r() < 0.6) {
          f.fillStyle = `rgba(230,100,40,${0.25 + r() * 0.35})`;
          f.fillRect(bx + bw * (0.15 + r() * 0.6), base - bh * (0.2 + r() * 0.5), bw * 0.12, bh * 0.08);
        }
      }
      this.fires.push({ x: bx + bw * (0.2 + r() * 0.6), y: base - bh * (0.05 + r() * 0.3), r: 18 + r() * 22, phase: r() * 10, near: true });
      this.smokeSources.push({ x: bx + bw * 0.5, y: base - bh * 0.7, size: 1.4 + r() * 0.8 });
    }
    // 언덕
    f.fillStyle = '#0b0606';
    f.beginPath();
    f.moveTo(0, h);
    f.lineTo(0, h * 0.86);
    for (let i = 0; i <= 24; i++) {
      const x = (w * i) / 24;
      const hill = Math.sin((i / 24) * Math.PI * 1.3 + 0.4) * h * 0.04;
      f.lineTo(x, h * 0.86 - hill - r() * h * 0.012);
    }
    f.lineTo(w, h);
    f.closePath();
    f.fill();
    // 철조망 기둥과 철사
    f.strokeStyle = '#0b0606';
    f.lineWidth = 2;
    const posts: [number, number][] = [];
    for (let x = w * 0.05; x < w * 0.45; x += w * 0.06) {
      const y = h * 0.86 - Math.sin((x / w) * Math.PI * 1.3 + 0.4) * h * 0.04;
      posts.push([x, y]);
      f.beginPath();
      f.moveTo(x, y);
      f.lineTo(x + 3, y - h * 0.05);
      f.stroke();
    }
    f.lineWidth = 1;
    for (let k = 0; k < 2; k++) {
      f.beginPath();
      posts.forEach(([x, y], i) => (i ? f.lineTo(x + 2, y - h * (0.02 + k * 0.02)) : f.moveTo(x + 2, y - h * (0.02 + k * 0.02))));
      f.stroke();
    }
    // 병사 실루엣 (언덕 오른쪽 위)
    const unit = h * 0.11;
    const soldier = (x: number, y: number, s: number, aim: boolean) => {
      f.fillStyle = '#070404';
      f.save();
      f.translate(x, y);
      f.scale(s, s);
      // 다리
      f.fillRect(-unit * 0.12, -unit * 0.42, unit * 0.09, unit * 0.42);
      f.save();
      f.rotate(0.25);
      f.fillRect(unit * 0.02, -unit * 0.42, unit * 0.09, unit * 0.42);
      f.restore();
      // 몸통·가방
      f.beginPath();
      f.roundRect(-unit * 0.15, -unit * 0.82, unit * 0.3, unit * 0.44, unit * 0.06);
      f.fill();
      f.fillRect(-unit * 0.24, -unit * 0.78, unit * 0.12, unit * 0.3);
      // 머리·헬멧
      f.beginPath();
      f.arc(0, -unit * 0.92, unit * 0.1, 0, Math.PI * 2);
      f.fill();
      f.beginPath();
      f.ellipse(0, -unit * 0.97, unit * 0.14, unit * 0.08, 0, Math.PI, Math.PI * 2);
      f.fill();
      // 팔과 총
      f.save();
      f.translate(unit * 0.05, -unit * 0.72);
      f.rotate(aim ? -0.08 : 0.9);
      f.fillRect(0, -unit * 0.035, unit * 0.62, unit * 0.06);
      f.fillRect(unit * 0.12, 0, unit * 0.06, unit * 0.12);
      f.restore();
      f.restore();
    };
    soldier(w * 0.76, h * 0.835, 1.0, true);
    soldier(w * 0.84, h * 0.828, 0.92, false);
    soldier(w * 0.69, h * 0.842, 0.8, false);
    // 테두리를 어둡게 (비네트)
    const vig = f.createRadialGradient(w / 2, h * 0.55, Math.min(w, h) * 0.3, w / 2, h * 0.55, Math.max(w, h) * 0.75);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,.6)');
    f.fillStyle = vig;
    f.fillRect(0, 0, w, h);
    this.front = F.c;

    this.smoke = [];
    // 처음부터 연기가 피어 있는 상태로
    for (let i = 0; i < 260; i++) this.step(0.05, true);
  }

  private step(dt: number, warm = false): void {
    const { w, h } = this;
    const R = this.rand;
    this.t += dt;
    // 연기: 원천마다 계속 피어오르고 바람에 오른쪽으로 흐른다
    for (const s of this.smokeSources) {
      if (R() < dt * 4.5 * s.size) this.smoke.push({ x: s.x + (R() - 0.5) * 10, y: s.y, r: 8 * s.size, life: 0, speed: 14 + R() * 18, col: 20 + Math.floor(R() * 30) });
    }
    for (const p of this.smoke) {
      p.life += dt;
      p.y -= p.speed * dt;
      p.x += (10 + p.life * 6) * dt;
      p.r += 7 * dt;
    }
    this.smoke = this.smoke.filter((p) => p.life < 14 && p.y + p.r > -50);
    if (warm) return;
    // 불씨
    if (this.embers.length < 120 && R() < dt * 40) this.embers.push({ x: R() * w, y: h * (0.7 + R() * 0.3), vx: 10 + R() * 30, vy: -(30 + R() * 60), life: 0 });
    for (const e of this.embers) {
      e.life += dt;
      e.x += e.vx * dt + Math.sin(this.t * 3 + e.y) * 0.4;
      e.y += e.vy * dt;
    }
    this.embers = this.embers.filter((e) => e.life < 6 && e.y > -10);
    // 예광탄: 가끔 낮게 가로지른다
    if (R() < dt * 1.6) {
      const fromLeft = R() < 0.5;
      const y = h * (0.55 + R() * 0.25);
      for (let k = 0; k < 3; k++) this.tracers.push({ x: fromLeft ? -20 - k * 50 : w + 20 + k * 50, y: y + k * 3, vx: (fromLeft ? 1 : -1) * (900 + R() * 300), vy: -(40 + R() * 80), life: 0 });
    }
    for (const tr of this.tracers) {
      tr.life += dt;
      tr.x += tr.vx * dt;
      tr.y += tr.vy * dt;
    }
    this.tracers = this.tracers.filter((tr) => tr.life < 2);
    // 먼 폭발 섬광
    this.flash = Math.max(0, this.flash - dt * 1.8);
    if (R() < dt * 0.35) {
      this.flash = 1;
      this.flashX = w * (0.1 + R() * 0.8);
      this.flashY = h * (0.6 + R() * 0.06);
    }
  }

  private draw(): void {
    const { ctx: c, w, h, t } = this;
    if (!this.back || !this.front) return;
    c.drawImage(this.back, 0, 0, w, h);
    // 폭발 섬광 (먼 폐허 뒤)
    if (this.flash > 0) {
      const g = c.createRadialGradient(this.flashX, this.flashY, 0, this.flashX, this.flashY, h * 0.35);
      g.addColorStop(0, `rgba(255,220,150,${0.7 * this.flash})`);
      g.addColorStop(1, 'rgba(255,120,40,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    }
    // 수송기와 낙하산 (하늘을 천천히 가로지름)
    const px = ((t * 28) % (w + 400)) - 200;
    const py = h * 0.17;
    c.fillStyle = '#0d0708';
    c.beginPath();
    c.ellipse(px, py, 46, 7, 0, 0, Math.PI * 2);
    c.fill();
    c.fillRect(px - 10, py - 30, 14, 60); // 날개
    c.beginPath();
    c.moveTo(px - 40, py);
    c.lineTo(px - 54, py - 16);
    c.lineTo(px - 44, py);
    c.fill(); // 꼬리
    for (let k = 0; k < 4; k++) {
      const age = (t * 0.35 + k * 0.27) % 1;
      const cx = px - 60 - k * 70 - age * 30;
      const cy = py + 30 + age * h * 0.32;
      if (cx < -30) continue;
      c.fillStyle = `rgba(13,7,8,${0.9 - age * 0.3})`;
      c.beginPath();
      c.arc(cx, cy - 14, 11, Math.PI, Math.PI * 2);
      c.fill();
      c.strokeStyle = c.fillStyle;
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(cx - 10, cy - 14);
      c.lineTo(cx, cy);
      c.lineTo(cx + 10, cy - 14);
      c.stroke();
      c.fillRect(cx - 2, cy, 4, 7);
    }
    // 연기
    for (const p of this.smoke) {
      c.globalAlpha = Math.max(0, Math.min(0.55, p.life * 0.45) * (1 - p.life / 14)) * (0.7 + (p.col - 20) / 100);
      const d = p.r * 2.6;
      c.drawImage(this.puff, p.x - d / 2, p.y - d / 2, d, d);
    }
    c.globalAlpha = 1;
    // 먼 불 (일렁임)
    c.globalCompositeOperation = 'lighter';
    this.drawFires(false);
    c.globalCompositeOperation = 'source-over';
    c.drawImage(this.front, 0, 0, w, h);
    this.drawTop();
  }

  private drawFires(near: boolean): void {
    const { ctx: c, t } = this;
    for (const f of this.fires) {
      if (f.near !== near) continue;
      const flick = 0.75 + Math.sin(t * 9 + f.phase) * 0.15 + Math.sin(t * 23 + f.phase * 2) * 0.1;
      const r = f.r * flick;
      const g = c.createRadialGradient(f.x, f.y, 0, f.x, f.y, r * 2.2);
      g.addColorStop(0, 'rgba(255,230,140,.9)');
      g.addColorStop(0.3, 'rgba(255,120,30,.55)');
      g.addColorStop(1, 'rgba(160,30,10,0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(f.x, f.y, r * 2.2, 0, Math.PI * 2);
      c.fill();
    }
  }

  /** 앞층 위: 가까운 불·예광탄·불씨 */
  private drawTop(): void {
    const { ctx: c, w, h } = this;
    c.globalCompositeOperation = 'lighter';
    this.drawFires(true);
    // 예광탄
    c.lineCap = 'round';
    for (const tr of this.tracers) {
      c.strokeStyle = 'rgba(255,230,120,.9)';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(tr.x, tr.y);
      c.lineTo(tr.x - tr.vx * 0.04, tr.y - tr.vy * 0.04);
      c.stroke();
    }
    c.globalCompositeOperation = 'source-over';
    // 불씨 (가장 앞)
    for (const e of this.embers) {
      const a = Math.max(0, 1 - e.life / 6);
      c.fillStyle = `rgba(255,${150 + Math.floor(a * 80)},60,${a})`;
      c.fillRect(e.x, e.y, 2, 2);
    }
  }
}
