/**
 * 첫 화면 배경: 사용자가 준 전장 그림(public/images/splash_battle.webp, RC-019)을 화면에 꽉 차게 그린다.
 * 정지 그림이 밋밋하지 않게 코드로 움직임을 얹는다:
 *   - 아주 천천히 다가가며 옆으로 흐르는 카메라(켄 번스 효과)
 *   - 그림 속 탱크 포구·폭발 지점의 섬광이 가끔 번쩍
 *   - 낮게 흐르는 흙먼지와 떠다니는 먼지 입자
 * 경기 중엔 멈춘다(main.ts useSplash).
 * RC-051: 네 모서리 원형 비네팅, 코드로 만든 필름 그레인(화질 '낮음'이면 끔), 움직임 줄이기 설정이면 정지 그림만.
 * RC-055: 인트로가 끝나면(첫 화면·회원 메인·대기실) '장면' 모드 — 사용자가 준 그림 3겹(하늘·먼 섬·가까운 소품,
 *   public/images/bg/title_*.webp)을 마우스(휴대폰은 천천히 흐름)에 따라 깊이별로 다르게 움직여 2.5D 처럼 보이게 한다.
 *   그림을 아직 못 받았으면 전장 그림 그대로.
 */
import { gfxSettings } from './settings.ts';

/** 그림 파일 (vite 의 public/ → dist 루트로 복사됨) */
const IMAGE_URL = './images/splash_battle.webp';

/**
 * 2.5D 장면 그림 3겹 (RC-055, 사용자 제공 — D-005 예외). 좌표는 하늘 그림(1672×941) 기준.
 * depth = 마우스·흐름에 따라 움직이는 거리(하늘 그림 px) — 가까울수록 크게.
 * 가까운 소품은 1.1배로 키워 오른쪽 아래에 걸치게 둔다(마을·철탑이 가려지지 않게 — 그림을 바꾸면 이 배치도 다시 볼 것)
 */
const SCENE_W = 1672;
const SCENE_H = 941;
const SCENE_LAYERS = [
  { url: './images/bg/title_sky.webp', depth: 8, scale: 1, x: 0, y: 0, anchorRight: false },
  { url: './images/bg/title_far.webp', depth: 20, scale: 1, x: 0, y: 0, anchorRight: false },
  { url: './images/bg/title_near.webp', depth: 46, scale: 1.1, x: 0.03, y: 210, anchorRight: true },
] as const;
/** 장면 모드에서 그림을 덜 잘리게 보여 줄 가로 초점 (0 왼쪽 ~ 1 오른쪽) — 세로 화면은 마을·철탑 쪽 */
const SCENE_FOCUS_X = 0.62;
/** 인트로 → 장면 전환 시간(초) */
const SCENE_FADE = 1.4;

/**
 * 그림 속 번쩍일 지점 (그림 크기 기준 0~1 좌표)과 크기·주기.
 * 그림을 바꾸면 이 좌표도 새 그림의 포구·폭발 위치로 옮길 것.
 */
const FLASH_SPOTS = [
  { x: 0.392, y: 0.367, r: 0.05, every: 3.2 }, // 왼쪽 탱크 포구
  { x: 0.575, y: 0.405, r: 0.07, every: 4.1 }, // 가운데 폭발
  { x: 0.865, y: 0.36, r: 0.07, every: 5.3 }, // 오른쪽 폭발
  { x: 0.7, y: 0.4, r: 0.04, every: 6.7 }, // 오른쪽 탱크 근처
];

interface Mote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  max: number;
  kind: 'dust' | 'speck';
}

export class Splash {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly img = new Image();
  private loaded = false;
  /** 그림을 다 받으면(또는 실패하면) 풀린다 — 로딩 화면이 이걸 기다린다 */
  readonly ready: Promise<void>;
  private w = 0;
  private h = 0;
  private t = 0;
  private raf = 0;
  private last = 0;
  private motes: Mote[] = [];
  private drewStill = false;
  private readonly puff = Splash.makePuff();
  /** 필름 그레인용 잡음 타일 (파일 없이 코드로) */
  private readonly grain = Splash.makeGrain();
  private grainPattern: CanvasPattern | null = null;
  /** 장면 모드 (RC-055): 그림 3겹, 0 = 전장 인트로 ~ 1 = 장면 */
  private readonly layers: HTMLImageElement[] = [];
  private layersLoaded = 0;
  private wantScene = false;
  private mix = 0;
  /** 마우스 위치(-1~1)와 부드럽게 따라가는 값 */
  private pointer = { x: 0, y: 0 };
  private par = { x: 0, y: 0 };

  /** 128×128 회색 잡음 — 낮은 투명도로 덮어 그림의 뭉개진 부분이 덜 보이게 */
  private static makeGrain(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const img = g.createImageData(128, 128);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 110 + Math.random() * 145;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  /** 움직임 줄이기 설정 (켄 번스·먼지·섬광을 멈춤) */
  private static still(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /** 가장자리가 흐린 흙먼지 한 덩이 */
  private static makePuff(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(196,170,138,1)');
    grad.addColorStop(0.5, 'rgba(176,150,118,.6)');
    grad.addColorStop(1, 'rgba(160,136,106,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    return c;
  }

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.ready = new Promise((resolve) => {
      this.img.onload = () => {
        this.loaded = true;
        resolve();
        if (!this.raf) this.draw();
      };
      this.img.onerror = () => resolve(); // 그림이 없어도 게임은 계속 (어두운 배경)
    });
    this.img.decoding = 'async';
    this.img.src = IMAGE_URL;
    // 장면 그림은 로딩 화면이 기다리지 않는다(인트로 동안 받음). 실패하면 전장 그림 그대로
    for (const L of SCENE_LAYERS) {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => {
        this.layersLoaded++;
        this.drewStill = false;
      };
      im.src = L.url;
      this.layers.push(im);
    }
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return; // 휴대폰은 손가락 위치를 따라가지 않고 천천히 흐르기만
      this.pointer.x = (e.clientX / Math.max(1, this.w)) * 2 - 1;
      this.pointer.y = (e.clientY / Math.max(1, this.h)) * 2 - 1;
    });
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
      // 움직임 줄이기: 정지 그림 (그레인도 고정) — 그래도 한 번은 그려야 하니 처음 한 장만
      if (Splash.still()) {
        if (!this.drewStill) this.draw();
        this.drewStill = this.loaded;
        return;
      }
      this.step(dt);
      this.draw();
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** 'intro' = 전장 그림, 'scene' = 2.5D 장면(첫 화면·메인·대기실). 바꾸면 천천히 섞인다 */
  setMode(mode: 'intro' | 'scene'): void {
    this.wantScene = mode === 'scene';
    this.drewStill = false;
    if (Splash.still()) this.mix = this.wantScene ? 1 : 0;
  }

  private get sceneReady(): boolean {
    return this.layersLoaded === SCENE_LAYERS.length;
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.canvas.hidden = true;
  }

  private resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(1, window.innerWidth);
    this.h = Math.max(1, window.innerHeight);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingQuality = 'high';
    this.drewStill = false;
    if (!this.raf) this.draw();
  }

  /** 그림을 화면에 꽉 채우는 배치(cover) + 천천히 확대·이동. 그림 좌표(0~1) → 화면 좌표용 원점·크기 */
  private layout(): { x: number; y: number; dw: number; dh: number } {
    const iw = this.img.naturalWidth || 16;
    const ih = this.img.naturalHeight || 9;
    const cover = Math.max(this.w / iw, this.h / ih);
    // 1.04 ~ 1.10 배 사이를 40초 주기로 오가며, 좌우로 살짝 흐른다
    const zoom = 1.07 + Math.sin(this.t * ((Math.PI * 2) / 40)) * 0.03;
    const dw = iw * cover * zoom;
    const dh = ih * cover * zoom;
    const panX = Math.sin(this.t * ((Math.PI * 2) / 55)) * 0.35;
    const x = (this.w - dw) / 2 + panX * (dw - this.w) * 0.5;
    // 세로는 살짝 위쪽(하늘·로고 자리)을 더 보여 준다
    const y = (this.h - dh) * 0.45;
    return { x, y, dw, dh };
  }

  private step(dt: number): void {
    this.t += dt;
    const target = this.wantScene && this.sceneReady ? 1 : 0;
    this.mix = target > this.mix ? Math.min(1, this.mix + dt / SCENE_FADE) : Math.max(0, this.mix - dt / SCENE_FADE);
    // 시차: 마우스를 부드럽게 따라가고, 그 위에 아주 느린 흐름(가만히 있어도 살아 있게)
    const k = 1 - Math.exp(-dt * 2.5);
    this.par.x += (this.pointer.x * 0.8 + Math.sin(this.t * 0.11) * 0.35 - this.par.x) * k;
    this.par.y += (this.pointer.y * 0.5 + Math.sin(this.t * 0.07 + 1) * 0.2 - this.par.y) * k;
    const { w, h } = this;
    // 낮게 흐르는 흙먼지 (화면 아래쪽 절반)
    if (this.motes.filter((m) => m.kind === 'dust').length < 14 && Math.random() < dt * 3) {
      const fromLeft = Math.random() < 0.5;
      const r = h * (0.08 + Math.random() * 0.12);
      this.motes.push({ x: fromLeft ? -r : w + r, y: h * (0.55 + Math.random() * 0.4), vx: (fromLeft ? 1 : -1) * (12 + Math.random() * 18), vy: -2 - Math.random() * 4, r, life: 0, max: 14 + Math.random() * 8, kind: 'dust' });
    }
    // 흙먼지는 전장 인트로에서만 새로 생긴다 (장면에선 햇빛 먼지만)
    if (this.mix > 0.5) for (const m of this.motes) if (m.kind === 'dust') m.max = Math.min(m.max, m.life + 2);
    // 떠다니는 먼지 입자 (햇빛에 반짝)
    if (this.motes.filter((m) => m.kind === 'speck').length < 70 && Math.random() < dt * 25) {
      this.motes.push({ x: Math.random() * w, y: h * (0.3 + Math.random() * 0.7), vx: 6 + Math.random() * 14, vy: -6 - Math.random() * 10, r: 1 + Math.random() * 1.6, life: 0, max: 4 + Math.random() * 4, kind: 'speck' });
    }
    for (const m of this.motes) {
      m.life += dt;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (m.kind === 'dust') m.r += 2 * dt;
    }
    this.motes = this.motes.filter((m) => m.life < m.max);
  }

  /** 전장 인트로 그림 + 포구·폭발 섬광 */
  private drawIntro(L: { x: number; y: number; dw: number; dh: number }): void {
    const c = this.ctx;
    c.drawImage(this.img, L.x, L.y, L.dw, L.dh);
    // 포구·폭발 섬광: 지점마다 주기적으로 짧게 번쩍
    c.globalCompositeOperation = 'lighter';
    for (const s of FLASH_SPOTS) {
      const ph = (this.t / s.every + s.x * 7) % 1;
      const a = (ph < 0.08 ? 1 - ph / 0.08 : 0) * (1 - (this.sceneReady ? this.mix : 0));
      if (a <= 0) continue;
      const x = L.x + s.x * L.dw;
      const y = L.y + s.y * L.dh;
      const r = s.r * L.dw;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,240,190,${0.85 * a})`);
      g.addColorStop(0.35, `rgba(255,170,70,${0.45 * a})`);
      g.addColorStop(1, 'rgba(255,120,40,0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
    c.globalCompositeOperation = 'source-over';
  }

  /**
   * 2.5D 장면 (RC-055): 장면 전체를 화면에 꽉 차게(조금 더 크게 — 움직일 여유) 놓고, 겹마다 depth 만큼 시차 이동
   */
  private drawScene(): void {
    const { ctx: c, w, h } = this;
    const maxDepth = SCENE_LAYERS[SCENE_LAYERS.length - 1]!.depth;
    const s = Math.max(w / (SCENE_W - maxDepth * 2), h / (SCENE_H - maxDepth * 2));
    const sw = SCENE_W * s;
    const sh = SCENE_H * s;
    const ox = (w - sw) * SCENE_FOCUS_X;
    const oy = (h - sh) * 0.5;
    SCENE_LAYERS.forEach((L, i) => {
      const im = this.layers[i]!;
      const dx = -this.par.x * L.depth * s;
      const dy = -this.par.y * L.depth * 0.6 * s;
      const lw = SCENE_W * L.scale * s;
      const lh = SCENE_H * L.scale * s;
      const lx = L.anchorRight ? ox + sw - lw + L.x * sw : ox + L.x * sw;
      c.drawImage(im, lx + dx, oy + L.y * s + dy, lw, lh);
    });
  }

  private draw(): void {
    const { ctx: c, w, h } = this;
    if (!this.loaded) {
      // 그림을 받기 전: 로딩 화면과 같은 어두운 배경
      const g = c.createRadialGradient(w / 2, h * 0.6, 0, w / 2, h * 0.6, Math.max(w, h));
      g.addColorStop(0, '#2a1210');
      g.addColorStop(0.7, '#0d0709');
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      return;
    }
    const mix = this.sceneReady ? this.mix : 0;
    const L = this.layout();
    if (mix < 1) this.drawIntro(L);
    if (mix > 0) {
      c.globalAlpha = mix;
      this.drawScene();
      c.globalAlpha = 1;
    }


    // 흙먼지·먼지 입자
    for (const m of this.motes) {
      const fade = Math.min(1, m.life / 1.5) * Math.min(1, (m.max - m.life) / 2);
      if (m.kind === 'dust') {
        c.globalAlpha = 0.22 * fade;
        const d = m.r * 2.4;
        c.drawImage(this.puff, m.x - d / 2, m.y - d / 2, d, d);
      } else {
        c.globalAlpha = 0.7 * fade;
        c.fillStyle = '#fff3d6';
        c.fillRect(m.x, m.y, m.r, m.r);
      }
    }
    c.globalAlpha = 1;

    // 위·아래 가장자리를 살짝 어둡게 (로고·글자가 잘 보이게)
    const v = c.createLinearGradient(0, 0, 0, h);
    v.addColorStop(0, 'rgba(0,0,0,.18)');
    v.addColorStop(0.35, 'rgba(0,0,0,0)');
    v.addColorStop(0.8, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,.35)');
    c.fillStyle = v;
    c.fillRect(0, 0, w, h);

    // 네 모서리 원형 비네팅 (RC-051): 가운데는 그대로, 모서리로 갈수록 어둡게
    const rad = Math.hypot(w, h) / 2;
    const vg = c.createRadialGradient(w / 2, h / 2, rad * 0.45, w / 2, h / 2, rad);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,.55)');
    c.fillStyle = vg;
    c.fillRect(0, 0, w, h);

    // 필름 그레인: 낮은 투명도의 잡음을 매 장면 살짝 다른 위치에 (화질 '낮음'이면 생략)
    if (gfxSettings().preset !== 'low') {
      this.grainPattern ??= c.createPattern(this.grain, 'repeat');
      if (this.grainPattern) {
        const ox = Splash.still() ? 0 : Math.floor(Math.random() * 128);
        const oy = Splash.still() ? 0 : Math.floor(Math.random() * 128);
        c.save();
        c.globalAlpha = 0.07;
        c.globalCompositeOperation = 'overlay';
        c.translate(-ox, -oy);
        c.fillStyle = this.grainPattern;
        c.fillRect(ox, oy, w + 128, h + 128);
        c.restore();
      }
    }
  }
}
