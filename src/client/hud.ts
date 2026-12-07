/**
 * DOM HUD: 체력·무기·소지품·자기장 안내·처치 기록·미니맵·전체 지도.
 */
import type { GameData } from '../core/data.ts';
import type { Item } from '../core/match.ts';
import type { MapData } from '../core/map.ts';
import type { ClientInfo, SelfState } from '../core/protocol.ts';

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

  setLockHint(visible: boolean): void {
    $('lock-hint').hidden = !visible;
  }

  /** 경기 중 '나가기' 버튼 (마우스 잠금이 풀렸을 때만 보임) */
  setLeaveButton(visible: boolean): void {
    $('leave-btn').hidden = !visible;
  }

  setMap(map: MapData): void {
    this.map = map;
    for (const el of this.feedItems) el.el.remove();
    this.feedItems.length = 0;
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
      if (o.type === 'building' || o.shape === 'ramp') continue;
      if (o.shape === 'box') {
        g.fillStyle = '#8a6a3a';
        g.fillRect(P(o.x - o.hw), P(o.z - o.hd), o.hw * 2 * s, o.hd * 2 * s);
      } else {
        g.fillStyle = o.type === 'tree' ? '#3a6b32' : '#8d8d86';
        g.beginPath();
        g.arc(P(o.x), P(o.z), Math.max(1.2, (o.type === 'tree' ? 1.6 : o.r) * s), 0, Math.PI * 2);
        g.fill();
      }
    }
    g.font = 'bold 15px system-ui, sans-serif';
    g.textAlign = 'center';
    g.lineWidth = 4;
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.fillStyle = '#fff';
    for (const t of map.towns) {
      g.strokeText(t.name, P(t.x), P(t.z) - 36 * s);
      g.fillText(t.name, P(t.x), P(t.z) - 36 * s);
    }
    this.mapImage = cv;
  }

  update(v: HudView, dt: number): void {
    const items = this.data.items;
    $('alive').textContent = `생존 ${v.alive} (사람 ${v.aliveHumans} · 봇 ${v.alive - v.aliveHumans})${v.me ? ` · 처치 ${v.me.kills}` : ''}`;
    const zt = $('zone-info');
    zt.textContent = v.zoneStage === 0 ? `자기장 축소까지 ${fmtTime(v.zoneTimer)}` : v.zoneStage === 1 ? `자기장 축소 중 ${fmtTime(v.zoneTimer)}` : '';
    zt.classList.toggle('shrinking', v.zoneStage === 1);
    $('outside-warn').hidden = !v.outside;
    $('center-msg').textContent = v.centerMsg;
    $('prompt').textContent = v.prompt;
    $('prompt').hidden = !v.prompt;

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
    hpEl.lastElementChild!.textContent = `${Math.ceil(Math.max(0, v.hp))}`;

    const me = v.me;
    const slots = $('slots');
    const inv = $('inv');
    if (me) {
      this.setHtml(slots, me.weapons
        .map((w, i) => {
          if (!w) return `<div class="slot${i === me.slot ? ' on' : ''}"><b>${i + 1}</b><span class="empty">빈 칸</span></div>`;
          const def = items.weapons[w.id]!;
          return `<div class="slot${i === me.slot ? ' on' : ''}"><b>${i + 1}</b><span style="color:${def.color}">${def.name}</span><em>${w.mag}<small> / ${me.ammo[def.ammo]}</small></em></div>`;
        })
        .join('') + this.meleeSlot(me));
      const armor = me.armor ? items.armor[me.armor]!.name : '방어구 없음';
      const heals = Object.entries(items.heals)
        .map(([ref, h]) => `${h.name} ${me.heals[ref] ?? 0}`)
        .join(' · ');
      const ammo = Object.entries(items.ammo)
        .map(([ref, a]) => `${a.name} ${me.ammo[ref as 'light']}`)
        .join(' · ');
      this.setHtml(inv, `<span>${armor}</span><span>${heals} <kbd>H</kbd></span><span>${ammo}</span>`);
    } else {
      this.setHtml(slots, '');
      this.setHtml(inv, '');
    }

    this.hitTimer -= dt;
    this.hit.style.opacity = this.hitTimer > 0 ? '1' : '0';
    this.flashTimer -= dt;
    this.flash.style.opacity = String(Math.max(0, this.flashTimer) * 2);
    for (let i = this.feedItems.length - 1; i >= 0; i--) {
      const f = this.feedItems[i]!;
      f.life -= dt;
      if (f.life < 1) f.el.style.opacity = String(Math.max(0, f.life));
      if (f.life <= 0) {
        f.el.remove();
        this.feedItems.splice(i, 1);
      }
    }
  }

  private meleeSlot(me: SelfState): string {
    const def = this.data.items.melee[me.melee ?? 'fists']!;
    return `<div class="slot melee${me.slot === 2 ? ' on' : ''}"><b>3</b><span style="color:${def.color}">${def.name}</span></div>`;
  }

  hitMarker(kill: boolean): void {
    this.hitTimer = 0.15;
    this.hit.classList.toggle('kill', kill);
  }

  damageFlash(): void {
    this.flashTimer = 0.35;
  }

  addFeed(html: string): void {
    const el = document.createElement('div');
    el.innerHTML = html;
    this.feed.prepend(el);
    this.feedItems.push({ el, life: 7 });
    while (this.feedItems.length > 6) this.feedItems.shift()!.el.remove();
  }

  drawMaps(d: MapDraw, items: Iterable<Item>): void {
    if (!this.map || !this.mapImage) return;
    this.drawMini(d);
    if (!this.bigWrap.hidden) this.drawBig(d, items);
  }

  private drawCircles(g: CanvasRenderingContext2D, d: MapDraw, P: (v: number) => number, s: number): void {
    const z = d.zone;
    g.save();
    // 자기장 바깥을 파랗게 칠한다
    g.fillStyle = 'rgba(40,110,255,0.28)';
    g.beginPath();
    g.rect(-1e4, -1e4, 2e4, 2e4);
    g.arc(P(z.x), P(z.z), Math.max(0, z.r * s), 0, Math.PI * 2, true);
    g.fill();
    g.strokeStyle = '#4aa3ff';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(P(z.x), P(z.z), Math.max(0, z.r * s), 0, Math.PI * 2);
    g.stroke();
    if (z.toR < z.r - 0.5) {
      g.strokeStyle = '#fff';
      g.setLineDash([6, 4]);
      g.beginPath();
      g.arc(P(z.toX), P(z.toZ), Math.max(0, z.toR * s), 0, Math.PI * 2);
      g.stroke();
    }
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
    this.drawCircles(g, d, P, 1);
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (d.plane && d.plane.t < 1) {
      g.strokeStyle = 'rgba(255,255,255,0.7)';
      g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(W / 2 + (d.plane.x0 - d.px) * s, W / 2 + (d.plane.z0 - d.pz) * s);
      g.lineTo(W / 2 + (d.plane.x1 - d.px) * s, W / 2 + (d.plane.z1 - d.pz) * s);
      g.stroke();
      g.setLineDash([]);
    }
    this.drawArrow(g, W / 2, W / 2, d.yaw, 7);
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
    this.drawArrow(g, P(d.px), P(d.pz), d.yaw, 9);
  }
}
