/**
 * 사용자 설정 (브라우저에 저장): 마우스 감도·터치 감도 배율, 그래픽 품질.
 * 실제 회전량 = 기본값(input.ts / touch.ts) × 배율.
 */
import { isTouch } from './platform.ts';
import { CAMERA } from './camera_config.ts';
const KEYS = { mouse: 'janky_royale.mouse_sens', touch: 'janky_royale.touch_sens' } as const;
export type SensKind = keyof typeof KEYS;

export const SENS_MIN = 0.2;
export const SENS_MAX = 3;
const SENS_STEP = 0.05;

function load(kind: SensKind): number {
  const v = Number(localStorage.getItem(KEYS[kind]));
  return Number.isFinite(v) && v >= SENS_MIN && v <= SENS_MAX ? v : 1;
}

export const settings: Record<SensKind, number> = { mouse: load('mouse'), touch: load('touch') };

export function setSens(kind: SensKind, v: number): void {
  settings[kind] = Number(Math.max(SENS_MIN, Math.min(SENS_MAX, Math.round(v / SENS_STEP) * SENS_STEP)).toFixed(2));
  localStorage.setItem(KEYS[kind], String(settings[kind]));
}

/** 감도 슬라이더 HTML. 화면에 넣은 뒤 bindSensControls 로 연결한다 */
export function sensControlsHtml(kind: SensKind): string {
  const label = kind === 'mouse' ? '마우스 감도' : '터치 시점 감도';
  const v = settings[kind];
  return `
    <div class="sens">
      <label for="sens-${kind}">${label}</label>
      <input type="range" id="sens-${kind}" min="${SENS_MIN}" max="${SENS_MAX}" step="${SENS_STEP}" value="${v}" />
      <output id="sens-${kind}-out">${v.toFixed(2)}×</output>
      <button type="button" class="sens-reset" data-kind="${kind}" title="기본값(1.00×)으로">기본</button>
    </div>`;
}

export function bindSensControls(root: HTMLElement): void {
  for (const kind of ['mouse', 'touch'] as const) {
    const range = root.querySelector<HTMLInputElement>(`#sens-${kind}`);
    const out = root.querySelector<HTMLOutputElement>(`#sens-${kind}-out`);
    if (!range || !out) continue;
    const show = () => {
      range.value = String(settings[kind]);
      out.textContent = `${settings[kind].toFixed(2)}×`;
    };
    range.addEventListener('input', () => {
      setSens(kind, Number(range.value));
      out.textContent = `${settings[kind].toFixed(2)}×`;
    });
    // 슬라이더를 만지는 동안 키 입력(WASD·Space 등)이 게임으로 가지 않게
    range.addEventListener('keydown', (e) => e.stopPropagation());
    root.querySelector<HTMLButtonElement>(`.sens-reset[data-kind="${kind}"]`)?.addEventListener('click', () => {
      setSens(kind, 1);
      show();
    });
  }
}

// ---- 그래픽 품질 (RC-025) ----
/** high = 부드러운 그림자·환경맵·높은 해상도 / low = 저사양 PC·휴대폰용(그림자·환경맵 끔, 해상도 1배) */
export type GfxQuality = 'high' | 'low';
const GFX_KEY = 'janky_royale.gfx';
const GFX_LABEL: Record<GfxQuality, string> = { high: '고화질', low: '저사양' };

function loadGfx(): GfxQuality {
  const v = localStorage.getItem(GFX_KEY);
  if (v === 'high' || v === 'low') return v;
  return isTouch ? 'low' : 'high'; // 처음엔 휴대폰 = 저사양, PC = 고화질
}

let gfx: GfxQuality = loadGfx();
const gfxListeners = new Set<(q: GfxQuality) => void>();

export const gfxQuality = (): GfxQuality => gfx;

export function setGfxQuality(q: GfxQuality): void {
  if (q === gfx) return;
  gfx = q;
  localStorage.setItem(GFX_KEY, q);
  for (const f of gfxListeners) f(q);
}

/** 품질이 바뀌면 부른다. 돌려주는 함수로 해제 */
export function onGfxChange(f: (q: GfxQuality) => void): () => void {
  gfxListeners.add(f);
  return () => gfxListeners.delete(f);
}

/** 그래픽 품질 선택 HTML. 화면에 넣은 뒤 bindGfxControls 로 연결한다 */
export function gfxControlsHtml(): string {
  const btn = (q: GfxQuality) => `<button type="button" class="gfx-opt${gfx === q ? ' on' : ''}" data-gfx="${q}" aria-pressed="${gfx === q}">${GFX_LABEL[q]}</button>`;
  return `
    <div class="gfx">
      <span class="gfx-label">그래픽</span>
      <div class="gfx-opts" role="group" aria-label="그래픽 품질">${btn('high')}${btn('low')}</div>
    </div>`;
}

export function bindGfxControls(root: HTMLElement): void {
  const btns = root.querySelectorAll<HTMLButtonElement>('.gfx-opt');
  for (const b of btns) {
    b.addEventListener('click', () => {
      setGfxQuality(b.dataset.gfx as GfxQuality);
      for (const x of btns) {
        x.classList.toggle('on', x.dataset.gfx === gfx);
        x.setAttribute('aria-pressed', String(x.dataset.gfx === gfx));
      }
    });
  }
}

// ---- 카메라 (RC-026) ----
export interface CameraSettings {
  fov: number;
  distance: number;
  shoulder: number;
  /** 어깨 좌우 전환 키 (KeyboardEvent.code) */
  shoulderKey: string;
  /** 조준(우클릭) 중 감도를 시야각 비율만큼 낮춘다 */
  aimSensMatch: boolean;
}
const CAM_KEY = 'janky_royale.camera';
const camDefaults = (): CameraSettings => ({ fov: CAMERA.fov, distance: CAMERA.distance, shoulder: CAMERA.shoulder, shoulderKey: CAMERA.shoulderKey, aimSensMatch: true });
const clampTo = (v: unknown, [lo, hi]: readonly [number, number], d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

function loadCamera(): CameraSettings {
  const d = camDefaults();
  try {
    const o = JSON.parse(localStorage.getItem(CAM_KEY) ?? '{}') as Partial<CameraSettings>;
    return {
      fov: clampTo(o.fov, CAMERA.limits.fov, d.fov),
      distance: clampTo(o.distance, CAMERA.limits.distance, d.distance),
      shoulder: clampTo(o.shoulder, CAMERA.limits.shoulder, d.shoulder),
      shoulderKey: typeof o.shoulderKey === 'string' && /^[A-Za-z0-9]+$/.test(o.shoulderKey) ? o.shoulderKey : d.shoulderKey,
      aimSensMatch: typeof o.aimSensMatch === 'boolean' ? o.aimSensMatch : d.aimSensMatch,
    };
  } catch {
    return d;
  }
}

/** 지금 카메라 설정 (World·main 이 매 프레임 읽는다) */
export const cameraSettings: CameraSettings = loadCamera();

function saveCamera(): void {
  localStorage.setItem(CAM_KEY, JSON.stringify(cameraSettings));
}

/** 다른 기능이 쓰는 키 — 어깨 전환 키로 고를 수 없다 */
export const RESERVED_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space', 'KeyF', 'KeyE', 'KeyR', 'KeyH', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'KeyX', 'KeyM', 'KeyV', 'Escape', 'Tab', 'Enter']);

/** 키 코드를 사람이 읽는 글자로 (KeyQ → Q, Digit5 → 5) */
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

type CamNum = 'fov' | 'distance' | 'shoulder';
const CAM_SLIDERS: { k: CamNum; label: string; step: number; fmt: (v: number) => string }[] = [
  { k: 'fov', label: '시야각', step: 1, fmt: (v) => `${v.toFixed(0)}°` },
  { k: 'distance', label: '카메라 거리', step: 0.1, fmt: (v) => `${v.toFixed(1)}m` },
  { k: 'shoulder', label: '어깨 오프셋', step: 0.05, fmt: (v) => `${v.toFixed(2)}m` },
];

/** 카메라 설정 HTML (시야각·거리·어깨 오프셋 슬라이더, 어깨 전환 키, 조준 감도 맞춤). bindCameraControls 로 연결 */
export function cameraControlsHtml(): string {
  const rows = CAM_SLIDERS.map(({ k, label, step, fmt }) => {
    const [lo, hi] = CAMERA.limits[k];
    return `<div class="sens cam-row"><label for="cam-${k}">${label}</label><input type="range" id="cam-${k}" min="${lo}" max="${hi}" step="${step}" value="${cameraSettings[k]}" /><output id="cam-${k}-out">${fmt(cameraSettings[k])}</output></div>`;
  }).join('');
  return `
    <div class="cam-settings">
      ${rows}
      <div class="sens cam-row"><label>어깨 전환 키</label><button type="button" class="ghost cam-key" id="cam-key">${keyLabel(cameraSettings.shoulderKey)}</button><span class="cam-key-msg" id="cam-key-msg"></span></div>
      <label class="cam-check"><input type="checkbox" id="cam-aimsens" ${cameraSettings.aimSensMatch ? 'checked' : ''} /> 조준(우클릭) 중 감도를 시야각에 맞춰 낮추기</label>
      <button type="button" class="sens-reset" id="cam-reset">카메라 기본값</button>
    </div>`;
}

export function bindCameraControls(root: HTMLElement): void {
  const box = root.querySelector<HTMLElement>('.cam-settings');
  if (!box) return;
  box.addEventListener('keydown', (e) => e.stopPropagation());
  const show = () => {
    for (const { k, fmt } of CAM_SLIDERS) {
      box.querySelector<HTMLInputElement>(`#cam-${k}`)!.value = String(cameraSettings[k]);
      box.querySelector<HTMLOutputElement>(`#cam-${k}-out`)!.textContent = fmt(cameraSettings[k]);
    }
    box.querySelector<HTMLButtonElement>('#cam-key')!.textContent = keyLabel(cameraSettings.shoulderKey);
    box.querySelector<HTMLInputElement>('#cam-aimsens')!.checked = cameraSettings.aimSensMatch;
  };
  for (const { k, fmt } of CAM_SLIDERS) {
    const range = box.querySelector<HTMLInputElement>(`#cam-${k}`)!;
    range.addEventListener('input', () => {
      cameraSettings[k] = clampTo(Number(range.value), CAMERA.limits[k], cameraSettings[k]);
      box.querySelector<HTMLOutputElement>(`#cam-${k}-out`)!.textContent = fmt(cameraSettings[k]);
      saveCamera();
    });
  }
  box.querySelector<HTMLInputElement>('#cam-aimsens')!.addEventListener('change', (e) => {
    cameraSettings.aimSensMatch = (e.target as HTMLInputElement).checked;
    saveCamera();
  });
  // 키 바꾸기: 버튼을 누르고 다음에 누르는 키로. 다른 기능 키는 거절, Esc 는 취소
  const keyBtn = box.querySelector<HTMLButtonElement>('#cam-key')!;
  const msg = box.querySelector<HTMLElement>('#cam-key-msg')!;
  keyBtn.addEventListener('click', () => {
    keyBtn.textContent = '키를 누르세요…';
    msg.textContent = '';
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      window.removeEventListener('keydown', onKey, true);
      if (e.code !== 'Escape') {
        if (RESERVED_KEYS.has(e.code)) msg.textContent = `${keyLabel(e.code)} 는 다른 기능 키라 쓸 수 없어요`;
        else {
          cameraSettings.shoulderKey = e.code;
          saveCamera();
        }
      }
      keyBtn.textContent = keyLabel(cameraSettings.shoulderKey);
    };
    window.addEventListener('keydown', onKey, true);
  });
  box.querySelector<HTMLButtonElement>('#cam-reset')!.addEventListener('click', () => {
    Object.assign(cameraSettings, camDefaults());
    saveCamera();
    msg.textContent = '';
    show();
  });
}
