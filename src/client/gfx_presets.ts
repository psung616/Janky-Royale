/**
 * 화질 설정 (RC-027): 낮음/중간/높음 프리셋 + 개별 옵션. DOM 없이 숫자만 다뤄 테스트할 수 있다.
 * 저장·화면은 settings.ts, 렌더러 적용은 world.ts·lighting.ts.
 */
import * as THREE from 'three';

export type GfxPreset = 'low' | 'medium' | 'high';
export type ShadowMode = 'off' | 'on' | 'soft';
/** 그림 스타일 (RC-139, D-024): 툰(기본) · 예전 실사풍. 페이지를 열 때 정해진다 */
export type ArtStyle = 'toon' | 'classic';

export interface GfxSettings {
  /** 마지막으로 고른 프리셋. 개별 옵션을 바꾸면 custom */
  preset: GfxPreset | 'custom';
  shadows: ShadowMode;
  /** 렌더 해상도 배율 0.5~1 (기기 화소 배율 상한에 곱한다) */
  renderScale: number;
  /** 시야 거리(m): 안개가 다 덮는 거리 */
  viewDistance: number;
  /** 주변광 차폐(후처리) */
  ao: boolean;
  /** 톤매핑 노출 */
  exposure: number;
  /** FPS·드로우콜 표시 (디버그) */
  fps: boolean;
  /** 그림 스타일 — 프리셋과 상관없음, 바꾸면 새로고침 (RC-139) */
  style: ArtStyle;
  /** 외곽선 (RC-140): auto = 화질에 따라(높음 전체·중간 캐릭터·차·통·무기·낮음 가까운 캐릭터), off = 없음. 툰일 때만 */
  outline: 'auto' | 'off';
  /**
   * 캐릭터 모델: new = 외부 CC0 몸(기본, RC-172), old = 예전 기본 도형 캐릭터. 바꾸면 새로고침.
   * RC-171 까지의 저장값 `body` 는 읽지 않는다 — 화질만 만져도 'old' 가 같이 저장돼 있어 고른 것인지 알 수 없다
   */
  model: 'old' | 'new';
}

export const GFX_LIMITS = {
  renderScale: [0.5, 1] as const,
  viewDistance: [300, 700] as const,
  exposure: [0.8, 1.4] as const,
};

/** 기기 화소 배율(devicePixelRatio) 상한 — 프리셋으로만 정한다. 어떤 경우에도 1.5 를 넘지 않는다 */
export const PIXEL_RATIO_CAP: Record<GfxPreset, number> = { low: 1, medium: 1.25, high: 1.5 };

export function presetSettings(p: GfxPreset): GfxSettings {
  const base = { preset: p, renderScale: 1, exposure: 1.05, fps: false, style: 'toon' as ArtStyle, outline: 'auto' as const, model: 'new' as const };
  if (p === 'low') return { ...base, shadows: 'off', viewDistance: 350, ao: false };
  if (p === 'medium') return { ...base, shadows: 'on', viewDistance: 500, ao: false };
  // 주변광 차폐는 프리셋에서 뺐다 (RC-077 성능 점검: 내장 그래픽에서 57 → 23fps). 개별 옵션으로만 켠다
  return { ...base, shadows: 'soft', viewDistance: 650, ao: false };
}

/** 처음 값: 휴대폰 낮음, PC 중간 */
export const defaultPreset = (touch: boolean): GfxPreset => (touch ? 'low' : 'medium');

const clamp = (v: unknown, [lo, hi]: readonly [number, number], d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

/**
 * 저장값 읽기. raw = 새 저장값(JSON), legacy = RC-025 의 'high'/'low' 저장값 → 같은 이름 프리셋으로 이어받는다.
 */
export function parseGfx(raw: string | null, legacy: string | null, touch: boolean): GfxSettings {
  let o: Partial<GfxSettings> | null = null;
  try {
    o = raw ? (JSON.parse(raw) as Partial<GfxSettings>) : null;
  } catch {
    o = null;
  }
  const startPreset: GfxPreset = legacy === 'high' ? 'high' : legacy === 'low' ? 'low' : defaultPreset(touch);
  if (!o || typeof o !== 'object') return presetSettings(startPreset);
  const preset = o.preset === 'low' || o.preset === 'medium' || o.preset === 'high' || o.preset === 'custom' ? o.preset : startPreset;
  const d = presetSettings(preset === 'custom' ? startPreset : preset);
  return {
    preset,
    shadows: o.shadows === 'off' || o.shadows === 'on' || o.shadows === 'soft' ? o.shadows : d.shadows,
    renderScale: clamp(o.renderScale, GFX_LIMITS.renderScale, d.renderScale),
    viewDistance: clamp(o.viewDistance, GFX_LIMITS.viewDistance, d.viewDistance),
    // 이름 있는 프리셋은 프리셋 값 (예전 '높음' 저장값의 AO 켬을 이어받지 않게 — RC-077)
    ao: preset !== 'custom' ? d.ao : typeof o.ao === 'boolean' ? o.ao : d.ao,
    exposure: clamp(o.exposure, GFX_LIMITS.exposure, d.exposure),
    fps: typeof o.fps === 'boolean' ? o.fps : d.fps,
    style: o.style === 'classic' ? 'classic' : 'toon',
    outline: o.outline === 'off' ? 'off' : 'auto',
    model: o.model === 'old' ? 'old' : 'new',
  };
}

/** 개별 옵션이 어느 프리셋과 같으면 그 이름, 아니면 custom (노출·FPS 표시는 프리셋과 상관없음) */
export function matchPreset(s: GfxSettings): GfxPreset | 'custom' {
  for (const p of ['low', 'medium', 'high'] as const) {
    const q = presetSettings(p);
    if (q.shadows === s.shadows && q.renderScale === s.renderScale && q.viewDistance === s.viewDistance && q.ao === s.ao) return p;
  }
  return 'custom';
}

/** 렌더러에 적용할 실제 값 */
export interface QualityProfile {
  /** 렌더러 화소 배율 = min(기기 배율, 상한) × 렌더 배율 */
  pixelRatio: number;
  shadows: boolean;
  shadowType: THREE.ShadowMapType;
  shadowSize: number;
  /** 그림자 카메라 반경(m): 좁을수록 선명 */
  shadowRange: number;
  /** 하늘 환경맵(IBL) — 캐릭터·총 반사 */
  environment: boolean;
  /** 주변광 차폐 후처리 (EffectComposer) */
  ao: boolean;
  /** 캔버스 안티에일리어싱 (렌더러를 만들 때만 정해진다) */
  msaa: boolean;
  viewDistance: number;
  /** 구름 개수 */
  clouds: number;
  /** 풀숲·덤불 밀도 0~1 (RC-032) */
  foliage: number;
  /** 장식 소품 밀도 0~1 (RC-032) */
  props: number;
  /** 땅 텍스처 크기(px) — 경기 시작 때만 정해진다 */
  groundRes: number;
  exposure: number;
}

export function qualityProfile(s: GfxSettings, touch: boolean, devicePixelRatio = 1): QualityProfile {
  const capPreset: GfxPreset = s.preset === 'custom' ? (s.shadows === 'soft' || s.ao ? 'high' : s.shadows === 'on' ? 'medium' : 'low') : s.preset;
  const cap = PIXEL_RATIO_CAP[capPreset];
  const low = s.shadows === 'off' && !s.ao;
  return {
    pixelRatio: Math.min(devicePixelRatio || 1, cap) * s.renderScale,
    shadows: s.shadows !== 'off',
    // three r187 은 PCFSoftShadowMap 을 없애고 렌더 때 PCF 로 바꾼다 → 'soft' 로 두면 화질을 바꿀 때마다 type 이 달라 보여 재질을 다시 컴파일했음 (RC-096). '높음'은 그림자 해상도·범위로만 구분
    shadowType: THREE.PCFShadowMap,
    // 높음은 범위가 넓은 만큼 지도도 크게 → 한 칸이 중간(PC 2.4cm·휴대폰 4.9cm)보다 거칠지 않다 (RC-178)
    shadowSize: (touch ? 1024 : 2048) * (s.shadows === 'soft' ? 1.5 : 1),
    shadowRange: s.shadows === 'soft' ? 35 : 25,
    environment: !low,
    ao: s.ao,
    msaa: !low,
    viewDistance: s.viewDistance,
    clouds: low ? 6 : 14,
    foliage: low ? 0.4 : 1,
    props: low ? 0.5 : 1,
    groundRes: capPreset === 'high' && !touch ? 4096 : 2048,
    exposure: s.exposure,
  };
}
