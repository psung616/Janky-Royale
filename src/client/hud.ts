/**
 * DOM HUD: 체력·무기·소지품·자기장 안내·처치 기록·미니맵·전체 지도.
 */
import type { GameData } from '../core/data.ts';
import { traitDisplayName } from '../core/gear.ts';
import type { Item } from '../core/match.ts';
import { terrainAt, type MapData } from '../core/map.ts';
import type { ClientInfo, SelfState } from '../core/protocol.ts';
import { weaponIcon } from './hud_icons.ts';
import { KIND_COLOR } from './item_colors.ts';
import type { ItemKind } from '../core/match.ts';

/** 킬로그 (RC-030): 최대 줄 수 · 보이는 시간 · 사라지는 시간(초) */
export const FEED_MAX = 3;
export const FEED_LIFE = 6;
/** 킬로그 새 줄 사이 최소 간격 (RC-123 — 쉴 새 없이 흘러 읽기 어려움). 내 처치·죽음은 바로 */
export const FEED_GAP = 0.8;
/** 기다리는 줄이 이보다 많으면 오래된 것부터 버림 (밀려서 한참 뒤에 뜨지 않게) */
const FEED_QUEUE_MAX = 4;
export const FEED_FADE = 0.6;
/** 가운데 안내 한 줄이 보이는 시간(초) */
export const NOTICE_LIFE = 2;
/** 미니맵에 쓰는 지역 이름 최대 개수 */
export const MINI_LABELS = 3;

/** 미니맵(가운데 cx·cz, 반 폭 half) 안에 있는 지역 중 가까운 것 max 개 (RC-030) */
export function nearTowns<T extends { x: number; z: number }>(towns: readonly T[], cx: number, cz: number, half: number, max = MINI_LABELS): T[] {
  return towns
    .filter((t) => Math.abs(t.x - cx) < half && Math.abs(t.z - cz) < half)
    .map((t) => ({ t, d: (t.x - cx) ** 2 + (t.z - cz) ** 2 }))
    .sort((a, b) => a.d - b.d)
    .slice(0, max)
    .map((v) => v.t);
}

/** 킬로그 한 줄 내용 */
export interface KillLine {
  killer: string | null;
  victim: string;
  weaponId: string | null;
  weaponName: string;
  /** 내가 처치(kill)·내가 당함(death) — 눈에 띄게 */
  mine: 'kill' | 'death' | null;
  /** 머리를 맞혀 처치 (RC-056) */
  head?: boolean;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** 접속 환경 이모지: 🖥️ 컴퓨터 / 📱 모바일. 마우스를 올리면 웹·앱까지 보인다. 모르면(봇 등) 빈 글자 */
export function deviceIcon(ci: ClientInfo | undefined): string {
  if (!ci) return '';
  const mobile = ci.device === 'mobile';
  const label = `${mobile ? '모바일' : '컴퓨터'} · ${ci.kind === 'app' ? '앱' : '웹'}`;
  return `<span class="dev" title="${label}" aria-label="${label}">${mobile ? '📱' : '🖥️'}</span>`;
}

export const fmtTime = (sec: number) => {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export interface HudView {
  hp: number;
  me: SelfState | null;
  alive: number;
  /** 살아 있는 사람 수 (나머지는 봇) */
  aliveHumans: number;
  zoneStage: number;
  zoneTimer: number;
  outside: boolean;
  /** 자기장 밖일 때 안전 구역 방향(0 = 앞, +π/2 = 오른쪽)과 경계까지 거리 m (RC-123) */
  zoneDir?: { angle: number; dist: number } | null;
  centerMsg: string;
  prompt: string;
  /** 0~1, 진행 중이 아니면 null */
  progress: { label: string; k: number } | null;
}

interface MapDraw {
  px: number;
  pz: number;
  yaw: number;
  zone: { x: number; z: number; r: number; toX: number; toZ: number; toR: number };
  plane: { x0: number; z0: number; x1: number; z1: number; t: number } | null;
  /** 미니맵에 잠깐 보이는 적 (온김에 맞고감으로 맞힌 상대, RC-064) */
  marks?: { x: number; z: number }[];
  /** UFO 보급상자 떨어질 곳 (RC-072, 초록) */
  ufos?: { x: number; z: number }[];
}

export class Hud {
  private readonly root = $('hud');
  private readonly feed = $('feed');
  private readonly hit = $('hitmark');
  private readonly flash = $('damage-flash');
  private readonly mini = $<HTMLCanvasElement>('minimap');
  private readonly big = $<HTMLCanvasElement>('bigmap-canvas');
  private readonly bigWrap = $('bigmap');
  private mapImage: HTMLCanvasElement | null = null;
  private map: MapData | null = null;
  private hitTimer = 0;
  private flashTimer = 0;
  private readonly feedItems: { el: HTMLElement; life: number }[] = [];
  private readonly notice = $('notice');
  private noticeLife = 0;
  /** 손맛 (RC-031): 맞은 방향 호, 데미지 숫자, 처치 알림 */
  private readonly hitDir = $('hitdir');
  private readonly dirArcs: { el: HTMLElement; life: number }[] = [];
  private readonly dmgNums: { el: HTMLElement; x: number; y: number; z: number; life: number }[] = [];
  private readonly banner = $('kill-banner');
  private bannerLife = 0;
  private readonly lastHtml = new Map<HTMLElement, string>();

  /** 내용이 바뀐 경우에만 DOM 을 고친다 (매 프레임 innerHTML 재작성 방지) */
  private setHtml(el: HTMLElement, html: string): void {
    if (this.lastHtml.get(el) === html) return;
    this.lastHtml.set(el, html);
    el.innerHTML = html;
  }

  private readonly data: GameData;

  constructor(data: GameData) {
    this.data = data;
  }

  show(on: boolean): void {
    this.root.hidden = !on;
    if (!on) this.bigWrap.hidden = true;
  }

  toggleBigMap(): void {
    this.bigWrap.hidden = !this.bigWrap.hidden;
  }

  /** failed: 브라우저가 마우스 잠금을 거부함 (RC-091) → 끌어서 시점 돌리기 안내 */
  setLockHint(visible: boolean, failed = false): void {
    const el = $('lock-hint');
    el.hidden = !visible;
    const text = failed ? '마우스 잠금이 막혔습니다 — 다시 클릭하거나, 누른 채 끌어서 시점을 돌리세요' : '화면을 클릭하면 조작을 시작합니다';
    if (el.textContent !== text) el.textContent = text;
  }

  /** 경기 중 '나가기' 버튼 (마우스 잠금이 풀렸을 때만 보임) */
  /** showFs: '전체 화면' 버튼도 같이 (main 이 전체 화면을 쓸 수 있는지 판단해 넘김, RC-061) */
  setLeaveButton(visible: boolean, showFs = false): void {
    $('leave-btn').hidden = !visible;
    // 전체 화면 버튼도 같은 때 보인다 (홈 화면 앱이면 이미 전체 화면이라 안 보임 — main 이 showFs 로 알림)
    const fs = $('fs-btn');
    fs.hidden = !visible || !showFs; // 위치는 CSS #top-left 줄이 정한다 (RC-098)
  }

  setMap(map: MapData): void {
    this.map = map;
    for (const el of this.feedItems) el.el.remove();
    this.feedItems.length = 0;
    this.feedQueue.length = 0;
    this.feedWait = 0;
    const res = 640;
    const cv = document.createElement('canvas');
    cv.width = cv.height = res;
    const g = cv.getContext('2d')!;
    const s = res / map.size;
    const P = (v: number) => (v + map.half) * s;
    g.fillStyle = '#2f7fb8';
    g.fillRect(0, 0, res, res);
    g.fillStyle = '#6da84a';
    g.fillRect(2, 2, res - 4, res - 4);
    if (map.heights) g.drawImage(hillShade(map, res), 0, 0);
    for (const t of map.towns) {
      g.fillStyle = '#a99268';
      g.beginPath();
      g.arc(P(t.x), P(t.z), t.r * s, 0, Math.PI * 2);
      g.fill();
    }
    // 건물은 발자국 한 장으로 (조각이 많다). 높을수록 진하게
    for (const b of map.buildings) {
      g.fillStyle = b.h > 30 ? '#b9b1a0' : b.h > 12 ? '#d2cab6' : '#e8e0cc';
      g.fillRect(P(b.x - b.hw), P(b.z - b.hd), b.hw * 2 * s, b.hd * 2 * s);
    }
    for (const o of map.obstacles) {
      if (o.type === 'building' || o.type === 'barrel' || o.shape === 'ramp') continue;
      if (o.shape === 'box') {
        g.fillStyle = '#8a6a3a';
        g.fillRect(P(o.x - o.hw), P(o.z - o.hd), o.hw * 2 * s, o.hd * 2 * s);
      } else {
        // 나무는 옅게 (RC-093: 미니맵에서 진한 점들이 무엇인지 헷갈렸음 — 표시(보급·핑)와 구분)
        g.fillStyle = o.type === 'tree' ? 'rgba(46,96,40,0.55)' : 'rgba(141,141,134,0.8)';
        g.beginPath();
        g.arc(P(o.x), P(o.z), Math.max(1.2, (o.type === 'tree' ? 1.6 : o.r) * s), 0, Math.PI * 2);
        g.fill();
      }
    }
    // 지역 이름은 지도 그림에 새기지 않는다 (미니맵에서 확대되면 크고 흐려졌다) → 그릴 때마다 선명한 크기로 (RC-030)
    this.mapImage = cv;
  }

  update(v: HudView, dt: number): void {
    const items = this.data.items;
    $('alive').textContent = `생존 ${v.alive} (사람 ${v.aliveHumans} · 봇 ${v.alive - v.aliveHumans})${v.me ? ` · 처치 ${v.me.kills}` : ''}`;
    const zt = $('zone-info');
    zt.textContent = v.zoneStage === 0 ? `자기장 축소까지 ${fmtTime(v.zoneTimer)}` : v.zoneStage === 1 ? `자기장 축소 중 ${fmtTime(v.zoneTimer)}` : '';
    zt.classList.toggle('shrinking', v.zoneStage === 1);
    const ow = $('outside-warn');
    ow.hidden = !v.outside;
    if (v.outside && v.zoneDir) {
      // 안전 구역 방향 화살표 (RC-123)
      const arrow = ow.querySelector<HTMLElement>('.zarrow');
      const txt = ow.querySelector<HTMLElement>('.ztext');
      if (arrow) arrow.style.transform = `rotate(${v.zoneDir.angle}rad)`;
      const t = `자기장 밖 · 안전 구역까지 ${Math.max(1, Math.round(v.zoneDir.dist))}m`;
      if (txt && txt.textContent !== t) txt.textContent = t;
    }
    $('center-msg').textContent = v.centerMsg;
    // 안내 줄 (RC-099): 맨 앞 '[F]' 는 키 모양 칸으로
    const pr = $('prompt');
    if (pr.dataset.v !== v.prompt) {
      pr.dataset.v = v.prompt;
      const km = /^\[(\w+)\] /.exec(v.prompt);
      pr.innerHTML = km ? `<kbd>${km[1]}</kbd>${escapeHtml(v.prompt.slice(km[0].length))}` : escapeHtml(v.prompt);
      this.promptBox = null; // 크기는 이름표가 처음 필요할 때 한 번 잰다
    }
    pr.hidden = !v.prompt;

    const prog = $('progress');
    prog.hidden = !v.progress;
    if (v.progress) {
      (prog.firstElementChild as HTMLElement).style.width = `${Math.round(v.progress.k * 100)}%`;
      prog.lastElementChild!.textContent = v.progress.label;
    }

    const hpEl = $('hpbar');
    const hpK = Math.max(0, v.hp) / this.data.match.player.maxHp;
    (hpEl.firstElementChild as HTMLElement).style.width = `${hpK * 100}%`;
    hpEl.classList.toggle('low', hpK < 0.3);
    // 체력이 낮으면 화면 테두리가 은은하게 깜빡인다
    this.flash.classList.toggle('low-hp', !!v.me && hpK > 0 && hpK < 0.3);
    hpEl.lastElementChild!.textContent = `${Math.ceil(Math.max(0, v.hp))}`;

    const me = v.me;
    const slots = $('slots');
    const inv = $('inv');
    if (me) {
      this.setHtml(slots, me.weapons
        .map((w, i) => {
          if (!w) return `<div class="slot${i === me.slot ? ' on' : ''}"><b>${i + 1}</b><span class="empty">빈 칸</span></div>`;
          const def = items.weapons[w.id]!;
          // 병맛 탄약이 든 탄창(E 단계)은 탄 수 옆에 탄약 이름, 줄에 남은 병맛 탄약 수는 +n
          const q = me.ammoQ?.[def.ammo]?.length ?? 0;
          const mt = w.magTrait ? `<i style="color:${this.gearColor(w.magTrait, '#e8e8e8')}">${escapeHtml(traitDisplayName(this.data.gear, w.magTrait, ''))}</i>` : '';
          return `<div class="slot${i === me.slot ? ' on' : ''}"><b>${i + 1}</b><span style="color:${this.gearColor(w.trait, def.color)}">${escapeHtml(traitDisplayName(this.data.gear, w.trait, def.name))}</span><em>${mt}${w.mag}<small> / ${me.ammo[def.ammo]}${q ? ` +${q}` : ''}</small></em></div>`;
        })
        .join('') + this.meleeSlot(me));
      // 조끼·헬멧·신발 (RC-065): 특성 이름, 정상이 아니면 등급 색
      const wear = (base: string | undefined, trait: string | undefined, color: string) => (base ? `<b style="color:${this.gearColor(trait, color)}">${escapeHtml(traitDisplayName(this.data.gear, trait, base))}</b>` : '');
      const vest = me.armor ? wear(items.armor[me.armor]!.name, me.armorTrait, '#e8e8e8') : '';
      const helmet = me.helmet ? wear(this.data.gear.helmets[me.helmet]?.name, me.helmetTrait, '#e8e8e8') : '';
      const shoes = me.shoes ? wear(this.data.gear.shoes[me.shoes]?.name, me.shoesTrait, '#e8e8e8') : '';
      const armor = [helmet, vest, shoes].filter(Boolean).join(' · ') || '방어구 없음';
      // 정상 회복은 늘 보이고, 병맛 회복(특성 id 키, E 단계)은 가진 것만 등급 색으로
      const heals = [
        ...Object.entries(items.heals).map(([ref, h]) => `${h.name} ${me.heals[ref] ?? 0}`),
        ...Object.entries(me.heals)
          .filter(([k, n]) => n > 0 && !items.heals[k])
          .map(([k, n]) => `<b style="color:${this.gearColor(k, '#e8e8e8')}">${escapeHtml(traitDisplayName(this.data.gear, k, k))}</b> ${n}`),
      ].join(' · ');
      const ammo = Object.entries(items.ammo)
        .map(([ref, a]) => `${a.name} ${me.ammo[ref as 'light']}`)
        .join(' · ');
      this.setHtml(inv, `<span>${armor}</span><span>${heals} <kbd>H</kbd></span><span>${ammo}</span>`);
    } else {
      this.setHtml(slots, '');
      this.setHtml(inv, '');
    }
    // 내 상태가 없으면(죽음·관전) 빈 패널 대신 막대만 (RC-092)
    slots.parentElement!.classList.toggle('bare', !me);

    this.hitTimer -= dt;
    this.hit.style.opacity = this.hitTimer > 0 ? '1' : '0';
    this.flashTimer -= dt;
    this.flash.style.opacity = String(Math.max(0, this.flashTimer) * 2);
    for (let i = this.dirArcs.length - 1; i >= 0; i--) {
      const a = this.dirArcs[i]!;
      a.life -= dt;
      a.el.style.opacity = String(Math.max(0, Math.min(1, a.life / 0.5)));
      if (a.life <= 0) {
        a.el.remove();
        this.dirArcs.splice(i, 1);
      }
    }
    if (this.bannerLife > 0) {
      this.bannerLife -= dt;
      this.banner.style.opacity = String(Math.max(0, Math.min(1, this.bannerLife / 0.3)));
      if (this.bannerLife <= 0) this.banner.hidden = true;
    }
    if (this.noticeLife > 0) {
      this.noticeLife -= dt;
      this.notice.style.opacity = String(Math.max(0, Math.min(1, this.noticeLife / 0.4)));
      if (this.noticeLife <= 0) this.notice.hidden = true;
    }
    this.feedWait -= dt;
    if (this.feedWait <= 0 && this.feedQueue.length) {
      const q = this.feedQueue.shift()!;
      this.pushFeed(q.html, q.mine);
    }
    for (let i = this.feedItems.length - 1; i >= 0; i--) {
      const f = this.feedItems[i]!;
      f.life -= dt;
      if (f.life < FEED_FADE) f.el.style.opacity = String(Math.max(0, f.life / FEED_FADE));
      if (f.life <= 0) {
        f.el.remove();
        this.feedItems.splice(i, 1);
      }
    }
  }

  private meleeSlot(me: SelfState): string {
    const def = this.data.items.melee[me.melee ?? 'fists']!;
    const trait = me.melee ? me.meleeTrait : me.fistTrait;
    return `<div class="slot melee${me.slot === 2 ? ' on' : ''}"><b>3</b><span style="color:${this.gearColor(trait, def.color)}">${escapeHtml(traitDisplayName(this.data.gear, trait, def.name))}</span></div>`;
  }

  /** 병맛 장비 이름 색: 정상이면 원래 색, 아니면 등급 색 (RC-062) */
  private gearColor(trait: string | undefined, base: string): string {
    const t = trait ? this.data.gear.traits[trait] : undefined;
    return t && t.rarity !== 'normal' ? this.data.gear.rarities[t.rarity].color : base;
  }

  /** 명중 표시: 몸 흰색 · 머리 주황 · 처치 빨강, 맞을 때마다 살짝 커졌다 줄어든다 (RC-031) */
  /** limb = 팔·다리 (작은 표시, RC-056) */
  hitMarker(kind: 'body' | 'head' | 'limb' | 'kill'): void {
    this.hitTimer = kind === 'kill' ? 0.3 : 0.18;
    this.hit.classList.toggle('kill', kind === 'kill');
    this.hit.classList.toggle('head', kind === 'head');
    this.hit.classList.toggle('limb', kind === 'limb');
    this.hit.classList.remove('pop');
    void this.hit.offsetWidth;
    this.hit.classList.add('pop');
  }

  /** 맞음: 화면 테두리 살짝 붉게 + 맞은 방향(angle: 0 앞, +π/2 오른쪽) 가장자리에 붉은 호 1.2초 */
  damageFlash(angle?: number): void {
    this.flashTimer = 0.25;
    if (angle === undefined) return;
    const el = document.createElement('i');
    el.style.transform = `rotate(${angle}rad)`;
    this.hitDir.appendChild(el);
    this.dirArcs.push({ el, life: 2 }); // RC-123: 1.2 → 2초, 굵게(CSS)
    while (this.dirArcs.length > 4) this.dirArcs.shift()!.el.remove();
  }

  /** 자기장 피해 (RC-123): 화면 테두리 보라 + '자기장 피해' 글 (총에 맞은 것과 구분). 1초에 한 번까지 */
  private zoneHurtAt = 0;
  zoneHurt(): void {
    const now = performance.now();
    if (now - this.zoneHurtAt < 1000) return;
    this.zoneHurtAt = now;
    const z = $('zone-hurt');
    z.hidden = false;
    z.classList.remove('on');
    void z.offsetWidth; // 애니메이션 다시
    z.classList.add('on');
  }

  /** 맞힌 사람 머리 위 데미지 숫자 (설정에서 켰을 때만, 최대 8개) */
  addDamage(x: number, y: number, z: number, dmg: number, head: boolean): void {
    const el = document.createElement('b');
    el.textContent = String(dmg);
    if (head) el.className = 'head';
    $('dmg-nums').appendChild(el);
    this.dmgNums.push({ el, x: x + (Math.random() - 0.5) * 0.4, y, z, life: 0.7 });
    while (this.dmgNums.length > 8) this.dmgNums.shift()!.el.remove();
  }

  private promptBox: { top: number; w: number; h: number; vh: number } | null = null;

  /** 이름표 div 묶음 (RC-104) — 같은 아이템은 같은 div 를 다시 쓴다(글자·폭을 매 프레임 다시 재지 않게) */
  private tagEls = new Map<number, { el: HTMLDivElement; text: string; w: number; h: number }>();

  /**
   * 가까운 바닥 아이템 이름표 (RC-099 하나 → RC-104 여러 개, 특성까지 공개).
   * 줍기 대상(pick)은 금색 테두리·화살표, 나머지는 작게·등급 색 테두리. 줍기 대상 이름표는 가운데 안내 줄과 겹치면 숨기고
   * (이름이 안내 줄에 있음), 나머지는 안내 줄·조준점·먼저 놓인 이름표와 겹치면 그 위로 비켜 쌓고, 조준점에 막히면
   * 안내 줄 아래로 쌓고, 그래도 안 되면 숨긴다.
   * tags 는 줍기 대상 → 가까운 순서로
   */
  setItemTags(tags: { id: number; name: string; color: string | null; kind?: ItemKind; pick: boolean; p: { x: number; y: number; on: boolean } }[]): void {
    const box = $('item-tags');
    const pr = $('prompt');
    let pb: { top: number; w: number; h: number } | null = null;
    if (!pr.hidden) {
      // 안내 글자가 바뀔 때만 다시 잰다 (매 프레임 레이아웃 읽기 피함). 창 크기가 바뀌면 높이 기준으로 새로
      if (!this.promptBox || this.promptBox.vh !== window.innerHeight) this.promptBox = { top: pr.offsetTop - 8, w: pr.offsetWidth, h: pr.offsetHeight, vh: window.innerHeight };
      pb = this.promptBox;
    }
    const keep = new Set<number>();
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    // 비켜야 할 곳: 조준점 주변, 안내 줄
    const placed: { l: number; r: number; t: number; b: number }[] = [{ l: cx - 36, r: cx + 36, t: cy - 36, b: cy + 36 }];
    if (pb) placed.push({ l: cx - pb.w / 2, r: cx + pb.w / 2, t: pb.top, b: pb.top + pb.h + 8 });
    for (const tg of tags) {
      if (!tg.p.on) continue;
      // 줍기 대상은 안내 줄과 겹치면 숨김 — 위로 올리면 조준점을 가린다 (휴대폰 가로). 이름은 안내 줄에 있음
      if (tg.pick && pb && Math.abs(tg.p.x - cx) < pb.w / 2 + 80 && tg.p.y > pb.top && tg.p.y < pb.top + pb.h + 60) continue;
      let rec = this.tagEls.get(tg.id);
      if (!rec) {
        const el = document.createElement('div');
        el.className = 'item-tag';
        box.appendChild(el);
        rec = { el, text: '', w: 0, h: 0 };
        this.tagEls.set(tg.id, rec);
      }
      const cls = tg.pick ? 'item-tag pick' : 'item-tag';
      if (rec.el.className !== cls) {
        rec.el.className = cls;
        rec.text = '';
      }
      if (rec.text !== tg.name) {
        rec.el.textContent = tg.name;
        rec.text = tg.name;
        rec.el.hidden = false;
        rec.w = rec.el.offsetWidth;
        rec.h = rec.el.offsetHeight;
      }
      rec.el.style.color = tg.color ?? '';
      rec.el.style.borderColor = tg.pick ? '' : (tg.color ?? '');
      rec.el.style.borderLeft = tg.kind ? `4px solid ${KIND_COLOR[tg.kind]}` : ''; // 종류 색 띠 (RC-123)
      // 겹침 피하기: 겹친 것 바로 위로 (최대 4번). 조준점 칸에 닿으면 숨김 (조준점을 가리지 않게)
      let y = tg.p.y;
      const l = tg.p.x - rec.w / 2;
      const r = tg.p.x + rec.w / 2;
      let ok = false;
      for (let k = 0; k < 5 && !ok; k++) {
        const t = y - rec.h;
        const hit = placed.find((q) => l < q.r && r > q.l && t < q.b && y > q.t);
        if (!hit) ok = true;
        else if (hit === placed[0]) break;
        else y = hit.t - 3;
      }
      // 위가 막히면(조준점) 안내 줄 아래로 쌓기
      if (!ok && pb) {
        y = pb.top + pb.h + 8 + rec.h + 3;
        for (let k = 0; k < 5 && !ok; k++) {
          const hit = placed.find((q) => l < q.r && r > q.l && y - rec.h < q.b && y > q.t);
          if (!hit) ok = true;
          else y = hit.b + rec.h + 3;
        }
      }
      if (!ok) continue;
      placed.push({ l, r, t: y - rec.h, b: y });
      keep.add(tg.id);
      rec.el.hidden = false;
      rec.el.style.transform = `translate(${Math.round(tg.p.x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
    }
    for (const [id, rec] of this.tagEls) {
      if (keep.has(id)) continue;
      // 잠깐 안 보이는 건 숨기기만, 목록이 커지면 지운다
      if (this.tagEls.size > 24) {
        rec.el.remove();
        this.tagEls.delete(id);
      } else rec.el.hidden = true;
    }
  }

  /** 데미지 숫자 위치·수명 (매 프레임, 3D → 화면 좌표는 main 이 넘긴다) */
  updateWorldText(dt: number, project: (x: number, y: number, z: number) => { x: number; y: number; on: boolean }): void {
    for (let i = this.dmgNums.length - 1; i >= 0; i--) {
      const d = this.dmgNums[i]!;
      d.life -= dt;
      d.y += dt * 0.9;
      if (d.life <= 0) {
        d.el.remove();
        this.dmgNums.splice(i, 1);
        continue;
      }
      const p = project(d.x, d.y, d.z);
      d.el.style.display = p.on ? '' : 'none';
      d.el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)`;
      d.el.style.opacity = String(Math.min(1, d.life / 0.25));
    }
  }

  /** 처치 알림: "처치 · 무기 → 이름", 연속이면 "2연속" (1.6초) */
  /** 수송기 탑승 중 안내 (RC-034): 남은 탑승 인원 · 경로 끝까지 남은 초. null 이면 숨김 */
  setBoarding(info: { aboard: number; sec: number } | null): void {
    const el = $('board-info');
    el.hidden = !info;
    if (!info) return;
    const html = `탑승 <b>${info.aboard}</b>명 · 경로 끝까지 <b>${Math.ceil(info.sec)}</b>초`;
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  /** 낙하 표시 (RC-034): 고도 막대(top = 수송기 고도)·낙하산 펼침 선·고도 m·속도 km/h, 속도선 세기 lines 0~1. null 이면 숨김 */
  setDrop(d: { alt: number; top: number; chuteAlt: number; kmh: number; lines: number } | null): void {
    const el = $('drop-gauge');
    $('speed-lines').style.opacity = d ? String(d.lines) : '0';
    el.hidden = !d;
    if (!d) return;
    // 눈금 (RC-100): 50m 마다 숫자(높으면 넓게), 수송기 고도(top)가 바뀔 때만 다시 만든다
    const ticks = el.querySelector('.ticks') as HTMLElement;
    if (ticks.dataset.top !== String(d.top)) {
      ticks.dataset.top = String(d.top);
      let html = '';
      // 고도가 높아지면 간격을 넓혀 눈금 6개 이하 (휴대폰 120px 에서도 숫자가 안 겹치게)
      const step = [50, 100, 200, 250, 500, 1000].find((v) => d.top / v <= 6) ?? Math.ceil(d.top / 6000) * 1000;
      for (let m = 0; m <= d.top; m += step) html += `<span style="bottom:${((m / d.top) * 100).toFixed(1)}%">${m}</span>`;
      ticks.innerHTML = html;
    }
    const k = Math.max(0, Math.min(1, d.alt / d.top));
    (el.querySelector('.fill') as HTMLElement).style.height = `${(k * 100).toFixed(1)}%`;
    (el.querySelector('.mark') as HTMLElement).style.bottom = `${((d.chuteAlt / d.top) * 100).toFixed(1)}%`;
    (el.querySelector('.alt') as HTMLElement).textContent = `${Math.round(d.alt)} m`;
    (el.querySelector('.spd') as HTMLElement).textContent = `${d.kmh} km/h`;
  }

  killBanner(weapon: string, victim: string, streak: number): void {
    this.banner.innerHTML = `<b>처치</b> <span>${escapeHtml(weapon)}</span> → ${escapeHtml(victim)}${streak > 1 ? ` <em>${streak}연속</em>` : ''}`;
    this.banner.hidden = false;
    this.banner.classList.remove('pop');
    void this.banner.offsetWidth;
    this.banner.classList.add('pop');
    this.bannerLife = 1.6;
  }

  /** 킬로그 한 줄 (처치 소식만). 무기는 작은 아이콘, 내가 처치·당함이면 강조 (RC-030) */
  addKill(k: KillLine): void {
    const icon = weaponIcon(k.weaponId, k.weaponName) || `<span class="w">${escapeHtml(k.weaponName)}</span>`;
    const headMark = k.head ? ' <span class="hs" title="머리">머리</span>' : '';
    this.addFeed(k.killer ? `${k.killer} ${icon}${headMark} ${k.victim}` : `${icon} ${k.victim}`, k.mine);
  }

  private readonly feedQueue: { html: string; mine: 'kill' | 'death' | null }[] = [];
  private feedWait = 0;

  /** 킬로그 한 줄 (RC-123): 내 것은 바로, 남의 것은 FEED_GAP 간격으로 줄 세워 */
  addFeed(html: string, mine: 'kill' | 'death' | null = null): void {
    if (mine || (this.feedWait <= 0 && this.feedQueue.length === 0)) {
      this.pushFeed(html, mine);
      return;
    }
    this.feedQueue.push({ html, mine });
    while (this.feedQueue.length > FEED_QUEUE_MAX) this.feedQueue.shift();
  }

  private pushFeed(html: string, mine: 'kill' | 'death' | null): void {
    this.feedWait = FEED_GAP;
    const el = document.createElement('div');
    el.innerHTML = html;
    if (mine) el.classList.add(mine === 'kill' ? 'mine-kill' : 'mine-death');
    this.feed.prepend(el);
    this.feedItems.push({ el, life: FEED_LIFE });
    while (this.feedItems.length > FEED_MAX) this.feedItems.shift()!.el.remove();
  }

  /** 화면 가운데 아래 한 줄 안내 (시점·어깨·자기장·수송기). 새 안내가 오면 바꿔치기 (RC-030) */
  showNotice(html: string): void {
    this.notice.innerHTML = html;
    this.notice.hidden = false;
    this.notice.style.opacity = '1';
    this.noticeLife = NOTICE_LIFE;
  }

  /** 가운데 안내 즉시 숨김 (RC-119) */
  hideNotice(): void {
    this.noticeLife = 0;
    this.notice.hidden = true;
  }

  drawMaps(d: MapDraw, items: Iterable<Item>): void {
    if (!this.map || !this.mapImage) return;
    this.drawMini(d);
    if (!this.bigWrap.hidden) this.drawBig(d, items);
  }

  /** lw: 선 굵기(그리는 좌표 단위) — 미니맵은 확대된 좌표라 화면에서 3px 이 되게 넘긴다 (RC-093) */
  private drawCircles(g: CanvasRenderingContext2D, d: MapDraw, P: (v: number) => number, s: number, lw = 2): void {
    const z = d.zone;
    g.save();
    // 자기장 바깥을 파랗게 칠한다
    g.fillStyle = 'rgba(40,110,255,0.28)';
    g.beginPath();
    g.rect(-1e4, -1e4, 2e4, 2e4);
    g.arc(P(z.x), P(z.z), Math.max(0, z.r * s), 0, Math.PI * 2, true);
    g.fill();
    g.strokeStyle = '#4aa3ff';
    g.lineWidth = lw;
    g.beginPath();
    g.arc(P(z.x), P(z.z), Math.max(0, z.r * s), 0, Math.PI * 2);
    g.stroke();
    if (z.toR < z.r - 0.5) {
      g.strokeStyle = '#fff';
      g.lineWidth = lw;
      g.setLineDash([lw * 3, lw * 2]);
      g.beginPath();
      g.arc(P(z.toX), P(z.toZ), Math.max(0, z.toR * s), 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
  }

  /** 보급상자 표시: 초록 육각형 (미니맵은 범위 밖이면 가장자리에 붙인다) */
  private ufoMark(g: CanvasRenderingContext2D, x: number, y: number, r: number, clampEdge: boolean): void {
    if (clampEdge) {
      const W = g.canvas.width;
      x = Math.max(r + 2, Math.min(W - r - 2, x));
      y = Math.max(r + 2, Math.min(W - r - 2, y));
    }
    g.save();
    g.fillStyle = '#5dff8a';
    g.strokeStyle = 'rgba(0,0,0,0.75)';
    g.lineWidth = 2;
    g.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      if (i === 0) g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      else g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
  }

  private drawArrow(g: CanvasRenderingContext2D, x: number, y: number, yaw: number, size: number): void {
    // 화면 좌표: +x 오른쪽, +y 아래 = 월드 +z. 앞 = (sin yaw, cos yaw)
    const fx = Math.sin(yaw);
    const fy = Math.cos(yaw);
    g.fillStyle = '#ffd84a';
    g.strokeStyle = '#000';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(x + fx * size, y + fy * size);
    g.lineTo(x - fx * size * 0.6 - fy * size * 0.6, y - fy * size * 0.6 + fx * size * 0.6);
    g.lineTo(x - fx * size * 0.6 + fy * size * 0.6, y - fy * size * 0.6 - fx * size * 0.6);
    g.closePath();
    g.fill();
    g.stroke();
  }

  private drawMini(d: MapDraw): void {
    const map = this.map!;
    // 화면 배율만큼 크게 그려 선명하게 (CSS 크기 × devicePixelRatio, RC-030)
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const want = Math.round((this.mini.clientWidth || 180) * dpr);
    if (this.mini.width !== want) this.mini.width = this.mini.height = want;
    const g = this.mini.getContext('2d')!;
    const W = this.mini.width;
    const view = 160; // 미니맵이 보여 주는 폭(m)
    const s = W / view;
    const img = this.mapImage!;
    const k = img.width / map.size;
    g.clearRect(0, 0, W, W);
    g.save();
    g.beginPath();
    g.rect(0, 0, W, W);
    g.clip();
    g.fillStyle = '#2f7fb8';
    g.fillRect(0, 0, W, W);
    const sx = (d.px - view / 2 + map.half) * k;
    const sz = (d.pz - view / 2 + map.half) * k;
    g.drawImage(img, sx, sz, view * k, view * k, 0, 0, W, W);
    const P = (v: number) => v; // drawCircles 에 넘길 좌표 변환은 아래 translate 로 처리
    g.translate(W / 2 - d.px * s, W / 2 - d.pz * s);
    g.scale(s, s);
    this.drawCircles(g, d, P, 1, (3 * dpr) / s);
    g.setTransform(1, 0, 0, 1, 0, 0);
    // 안전 구역 중심이 미니맵 밖이면 가장자리에 파란 화살표 (RC-093 — 어디로 가야 하는지)
    this.zonePointer(g, d, s, dpr);
    for (const u of d.ufos ?? []) this.ufoMark(g, W / 2 + (u.x - d.px) * s, W / 2 + (u.z - d.pz) * s, 6 * dpr, true);
    for (const mk of d.marks ?? []) {
      g.fillStyle = '#ff3b3b';
      g.strokeStyle = 'rgba(0,0,0,0.7)';
      g.lineWidth = 1.5 * dpr;
      g.beginPath();
      g.arc(W / 2 + (mk.x - d.px) * s, W / 2 + (mk.z - d.pz) * s, 4 * dpr, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    if (d.plane && d.plane.t < 1) {
      g.strokeStyle = 'rgba(255,255,255,0.7)';
      g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(W / 2 + (d.plane.x0 - d.px) * s, W / 2 + (d.plane.z0 - d.pz) * s);
      g.lineTo(W / 2 + (d.plane.x1 - d.px) * s, W / 2 + (d.plane.z1 - d.pz) * s);
      g.stroke();
      g.setLineDash([]);
    }
    // 지역 이름: 보이는 것 중 가까운 몇 개만, 고정 크기 (RC-093: 11 → 14px, 외곽선 진하게)
    const nameFs = (this.mini.clientWidth || 180) >= 200 ? 14 : 11; // 휴대폰의 작은 미니맵은 예전 크기
    g.font = `800 ${Math.round(nameFs * dpr)}px Pretendard, 'Malgun Gothic', system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 4 * dpr;
    g.strokeStyle = 'rgba(0,0,0,0.8)';
    g.fillStyle = '#fff';
    for (const t of nearTowns(map.towns, d.px, d.pz, view / 2 - 8)) {
      // 가장자리에서 잘리지 않게 안쪽으로 밀어 넣는다
      const half = g.measureText(t.name).width / 2 + 4 * dpr;
      const x = Math.max(half, Math.min(W - half, W / 2 + (t.x - d.px) * s));
      const y = Math.max(22 * dpr, Math.min(W - 10 * dpr, W / 2 + (t.z - d.pz) * s));
      g.strokeText(t.name, x, y);
      g.fillText(t.name, x, y);
    }
    this.drawArrow(g, W / 2, W / 2, d.yaw, 8 * dpr);
    this.northMark(g, W / 2, 9 * dpr, dpr);
    g.restore();
  }

  /** 방위: 미니맵은 늘 북쪽(화면 위 = 월드 -z)이 위 — 위 가운데에 'N' (RC-093) */
  private northMark(g: CanvasRenderingContext2D, x: number, y: number, dpr: number): void {
    g.save();
    g.font = `900 ${Math.round(12 * dpr)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 3.5 * dpr;
    g.strokeStyle = 'rgba(0,0,0,0.85)';
    g.fillStyle = '#ff6b5a';
    g.strokeText('N', x, y);
    g.fillText('N', x, y);
    g.restore();
  }

  /** 안전 구역(다음 구역이 있으면 그쪽) 중심이 미니맵 밖이면 가장자리에 그 방향 파란 삼각형 */
  private zonePointer(g: CanvasRenderingContext2D, d: MapDraw, s: number, dpr: number): void {
    const z = d.zone;
    const tx = z.toR < z.r - 0.5 ? z.toX : z.x;
    const tz = z.toR < z.r - 0.5 ? z.toZ : z.z;
    const tr = z.toR < z.r - 0.5 ? z.toR : z.r;
    // 이미 목표 원 안이면 안 그림 (공개 전에는 목표 = 섬 전체라 늘 안 보임)
    if (Math.hypot(tx - d.px, tz - d.pz) <= tr) return;
    const W = g.canvas.width;
    const dx = (tx - d.px) * s;
    const dy = (tz - d.pz) * s;
    const m = Math.max(Math.abs(dx), Math.abs(dy));
    const edge = W / 2 - 9 * dpr;
    if (m <= edge) return;
    let x = W / 2 + (dx / m) * edge;
    const y = W / 2 + (dy / m) * edge;
    // 위 가운데 'N' 과 겹치면 옆으로 비킴
    if (y < 20 * dpr && Math.abs(x - W / 2) < 14 * dpr) x = W / 2 + (x < W / 2 ? -14 : 14) * dpr;
    const a = Math.atan2(dy, dx);
    const r = 7 * dpr;
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.fillStyle = '#4aa3ff';
    g.strokeStyle = 'rgba(0,0,0,0.8)';
    g.lineWidth = 1.5 * dpr;
    g.beginPath();
    g.moveTo(r, 0);
    g.lineTo(-r * 0.7, -r * 0.75);
    g.lineTo(-r * 0.7, r * 0.75);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
  }

  private drawBig(d: MapDraw, items: Iterable<Item>): void {
    const map = this.map!;
    const g = this.big.getContext('2d')!;
    const W = this.big.width;
    const s = W / map.size;
    const P = (v: number) => (v + map.half) * s;
    g.drawImage(this.mapImage!, 0, 0, W, W);
    g.fillStyle = 'rgba(255,255,255,0.55)';
    for (const it of items) g.fillRect(P(it.x) - 1, P(it.z) - 1, 2, 2);
    this.drawCircles(g, d, P, s);
    for (const u of d.ufos ?? []) this.ufoMark(g, P(u.x), P(u.z), 8, false);
    if (d.plane && d.plane.t < 1) {
      g.strokeStyle = '#fff';
      g.lineWidth = 2;
      g.setLineDash([8, 6]);
      g.beginPath();
      g.moveTo(P(d.plane.x0), P(d.plane.z0));
      g.lineTo(P(d.plane.x1), P(d.plane.z1));
      g.stroke();
      g.setLineDash([]);
      const px = d.plane.x0 + (d.plane.x1 - d.plane.x0) * d.plane.t;
      const pz = d.plane.z0 + (d.plane.z1 - d.plane.z0) * d.plane.t;
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(P(px), P(pz), 5, 0, Math.PI * 2);
      g.fill();
    }
    g.font = "700 13px Pretendard, 'Malgun Gothic', system-ui, sans-serif";
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    g.fillStyle = '#fff';
    for (const t of map.towns) {
      g.strokeText(t.name, P(t.x), P(t.z) - 30 * s);
      g.fillText(t.name, P(t.x), P(t.z) - 30 * s);
    }
    this.drawArrow(g, P(d.px), P(d.pz), d.yaw, 9);
  }
}

/** 미니맵 높낮이 음영 (지형 — RC-083): 북서쪽 빛으로 비탈 밝기 + 10m 등고선. 투명 바탕에 흑백 덧칠 */
function hillShade(map: MapData, res: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = cv.height = res;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(res, res);
  const px = map.size / res;
  const H = (i: number, j: number) => terrainAt(map, -map.half + (i + 0.5) * px, -map.half + (j + 0.5) * px);
  let prev = new Float32Array(res + 1);
  let row = new Float32Array(res + 1);
  for (let i = 0; i <= res; i++) prev[i] = H(i, -1);
  for (let j = 0; j < res; j++) {
    for (let i = 0; i <= res; i++) row[i] = H(i, j);
    for (let i = 0; i < res; i++) {
      const h = row[i]!;
      // 빛: 북서(−x, −z) 위쪽에서 — 그쪽을 보는 비탈은 밝게
      const gx = (row[i + 1]! - h) / px;
      const gz = (h - prev[i]!) / px;
      const shade = Math.max(-1, Math.min(1, (gx + gz) * 0.9)); // +x·+z 로 솟는 비탈은 북서를 본다
      const k = (j * res + i) * 4;
      const contour = Math.floor(h / 10) !== Math.floor(row[i + 1]! / 10) || Math.floor(h / 10) !== Math.floor(prev[i]! / 10);
      if (contour && h > 1) {
        img.data.set([40, 60, 30, 70], k);
      } else if (shade < 0) {
        img.data.set([0, 0, 0, Math.round(-shade * 110)], k);
      } else {
        img.data.set([255, 255, 230, Math.round(shade * 70 + Math.min(1, h / 60) * 25)], k);
      }
    }
    [prev, row] = [row, prev];
  }
  g.putImageData(img, 0, 0);
  return cv;
}
