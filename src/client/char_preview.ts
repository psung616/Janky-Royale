/**
 * 메인 화면의 3D 캐릭터 그림 — 상점(shop.ts)과 캐릭터 탭(character_tab.ts)이 같이 쓴다 (RC-174, 예전엔 shop.ts 안에 있었음).
 * Preview = 돌려 보는 미리보기(탭을 떠날 때 dispose), photograph = 카드 그림을 한꺼번에 찍기.
 */
import * as THREE from 'three';
import { Humanoid } from './humanoid.ts';
import { applyQuality, qualityProfile, setupRenderer, studioLights } from './lighting.ts';
import { isTouch } from './platform.ts';
import { playerLook, type PlayerLook } from './player_look.ts';
import { canvasMsaa, gfxSettings } from './settings.ts';
import { presetSettings } from './gfx_presets.ts';
import { bodiesReady, newBodyOn, preloadBodies } from './skinned_body.ts';

/** 색이 정해지지 않은 옷의 미리보기 색 (실제 경기에선 판마다 달라진다) */
const PREVIEW_COLOR = 0x3a8dff;

/** 이 캐릭터가 이 옷을 입은 모습 — 경기와 같은 규칙(player_look.ts). 캐릭터를 안 골랐으면('') 그 옷의 원래 모습 */
export const wearing = (skin: string, character: string): PlayerLook => playerLook({ id: 0, bot: false, skin, character }, newBodyOn());

/** 새 몸 모델이 필요하고 아직 안 왔으면 기다릴 약속(최대 8초), 바로 찍어도 되면 null */
export function bodyWait(): Promise<unknown> | null {
  return newBodyOn() && !bodiesReady() ? Promise.race([preloadBodies(), new Promise((r) => setTimeout(r, 8000))]) : null;
}

/** 보이기 전에 자세를 잡아 두는 프레임 수 (한 번만 돌리면 팔이 내려간 채 총만 떠 있거나 몸이 기울어 보임) */
const SETTLE = 40;

/** 카드 찍는 거리: body 전신(총 든 자세) · face 머리와 어깨 */
const SHOTS = {
  body: { w: 240, h: 400, fov: 19.5, y: 1.04, look: 0.94, dist: 6.0, turn: 0.55, gun: true },
  face: { w: 260, h: 300, fov: 6.6, y: 1.76, look: 1.68, dist: 6.0, turn: 0.4, gun: false },
} as const;

/** 카드 그림 찍기: 화면 밖 렌더러 하나로 모두 찍고 바로 해제한다. WebGL 을 못 만들면 빈 결과 */
export function photograph(list: readonly { key: string; look: PlayerLook }[], shot: keyof typeof SHOTS): Map<string, string> {
  const out = new Map<string, string>();
  const c = SHOTS[shot];
  let r: THREE.WebGLRenderer;
  try {
    r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch {
    return out;
  }
  r.setSize(c.w, c.h, false);
  setupRenderer(r);
  // 카드는 한 번만 찍으니 저사양에서도 고화질로
  const prof = qualityProfile(presetSettings('high'), false, 1);
  applyQuality(r, prof);
  r.setPixelRatio(1);
  const scene = new THREE.Scene();
  studioLights(scene, r, prof);
  const cam = new THREE.PerspectiveCamera(c.fov, c.w / c.h, 0.1, 20);
  // 대두(RC-144)가 카드 위로 잘리지 않게 조금 물러서 위를 봄
  cam.position.set(0, c.y, c.dist);
  cam.lookAt(0, c.look, 0);
  for (const { key, look } of list) {
    const h = new Humanoid(0, PREVIEW_COLOR, look.outfit, look.face);
    h.setLod(0);
    h.relaxed = true;
    if (c.gun) h.setHeld('gun', null, '#5a5a56');
    for (let i = 0; i < SETTLE; i++) h.animate(0.03, 0, 'ground');
    h.root.rotation.y = c.turn;
    scene.add(h.root);
    r.render(scene, cam);
    out.set(key, r.domElement.toDataURL('image/png'));
    scene.remove(h.root);
  }
  r.dispose();
  r.forceContextLoss();
  return out;
}

/** 3D 미리보기: 사람 모델을 천천히 돌린다(끌어서 돌릴 수도 있다) */
export class Preview {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(24, 1, 0.1, 20);
  private readonly turntable = new THREE.Group();
  private human: Humanoid | null = null;
  private raf = 0;
  private last = performance.now();
  private spin = 0.35;
  private drag: { x: number } | null = null;
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const prof = qualityProfile(gfxSettings(), isTouch, window.devicePixelRatio);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: canvasMsaa(), alpha: true });
    setupRenderer(this.renderer);
    applyQuality(this.renderer, prof);
    studioLights(this.scene, this.renderer, prof);
    this.scene.add(this.turntable);
    this.camera.position.set(0, 1.08, 5.1);
    this.camera.lookAt(0, 0.94, 0);
    canvas.addEventListener('pointerdown', (e) => {
      this.drag = { x: e.clientX };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      this.turntable.rotation.y += (e.clientX - this.drag.x) * 0.012;
      this.drag.x = e.clientX;
    });
    const end = () => (this.drag = null);
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      if (!this.drag) this.turntable.rotation.y += this.spin * dt;
      this.human?.animate(dt, 0, 'ground');
      this.resize();
      this.renderer.render(this.scene, this.camera);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x === w && size.y === h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  show(look: PlayerLook): void {
    if (this.human) this.turntable.remove(this.human.root);
    this.human = new Humanoid(0, PREVIEW_COLOR, look.outfit, look.face);
    this.human.setLod(0);
    this.human.relaxed = true;
    this.human.setHeld('gun', null, '#5a5a56');
    for (let i = 0; i < SETTLE; i++) this.human.animate(0.03, 0, 'ground');
    // 고를 때마다 앞쪽(살짝 비스듬히)부터 보여 준다
    this.turntable.rotation.y = 0.55;
    this.turntable.add(this.human.root);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
