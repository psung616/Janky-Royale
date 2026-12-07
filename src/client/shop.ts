/**
 * 상점 화면 (전체 화면): 경기로 모은 코인으로 스킨을 사고 장착한다.
 * 왼쪽은 고른 스킨을 3D 로 돌려 보는 미리보기, 오른쪽은 스킨 목록. 가격·목록은 data/economy.json.
 * 실제 구매·장착은 서버(/api/shop)가 처리하고, 결과로 받은 프로필을 보여 준다.
 */
import * as THREE from 'three';
import { DATA, type SkinDef, type SkinRarity } from '../core/data.ts';
import type { AccountProfile } from '../core/account.ts';
import { authProfile, shopAction } from './auth.ts';
import { escapeHtml } from './hud.ts';
import { Humanoid } from './humanoid.ts';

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

/** 목록 카드의 작은 그림: 모자·셔츠·바지 색 */
function swatch(s: SkinDef): string {
  const shirt = s.shirt ?? 'linear-gradient(135deg,#e05a5a,#e0b05a,#5ab0e0,#8a5ae0)';
  const pants = s.pants ?? '#3d4450';
  const hat = s.hat === 'none' ? '' : `<i class="sw-hat sw-${s.hat}" style="background:${s.hatColor}"></i>`;
  return `<span class="swatch">${hat}<i class="sw-head"></i><i class="sw-shirt" style="background:${shirt}"></i><i class="sw-pants" style="background:${pants}"></i></span>`;
}

/** 3D 미리보기: 사람 모델을 천천히 돌린다(끌어서 돌릴 수도 있다) */
class Preview {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 20);
  private readonly turntable = new THREE.Group();
  private human: Humanoid | null = null;
  private raf = 0;
  private last = performance.now();
  private spin = 0.6;
  private drag: { x: number } | null = null;
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene.add(new THREE.HemisphereLight(0xfff4e0, 0x404a55, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(2, 4, 3);
    this.scene.add(sun);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(0.75, 40), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28 }));
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor, this.turntable);
    this.camera.position.set(0, 1.25, 4.2);
    this.camera.lookAt(0, 0.95, 0);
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
    this.human = new Humanoid(3, PREVIEW_COLOR, skin);
    this.turntable.add(this.human.root);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

let preview: Preview | null = null;

/** 상점을 root 에 그린다. back 은 '메인으로' 버튼 */
export function showShop(root: HTMLElement, back: () => void): void {
  let profile = authProfile();
  if (!profile) return back();
  let selected = profile.skin;
  let busy = false;
  /** 지금 미리보기에 띄운 스킨 */
  let shown = '';

  root.innerHTML = `
    <div class="screen shop">
      <header class="screen-head">
        <button type="button" class="ghost" id="shop-back">← 메인으로</button>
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
        <section class="shop-grid" id="shop-grid"></section>
      </div>
      <footer class="shop-earn">${ECO.currency.name} 얻는 법 — ${escapeHtml(earnHelp())}</footer>
    </div>`;
  const $ = (id: string) => root.querySelector<HTMLElement>(`#${id}`)!;
  preview?.dispose();
  preview = new Preview($('shop-canvas') as HTMLCanvasElement);
  root.querySelector('.screen')!.addEventListener('keydown', (e) => e.stopPropagation());

  const say = (msg: string, ok = false) => {
    $('shop-msg').textContent = msg;
    $('shop-msg').classList.toggle('ok', ok);
  };

  const render = (p: AccountProfile) => {
    $('shop-wallet').innerHTML = `${coinText(p.coins)} <small>${ECO.currency.name}</small>`;
    $('shop-grid').innerHTML = Object.entries(ECO.skins)
      .map(([id, s]) => {
        const owned = p.skins.includes(id);
        const state = p.skin === id ? '<b class="tag on">장착 중</b>' : owned ? '<b class="tag">보유</b>' : `<b class="price${p.coins < s.price ? ' short' : ''}">${coinText(s.price)}</b>`;
        return `<button type="button" class="skin-card r-${s.rarity}${id === selected ? ' sel' : ''}" data-skin="${id}">
          ${swatch(s)}<span class="sk-name">${escapeHtml(s.name)}</span><span class="sk-rarity">${RARITY[s.rarity]}</span>${state}</button>`;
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
    $('pv-rarity').textContent = RARITY[s.rarity];
    $('pv-rarity').className = `pv-rarity r-${s.rarity}`;
    $('pv-name').textContent = s.name;
    $('pv-desc').textContent = s.desc;
    const act = $('pv-action') as HTMLButtonElement;
    const owned = p.skins.includes(selected);
    if (p.skin === selected) {
      act.textContent = '장착 중';
      act.disabled = true;
    } else if (owned) {
      act.textContent = '장착하기';
      act.disabled = busy;
    } else if (p.coins < s.price) {
      act.textContent = `${coinText(s.price)} · ${s.price - p.coins} 부족`;
      act.disabled = true;
    } else {
      act.textContent = `${coinText(s.price)} 로 구매`;
      act.disabled = busy;
    }
    act.onclick = async () => {
      if (busy) return;
      busy = true;
      act.disabled = true;
      const buying = !owned;
      const r = await shopAction(buying ? 'buy' : 'equip', selected);
      busy = false;
      if (!r.ok) {
        render(profile!);
        return say(r.error);
      }
      profile = r.profile;
      // 사면 바로 장착까지
      if (buying) {
        const e = await shopAction('equip', selected);
        if (e.ok) profile = e.profile;
      }
      render(profile);
      say(buying ? `${s.name} 구매 완료! 바로 장착했습니다` : `${s.name} 장착 완료`, true);
    };
  };

  render(profile);

  $('shop-back').onclick = () => {
    preview?.dispose();
    preview = null;
    back();
  };
}
