// 설정 탭 (RC-118): 회원 메인 '설정'과 경기 중 Esc 메뉴가 같이 쓰는 위쪽 탭 4개 — 화면 | 조작 | 조준점 | 소리.
// 고른 탭은 노란 밑줄, 나머지 탭 내용은 숨긴다. 마지막에 고른 탭을 기억해 어디서 다시 열어도 그 탭부터.
import { closeHelpTip } from './help_tip.ts';
import { controlsBoxHtml } from './controls_help.ts';
import { bindCrosshairControls, crosshairControlsHtml } from './crosshair.ts';
import { bindFullscreenControls, fullscreenControlsHtml } from './fullscreen.ts';
import { bindCameraControls, bindFxControls, bindGfxControls, bindSensControls, cameraControlsHtml, fxControlsHtml, gfxControlsHtml, sensControlsHtml } from './settings.ts';

export type SettingsTab = 'screen' | 'control' | 'crosshair' | 'sound';

const TABS: { id: SettingsTab; label: string }[] = [
  { id: 'screen', label: '화면' },
  { id: 'control', label: '조작' },
  { id: 'crosshair', label: '조준점' },
  { id: 'sound', label: '소리' },
];

const TAB_KEY = 'janky_royale.settings_tab';

function savedTab(): SettingsTab {
  try {
    const v = localStorage.getItem(TAB_KEY);
    if (TABS.some((t) => t.id === v)) return v as SettingsTab;
  } catch {
    /* 저장소를 못 쓰는 브라우저 */
  }
  return 'screen';
}

export interface SettingsTabsOptions {
  sensKind: 'mouse' | 'touch';
  /** true = 탭 안을 카드(제목 있는 상자)로 나눔 — 회원 메인. false = 제목 없이 줄만 — Esc 메뉴 */
  cards: boolean;
}

function block(cards: boolean, title: string, body: string): string {
  return cards ? `<section class="card"><h3>${title}</h3>${body}</section>` : body;
}

export function settingsTabsHtml(o: SettingsTabsOptions): string {
  const cur = savedTab();
  const c = o.cards;
  const panes: Record<SettingsTab, string> = {
    screen: block(c, '전체 화면', fullscreenControlsHtml()) + block(c, '그래픽', gfxControlsHtml()),
    control:
      block(c, '시점 감도', sensControlsHtml(o.sensKind)) +
      block(c, '3인칭 카메라', cameraControlsHtml()) +
      // 조작법 (RC-120): 접는 상자 — 메인 설정·Esc 메뉴 모두
      (c ? `<section class="card">${controlsBoxHtml(o.sensKind === 'touch')}</section>` : controlsBoxHtml(o.sensKind === 'touch')),
    crosshair: block(c, '조준점', crosshairControlsHtml()),
    sound: block(c, '소리·손맛', fxControlsHtml()),
  };
  const bar = TABS.map(
    (t) =>
      `<button type="button" class="set-tab${t.id === cur ? ' on' : ''}" role="tab" data-set-tab="${t.id}" aria-selected="${t.id === cur}" tabindex="${t.id === cur ? 0 : -1}">${t.label}</button>`,
  ).join('');
  const body = TABS.map(
    (t) => `<div class="set-pane" role="tabpanel" data-set-pane="${t.id}"${t.id === cur ? '' : ' hidden'}>${panes[t.id]}</div>`,
  ).join('');
  return `<div class="set-tabs${c ? ' cards' : ''}"><div class="set-tabbar" role="tablist">${bar}</div>${body}</div>`;
}

/** 탭 전환 + 각 설정 연결 (root 안에 settingsTabsHtml 이 들어 있어야 함) */
export function bindSettingsTabs(root: HTMLElement): void {
  bindSensControls(root);
  bindGfxControls(root);
  bindCameraControls(root);
  bindFxControls(root);
  bindCrosshairControls(root);
  bindFullscreenControls(root);
  const wrap = root.querySelector<HTMLElement>('.set-tabs');
  if (!wrap) return;
  const btns = [...wrap.querySelectorAll<HTMLButtonElement>('.set-tab')];
  const select = (id: SettingsTab, focus = false): void => {
    closeHelpTip(); // 숨는 탭의 말풍선이 떠 있지 않게
    for (const b of btns) {
      const on = b.dataset.setTab === id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    }
    for (const p of wrap.querySelectorAll<HTMLElement>('.set-pane')) p.hidden = p.dataset.setPane !== id;
    try {
      localStorage.setItem(TAB_KEY, id);
    } catch {
      /* 저장소를 못 쓰는 브라우저 */
    }
  };
  for (const b of btns) {
    b.onclick = () => select(b.dataset.setTab as SettingsTab);
    b.onkeydown = (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      e.stopPropagation();
      const i = btns.indexOf(b);
      const n = btns[(i + (e.key === 'ArrowRight' ? 1 : btns.length - 1)) % btns.length];
      if (n) select(n.dataset.setTab as SettingsTab, true);
    };
  }
}
