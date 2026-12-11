/**
 * 로그인한 회원의 메인 화면 (전체 화면, RC-022).
 * 맨 위 가로 막대: 왼쪽에 게임 이름. 그 아래 왼쪽 사이드바: 맨 위 GAME START(노란색 강조) · 가운데 상점·AI 연구소(RC-110) · 맨 아래 설정·내 계정.
 * 오른쪽 칸에 고른 탭(상점·설정·내 계정)을 그린다. 처음엔 상점.
 */
import type { AccountProfile } from '../core/account.ts';
import { DATA } from '../core/data.ts';
import { authProfile, logout } from './auth.ts';
import { escapeHtml } from './hud.ts';
import { bindCrosshairControls, crosshairControlsHtml } from './crosshair.ts';
import { bindFullscreenControls, fsOffered, fullscreenButtonLabel, fullscreenControlsHtml, onFullscreenChange, toggleFullscreen } from './fullscreen.ts';
import { bindCameraControls, bindFxControls, bindGfxControls, bindSensControls, cameraControlsHtml, fxControlsHtml, gfxControlsHtml, sensControlsHtml } from './settings.ts';
import { coinText, earnHelp, mountShop } from './shop.ts';
import { mountAiLab } from './ai_lab.ts';
import { GAME_TITLE } from '../branding.ts';

export type HomeTab = 'shop' | 'ai' | 'settings' | 'account';

export interface HomeOptions {
  /** GAME START: 서버 접속 → 대기실 */
  onStart: () => void;
  /** 로그아웃 뒤 (게스트 첫 화면으로) */
  onLogout: () => void;
  /** 비밀번호 바꾸기 (메일 인증 화면으로) */
  onChangePassword: () => void;
  /** 설정 탭에 넣을 조작 안내 HTML (PC 키 / 휴대폰 터치) */
  controlsHtml: string;
  /** 설정 탭의 감도 종류 */
  sensKind: 'mouse' | 'touch';
  /** 화면에 보일 오류 (예: 서버 연결 실패) */
  error?: string;
}

/** 마지막으로 본 탭 (경기 뒤 돌아오면 그대로) */
let lastTab: HomeTab = 'shop';
/** 지금 칸의 정리 함수 (상점 3D 미리보기 해제) */
let cleanup: (() => void) | null = null;

function clearPane(): void {
  cleanup?.();
  cleanup = null;
}

export function showHome(root: HTMLElement, opts: HomeOptions): void {
  const me = authProfile();
  if (!me) return opts.onLogout();
  clearPane();
  root.innerHTML = `
    <div class="screen home">
      <header class="home-top"><span class="home-logo">${escapeHtml(GAME_TITLE)}</span>${fsOffered ? `<button type="button" class="home-fs" id="home-fs"><span class="fs-ico" aria-hidden="true"></span><span id="home-fs-label">${fullscreenButtonLabel()}</span></button>` : ''}</header>
      <aside class="sidebar">
        <button type="button" class="game-start" id="home-start"><span class="gs-text">GAME START</span></button>
        ${opts.error ? `<p class="error side-error">${escapeHtml(opts.error)}</p>` : ''}
        <nav class="side-mid">
          <button type="button" class="side-tab" data-tab="shop"><i>🛒</i><span>상점</span></button>
          <button type="button" class="side-tab" data-tab="ai"><i>🧠</i><span>AI 연구소</span></button>
        </nav>
        <nav class="side-bottom">
          <button type="button" class="side-tab" data-tab="settings"><i>⚙️</i><span>설정</span></button>
          <button type="button" class="side-tab" data-tab="account"><i>👤</i><span>내 계정</span><small id="side-nick">${escapeHtml(me.nickname)}</small></button>
        </nav>
      </aside>
      <main class="home-pane" id="home-pane"></main>
    </div>`;
  const pane = root.querySelector<HTMLElement>('#home-pane')!;
  // 입력 칸·슬라이더의 키가 게임 조작으로 가지 않게
  root.querySelector('.screen')!.addEventListener('keydown', (e) => e.stopPropagation());

  const select = (tab: HomeTab) => {
    lastTab = tab;
    clearPane();
    for (const b of root.querySelectorAll<HTMLButtonElement>('.side-tab')) b.classList.toggle('on', b.dataset.tab === tab);
    if (tab === 'shop') cleanup = mountShop(pane);
    else if (tab === 'ai') cleanup = mountAiLab(pane);
    else if (tab === 'settings') renderSettings(pane, opts);
    else renderAccount(pane, opts);
  };
  for (const b of root.querySelectorAll<HTMLButtonElement>('.side-tab')) b.onclick = () => select(b.dataset.tab as HomeTab);

  const fsBtn = root.querySelector<HTMLButtonElement>('#home-fs');
  if (fsBtn) {
    fsBtn.onclick = () => toggleFullscreen();
    onFullscreenChange(() => {
      const label = fsBtn.querySelector('#home-fs-label');
      if (label) label.textContent = fullscreenButtonLabel();
    }, fsBtn);
  }
  const start = root.querySelector<HTMLButtonElement>('#home-start')!;
  start.onclick = () => {
    start.disabled = true;
    clearPane();
    opts.onStart();
  };
  select(lastTab);
}

function renderSettings(pane: HTMLElement, opts: HomeOptions): void {
  pane.innerHTML = `
    <div class="settings">
      <header class="pane-head"><h2>설정</h2></header>
      <section class="card">
        <h3>전체 화면</h3>
        ${fullscreenControlsHtml()}
        <p class="note">주소창·탭 같은 브라우저 화면을 숨기고 게임만 보이게 해요. 경기 중에는 Esc 메뉴나 '게임 나가기' 옆 버튼으로도 켤 수 있어요.</p>
      </section>
      <section class="card">
        <h3>시점 감도</h3>
        ${sensControlsHtml(opts.sensKind)}
        <p class="note">값은 이 기기 브라우저에 저장됩니다. 경기 중에도 Esc 메뉴에서 바꿀 수 있어요.</p>
      </section>
      <section class="card">
        <h3>3인칭 카메라</h3>
        ${cameraControlsHtml()}
        <p class="note">우클릭을 누르고 있으면 견착(확대), 짧게 누르면 조준(가늠쇠) — 휴대폰은 '조준' 버튼을 누를 때마다 견착 → 조준 → 끔, 어깨 전환 키로 카메라를 왼쪽·오른쪽 어깨로 옮겨요. 경기 중에도 Esc 메뉴에서 바꿀 수 있어요.</p>
      </section>
      <section class="card">
        <h3>조준점</h3>
        ${crosshairControlsHtml()}
        <p class="note">모양·색·크기를 골라요. 가운데 빈 틈을 키우면 조준점 가운데의 적이 잘 보여요. 바로 적용되고 경기 중에도 Esc 메뉴에서 바꿀 수 있어요.</p>
      </section>
      <section class="card">
        <h3>소리·손맛</h3>
        ${fxControlsHtml()}
        <p class="note">전체·효과음 음량, 사격할 때 카메라 흔들림 세기, 맞힌 사람 머리 위 데미지 숫자(기본 꺼짐). 바로 적용돼요.</p>
      </section>
      <section class="card">
        <h3>그래픽</h3>
        ${gfxControlsHtml()}
        <p class="note">고화질: 부드러운 그림자·하늘 반사·선명한 해상도. 저사양: 그림자와 반사를 끄고 해상도를 낮춰 느린 PC·휴대폰에서도 부드럽게. 바로 적용되고, 가장자리 매끄럽게(안티앨리어싱)는 새로고침 뒤 반영돼요.</p>
      </section>
      <section class="card">
        <h3>조작법</h3>
        ${opts.controlsHtml}
      </section>
    </div>`;
  bindSensControls(pane);
  bindGfxControls(pane);
  bindCameraControls(pane);
  bindFxControls(pane);
  bindCrosshairControls(pane);
  bindFullscreenControls(pane);
}

/** 내 경기 기록 (RC-040) */
function statsHtml(s: AccountProfile['stats']): string {
  if (!s) return '';
  if (s.games === 0) return '<section class="card"><h3>내 기록</h3><p class="note">아직 경기 기록이 없어요. 로그인한 채로 한 판 하면 쌓입니다.</p></section>';
  const rate = Math.round((s.wins / s.games) * 100);
  return `
      <section class="card">
        <h3>내 기록</h3>
        <dl class="info">
          <dt>판수</dt><dd>${s.games}판</dd>
          <dt>1등</dt><dd>${s.wins}번 (${rate}%)</dd>
          <dt>10위 안</dt><dd>${s.top10}번</dd>
          <dt>처치</dt><dd>${s.kills} (판당 ${(s.kills / s.games).toFixed(1)})</dd>
          <dt>최고 순위</dt><dd>${s.bestPlacement}위</dd>
        </dl>
      </section>`;
}

function renderAccount(pane: HTMLElement, opts: HomeOptions): void {
  const me = authProfile();
  if (!me) return opts.onLogout();
  const eco = DATA.economy;
  pane.innerHTML = `
    <div class="account">
      <header class="pane-head"><h2>내 계정</h2></header>
      <section class="card">
        <dl class="info">
          <dt>닉네임</dt><dd>${escapeHtml(me.nickname)}</dd>
          <dt>아이디</dt><dd>${escapeHtml(me.loginId)}</dd>
          <dt>이메일</dt><dd>${escapeHtml(me.email)}</dd>
          <dt>${escapeHtml(eco.currency.name)}</dt><dd class="coin">${coinText(me.coins)}</dd>
          <dt>장착 스킨</dt><dd>${escapeHtml(eco.skins[me.skin]?.name ?? '')}</dd>
          <dt>가진 스킨</dt><dd>${me.skins.length} / ${Object.keys(eco.skins).length}</dd>
        </dl>
        <p class="note">💡 ${escapeHtml(eco.currency.name)} 얻는 법: ${escapeHtml(earnHelp())}</p>
      </section>
      ${statsHtml(me.stats)}
      <section class="card row-actions">
        <button type="button" class="ghost" id="acc-pw">비밀번호 바꾸기</button>
        <button type="button" class="ghost danger-ghost" id="acc-logout">로그아웃</button>
      </section>
    </div>`;
  pane.querySelector<HTMLButtonElement>('#acc-pw')!.onclick = () => {
    clearPane();
    opts.onChangePassword();
  };
  pane.querySelector<HTMLButtonElement>('#acc-logout')!.onclick = async () => {
    clearPane();
    await logout();
    opts.onLogout();
  };
}
