/**
 * 전체 화면 (RC-061): 주소창·탭 같은 브라우저 화면을 숨기고 게임만 보이게 한다.
 * - PC·안드로이드 Chrome: Fullscreen API (사용자가 누른 순간에만 켤 수 있다)
 * - 아이폰 Safari: 웹 페이지 전체 화면을 지원하지 않는다 → '홈 화면에 추가' 안내 (앱으로 실행하면 주소창이 없다)
 * - 홈 화면 앱(PWA)으로 실행 중이면 이미 전체 화면이라 버튼을 숨긴다
 */
import { isApp, isTouch } from './platform.ts';
import { GAME_TITLE } from '../branding.ts';
import { checkRow, helpTip } from './help_tip.ts';

type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitFullscreenEnabled?: boolean; webkitExitFullscreen?: () => void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };

const KEY = 'janky_royale.fullscreen_auto';
const doc = document as FsDoc;

/** 이 브라우저가 페이지 전체 화면을 지원하나 (아이폰 Safari 는 false) */
export function fsSupported(): boolean {
  return Boolean(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);
}

export function isFullscreen(): boolean {
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

/** 아이폰·아이패드 (아이패드 Safari 는 Mac 으로 보이므로 터치 지점 수로 가린다) */
export const isIos: boolean =
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** 전체 화면 버튼을 보일 필요가 있나: 이미 앱으로 실행 중이면 필요 없다 */
export const fsOffered: boolean = !isApp;

/** 경기에 들어갈 때 자동으로 전체 화면 (휴대폰 기본 켬, PC 기본 끔: PC 는 Esc 가 전체 화면도 풀어 버려 성가실 수 있다) */
export function loadAutoFullscreen(): boolean {
  try {
    const v = localStorage.getItem(KEY);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch {
    /* 저장소를 못 쓰는 환경 */
  }
  return isTouch;
}

export function saveAutoFullscreen(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* 무시 */
  }
}

/** 전체 화면 켜기. 반드시 클릭·터치 처리 안에서 불러야 한다 (브라우저 규칙) */
export function enterFullscreen(): boolean {
  if (isFullscreen()) return true;
  if (!fsSupported()) return false;
  const el = document.documentElement as FsEl;
  try {
    if (el.requestFullscreen) el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    else el.webkitRequestFullscreen?.();
  } catch {
    return false;
  }
  return true;
}

export function exitFullscreen(): void {
  if (!isFullscreen()) return;
  if (doc.exitFullscreen) doc.exitFullscreen().catch(() => {});
  else doc.webkitExitFullscreen?.();
}

/** 버튼용: 켜져 있으면 끄고, 꺼져 있으면 켠다. 지원하지 않으면 안내 창을 띄운다 */
export function toggleFullscreen(): void {
  if (isFullscreen()) return exitFullscreen();
  if (!enterFullscreen()) showFullscreenGuide();
}

/** 경기 들어갈 때 (사용자가 누른 순간): 자동 설정이 켜져 있으면 전체 화면 */
export function enterAutoFullscreen(): void {
  if (!fsOffered || !loadAutoFullscreen()) return;
  enterFullscreen();
}

/** 전체 화면 변화를 듣는 쪽: owner 가 있으면 그 요소가 화면에서 사라질 때 같이 지운다 */
const watchers = new Set<{ fn: (on: boolean) => void; owner?: Element }>();
let watching = false;
let lastState: boolean | null = null;

/** 전체 화면이 켜지고 꺼질 때. 문서 듣기는 하나만 두고(Safari 는 두 이벤트를 다 보내므로 상태가 바뀔 때만), 버튼마다 owner 를 넘기면 다시 그려질 때 쌓이지 않는다 */
export function onFullscreenChange(fn: (on: boolean) => void, owner?: Element): void {
  for (const w of watchers) if (w.owner && !w.owner.isConnected) watchers.delete(w);
  watchers.add({ fn, owner });
  if (watching) return;
  watching = true;
  const h = (): void => {
    const on = isFullscreen();
    if (on === lastState) return;
    lastState = on;
    for (const w of watchers) {
      if (w.owner && !w.owner.isConnected) watchers.delete(w);
      else w.fn(on);
    }
  };
  document.addEventListener('fullscreenchange', h);
  document.addEventListener('webkitfullscreenchange', h);
}

/** 지원하지 않는 브라우저에서 보여 줄 안내 (아이폰은 홈 화면에 추가) */
export function fullscreenGuideText(): string {
  if (isIos) {
    return `아이폰 Safari 는 웹 페이지 전체 화면을 지원하지 않아요. Safari 의 공유 버튼(네모에 위 화살표) → "홈 화면에 추가" 를 누른 뒤, 홈 화면에 생긴 ${GAME_TITLE} 아이콘으로 실행하면 주소창 없이 전체 화면으로 할 수 있어요. 카카오톡 같은 앱 안에서 열었다면 먼저 Safari 로 열어 주세요. (아이폰의 Chrome 도 전체 화면이 안 돼서 Safari 로 추가해야 해요)`;
  }
  return '이 브라우저는 전체 화면을 지원하지 않아요. Chrome 으로 열거나, 브라우저 메뉴의 "홈 화면에 추가"(앱 설치)로 실행해 보세요.';
}

export function showFullscreenGuide(): void {
  document.querySelector('.fs-guide')?.remove();
  const box = document.createElement('div');
  box.className = 'fs-guide';
  box.setAttribute('role', 'dialog');
  box.innerHTML = `<div class="fs-guide-card"><h3>전체 화면으로 하려면</h3><p></p><button type="button" class="primary">확인</button></div>`;
  box.querySelector('p')!.textContent = fullscreenGuideText();
  const close = (): void => box.remove();
  box.querySelector('button')!.addEventListener('click', close);
  box.addEventListener('click', (e) => {
    if (e.target === box) close();
  });
  document.body.appendChild(box);
}

/** 버튼 글자: 지금 상태의 반대 동작 */
export function fullscreenButtonLabel(): string {
  return isFullscreen() ? '전체 화면 끄기' : '전체 화면';
}

/** 설정 칸 (홈 설정·Esc 메뉴 공용) */
export function fullscreenControlsHtml(): string {
  if (!fsOffered) return '<div class="fs-settings"><p class="note">홈 화면 앱으로 실행 중이라 이미 전체 화면이에요.</p></div>';
  const auto = loadAutoFullscreen();
  const unsupported = !fsSupported();
  return `
    <div class="fs-settings">
      <div class="sens"><span>전체 화면</span><button type="button" class="fs-toggle">${fullscreenButtonLabel()}</button>${helpTip("주소창·탭 같은 브라우저 화면을 숨기고 게임만 보이게 해요. 경기 중에는 Esc 메뉴나 '게임 나가기' 옆 버튼으로도 켤 수 있어요.")}</div>
      ${unsupported ? '' : checkRow('fs-auto', '자동 전체 화면', auto, '켜 두면 경기에 들어갈 때 저절로 전체 화면이 돼요.', 'class="fs-auto-check"')}
      ${unsupported ? `<p class="note fs-note"></p>` : ''}
    </div>`;
}

export function bindFullscreenControls(root: HTMLElement): void {
  const box = root.querySelector<HTMLElement>('.fs-settings');
  if (!box) return;
  const btn = box.querySelector<HTMLButtonElement>('.fs-toggle');
  const note = box.querySelector<HTMLElement>('.fs-note');
  if (note) note.textContent = fullscreenGuideText();
  if (btn) {
    btn.onclick = () => toggleFullscreen();
    onFullscreenChange(() => (btn.textContent = fullscreenButtonLabel()), btn);
  }
  const chk = box.querySelector<HTMLInputElement>('.fs-auto-check');
  if (chk) chk.onchange = () => saveAutoFullscreen(chk.checked);
}
