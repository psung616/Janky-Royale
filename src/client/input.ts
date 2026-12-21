/**
 * 키보드 + 마우스(포인터 잠금) + 터치(src/client/touch.ts 가 touch* 값을 채운다). 이동은 카메라 기준, 마우스 좌우로 시선(yaw), 상하로 조준 각(pitch, 위 +).
 */
import type { Action } from '../core/match.ts';
import { MAX_PITCH } from '../core/protocol.ts';
import { settings } from './settings.ts';

/** 마우스 1px 당 회전(라디안) — 설정의 감도 배율(기본 1)을 곱한다 */
const MOUSE_BASE = 0.0025;
/** 한 번에 이만큼 넘게 튀는 값은 버린다 (Windows Chrome 포인터 잠금에서 가끔 수백 px 가 한꺼번에 들어오는 문제) */
const SPIKE_PX = 400;
/** 잠금 없이 끌어서 시점을 돌릴 때(RC-091): 이만큼 넘게 끌면 '클릭'이 아니라 '끌기'로 보고 연사를 멈춘다 */
const DRAG_PX = 6;
/** 우클릭을 이보다 짧게 눌렀다 떼면 조준(ADS) 켜고 끄기, 길면 견착 (RC-103) */
const ADS_TAP_MS = 200;

const ACTION_KEYS: Record<string, Action> = {
  Space: 'jump',
  KeyF: 'pickup',
  KeyR: 'reload',
  KeyH: 'heal',
  Digit4: 'heal',
  Digit1: 'slot1',
  Digit2: 'slot2',
  Digit3: 'slot3',
  KeyX: 'slot3',
  KeyG: 'flop', // 스스로 쓰러지기 (RC-146)
};

/** 터치 달리기 직진 보정 각도 (라디안, 앞쪽 ±30°) */
const SPRINT_SNAP_RAD = Math.PI / 6;

export class Input {
  yaw = 0;
  /** 조준 상하 각(라디안, 위 +) */
  pitch = -0.08;
  private readonly keys = new Set<string>();
  /** 지난 입력 샘플 뒤에 눌렸던 키 (RC-091): 30Hz 샘플 사이에 눌렀다 뗀 아주 짧은 탭도 1틱은 움직이게 */
  private readonly tapped = new Set<string>();
  /** 브라우저가 포인터 잠금을 거부했다 (RC-091) → 끌어서 시점 돌리기 + 안내 문구 바꾸기 */
  lockFailed = false;
  private dragPx = 0;
  private queued: Action[] = [];
  private mouseDown = false;
  private readonly keyHandlers: ((code: string) => void)[] = [];
  /** 터치 조이스틱: 앞(+)/오른쪽(+), 길이 0~1 */
  touchMove = { f: 0, r: 0 };
  touchFire = false;
  touchSprint = false;
  /** 터치 '조준' 버튼 (RC-103): 누를 때마다 0 끔 → 1 견착 → 2 조준 → 0 */
  touchAim = 0;
  /** 원하는 자세 (RC-054): 0 서기 · 1 앉기(C) · 2 엎드리기(Z). 같은 키를 다시 누르면 일어선다, Space·Shift 도 일어서기 */
  pose = 0;
  /** 시점 회전 배율 — 조준 중 시야각에 맞춰 main 이 매 프레임 정한다 (1 = 그대로) */
  lookScale = 1;
  private rightDown = false;
  /** 사격 방식 (RC-103): 우클릭을 누른 시각, 짧게 눌러 켠 조준, 누르기 직전 조준 상태 */
  private rightAt = 0;
  private adsOn = false;
  private adsWas = false;
  /** 가방이 열려 있으면 조준·사격 안 함 (이동은 그대로 — F 단계) */
  noFire = false;

  private readonly surface: HTMLElement;
  private skipMove = 0;

  constructor(surface: HTMLElement) {
    this.surface = surface;
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      this.keys.add(e.code);
      this.tapped.add(e.code);
      if (!e.repeat) this.press(e.code);
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.tapped.clear();
      this.mouseDown = false;
      this.touchFire = false;
      this.touchSprint = false;
      this.touchMove = { f: 0, r: 0 };
      this.rightDown = false;
      this.adsOn = false;
    });
    // 우클릭 (RC-103): 누르고 있으면 견착, 짧게(ADS_TAP_MS 안) 눌렀다 떼면 조준 켜고 끔. 브라우저 오른쪽 메뉴는 막는다
    surface.addEventListener('contextmenu', (e) => e.preventDefault());
    surface.addEventListener('mousedown', (e) => {
      if (e.button === 2) {
        if (this.noFire) return; // 가방이 열려 있으면 조준·견착 안 함
        this.rightDown = true;
        this.rightAt = performance.now();
        this.adsWas = this.adsOn;
        return;
      }
      if (e.button !== 0 || this.noFire) return;
      // 잠금이 안 되는 환경에서도 사격은 되게 한다 (시점 회전만 잠금 필요)
      if (!this.locked) this.lock();
      this.mouseDown = true;
      this.dragPx = 0;
      this.queued.push('attack'); // 클릭 한 번 = 근접·주먹 한 번 (RC-055, 짧은 클릭도 놓치지 않게)
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseDown = false;
      if (e.button === 2 && this.rightDown) {
        this.rightDown = false;
        // 짧게 = 조준 켜고 끄기, 길게(견착) 누르다 떼면 그냥 쏘기로
        this.adsOn = performance.now() - this.rightAt < ADS_TAP_MS ? !this.adsWas : false;
      }
    });
    window.addEventListener('wheel', (e) => {
      if (this.locked) this.queued.push(e.deltaY > 0 ? 'slot2' : 'slot1');
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) {
        // 잠금이 안 되는 환경 (RC-091): 마우스 버튼을 누른 채 끌면 시점이 돈다. 끌기로 보이면 연사는 멈춘다
        if (e.buttons === 0 || e.target !== this.surface || this.noFire) return; // 가방이 열려 있으면 안 돌림
        this.dragPx += Math.abs(e.movementX) + Math.abs(e.movementY);
        if (this.dragPx > DRAG_PX) this.mouseDown = false;
        if (Math.abs(e.movementX) > SPIKE_PX || Math.abs(e.movementY) > SPIKE_PX) return;
        const k = MOUSE_BASE * settings.mouse * this.lookScale;
        this.look(e.movementX * k, e.movementY * k);
        return;
      }
      // 잠금 직후 첫 이벤트는 커서가 가운데로 옮겨진 거리가 섞여 크게 튄다
      if (this.skipMove > 0) {
        this.skipMove--;
        return;
      }
      if (Math.abs(e.movementX) > SPIKE_PX || Math.abs(e.movementY) > SPIKE_PX) return;
      const k = MOUSE_BASE * settings.mouse * this.lookScale;
      this.look(e.movementX * k, e.movementY * k);
    });
    document.addEventListener('pointerlockchange', () => {
      if (!this.locked) {
        this.mouseDown = this.rightDown = false;
        this.adsOn = false;
      }
      else {
        this.skipMove = 1;
        this.lockFailed = false;
      }
    });
    document.addEventListener('pointerlockerror', () => {
      this.lockFailed = true;
    });
  }

  /**
   * 포인터 잠금. 가능하면 운영체제의 마우스 가속을 끈 원본 움직임(unadjustedMovement)을 받는다
   * → 마우스를 움직인 거리와 시점이 도는 양이 항상 비례한다 (Windows '포인터 정확도 향상' 영향 없음).
   */
  private lock(): void {
    const el = this.surface as HTMLElement & { requestPointerLock(o?: { unadjustedMovement?: boolean }): Promise<void> | void };
    const fallback = () =>
      Promise.resolve(el.requestPointerLock()).catch(() => {
        this.lockFailed = true;
      });
    try {
      const p = el.requestPointerLock({ unadjustedMovement: true });
      if (p) p.catch(fallback);
    } catch {
      void fallback();
    }
  }

  get locked(): boolean {
    return document.pointerLockElement === this.surface;
  }

  /** 시점 회전 (라디안). 오른쪽·아래가 + */
  look(dYaw: number, dPitch: number): void {
    this.yaw -= dYaw;
    this.pitch = Math.max(-MAX_PITCH + 0.05, Math.min(MAX_PITCH - 0.05, this.pitch - dPitch));
  }

  /** 키를 한 번 누른 것과 같다 (키보드와 터치 버튼이 함께 쓴다) */
  press(code: string): void {
    if (code === 'KeyC') this.pose = this.pose === 1 ? 0 : 1;
    else if (code === 'KeyZ') this.pose = this.pose === 2 ? 0 : 2;
    else if ((code === 'Space' || code === 'ShiftLeft' || code === 'ShiftRight') && this.pose !== 0) {
      this.pose = 0; // 일어서기만 (서버도 이 틱엔 점프하지 않는다)
    }
    const a = ACTION_KEYS[code];
    if (a) this.queued.push(a);
    for (const h of this.keyHandlers) h(code);
  }

  /** 행동을 바로 넣는다 (터치의 무기 바꾸기 등) */
  pushAction(a: Action): void {
    this.queued.push(a);
  }

  onKey(handler: (code: string) => void): void {
    this.keyHandlers.push(handler);
  }

  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  /** 카메라 yaw 기준 월드 이동 벡터 — 입력 틱마다 한 번만 부른다 (짧은 탭 기록을 여기서 비움) */
  move(): { mx: number; mz: number } {
    let f = 0;
    let r = 0;
    const k = (code: string) => this.keys.has(code) || this.tapped.has(code);
    if (k('KeyW') || k('ArrowUp')) f += 1;
    if (k('KeyS') || k('ArrowDown')) f -= 1;
    if (k('KeyD') || k('ArrowRight')) r += 1;
    if (k('KeyA') || k('ArrowLeft')) r -= 1;
    this.tapped.clear();
    const len = Math.hypot(f, r) || 1;
    f /= len;
    r /= len;
    // 키보드 입력이 없으면 터치 조이스틱 (아날로그: 조금 밀면 천천히)
    if (f === 0 && r === 0) {
      f = this.touchMove.f;
      r = this.touchMove.r;
      // 조이스틱을 끝까지 밀어 달릴 때 앞쪽 ±30° 안이면 똑바로 앞으로 (RC-058 — 엄지가 조금 기울어도 대각선으로 안 뜀)
      if (this.touchSprint && f > 0 && Math.abs(Math.atan2(r, f)) < SPRINT_SNAP_RAD) {
        f = Math.hypot(f, r);
        r = 0;
      }
    }
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    // 오른쪽 = forward × up = (-fz, fx)
    return { mx: fx * f - fz * r, mz: fz * f + fx * r };
  }

  get fire(): boolean {
    return !this.noFire && (this.mouseDown || this.touchFire);
  }

  /** 사격 방식 (RC-103): 0 그냥 쏘기 · 1 견착(우클릭 누르는 동안) · 2 조준(우클릭 짧게 눌러 켜고 끔). 터치는 버튼 순환 */
  get aimMode(): number {
    if (this.noFire) return 0;
    if (this.touchAim) return this.touchAim;
    // 조준 중 짧게 누르는 사이(끄려는 중)엔 조준 그대로, 길게 누르면 견착
    if (this.rightDown) return this.adsOn && performance.now() - this.rightAt < ADS_TAP_MS ? 2 : 1;
    return this.adsOn ? 2 : 0;
  }

  /** 조준 끄기 (RC-103): 달리기·장전·무기 바꾸기·총을 안 들었을 때 main 이 부른다. 견착(누르는 중)은 그대로 */
  cancelAds(): void {
    this.adsOn = false;
    this.adsWas = false;
    if (this.touchAim === 2) this.touchAim = 0;
  }

  /** 조준 중 (견착 또는 조준) — 3인칭 확대 */
  get aiming(): boolean {
    return this.aimMode > 0;
  }

  get sprint(): boolean {
    // 앉거나 엎드려 있으면 달리기 무시 — 터치 막대(RC-054)도, 누르고 있는 Shift 도(RC-116: 달리다 C·Z 를 누르면 바로 앉기·엎드리기).
    // 다시 달리려면 Shift 를 새로 누르거나(press 가 일어서기) 같은 자세 키를 한 번 더
    return this.pose === 0 && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchSprint);
  }

  takeActions(): Action[] {
    const a = this.queued;
    this.queued = [];
    return a;
  }
}
