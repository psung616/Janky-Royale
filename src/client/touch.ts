/**
 * 모바일 터치 조작: 왼쪽 아무 곳 = 이동 조이스틱(끝까지 밀면 달리기), 오른쪽을 끌면 시점,
 * 오른쪽 아래 버튼 = 사격(누른 채 끌면 조준도 함께)·점프·줍기·장전·회복·무기·지도·시점·나가기.
 * 버튼은 키 코드로 Input.press 를 부르므로 키보드와 같은 길로 처리된다.
 */
import type { Input } from './input.ts';
import { SHOULDER_TOGGLE, settings } from './settings.ts';
import { fsOffered, toggleFullscreen } from './fullscreen.ts';

/** 시점 회전: 화면 1px 당 라디안 (설정의 터치 감도 배율을 곱한다) */
const LOOK_SENS = 0.0055;
/** 조이스틱 반지름(px)과 달리기로 바뀌는 비율 */
const STICK_R = 60;
const SPRINT_AT = 0.92;

interface ButtonDef {
  id: string;
  label: string;
  /** Input.press 로 보낼 키 코드 (fire·swap 은 따로 처리) */
  key?: string;
}

const BUTTONS: ButtonDef[] = [
  { id: 'fire', label: '사격' },
  { id: 'jump', label: '점프', key: 'Space' },
  { id: 'crouch', label: '앉기', key: 'KeyC' },
  { id: 'prone', label: '엎드림', key: 'KeyZ' },
  // 스스로 쓰러지기 (RC-149 2a F4): 스위치를 켰을 때만 보임(CSS body.flop-on)
  { id: 'flop', label: '쓰러짐', key: 'KeyG' },
  { id: 'pickup', label: '줍기', key: 'KeyF' },
  { id: 'reload', label: '장전', key: 'KeyR' },
  { id: 'heal', label: '회복', key: 'KeyH' },
  { id: 'swap', label: '무기' },
  { id: 'map', label: '지도', key: 'KeyM' },
  { id: 'view', label: '시점', key: 'KeyV' },
  { id: 'aim', label: '조준' },
  { id: 'shoulder', label: '어깨' },
  // 가방 (F 단계, RC-070): 장비 스위치를 켰을 때만 보임(CSS body.gear-on). main 이 가상 키 BagToggle 로 받음
  { id: 'bag', label: '가방', key: 'BagToggle' },
  // 전체 화면 (RC-061): 홈 화면 앱이면 이미 전체 화면이라 없음. 브라우저 규칙상 손을 뗄 때 켠다
  ...(fsOffered ? [{ id: 'fs', label: '전체 화면' }] : []),
];

/** 자주 안 쓰는 버튼 → 위 가장자리 한 줄 (RC-030). 나머지는 오른쪽 아래 엄지 범위 */
const TOP_IDS = new Set(['shoulder', 'view', 'map', 'swap', 'heal', 'bag', 'fs']);
const btnHtml = (b: ButtonDef) => `<button type="button" class="tbtn t-${b.id}" data-id="${b.id}">${b.label}</button>`;

type Role = { kind: 'stick'; ox: number; oy: number } | { kind: 'look' | 'fire'; lx: number; ly: number };

export class TouchControls {
  private readonly root: HTMLElement;
  private readonly base: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly roles = new Map<number, Role>();
  private readonly input: Input;
  /** '전체 화면' 버튼을 누른 손가락 (pointerup 은 setPointerCapture 때문에 #touch 로 오므로 번호로 짝지음) */
  private fsPointer = -1;
  /** '무기' 버튼: 다음 칸으로 (main 이 현재 칸을 알고 있다) */
  onSwap: () => void = () => {};

  constructor(input: Input) {
    this.input = input;
    const root = document.createElement('div');
    root.id = 'touch';
    root.hidden = true;
    root.innerHTML = `
      <div class="stick-base" hidden><div class="stick-knob"></div></div>
      <div class="tbtns">${BUTTONS.filter((b) => !TOP_IDS.has(b.id)).map(btnHtml).join('')}</div>
      <div class="tbtns-top">${BUTTONS.filter((b) => TOP_IDS.has(b.id)).map(btnHtml).join('')}</div>`;
    document.body.appendChild(root);
    this.root = root;
    this.base = root.querySelector<HTMLElement>('.stick-base')!;
    this.knob = root.querySelector<HTMLElement>('.stick-knob')!;

    root.addEventListener('pointerdown', (e) => this.down(e));
    root.addEventListener('pointermove', (e) => this.move(e));
    root.addEventListener('pointerup', (e) => {
      if (e.pointerId === this.fsPointer) {
        this.fsPointer = -1;
        toggleFullscreen();
      }
      this.up(e);
    });
    root.addEventListener('pointercancel', (e) => {
      if (e.pointerId === this.fsPointer) this.fsPointer = -1;
      this.up(e);
    });
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    // iOS Safari 의 확대(핀치) 제스처 막기
    document.addEventListener('gesturestart', (e) => e.preventDefault());
  }

  setVisible(v: boolean): void {
    if (this.root.hidden === !v) return;
    this.root.hidden = !v;
    if (!v) this.reset();
  }

  /** 조준 버튼 모양 (RC-103): 끔 '조준' · 견착 '견착'(켜짐) · 조준 '조준'(켜짐 + 진하게). main 이 조준을 끄면 매 프레임 맞춘다 */
  syncAim(): void {
    const b = this.root.querySelector<HTMLElement>('.t-aim');
    if (!b) return;
    const m = this.input.touchAim;
    b.classList.toggle('on', m > 0);
    b.classList.toggle('ads', m === 2);
    const label = m === 1 ? '견착' : '조준';
    if (b.textContent !== label) b.textContent = label;
  }

  private reset(): void {
    this.roles.clear();
    this.input.touchMove = { f: 0, r: 0 };
    this.input.touchFire = false;
    this.input.touchSprint = false;
    this.input.touchAim = 0;
    this.syncAim();
    this.base.hidden = true;
    for (const b of this.root.querySelectorAll('.tbtn.down')) b.classList.remove('down');
  }

  private down(e: PointerEvent): void {
    e.preventDefault();
    this.root.setPointerCapture?.(e.pointerId);
    const btn = (e.target as HTMLElement).closest<HTMLElement>('.tbtn');
    if (btn) {
      const id = btn.dataset.id;
      btn.classList.add('down');
      if (id === 'fire') {
        this.input.touchFire = true;
        this.input.pushAction('attack'); // 누를 때마다 주먹 한 번 (RC-055)
        this.roles.set(e.pointerId, { kind: 'fire', lx: e.clientX, ly: e.clientY });
        return;
      }
      if (id === 'fs') {
        this.fsPointer = e.pointerId;
        // 터치의 pointerdown 은 '사용자 동작'으로 치지 않아 전체 화면 요청이 거절된다 → pointerup 에서 (아래)
        setTimeout(() => btn.classList.remove('down'), 120);
        return;
      }
      if (id === 'swap') this.onSwap();
      else if (id === 'aim') {
        // RC-103: 끔 → 견착 → 조준 → 끔
        this.input.touchAim = (this.input.touchAim + 1) % 3;
        this.syncAim();
        return;
      } else if (id === 'shoulder') this.input.press(SHOULDER_TOGGLE);
      else {
        const key = BUTTONS.find((b) => b.id === id)?.key;
        if (key) this.input.press(key);
      }
      setTimeout(() => btn.classList.remove('down'), 120);
      return;
    }
    // 아래 무기 칸을 누르면 그 칸으로 (RC-057 — 세로 화면에서 '무기' 버튼 대신. 가로는 칸이 조이스틱 자리와 겹쳐 그대로 둠)
    const slotIdx = window.innerWidth < window.innerHeight ? this.slotAt(e.clientX, e.clientY) : -1;
    if (slotIdx >= 0) {
      this.input.press(`Digit${slotIdx + 1}`);
      return;
    }
    const usingStick = [...this.roles.values()].some((r) => r.kind === 'stick');
    if (e.clientX < window.innerWidth * 0.42 && !usingStick) {
      this.roles.set(e.pointerId, { kind: 'stick', ox: e.clientX, oy: e.clientY });
      this.base.hidden = false;
      this.base.style.left = `${e.clientX}px`;
      this.base.style.top = `${e.clientY}px`;
      this.knob.style.transform = 'translate(-50%, -50%)';
    } else {
      this.roles.set(e.pointerId, { kind: 'look', lx: e.clientX, ly: e.clientY });
    }
  }

  /** 화면 좌표가 아래 무기 칸(#slots .slot) 위면 그 칸 번호, 아니면 −1 */
  private slotAt(x: number, y: number): number {
    const slots = document.querySelectorAll<HTMLElement>('#slots .slot');
    for (let i = 0; i < slots.length; i++) {
      const r = slots[i]!.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top - 4 && y <= r.bottom + 4) return i;
    }
    return -1;
  }

  private move(e: PointerEvent): void {
    const r = this.roles.get(e.pointerId);
    if (!r) return;
    e.preventDefault();
    if (r.kind === 'stick') {
      let dx = e.clientX - r.ox;
      let dy = e.clientY - r.oy;
      const len = Math.hypot(dx, dy);
      if (len > STICK_R) {
        dx *= STICK_R / len;
        dy *= STICK_R / len;
      }
      const mag = Math.min(1, len / STICK_R);
      // 아주 조금 움직인 건 무시 (손가락 떨림)
      const dead = mag < 0.15;
      this.input.touchMove = dead ? { f: 0, r: 0 } : { f: -dy / STICK_R, r: dx / STICK_R };
      this.input.touchSprint = mag >= SPRINT_AT;
      this.base.classList.toggle('sprint', this.input.touchSprint);
      this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    } else {
      const k = LOOK_SENS * settings.touch * this.input.lookScale;
      this.input.look((e.clientX - r.lx) * k, (e.clientY - r.ly) * k);
      r.lx = e.clientX;
      r.ly = e.clientY;
    }
  }

  private up(e: PointerEvent): void {
    const r = this.roles.get(e.pointerId);
    if (!r) return;
    this.roles.delete(e.pointerId);
    if (r.kind === 'stick') {
      this.input.touchMove = { f: 0, r: 0 };
      this.input.touchSprint = false;
      this.base.hidden = true;
      this.base.classList.remove('sprint');
    } else if (r.kind === 'fire') {
      this.input.touchFire = false;
      this.root.querySelector('.t-fire')?.classList.remove('down');
    }
  }
}
