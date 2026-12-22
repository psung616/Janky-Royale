/**
 * 사용자 설정 (브라우저에 저장): 마우스 감도·터치 감도 배율, 그래픽 품질, 카메라, 소리·손맛.
 * 실제 회전량 = 기본값(input.ts / touch.ts) × 배율.
 */
import { checkRow, helpTip } from './help_tip.ts';
import { isTouch } from './platform.ts';
import { CAMERA } from './camera_config.ts';
import { parseFx, type FxSettings } from './fx_settings.ts';
import { setToonStyle, toonStyle } from './toon.ts';
import { setNewBody } from './skinned_body.ts';
import { GFX_LIMITS, matchPreset, parseGfx, presetSettings, type ArtStyle, type GfxPreset, type GfxSettings, type ShadowMode } from './gfx_presets.ts';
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

// ---- 조준 보조 개인 배율 (RC-114): 0 = 끄기, 1 = 어드민 기본 세기 그대로 ----
const AIM_ASSIST_KEY = 'janky_royale.aim_assist';
function loadAimAssist(): number {
  const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(AIM_ASSIST_KEY);
  const v = raw === null ? 1 : Number(raw);
  return Number.isFinite(v) && v >= 0 && v <= 1 ? v : 1;
}
let aimAssistMul = loadAimAssist();
/** 지금 조준 보조 개인 배율 (0~1) */
export const aimAssistSetting = (): number => aimAssistMul;
export function setAimAssist(v: number): void {
  aimAssistMul = Number(Math.max(0, Math.min(1, Math.round(v / 0.05) * 0.05)).toFixed(2));
  localStorage.setItem(AIM_ASSIST_KEY, String(aimAssistMul));
}
const aimAssistText = (v: number) => (v <= 0 ? '끔' : `${Math.round(v * 100)}%`);

/** 감도 슬라이더 HTML (+ 조준 보조 RC-114). 화면에 넣은 뒤 bindSensControls 로 연결한다 */
export function sensControlsHtml(kind: SensKind): string {
  const label = kind === 'mouse' ? '마우스 감도' : '터치 시점 감도';
  const v = settings[kind];
  return `
    <div class="sens">
      <label for="sens-${kind}">${label}</label>
      <input type="range" id="sens-${kind}" min="${SENS_MIN}" max="${SENS_MAX}" step="${SENS_STEP}" value="${v}" />
      <output id="sens-${kind}-out">${v.toFixed(2)}×</output>
      <button type="button" class="sens-reset" data-kind="${kind}" title="기본값(1.00×)으로">기본</button>
      ${helpTip(kind === 'mouse' ? '마우스를 움직일 때 시점이 도는 빠르기예요. 1.00× 가 기본이고, 이 기기 브라우저에 저장돼요.' : '화면 오른쪽을 끌 때 시점이 도는 빠르기예요. 1.00× 가 기본이고, 이 기기 브라우저에 저장돼요.')}
    </div>
    <div class="sens">
      <label for="aim-assist">조준 보조</label>
      <input type="range" id="aim-assist" min="0" max="1" step="0.05" value="${aimAssistMul}" />
      <output id="aim-assist-out">${aimAssistText(aimAssistMul)}</output>
      <button type="button" class="sens-reset" id="aim-assist-reset" title="기본값(100%)으로">기본</button>
      ${helpTip('총을 들고 조준점을 적 근처로 가져가면 조준이 적 몸통 쪽으로 살짝 끌려가고, 적 위에서는 시점이 느려져요. 견착·조준 중과 휴대폰에서는 더 세게 붙어요. 0% = 끔.')}
    </div>`;
}

export function bindSensControls(root: HTMLElement): void {
  {
    const range = root.querySelector<HTMLInputElement>('#aim-assist');
    const out = root.querySelector<HTMLOutputElement>('#aim-assist-out');
    if (range && out) {
      const show = () => {
        range.value = String(aimAssistMul);
        out.textContent = aimAssistText(aimAssistMul);
      };
      range.addEventListener('input', () => (setAimAssist(Number(range.value)), (out.textContent = aimAssistText(aimAssistMul))));
      range.addEventListener('keydown', (e) => e.stopPropagation());
      root.querySelector<HTMLButtonElement>('#aim-assist-reset')?.addEventListener('click', () => (setAimAssist(1), show()));
    }
  }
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

// ---- 화질 (RC-025 → RC-027 낮음/중간/높음 + 개별 옵션) ----
const GFX_KEY = 'janky_royale.gfx2';
/** RC-025 의 'high'/'low' 저장값 — 처음 한 번 이어받는다 */
const GFX_LEGACY_KEY = 'janky_royale.gfx';
const PRESET_LABEL: Record<GfxPreset, string> = { low: '낮음', medium: '중간', high: '높음' };
const SHADOW_LABEL: Record<ShadowMode, string> = { off: '끔', on: '켬', soft: '부드럽게' };

let gfx: GfxSettings = parseGfx(localStorage.getItem(GFX_KEY), localStorage.getItem(GFX_LEGACY_KEY), isTouch);
if (new URLSearchParams(location.search).has('fps')) gfx.fps = true;
// 성능 측정 모드 (RC-077): ?bench=high|medium|low 면 그 화질로 (저장하지 않음), FPS 표시 켬
{
  const b = new URLSearchParams(location.search).get('bench');
  if (b === 'low' || b === 'medium' || b === 'high') gfx = { ...presetSettings(b), exposure: gfx.exposure, fps: true, style: gfx.style, outline: gfx.outline, model: gfx.model };
  else if (b !== null) gfx.fps = true;
  // 원인 찾기용 개별 옵션 (예: ?bench=high&ao=0&shadows=on&rs=0.8) — 바꾸면 화질 이름은 custom
  const q = new URLSearchParams(location.search);
  if (b !== null) {
    const ao = q.get('ao');
    const sh = q.get('shadows');
    const rs = Number(q.get('rs'));
    if (ao === '0' || ao === '1') gfx.ao = ao === '1';
    if (sh === 'off' || sh === 'on' || sh === 'soft') gfx.shadows = sh;
    if (rs >= 0.5 && rs <= 1) gfx.renderScale = rs;
    // 그림 스타일 비교 (RC-139): &style=classic|toon
    if (ao !== null || sh !== null || q.has('rs')) gfx.preset = matchPreset(gfx);
  }
  const st = new URLSearchParams(location.search).get('style');
  if (st === 'toon' || st === 'classic') gfx.style = st;
  const ol = new URLSearchParams(location.search).get('outline');
  if (ol === 'auto' || ol === 'off') gfx.outline = ol;
}
/** 페이지를 열 때의 그림 스타일 — 재질은 만들 때 정해지므로 바꾸면 새로고침 (RC-139) */
const styleAtStart: ArtStyle = gfx.style;
setToonStyle(styleAtStart === 'toon');
// 캐릭터 모델 (RC-172 부터 새 몸이 기본): 주소 `?newbody`·`?oldbody` 는 이번 페이지만 (저장 안 함). 사람 모델은 만들 때 정해지므로 바꾸면 새로고침
const bodyQuery = new URLSearchParams(location.search);
const bodyAtStart: 'old' | 'new' = bodyQuery.has('oldbody') ? 'old' : bodyQuery.has('newbody') ? 'new' : gfx.model;
setNewBody(bodyAtStart === 'new');
export { toonStyle };
const gfxListeners = new Set<(s: GfxSettings) => void>();

/** 지금 화질 설정 (읽기 전용으로 쓴다) */
export const gfxSettings = (): GfxSettings => gfx;

export function setGfx(patch: Partial<GfxSettings>): void {
  const next = { ...gfx, ...patch };
  if (patch.preset === undefined) next.preset = matchPreset(next);
  gfx = next;
  localStorage.setItem(GFX_KEY, JSON.stringify(gfx));
  for (const f of gfxListeners) f(gfx);
}

export function setGfxPreset(p: GfxPreset): void {
  setGfx({ ...presetSettings(p), exposure: gfx.exposure, fps: gfx.fps, style: gfx.style, outline: gfx.outline, model: gfx.model });
}

/** 화질이 바뀌면 부른다. 돌려주는 함수로 해제 */
export function onGfxChange(f: (s: GfxSettings) => void): () => void {
  gfxListeners.add(f);
  return () => gfxListeners.delete(f);
}

/** 화질 설정 HTML (프리셋 버튼 + '자세히' 펼침: 그림자·해상도·시야 거리·주변광 차폐·노출·FPS). bindGfxControls 로 연결 */
export function gfxControlsHtml(): string {
  const btn = (p: GfxPreset) => `<button type="button" class="gfx-opt" data-gfx="${p}">${PRESET_LABEL[p]}</button>`;
  const sh = (m: ShadowMode) => `<button type="button" class="gfx-opt gfx-sh" data-sh="${m}">${SHADOW_LABEL[m]}</button>`;
  const [rs0, rs1] = GFX_LIMITS.renderScale;
  const [vd0, vd1] = GFX_LIMITS.viewDistance;
  const [ex0, ex1] = GFX_LIMITS.exposure;
  return `
    <div class="gfx sens">
      <span class="gfx-label">화질</span>
      <div class="gfx-pick"><div class="gfx-opts" role="group" aria-label="화질 프리셋">${btn('low')}${btn('medium')}${btn('high')}</div><span class="gfx-custom" hidden>사용자 지정</span></div>
      ${helpTip('낮음: 그림자·반사를 끄고 해상도를 낮춰 느린 PC·휴대폰에서도 부드럽게.\n높음: 부드러운 그림자·하늘 반사·선명한 해상도.\n바로 적용돼요. 아래 \'화질 자세히\'에서 하나씩 바꾸면 \'사용자 지정\'이 돼요.')}
    </div>
    <div class="gfx-row sens"><span>그림 스타일</span><div class="gfx-opts" role="group" aria-label="그림 스타일"><button type="button" class="gfx-opt gfx-st" data-st="toon">툰</button><button type="button" class="gfx-opt gfx-st" data-st="classic">예전</button></div>${helpTip('툰: 또렷한 명암·진한 색(기본).\n예전: 실사풍 그림(반사·부드러운 명암).\n바꾸면 새로고침 후 적용돼요.')}</div>
    <p class="gfx-st-note gfx-note" hidden>그림 스타일은 새로고침 후 적용돼요</p>
    <div class="gfx-row sens"><span>캐릭터 모델</span><div class="gfx-opts" role="group" aria-label="캐릭터 모델"><button type="button" class="gfx-opt gfx-bd" data-bd="new">새 몸</button><button type="button" class="gfx-opt gfx-bd" data-bd="old">예전</button></div>${helpTip('새 몸: 얼굴·손가락·옷이 있는 캐릭터(기본).\n예전: 단순한 도형 캐릭터 — 새 몸에 문제가 있을 때 고르세요.\n내 화면에서만 바뀌고(판정은 같음), 새로고침 후 적용돼요.')}</div>
    <p class="gfx-bd-note gfx-note" hidden>캐릭터 모델은 새로고침 후 적용돼요</p>
    <details class="gfx-more">
      <summary>화질 자세히</summary>
      <div class="gfx-row sens"><span>그림자</span><div class="gfx-opts" role="group" aria-label="그림자">${sh('off')}${sh('on')}${sh('soft')}</div>${helpTip('부드러울수록 보기 좋지만 무거워요. 느리면 끄세요.')}</div>
      <div class="sens"><label for="gfx-scale">렌더 해상도</label><input type="range" id="gfx-scale" min="${rs0}" max="${rs1}" step="0.05" /><output id="gfx-scale-out"></output>${helpTip('화면을 그리는 해상도예요. 낮추면 조금 흐려지지만 빨라져요.')}</div>
      <div class="sens"><label for="gfx-view">시야 거리</label><input type="range" id="gfx-view" min="${vd0}" max="${vd1}" step="25" /><output id="gfx-view-out"></output>${helpTip('먼 땅·건물을 어디까지 그릴지예요. 짧을수록 가벼워요.')}</div>
      <div class="sens"><label for="gfx-exp">밝기(노출)</label><input type="range" id="gfx-exp" min="${ex0}" max="${ex1}" step="0.05" /><output id="gfx-exp-out"></output>${helpTip('화면 전체 밝기예요.')}</div>
      ${checkRow('gfx-ao', '주변광 차폐', false, '구석·틈을 어둡게 해 입체감을 더하는 후처리예요. 매우 무거워서 외장 그래픽 카드용이에요.')}
      ${checkRow('gfx-outline', '외곽선', true, '툰 그림에서 물체 테두리에 검은 선을 그려요.\n높음: 화면의 모든 물체 · 중간: 캐릭터·차·통·무기(바닥 포함) · 낮음: 가까운 캐릭터만.')}
      ${checkRow('gfx-fps', 'FPS 표시', false, '화면 구석에 초당 프레임 수를 보여 줘요(성능 확인용).')}
      <p class="gfx-note" hidden>안티에일리어싱 변경은 새로고침 후 적용돼요</p>
    </details>`;
}

export function bindGfxControls(root: HTMLElement): void {
  const box = root.querySelector<HTMLElement>('.gfx')?.parentElement;
  if (!box) return;
  const q = <T extends Element>(sel: string) => box.querySelector<T>(sel)!;
  const scale = q<HTMLInputElement>('#gfx-scale');
  const view = q<HTMLInputElement>('#gfx-view');
  const exp = q<HTMLInputElement>('#gfx-exp');
  const ao = q<HTMLInputElement>('#gfx-ao');
  const fps = q<HTMLInputElement>('#gfx-fps');
  const outline = q<HTMLInputElement>('#gfx-outline');
  const show = () => {
    for (const b of box.querySelectorAll<HTMLButtonElement>('[data-gfx]')) {
      const on = b.dataset.gfx === gfx.preset;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    for (const b of box.querySelectorAll<HTMLButtonElement>('[data-sh]')) b.classList.toggle('on', b.dataset.sh === gfx.shadows);
    for (const b of box.querySelectorAll<HTMLButtonElement>('[data-st]')) b.classList.toggle('on', b.dataset.st === gfx.style);
    q<HTMLElement>('.gfx-st-note').hidden = gfx.style === styleAtStart;
    for (const b of box.querySelectorAll<HTMLButtonElement>('[data-bd]')) b.classList.toggle('on', b.dataset.bd === gfx.model);
    q<HTMLElement>('.gfx-bd-note').hidden = gfx.model === bodyAtStart;
    q<HTMLElement>('.gfx-custom').hidden = gfx.preset !== 'custom';
    scale.value = String(gfx.renderScale);
    q<HTMLOutputElement>('#gfx-scale-out').textContent = `${Math.round(gfx.renderScale * 100)}%`;
    view.value = String(gfx.viewDistance);
    q<HTMLOutputElement>('#gfx-view-out').textContent = `${gfx.viewDistance}m`;
    exp.value = String(gfx.exposure);
    q<HTMLOutputElement>('#gfx-exp-out').textContent = gfx.exposure.toFixed(2);
    ao.checked = gfx.ao;
    fps.checked = gfx.fps;
    outline.checked = gfx.outline !== 'off';
    q<HTMLElement>('.gfx-more .gfx-note').hidden = gfx.shadows === 'off' && !gfx.ao ? !msaaAtStart : msaaAtStart;
  };
  box.addEventListener('keydown', (e) => e.stopPropagation());
  for (const b of box.querySelectorAll<HTMLButtonElement>('[data-gfx]')) b.addEventListener('click', () => (setGfxPreset(b.dataset.gfx as GfxPreset), show()));
  for (const b of box.querySelectorAll<HTMLButtonElement>('[data-sh]')) b.addEventListener('click', () => (setGfx({ shadows: b.dataset.sh as ShadowMode }), show()));
  for (const b of box.querySelectorAll<HTMLButtonElement>('[data-st]')) b.addEventListener('click', () => (setGfx({ style: b.dataset.st as ArtStyle }), show()));
  for (const b of box.querySelectorAll<HTMLButtonElement>('[data-bd]')) b.addEventListener('click', () => (setGfx({ model: b.dataset.bd === 'new' ? 'new' : 'old' }), show()));
  scale.addEventListener('input', () => (setGfx({ renderScale: Number(scale.value) }), show()));
  view.addEventListener('input', () => (setGfx({ viewDistance: Number(view.value) }), show()));
  exp.addEventListener('input', () => (setGfx({ exposure: Number(exp.value) }), show()));
  ao.addEventListener('change', () => (setGfx({ ao: ao.checked }), show()));
  fps.addEventListener('change', () => (setGfx({ fps: fps.checked }), show()));
  outline.addEventListener('change', () => (setGfx({ outline: outline.checked ? 'auto' : 'off' }), show()));
  show();
}

/** 페이지를 열 때 캔버스 안티에일리어싱을 켰는지 (낮음이 아니면 켬) — 바뀌면 새로고침 안내 */
const msaaAtStart = !(gfx.shadows === 'off' && !gfx.ao);
export const canvasMsaa = (): boolean => msaaAtStart;

// ---- 카메라 (RC-026) ----
export interface CameraSettings {
  fov: number;
  distance: number;
  shoulder: number;
  /** 카메라 높이(회전 중심보다 더 올림) */
  lift: number;
  /** 왼쪽 어깨 시점 키 (KeyboardEvent.code) */
  shoulderKey: string;
  /** 오른쪽 어깨 시점 키 */
  shoulderRightKey: string;
  /** 조준(우클릭) 중 감도를 시야각 비율만큼 낮춘다 */
  aimSensMatch: boolean;
  /** 가방(인벤토리) 키 (F 단계, RC-070 — 기본 Tab) */
  bagKey: string;
}
/** 가방 키 기본값 */
export const BAG_KEY_DEFAULT = 'Tab';
/** 이 키로 고를 수 있나: 다른 기능 키는 안 되지만 가방 키는 Tab 도 된다 */
const keyOk = (code: unknown, bag = false): code is string => typeof code === 'string' && /^[A-Za-z0-9]+$/.test(code) && (!RESERVED_KEYS.has(code) || (bag && code === 'Tab'));
/** 다른 기능이 쓰는 키 — 어깨 시점 키로 고를 수 없다 */
export const RESERVED_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space', 'KeyF', 'KeyR', 'KeyH', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'KeyX', 'KeyG', 'KeyC', 'KeyZ', 'KeyM', 'KeyV', 'Escape', 'Tab', 'Enter']);
/** 터치 '어깨' 버튼이 보내는 가상 키: 좌우를 번갈아 바꾼다 */
export const SHOULDER_TOGGLE = 'ShoulderToggle';
const CAM_KEY = 'janky_royale.camera';
const camDefaults = (): CameraSettings => ({ fov: CAMERA.fov, distance: CAMERA.distance, shoulder: CAMERA.shoulder, lift: CAMERA.lift, shoulderKey: CAMERA.shoulderKey, shoulderRightKey: CAMERA.shoulderRightKey, aimSensMatch: true, bagKey: BAG_KEY_DEFAULT });
const clampTo = (v: unknown, [lo, hi]: readonly [number, number], d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

function loadCamera(): CameraSettings {
  const d = camDefaults();
  try {
    const o = JSON.parse(localStorage.getItem(CAM_KEY) ?? '{}') as Partial<CameraSettings>;
    return {
      fov: clampTo(o.fov, CAMERA.limits.fov, d.fov),
      distance: clampTo(o.distance, CAMERA.limits.distance, d.distance),
      shoulder: clampTo(o.shoulder, CAMERA.limits.shoulder, d.shoulder),
      lift: clampTo(o.lift, CAMERA.limits.lift, d.lift),
      shoulderKey: keyOk(o.shoulderKey) ? o.shoulderKey : d.shoulderKey,
      shoulderRightKey: keyOk(o.shoulderRightKey) ? o.shoulderRightKey : d.shoulderRightKey,
      bagKey: keyOk(o.bagKey, true) ? o.bagKey : d.bagKey,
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


/** 키 코드를 사람이 읽는 글자로 (KeyQ → Q, Digit5 → 5) */
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

type CamNum = 'fov' | 'distance' | 'shoulder' | 'lift';
const CAM_SLIDERS: { k: CamNum; label: string; step: number; fmt: (v: number) => string; help: string }[] = [
  { k: 'fov', label: '시야각', step: 1, fmt: (v) => `${v.toFixed(0)}°`, help: '카메라가 보는 넓이예요. 넓을수록 많이 보이지만 먼 것이 작아져요.' },
  { k: 'distance', label: '카메라 거리', step: 0.1, fmt: (v) => `${v.toFixed(1)}m`, help: '3인칭에서 캐릭터 뒤로 카메라가 떨어진 거리예요.' },
  { k: 'shoulder', label: '어깨 오프셋', step: 0.05, fmt: (v) => `${v.toFixed(2)}m`, help: '카메라를 캐릭터 어깨 옆으로 비킨 정도예요. 어깨 전환 키로 왼쪽·오른쪽을 바꿔요.' },
  { k: 'lift', label: '카메라 높이', step: 0.05, fmt: (v) => `+${v.toFixed(2)}m`, help: '카메라를 어깨 위로 올린 높이예요.' },
];

/** 카메라 설정 HTML (시야각·거리·어깨 오프셋 슬라이더, 어깨 전환 키, 조준 감도 맞춤). bindCameraControls 로 연결 */
export function cameraControlsHtml(): string {
  const rows = CAM_SLIDERS.map(({ k, label, step, fmt, help }) => {
    const [lo, hi] = CAMERA.limits[k];
    return `<div class="sens cam-row"><label for="cam-${k}">${label}</label><input type="range" id="cam-${k}" min="${lo}" max="${hi}" step="${step}" value="${cameraSettings[k]}" /><output id="cam-${k}-out">${fmt(cameraSettings[k])}</output>${helpTip(help)}</div>`;
  }).join('');
  return `
    <div class="cam-settings">
      ${rows}
      <div class="sens cam-row"><label>왼쪽 어깨 키</label><button type="button" class="ghost cam-key" id="cam-key-shoulderKey">${keyLabel(cameraSettings.shoulderKey)}</button>${helpTip('누르면 카메라가 왼쪽 어깨 뒤로 가요. 버튼을 누른 뒤 바꿀 키를 누르면 바뀌어요.')}</div>
      <div class="sens cam-row"><label>오른쪽 어깨 키</label><button type="button" class="ghost cam-key" id="cam-key-shoulderRightKey">${keyLabel(cameraSettings.shoulderRightKey)}</button>${helpTip('누르면 카메라가 오른쪽 어깨 뒤로 가요. 버튼을 누른 뒤 바꿀 키를 누르면 바뀌어요.')}</div>
      <div class="sens cam-row"><label>가방 키</label><button type="button" class="ghost cam-key" id="cam-key-bagKey">${keyLabel(cameraSettings.bagKey)}</button><span class="cam-key-msg" id="cam-key-msg"></span>${helpTip('경기 중 장비 목록(가방)을 여는 키예요. 버튼을 누른 뒤 바꿀 키를 누르면 바뀌어요.')}</div>
      ${checkRow('cam-aimsens', '조준 감도 맞춤', cameraSettings.aimSensMatch, '우클릭 견착·조준으로 화면이 확대되면, 확대된 만큼 시점 감도를 낮춰 같은 손 움직임으로 같은 만큼 겨누게 해요.')}
      <button type="button" class="sens-reset" id="cam-reset">카메라 기본값</button>
    </div>`;
}

const SHOULDER_KEYS = ['shoulderKey', 'shoulderRightKey', 'bagKey'] as const;

export function bindCameraControls(root: HTMLElement): void {
  const box = root.querySelector<HTMLElement>('.cam-settings');
  if (!box) return;
  box.addEventListener('keydown', (e) => e.stopPropagation());
  const show = () => {
    for (const { k, fmt } of CAM_SLIDERS) {
      box.querySelector<HTMLInputElement>(`#cam-${k}`)!.value = String(cameraSettings[k]);
      box.querySelector<HTMLOutputElement>(`#cam-${k}-out`)!.textContent = fmt(cameraSettings[k]);
    }
    for (const k of SHOULDER_KEYS) box.querySelector<HTMLButtonElement>(`#cam-key-${k}`)!.textContent = keyLabel(cameraSettings[k]);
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
  // 키 바꾸기: 버튼을 누르고 다음에 누르는 키로. 다른 기능 키는 거절, Esc 는 취소. 반대쪽 키와 같으면 서로 바꾼다
  const msg = box.querySelector<HTMLElement>('#cam-key-msg')!;
  for (const which of SHOULDER_KEYS) {
  const keyBtn = box.querySelector<HTMLButtonElement>(`#cam-key-${which}`)!;
  keyBtn.addEventListener('click', () => {
    keyBtn.textContent = '키를 누르세요…';
    msg.textContent = '';
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      window.removeEventListener('keydown', onKey, true);
      if (e.code !== 'Escape') {
        if (!keyOk(e.code, which === 'bagKey')) msg.textContent = `${keyLabel(e.code)} 는 다른 기능 키라 쓸 수 없어요`;
        else {
          // 다른 키 설정과 같으면 서로 바꾼다
          for (const other of SHOULDER_KEYS) if (other !== which && cameraSettings[other] === e.code) cameraSettings[other] = cameraSettings[which];
          cameraSettings[which] = e.code;
          saveCamera();
        }
      }
      show();
    };
    window.addEventListener('keydown', onKey, true);
  });
  }
  box.querySelector<HTMLButtonElement>('#cam-reset')!.addEventListener('click', () => {
    Object.assign(cameraSettings, camDefaults());
    saveCamera();
    msg.textContent = '';
    show();
  });
}

// ---- 소리·손맛 (RC-031) ----
const FX_KEY = 'janky_royale.fx';
/** 지금 소리·손맛 설정 (전체·효과음 음량, 데미지 숫자, 카메라 흔들림) */
export const fxSettings: FxSettings = parseFx(typeof localStorage === 'undefined' ? null : localStorage.getItem(FX_KEY));
const fxListeners: (() => void)[] = [];
/** 음량 등이 바뀌면 부른다 (sound 가 음량을 다시 맞춘다) */
export function onFxChange(fn: () => void): void {
  fxListeners.push(fn);
}
function saveFx(): void {
  localStorage.setItem(FX_KEY, JSON.stringify(fxSettings));
  for (const fn of fxListeners) fn();
}
/** 첫 화면 음소거 버튼 등에서 (RC-051) — 같은 저장 키 */
export function setFx(patch: Partial<FxSettings>): void {
  Object.assign(fxSettings, patch);
  saveFx();
}

const FX_SLIDERS: { k: 'master' | 'sfx' | 'music' | 'shake'; label: string; help: string }[] = [
  { k: 'master', label: '전체 음량', help: '모든 소리의 크기예요.' },
  { k: 'sfx', label: '효과음 음량', help: '총소리·발소리 같은 효과음 크기예요.' },
  { k: 'music', label: '배경음악 음량', help: '첫 화면·메인·대기실 음악 크기예요.' },
  { k: 'shake', label: '카메라 흔들림', help: '총을 쏘거나 맞을 때 화면이 흔들리는 세기예요. 0% = 흔들림 없음.' },
];

/** 소리·손맛 설정 HTML. bindFxControls 로 연결 */
export function fxControlsHtml(): string {
  const rows = FX_SLIDERS.map(
    ({ k, label, help }) =>
      `<div class="sens fx-row"><label for="fx-${k}">${label}</label><input type="range" id="fx-${k}" min="0" max="1" step="0.05" value="${fxSettings[k]}" /><output id="fx-${k}-out">${Math.round(fxSettings[k] * 100)}%</output>${helpTip(help)}</div>`,
  ).join('');
  return `
    <div class="fx-settings">
      ${rows}
      ${checkRow('fx-muted', '음소거', fxSettings.muted, '모든 소리를 꺼요. 음량을 움직이면 풀려요.')}
      ${checkRow('fx-dmg', '데미지 숫자 표시', fxSettings.dmgNumbers, '맞힌 적 머리 위에 준 피해량을 숫자로 띄워요. 기본은 꺼짐이에요.')}
    </div>`;
}

export function bindFxControls(root: HTMLElement): void {
  const box = root.querySelector<HTMLElement>('.fx-settings');
  if (!box) return;
  for (const { k } of FX_SLIDERS) {
    const range = box.querySelector<HTMLInputElement>(`#fx-${k}`)!;
    range.addEventListener('input', () => {
      fxSettings[k] = Math.max(0, Math.min(1, Number(range.value)));
      // 음량을 직접 움직이면 음소거는 풀린다 (첫 화면 🔇 를 누른 채 로그인해도 여기서 되돌릴 수 있게, RC-051)
      if (k !== 'shake' && fxSettings.muted) {
        fxSettings.muted = false;
        const m = box.querySelector<HTMLInputElement>('#fx-muted');
        if (m) m.checked = false;
      }
      box.querySelector<HTMLOutputElement>(`#fx-${k}-out`)!.textContent = `${Math.round(fxSettings[k] * 100)}%`;
      saveFx();
    });
  }
  box.querySelector<HTMLInputElement>('#fx-muted')!.addEventListener('change', (e) => {
    fxSettings.muted = (e.target as HTMLInputElement).checked;
    saveFx();
  });
  box.querySelector<HTMLInputElement>('#fx-dmg')!.addEventListener('change', (e) => {
    fxSettings.dmgNumbers = (e.target as HTMLInputElement).checked;
    saveFx();
  });
}
