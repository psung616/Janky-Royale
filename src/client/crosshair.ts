/**
 * 조준점 고르기 (RC-060, 사용자: "조준점도 여러 개 고를 수 있게 — 지금 조준점은 적군이 잘 안 보인다").
 * 모양 6가지 · 색 6가지 · 크기 · 가운데 빈 틈 · 굵기 · 검은 테두리. 이 기기 브라우저에 저장(localStorage).
 * 화면의 #crosshair 안에 SVG 를 그린다. 벽에 막혀 조준점 방향으로 못 쏠 때(.blocked)는 색만 빨강으로 바뀐다(style.css).
 */
import { checkRow, helpTip } from './help_tip.ts';
export const CROSSHAIR_STYLES = [
  { id: 'cross', label: '십자' },
  { id: 'crossdot', label: '십자+점' },
  { id: 'dot', label: '점' },
  { id: 'circle', label: '원' },
  { id: 'tee', label: 'T자' },
  { id: 'chevron', label: '꺾쇠' },
] as const;
export type CrosshairStyle = (typeof CROSSHAIR_STYLES)[number]['id'];

export const CROSSHAIR_COLORS = [
  { id: 'green', label: '초록', hex: '#4dff6a' },
  { id: 'white', label: '흰색', hex: '#ffffff' },
  { id: 'yellow', label: '노랑', hex: '#ffe14d' },
  { id: 'cyan', label: '하늘', hex: '#4de8ff' },
  { id: 'magenta', label: '분홍', hex: '#ff4dd8' },
  { id: 'orange', label: '주황', hex: '#ff9f1a' }, // 빨강은 '벽에 막힘' 표시라 고를 수 없게 (RC-060)
] as const;
export type CrosshairColor = (typeof CROSSHAIR_COLORS)[number]['id'];

export interface CrosshairSettings {
  style: CrosshairStyle;
  color: CrosshairColor;
  /** 크기 배율 */
  size: number;
  /** 가운데 빈 틈(px) — 클수록 조준점 가운데의 적이 잘 보인다 */
  gap: number;
  /** 선 굵기(px) */
  thickness: number;
  /** 검은 테두리 (밝은 하늘·풀밭에서도 잘 보이게) */
  outline: boolean;
}

export const CROSSHAIR_LIMITS = { size: [0.6, 1.8], gap: [0, 12], thickness: [0.5, 3] } as const;
/**
 * 기본값: 가운데를 비운 초록 십자. RC-150(사용자 요청 "조준점 전체적으로 더 가늘게, 까만 테두리 없게") 부터 굵기 1px·테두리 없음
 * (예전 기본 2px + 검은 테두리, 그 전 흰 십자는 가운데가 막혀 적이 가려졌다)
 */
export const DEFAULT_CROSSHAIR: CrosshairSettings = { style: 'cross', color: 'green', size: 1, gap: 5, thickness: 1, outline: false };

/** RC-150 에 키를 바꿈 — 예전 키(OLD_KEY)의 값은 한 번 옮기며 굵기 절반·테두리 끔 */
const KEY = 'janky_royale.crosshair2';
const OLD_KEY = 'janky_royale.crosshair';

/** 예전 저장값 → 새 설정 (모양·색·크기·틈은 그대로, 굵기 절반·테두리 끔) */
export function migrateCrosshair(old: string | null): CrosshairSettings {
  const s = parseCrosshair(old);
  if (old === null) return s;
  // 예전 굵기 범위는 1~4 — 새 범위(최대 3)로 자르기 전에 절반으로
  let raw = 2;
  try {
    const t = (JSON.parse(old) as { thickness?: unknown }).thickness;
    if (typeof t === 'number' && Number.isFinite(t)) raw = Math.min(4, Math.max(1, Math.round(t)));
  } catch {
    /* 망가진 값은 예전 기본 2px */
  }
  return parseCrosshair(JSON.stringify({ ...s, thickness: raw / 2, outline: false }));
}

function loadCrosshair(): CrosshairSettings {
  if (typeof localStorage === 'undefined') return parseCrosshair(null);
  try {
    const now = localStorage.getItem(KEY);
    return now !== null ? parseCrosshair(now) : migrateCrosshair(localStorage.getItem(OLD_KEY));
  } catch {
    return parseCrosshair(null);
  }
}
const clamp = (v: unknown, [lo, hi]: readonly [number, number], def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);

/** 저장된 글자 → 설정 (모르는 값은 기본값) */
export function parseCrosshair(raw: string | null): CrosshairSettings {
  let o: Partial<CrosshairSettings> = {};
  try {
    o = raw ? (JSON.parse(raw) as Partial<CrosshairSettings>) : {};
  } catch {
    o = {};
  }
  const d = DEFAULT_CROSSHAIR;
  return {
    style: CROSSHAIR_STYLES.some((s) => s.id === o.style) ? o.style! : d.style,
    color: CROSSHAIR_COLORS.some((c) => c.id === o.color) ? o.color! : d.color,
    size: clamp(o.size, CROSSHAIR_LIMITS.size, d.size),
    gap: clamp(o.gap, CROSSHAIR_LIMITS.gap, d.gap),
    thickness: clamp(o.thickness, CROSSHAIR_LIMITS.thickness, d.thickness),
    outline: typeof o.outline === 'boolean' ? o.outline : d.outline,
  };
}

export const colorHex = (c: CrosshairColor): string => CROSSHAIR_COLORS.find((x) => x.id === c)?.hex ?? '#ffffff';

/**
 * 조준점 SVG. 색은 currentColor(→ #crosshair 의 color, 막히면 빨강), 테두리는 같은 모양을 검게 더 굵게 먼저 그린다.
 * 반환: { svg, px } — px = SVG 한 변 크기
 */
export function crosshairSvg(s: CrosshairSettings): { svg: string; px: number } {
  const arm = 7 * s.size; // 팔 길이
  const g = s.gap;
  const t = s.thickness;
  const reach = g + arm;
  const px = Math.ceil((reach + t + 3) * 2);
  // 홀수 굵기(1px 등)는 선 중심을 반 픽셀에 두어야 두 픽셀에 번지지 않고 또렷하다 (RC-150)
  const c = px / 2 + (Math.round(t) % 2 === 1 ? 0.5 : 0);
  const line = (x1: number, y1: number, x2: number, y2: number) => `<line x1="${(c + x1).toFixed(1)}" y1="${(c + y1).toFixed(1)}" x2="${(c + x2).toFixed(1)}" y2="${(c + y2).toFixed(1)}"/>`;
  const shapes: string[] = [];
  const dotR = Math.max(1, t * 0.8);
  let dot = false;
  switch (s.style) {
    case 'cross':
    case 'crossdot':
      shapes.push(line(0, -reach, 0, -g), line(0, g, 0, reach), line(-reach, 0, -g, 0), line(g, 0, reach, 0));
      dot = s.style === 'crossdot';
      break;
    case 'tee':
      shapes.push(line(0, g, 0, reach), line(-reach, 0, -g, 0), line(g, 0, reach, 0));
      break;
    case 'dot':
      dot = true;
      break;
    case 'circle':
      shapes.push(`<circle cx="${c}" cy="${c}" r="${(g + arm * 0.6).toFixed(1)}" fill="none"/>`);
      break;
    case 'chevron': {
      // 가운데 아래 '^' — 꼭짓점이 조준점, 가운데 위는 비어 있다
      const w = arm * 0.9;
      shapes.push(`<polyline points="${(c - w).toFixed(1)},${(c + w + g * 0.4).toFixed(1)} ${c},${(c + g * 0.4).toFixed(1)} ${(c + w).toFixed(1)},${(c + w + g * 0.4).toFixed(1)}" fill="none"/>`);
      break;
    }
  }
  const dotEl = (fill: string, extra: number) => (dot ? `<circle cx="${c}" cy="${c}" r="${(dotR + extra).toFixed(1)}" fill="${fill}" stroke="none"/>` : '');
  const body = shapes.join('');
  // 테두리: 양쪽 1.5px·진하게 (RC-096 — 회색 벽·밝은 하늘 위에서도 보이게, 예전 1px·.8)
  const outline = s.outline ? `<g stroke="rgba(0,0,0,.95)" stroke-width="${t + 3}" stroke-linecap="square">${body}</g>${dotEl('rgba(0,0,0,.95)', 1.5)}` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${px} ${px}">${outline}<g stroke="currentColor" stroke-width="${t}" stroke-linecap="square">${body}</g>${dotEl('currentColor', 0)}</svg>`;
  return { svg, px };
}

// ---- 저장·적용 (화면 전용) ----
export const crosshairSettings: CrosshairSettings = loadCrosshair();
const listeners = new Set<() => void>();

export function setCrosshair(patch: Partial<CrosshairSettings>): void {
  Object.assign(crosshairSettings, parseCrosshair(JSON.stringify({ ...crosshairSettings, ...patch })));
  try {
    localStorage.setItem(KEY, JSON.stringify(crosshairSettings));
  } catch {
    /* 저장 못 해도 이번 접속엔 적용 */
  }
  for (const f of listeners) f();
}

export function onCrosshairChange(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** el(#crosshair 또는 미리보기) 에 지금 설정을 그린다 */
export function applyCrosshair(el: HTMLElement | null, s: CrosshairSettings = crosshairSettings): void {
  if (!el) return;
  const { svg, px } = crosshairSvg(s);
  el.innerHTML = svg;
  el.style.width = `${px}px`;
  el.style.height = `${px}px`;
  el.style.color = colorHex(s.color);
}

/** 설정 화면 HTML (bindCrosshairControls 로 연결) */
export function crosshairControlsHtml(): string {
  const s = crosshairSettings;
  const styleBtns = CROSSHAIR_STYLES.map((st) => {
    const icon = crosshairSvg({ ...s, style: st.id, size: 0.8, gap: Math.min(s.gap, 4), outline: false }).svg;
    return `<button type="button" class="ch-style${st.id === s.style ? ' on' : ''}" data-style="${st.id}" title="${st.label}" style="color:${colorHex(s.color)}">${icon}<span>${st.label}</span></button>`;
  }).join('');
  const colorBtns = CROSSHAIR_COLORS.map((c) => `<button type="button" class="ch-color${c.id === s.color ? ' on' : ''}" data-color="${c.id}" title="${c.label}" style="--sw:${c.hex}" aria-label="${c.label}"></button>`).join('');
  const slider = (k: 'size' | 'gap' | 'thickness', label: string, step: number, fmt: (v: number) => string, help: string) =>
    `<div class="sens ch-row"><label for="ch-${k}">${label}</label><input type="range" id="ch-${k}" min="${CROSSHAIR_LIMITS[k][0]}" max="${CROSSHAIR_LIMITS[k][1]}" step="${step}" value="${s[k]}" /><output id="ch-${k}-out">${fmt(s[k])}</output>${helpTip(help)}</div>`;
  return `
    <div class="ch-settings">
      <div class="ch-top">
        <div class="ch-preview" aria-hidden="true"><i class="ch-dummy"></i><div class="ch-mark"></div></div>
        <div class="ch-pick">
          <div class="ch-styles">${styleBtns}</div>
          <div class="ch-colors">${colorBtns}${helpTip('조준점 모양과 색을 골라요. 바로 적용되고 왼쪽 그림에서 미리 볼 수 있어요.')}</div>
        </div>
      </div>
      ${slider('size', '크기', 0.1, (v) => `${v.toFixed(1)}×`, '조준점 전체 크기예요.')}
      ${slider('gap', '가운데 빈 틈', 1, (v) => `${v}px`, '조준점 가운데의 빈 틈이에요. 키우면 가운데 있는 적이 잘 보여요.')}
      ${slider('thickness', '굵기', 0.5, (v) => `${v}px`, '조준점 선 굵기예요.')}
      ${checkRow('ch-outline', '검은 테두리', s.outline, '밝은 곳에서도 조준점이 잘 보이게 검은 테두리를 둘러요.')}
      <button type="button" class="sens-reset" id="ch-reset">조준점 기본값</button>
    </div>`;
}

const FMT = { size: (v: number) => `${v.toFixed(1)}×`, gap: (v: number) => `${v}px`, thickness: (v: number) => `${v}px` } as const;

export function bindCrosshairControls(root: HTMLElement): void {
  const box = root.querySelector<HTMLElement>('.ch-settings');
  if (!box) return;
  const show = () => {
    const s = crosshairSettings;
    applyCrosshair(box.querySelector<HTMLElement>('.ch-mark'));
    for (const b of box.querySelectorAll<HTMLButtonElement>('.ch-style')) {
      b.classList.toggle('on', b.dataset.style === s.style);
      b.style.color = colorHex(s.color);
    }
    for (const b of box.querySelectorAll<HTMLButtonElement>('.ch-color')) b.classList.toggle('on', b.dataset.color === s.color);
    for (const k of ['size', 'gap', 'thickness'] as const) {
      box.querySelector<HTMLInputElement>(`#ch-${k}`)!.value = String(s[k]);
      box.querySelector<HTMLOutputElement>(`#ch-${k}-out`)!.textContent = FMT[k](s[k]);
    }
    box.querySelector<HTMLInputElement>('#ch-outline')!.checked = s.outline;
  };
  box.addEventListener('click', (e) => {
    const t = (e.target as Element).closest<HTMLElement>('[data-style], [data-color]');
    if (t?.dataset.style) setCrosshair({ style: t.dataset.style as CrosshairStyle });
    else if (t?.dataset.color) setCrosshair({ color: t.dataset.color as CrosshairColor });
    else return;
    show();
  });
  for (const k of ['size', 'gap', 'thickness'] as const) {
    box.querySelector<HTMLInputElement>(`#ch-${k}`)!.addEventListener('input', (e) => {
      setCrosshair({ [k]: Number((e.target as HTMLInputElement).value) });
      show();
    });
  }
  box.querySelector<HTMLInputElement>('#ch-outline')!.addEventListener('change', (e) => {
    setCrosshair({ outline: (e.target as HTMLInputElement).checked });
    show();
  });
  box.querySelector<HTMLButtonElement>('#ch-reset')!.addEventListener('click', () => {
    setCrosshair({ ...DEFAULT_CROSSHAIR });
    show();
  });
  show();
}
