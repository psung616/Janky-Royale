/**
 * 키보드 + 마우스(포인터 잠금). 이동은 카메라 기준, 마우스 좌우로 시선(yaw), 상하로 조준 각(pitch, 위 +).
 */
import type { Action } from '../core/match.ts';
import { MAX_PITCH } from '../core/protocol.ts';

const ACTION_KEYS: Record<string, Action> = {
  Space: 'jump',
  KeyF: 'jump',
  KeyE: 'pickup',
  KeyR: 'reload',
  KeyH: 'heal',
  Digit4: 'heal',
  Digit1: 'slot1',
  Digit2: 'slot2',
  Digit3: 'slot3',
  KeyX: 'slot3',
};

export class Input {
  yaw = 0;
  /** 조준 상하 각(라디안, 위 +) */
  pitch = -0.08;
  sensitivity = 0.0025;
  private readonly keys = new Set<string>();
  private queued: Action[] = [];
  private mouseDown = false;
  private readonly keyHandlers: ((code: string) => void)[] = [];

  private readonly surface: HTMLElement;

  constructor(surface: HTMLElement) {
    this.surface = surface;
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      this.keys.add(e.code);
      if (!e.repeat) {
        const a = ACTION_KEYS[e.code];
        if (a) this.queued.push(a);
        for (const h of this.keyHandlers) h(e.code);
      }
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseDown = false;
    });
    surface.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      // 잠금이 안 되는 환경에서도 사격은 되게 한다 (시점 회전만 잠금 필요)
      if (!this.locked) surface.requestPointerLock()?.catch(() => {});
      this.mouseDown = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDown = false;
    });
    window.addEventListener('wheel', (e) => {
      if (this.locked) this.queued.push(e.deltaY > 0 ? 'slot2' : 'slot1');
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.yaw -= e.movementX * this.sensitivity;
      this.pitch = Math.max(-MAX_PITCH + 0.05, Math.min(MAX_PITCH - 0.05, this.pitch - e.movementY * this.sensitivity));
    });
    document.addEventListener('pointerlockchange', () => {
      if (!this.locked) this.mouseDown = false;
    });
  }

  get locked(): boolean {
    return document.pointerLockElement === this.surface;
  }

  onKey(handler: (code: string) => void): void {
    this.keyHandlers.push(handler);
  }

  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  /** 카메라 yaw 기준 월드 이동 벡터 */
  move(): { mx: number; mz: number } {
    let f = 0;
    let r = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) f += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) f -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) r += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) r -= 1;
    const len = Math.hypot(f, r) || 1;
    f /= len;
    r /= len;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    // 오른쪽 = forward × up = (-fz, fx)
    return { mx: fx * f - fz * r, mz: fz * f + fx * r };
  }

  get fire(): boolean {
    return this.mouseDown;
  }

  get sprint(): boolean {
    return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  takeActions(): Action[] {
    const a = this.queued;
    this.queued = [];
    return a;
  }
}
