/**
 * 상점 (메인 화면 오른쪽 칸에 들어간다 — home.ts): 경기로 모은 코인으로 랜덤 상자를 열어 스킨을 모으고 장착한다.
 * 왼쪽은 고른 스킨을 3D 로 돌려 보는 미리보기, 오른쪽은 랜덤 상자(RC-171)와 스킨 도감. 값·확률·목록은 data/economy.json.
 * 상자 결과·장착은 서버(/api/shop)가 정하고, 화면은 받은 결과를 보여 주기만 한다.
 */
import * as THREE from 'three';
import { DATA, type SkinDef, type SkinRarity } from '../core/data.ts';
import type { AccountProfile } from '../core/account.ts';
import { boxOdds, boxRefund } from '../core/economy.ts';
import { authProfile, equipSkin, openBox, refreshProfile } from './auth.ts';
import type { Sfx } from './sound.ts';
import { helpTip } from './help_tip.ts';
import { escapeHtml } from './hud.ts';
import { Humanoid } from './humanoid.ts';
import { applyQuality, qualityProfile, setupRenderer, studioLights } from './lighting.ts';
import { isTouch } from './platform.ts';
import { canvasMsaa, gfxSettings } from './settings.ts';
import { presetSettings } from './gfx_presets.ts';
import { bodiesReady, newBodyOn, preloadBodies } from './skinned_body.ts';

const ECO = DATA.economy;
const RARITY: Record<SkinRarity, string> = { common: '일반', rare: '희귀', epic: '영웅', legendary: '전설' };
/** 기본 스킨 미리보기 셔츠 색 (실제 경기에선 판마다 달라진다) */
const PREVIEW_COLOR = 0x3a8dff;

export const coinText = (n: number) => `${ECO.currency.icon} ${n.toLocaleString('ko-KR')}`;

/** 코인 얻는 법 (상점·메인 메뉴 안내) */
export function earnHelp(): string {
  const r = ECO.rewards;
  // 항목 안에서는 줄이 바뀌지 않게 (줄 바꿈 없는 공백)
  const nb = (s: string) => s.replace(/ /g, String.fromCharCode(160));
  const bonus = r.placementBonus.map((b) => nb(`${b.top === 1 ? '1위' : `${b.top}위 안`} +${b.coins}`)).join(' · ');
  return `${nb(`경기 참가 +${r.participation}`)} · ${nb(`처치 1명당 +${r.perKill}`)} (최대 ${r.maxKills}명) · 순위 보너스 ${bonus} · ${nb(`${r.minSurviveSec}초 이상 버텨야 지급`)}`;
}

/** 확률 안내: 등급마다 몇 %, 그 등급의 스킨 하나는 몇 % (서버의 뽑기와 같은 계산) */
export function oddsText(): string {
  const pct = (v: number) => `${(v * 100).toFixed(1).replace(/\.0$/, '')}%`;
  const rows = boxOdds(ECO).map((r) => `${RARITY[r.rarity]} ${pct(r.chance)} (${r.skins.length}종, 하나에 ${pct(r.chance / r.skins.length)})`);
  return `나올 확률 — ${rows.join(' · ')}. 이미 가진 것이 나오면 ${coinText(boxRefund(ECO))}을 돌려받아요. 현금 결제는 없고 경기로 모은 코인만 씁니다`;
}
/** 상자에서 나오는 스킨 (기본 스킨·확률 0 인 등급 빼고) */
const BOX_SKINS = new Set(boxOdds(ECO).flatMap((r) => r.skins));
const BOX_TOTAL = BOX_SKINS.size;
/** 열고 있는 상자 — 여는 중에 다른 탭에 갔다 와도 결과를 이어서 보여 준다 */
let opening: { who: string; result: ReturnType<typeof openBox> } | null = null;
/** 상자가 흔들리다 열리기까지 (ms) */
const SHAKE_MS = 1100;

/** 카드 그림: 스킨마다 3D 모델을 한 번 찍어 둔 이미지 (화면 밖 렌더러 하나로 찍고 바로 해제) */
const thumbs = new Map<string, string>();
export function skinThumbs(): Map<string, string> {
  if (thumbs.size > 0) return thumbs;
  const W = 240;
  const H = 400;
  let r: THREE.WebGLRenderer;
  try {
    r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch {
    return thumbs;
  }
  r.setSize(W, H, false);
  setupRenderer(r);
  // 카드는 한 번만 찍으니 저사양에서도 고화질로
  const prof = qualityProfile(presetSettings('high'), false, 1);
  applyQuality(r, prof);
  r.setPixelRatio(1);
  const scene = new THREE.Scene();
  studioLights(scene, r, prof);
  const cam = new THREE.PerspectiveCamera(19.5, W / H, 0.1, 20);
  // 대두(RC-144)가 카드 위로 잘리지 않게 조금 물러서 위를 봄
  cam.position.set(0, 1.04, 6.0);
  cam.lookAt(0, 0.94, 0);
  for (const [id, s] of Object.entries(ECO.skins)) {
    const h = new Humanoid(0, PREVIEW_COLOR, s);
    h.setLod(0);
    h.relaxed = true;
    h.setHeld('gun', null, '#5a5a56');
    for (let i = 0; i < 40; i++) h.animate(0.03, 0, 'ground'); // 총 든 자세가 다 잡힌 뒤에 찍는다 (한 번만 돌리면 팔이 내려간 채 총만 떠 있음)
    h.root.rotation.y = 0.55;
    scene.add(h.root);
    r.render(scene, cam);
    thumbs.set(id, r.domElement.toDataURL('image/png'));
    scene.remove(h.root);
  }
  r.dispose();
  r.forceContextLoss();
  return thumbs;
}

/** 3D 미리보기: 사람 모델을 천천히 돌린다(끌어서 돌릴 수도 있다) */
class Preview {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(24, 1, 0.1, 20);
  private readonly turntable = new THREE.Group();
  private human: Humanoid | null = null;
  private raf = 0;
  private last = performance.now();
  private spin = 0.35;
  private drag: { x: number } | null = null;
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const prof = qualityProfile(gfxSettings(), isTouch, window.devicePixelRatio);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: canvasMsaa(), alpha: true });
    setupRenderer(this.renderer);
    applyQuality(this.renderer, prof);
    studioLights(this.scene, this.renderer, prof);
    this.scene.add(this.turntable);
    this.camera.position.set(0, 1.08, 5.1);
    this.camera.lookAt(0, 0.94, 0);
    canvas.addEventListener('pointerdown', (e) => {
      this.drag = { x: e.clientX };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      this.turntable.rotation.y += (e.clientX - this.drag.x) * 0.012;
      this.drag.x = e.clientX;
    });
    const end = () => (this.drag = null);
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      if (!this.drag) this.turntable.rotation.y += this.spin * dt;
      this.human?.animate(dt, 0, 'ground');
      this.resize();
      this.renderer.render(this.scene, this.camera);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w === 0 || h === 0) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x === w && size.y === h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  show(skin: SkinDef): void {
    if (this.human) this.turntable.remove(this.human.root);
    this.human = new Humanoid(0, PREVIEW_COLOR, skin);
    this.human.setLod(0);
    this.human.relaxed = true;
    this.human.setHeld('gun', null, '#5a5a56');
    // 고를 때마다 앞쪽(살짝 비스듬히)부터 보여 준다
    this.turntable.rotation.y = 0.55;
    this.turntable.add(this.human.root);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

let preview: Preview | null = null;

/** 상점을 root 안에 그린다. 돌려주는 함수를 부르면 정리한다(3D 미리보기 해제) */
export function mountShop(root: HTMLElement, play: (s: Sfx) => void = () => {}): () => void {
  let profile = authProfile();
  if (!profile) return () => {};
  let selected = profile.skin;
  let busy = false;
  /** 지금 미리보기에 띄운 스킨 */
  let shown = '';

  root.innerHTML = `
    <div class="shop">
      <header class="pane-head">
        <h2>상점</h2>
        <div class="wallet" id="shop-wallet"></div>
      </header>
      <div class="shop-body">
        <section class="shop-preview">
          <canvas id="shop-canvas" aria-label="스킨 미리보기 (끌어서 돌리기)"></canvas>
          <div class="pv-info">
            <p class="pv-rarity" id="pv-rarity"></p>
            <h3 id="pv-name"></h3>
            <p class="pv-desc" id="pv-desc"></p>
            <button type="button" class="primary" id="pv-action"></button>
            <p class="error shop-msg" id="shop-msg" role="alert"></p>
          </div>
        </section>
        <section class="shop-right">
          <div class="shop-box">
            <span class="box-art" aria-hidden="true"></span>
            <div class="box-text"><b>랜덤 상자</b><small id="box-count"></small></div>
            <button type="button" class="primary" id="box-open"></button>
            ${helpTip(oddsText())}
          </div>
          <div class="shop-grid" id="shop-grid"></div>
        </section>
      </div>
      <div class="box-stage" id="box-stage" role="dialog" aria-label="랜덤 상자" aria-live="polite" hidden>
        <span class="box-art big" aria-hidden="true"></span>
        <div class="box-prize" id="box-prize"></div>
      </div>
      <footer class="shop-earn">${escapeHtml(ECO.currency.name)} 얻는 법 ${helpTip(earnHelp())}</footer>
    </div>`;
  const $ = (id: string) => root.querySelector<HTMLElement>(`#${id}`)!;
  preview?.dispose();
  preview = new Preview($('shop-canvas') as HTMLCanvasElement);

  const say = (msg: string, ok = false) => {
    $('shop-msg').textContent = msg;
    $('shop-msg').classList.toggle('ok', ok);
  };

  // 새 몸이면 모델이 온 뒤에 찍는다 (G3a) — 먼저 찍으면 카드가 예전 몸으로 남는다
  let mounted = true;
  const wait = newBodyOn() && !bodiesReady();
  let pics: ReadonlyMap<string, string> = wait ? new Map<string, string>() : skinThumbs();
  if (wait)
    void Promise.race([preloadBodies(), new Promise((r) => setTimeout(r, 8000))]).then(() => {
      if (!mounted) return;
      pics = new Map(skinThumbs());
      if (!bodiesReady()) thumbs.clear(); // 못 받아 예전 몸으로 찍은 것은 남기지 않음 — 다음에 열 때 다시
      render(profile!);
    });
  /** 상자 여는 화면: 흔들리다가 열리며 결과. 확인을 누르면 닫힌다 */
  const stage = $('box-stage');
  const reveal = (id: string, duplicate: boolean, refund: number) => {
    const s = ECO.skins[id]!;
    const img = pics.get(id);
    $('box-prize').innerHTML = `${img ? `<img src="${img}" alt="">` : ''}
      <p class="pv-rarity">${RARITY[s.rarity]}</p><h3>${escapeHtml(s.name)}</h3>
      <p class="box-note">${duplicate ? `이미 가진 스킨이에요 — ${coinText(refund)} 돌려받음` : '새 스킨!'}</p>
      <button type="button" class="primary" id="box-done">확인</button>`;
    stage.className = `box-stage open r-${s.rarity}`;
    play(duplicate ? 'drop' : s.rarity === 'common' ? 'rare' : 'firework');
    const close = () => (stage.hidden = true);
    $('box-done').onclick = close;
    $('box-done').focus();
  };
  const open = async () => {
    if (busy) return;
    busy = true;
    say('');
    stage.className = 'box-stage';
    $('box-prize').innerHTML = '';
    stage.hidden = false;
    render(profile!);
    opening ??= { who: profile!.loginId, result: openBox(ECO.box.price) };
    const [r] = await Promise.all([opening.result, new Promise((done) => setTimeout(done, SHAKE_MS))]);
    if (!mounted) return; // 다른 탭으로 갔음 — opening 이 남아 있어 돌아오면 이어서 보여 준다
    opening = null;
    busy = false;
    if (!r.ok) {
      stage.hidden = true;
      // 응답만 끊겼을 수 있다(서버에선 이미 열림) → 잔액·스킨을 새로 받는다
      profile = (await refreshProfile()) ?? profile;
      if (!mounted) return;
      render(profile!);
      return say(r.error);
    }
    profile = r.profile;
    selected = r.skin;
    render(profile);
    reveal(r.skin, r.duplicate, r.refund);
  };

  const render = (p: AccountProfile) => {
    $('shop-wallet').innerHTML = `${coinText(p.coins)} <small>${ECO.currency.name}</small>`;
    const mine = p.skins.filter((id) => BOX_SKINS.has(id)).length;
    const price = ECO.box.price;
    $('box-count').textContent = `${mine} / ${BOX_TOTAL} 모음`;
    const btn = $('box-open') as HTMLButtonElement;
    btn.textContent = mine >= BOX_TOTAL ? '모두 모음!' : p.coins < price ? `${coinText(price)} · ${price - p.coins} 부족` : `${coinText(price)} · 열기`;
    btn.disabled = busy || mine >= BOX_TOTAL || p.coins < price;
    btn.onclick = () => void open();
    $('shop-grid').innerHTML = Object.entries(ECO.skins)
      .map(([id, s]) => {
        const owned = p.skins.includes(id);
        const state = p.skin === id ? '<b class="sk-state on">장착 중</b>' : owned ? '<b class="sk-state">보유</b>' : '<b class="sk-state">🔒</b>';
        const img = pics.get(id);
        return `<button type="button" class="skin-card r-${s.rarity}${id === selected ? ' sel' : ''}${owned ? '' : ' locked'}" data-skin="${id}" title="${escapeHtml(s.name)} · ${RARITY[s.rarity]}${owned ? '' : ' · 아직 없음'}">
          ${img ? `<img src="${img}" alt="">` : ''}${state}<span class="sk-name">${escapeHtml(s.name)}</span></button>`;
      })
      .join('');
    for (const b of root.querySelectorAll<HTMLButtonElement>('.skin-card')) {
      b.onclick = () => {
        selected = b.dataset.skin!;
        say('');
        render(profile!);
      };
    }
    const s = ECO.skins[selected]!;
    if (shown !== selected) {
      shown = selected;
      preview?.show(s);
    }
    $('pv-rarity').className = `pv-rarity r-${s.rarity}`;
    $('pv-rarity').textContent = RARITY[s.rarity];
    $('pv-name').textContent = s.name;
    $('pv-desc').textContent = s.desc;
    const act = $('pv-action') as HTMLButtonElement;
    const owned = p.skins.includes(selected);
    act.textContent = p.skin === selected ? '장착 중' : owned ? '장착하기' : '상자에서 나와요';
    act.disabled = busy || p.skin === selected || !owned;
    act.onclick = async () => {
      if (busy) return;
      busy = true;
      act.disabled = true;
      const r = await equipSkin(selected);
      busy = false;
      if (r.ok) profile = r.profile;
      render(profile!);
      say(r.ok ? `${s.name} 장착 완료` : r.error, r.ok);
    };
  };

  render(profile);
  if (opening?.who === profile.loginId) void open();
  else opening = null;

  return () => {
    mounted = false;
    preview?.dispose();
    preview = null;
  };
}
