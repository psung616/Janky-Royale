/**
 * 사용자 설정 (브라우저에 저장): 마우스 감도·터치 감도 배율.
 * 실제 회전량 = 기본값(input.ts / touch.ts) × 배율.
 */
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
