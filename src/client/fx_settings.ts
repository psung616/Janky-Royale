/** 소리·손맛 설정 값과 검사 (RC-031) — settings.ts 가 저장·화면을 맡는다 */

export interface FxSettings {
  /** 전체 음량 0~1 */
  master: number;
  /** 효과음 음량 0~1 */
  sfx: number;
  /** 데미지 숫자 표시 (기본 꺼짐) */
  dmgNumbers: boolean;
  /** 카메라 흔들림 세기 0~1 (기본 0.5) */
  shake: number;
}

export const FX_DEFAULTS: FxSettings = { master: 0.8, sfx: 1, dmgNumbers: false, shake: 0.5 };

const unit = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d);

/** 저장된 값 검사 (틀린 값은 기본값) */
export function parseFx(raw: string | null): FxSettings {
  let o: Partial<FxSettings> = {};
  try {
    o = (JSON.parse(raw ?? '{}') ?? {}) as Partial<FxSettings>;
  } catch {
    o = {};
  }
  return {
    master: unit(o.master, FX_DEFAULTS.master),
    sfx: unit(o.sfx, FX_DEFAULTS.sfx),
    dmgNumbers: typeof o.dmgNumbers === 'boolean' ? o.dmgNumbers : FX_DEFAULTS.dmgNumbers,
    shake: unit(o.shake, FX_DEFAULTS.shake),
  };
}
