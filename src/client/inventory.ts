/**
 * 가방(인벤토리)과 줍기 카드 (병맛 장비 F 단계, RC-070 — gear_design §8.2·§8.3).
 * 화면은 표시만 하고, 버리기·사용·칸 바꾸기는 서버에 요청한다(서버가 검사). 장비 스위치(features.gear)를 켰을 때만 쓴다.
 */
import type { AmmoType, GameData } from '../core/data.ts';
import { FISTS } from '../core/data.ts';
import { effectsOf, gearSlotOf, healDefOf, magSizeOf, traitDisplayName, type Rarity } from '../core/gear.ts';
import { describeEffects } from '../core/gear_text.ts';
import { hitboxConfig } from '../core/hitbox.ts';
import type { Action, InvRequest, InvSlot, Item } from '../core/match.ts';
import type { SelfState } from '../core/protocol.ts';
import { escapeHtml } from './hud.ts';

const esc = escapeHtml;
const AMMO_TYPES: AmmoType[] = ['light', 'heavy', 'shell'];

/** 칸 하나의 정보 (설명 카드에 그대로) */
interface SlotInfo {
  id: InvSlot | 'fist';
  /** 칸 이름 (총 1·헬멧…) */
  label: string;
  /** 장비 이름 (빈칸이면 없음) */
  name?: string;
  trait?: string | undefined;
  /** 등급 색 (정상·모름 = 흰색) */
  color: string;
  /** 오른쪽 작은 글자 (탄 수 등) */
  sub?: string;
  /** 설명 카드 줄들 (HTML) */
  card: () => string;
  /** 누를 수 있는 동작 */
  actions: { label: string; run: () => void }[];
}

export class Inventory {
  readonly root: HTMLElement;
  private isOpen = false;
  private selected: string | null = null;
  private lastSig = '';
  private me: SelfState | null = null;
  private nearby: Item[] = [];
  private hp = 100;
  private readonly data: GameData;
  private readonly send: (r: InvRequest) => void;
  private readonly act: (a: Action) => void;
  /** 열고 닫을 때 (main 이 포인터 잠금·사격 막기를 맞춘다) */
  onToggle: (open: boolean) => void = () => {};

  constructor(data: GameData, send: (r: InvRequest) => void, act: (a: Action) => void) {
    this.data = data;
    this.send = send;
    this.act = act;
    this.root = document.createElement('div');
    this.root.id = 'bag';
    this.root.hidden = true;
    document.body.appendChild(this.root);
    // 열린 동안 오른쪽 메뉴·끌기 대상
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  get open(): boolean {
    return this.isOpen;
  }

  toggle(): void {
    this.setOpen(!this.isOpen);
  }

  setOpen(open: boolean): void {
    if (open === this.isOpen) return;
    this.isOpen = open;
    this.root.hidden = !open;
    this.lastSig = '';
    if (!open) this.selected = null;
    this.onToggle(open);
  }

  /** 매 프레임 (열려 있을 때만 그림 — 바뀐 게 없으면 DOM 을 건드리지 않는다) */
  update(me: SelfState | null, nearby: Item[], hp: number): void {
    if (!this.isOpen) return;
    this.me = me;
    this.nearby = nearby;
    this.hp = hp;
    // 매 스냅숏 바뀌는 값(ack·속도·자세)은 빼고, 남은 초는 정수로 — 그래야 끌기·누르기 중에 다시 그려지지 않는다
    let view: unknown = null;
    if (me) {
      const { ack: _a, vy: _v, mv: _m, pose: _p, pick: _k, reload: _r, heal, burst, buff, hot, ...rest } = me;
      view = { ...rest, heal: Math.ceil(heal * 2), burst: burst?.map(Math.ceil), buff: buff?.map(Math.ceil), hot: hot && Math.ceil(hot) };
    }
    const sig = JSON.stringify([view, nearby.map((i) => [i.id, i.trait ?? '']), Math.round(hp), this.selected]);
    if (sig === this.lastSig) return;
    this.lastSig = sig;
    this.render();
  }

  // ---------- 그리기 ----------

  private render(): void {
    const me = this.me;
    if (!me) {
      this.root.innerHTML = '';
      return;
    }
    const slots = this.slots(me);
    const heals = this.healSlots(me);
    const ammo = this.ammoSlots(me);
    const all = [...slots, ...heals, ...ammo];
    const sel = all.find((s) => s.id === this.selected) ?? null;
    const cell = (s: SlotInfo) =>
      `<div class="bag-cell${s.name ? '' : ' empty'}${s.id === this.selected ? ' sel' : ''}" data-slot="${esc(s.id)}" draggable="${s.id === 'gun0' || s.id === 'gun1' ? 'true' : 'false'}">` +
      (s.label && s.id !== 'fist' && !s.id.startsWith('heal:') && !s.id.startsWith('ammo:') ? `<small>${esc(s.label)}</small>` : s.id === 'fist' ? '<small>주먹</small>' : '') + `<b style="color:${s.color}">${esc(s.name ?? '빈칸')}</b>${s.sub ? `<em>${s.sub}</em>` : ''}</div>`;
    const near = this.nearby.length
      ? this.nearby.map((it) => `<li>${esc(this.floorName(it))}</li>`).join('')
      : '<li class="dim">근처에 떨어진 것이 없어요</li>';
    this.root.innerHTML = `
      <div class="bag-panel">
        <header><b>가방</b><span class="bag-hint">누르면 설명 · 오른쪽 클릭 버리기 · 총은 끌어서 칸 바꾸기</span><button type="button" class="bag-close" aria-label="닫기">✕</button></header>
        <div class="bag-body">
          <section class="bag-gear"><h4>장비</h4><div class="bag-grid">${slots.map(cell).join('')}</div></section>
          <section class="bag-items">
            <h4>회복</h4><div class="bag-list">${heals.length ? heals.map(cell).join('') : '<p class="dim">회복 아이템 없음</p>'}</div>
            <h4>탄약</h4><div class="bag-list">${ammo.map(cell).join('')}</div>
          </section>
          <section class="bag-card">${sel ? this.cardHtml(sel) : '<p class="dim">칸을 누르면 설명이 나와요</p>'}</section>
        </div>
        <footer><h4>주변</h4><ul class="bag-near">${near}</ul><div class="bag-trash" data-trash="1">여기로 끌어 놓으면 버리기</div></footer>
      </div>`;
    this.bind(all, sel);
  }

  private cardHtml(s: SlotInfo): string {
    const btns = s.actions.map((a, i) => `<button type="button" data-act="${i}">${esc(a.label)}</button>`).join('');
    return `<div class="bag-card-in"><b class="bag-name" style="color:${s.color}">${esc(s.name ?? s.label)}</b>${s.card()}${btns ? `<div class="bag-actions">${btns}</div>` : ''}</div>`;
  }

  private bind(all: SlotInfo[], sel: SlotInfo | null): void {
    this.root.querySelector('.bag-close')?.addEventListener('click', () => this.setOpen(false));
    for (const el of this.root.querySelectorAll<HTMLElement>('.bag-cell')) {
      const id = el.dataset.slot!;
      el.addEventListener('click', () => {
        this.selected = this.selected === id ? null : id;
        this.lastSig = '';
        this.render();
      });
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const s = all.find((x) => x.id === id);
        if (s?.name && id !== 'fist') this.send({ op: 'drop', slot: id as InvSlot });
      });
      // 끌어 놓기 (PC): 총 칸끼리 = 바꾸기, 버리기 칸 = 버리기
      el.addEventListener('dragstart', (e) => e.dataTransfer?.setData('text/plain', id));
      el.addEventListener('dragover', (e) => e.preventDefault());
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = e.dataTransfer?.getData('text/plain');
        if ((from === 'gun0' && id === 'gun1') || (from === 'gun1' && id === 'gun0')) this.send({ op: 'swap' });
      });
    }
    const trash = this.root.querySelector<HTMLElement>('.bag-trash');
    if (trash) {
      trash.addEventListener('dragover', (e) => e.preventDefault());
      trash.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = e.dataTransfer?.getData('text/plain');
        if (from === 'gun0' || from === 'gun1') this.send({ op: 'drop', slot: from });
      });
    }
    if (sel) for (const b of this.root.querySelectorAll<HTMLButtonElement>('[data-act]')) b.addEventListener('click', () => sel.actions[Number(b.dataset.act)]?.run());
  }

  // ---------- 칸 정보 ----------

  private color(trait: string | undefined, base = '#ffffff'): string {
    const t = trait ? this.data.gear.traits[trait] : undefined;
    return t && t.rarity !== 'normal' ? this.data.gear.rarities[t.rarity].color : base;
  }

  /** 등급 · 한 줄 설명 · 효과 문장 (수치에서 자동) */
  private traitLines(trait: string | undefined, slot?: string): string {
    const t = trait ? this.data.gear.traits[trait] : undefined;
    if (!t) return '';
    const r = this.data.gear.rarities[t.rarity];
    const lines = describeEffects(effectsOf(this.data.gear, trait), slot);
    return (
      `<p class="bag-rarity" style="color:${r.color}">${esc(r.name)}${t.rarity === 'dud' ? ' <span class="stamp">꽝!</span>' : ''}</p>` +
      (t.desc ? `<p class="bag-desc">${esc(t.desc)}</p>` : '') +
      (lines.length ? `<ul class="bag-fx">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : '')
    );
  }

  private state(lines: string[]): string {
    return lines.length ? `<p class="bag-state">${lines.map(esc).join(' · ')}</p>` : '';
  }

  private slots(me: SelfState): SlotInfo[] {
    const d = this.data;
    const out: SlotInfo[] = [];
    const zones = hitboxConfig(d.match.player).zones;
    me.weapons.forEach((w, i) => {
      const id = (i === 0 ? 'gun0' : 'gun1') as InvSlot;
      if (!w) {
        out.push({ id, label: `총 ${i + 1}`, color: '#888', card: () => '<p class="dim">빈 총 칸</p>', actions: [] });
        return;
      }
      const def = d.items.weapons[w.id]!;
      const e = effectsOf(d.gear, w.trait);
      const mag = magSizeOf(d.gear, def.mag, w.trait);
      const name = traitDisplayName(d.gear, w.trait, def.name);
      const st: string[] = [];
      if (w.magTrait) st.push(`지금 탄창: ${traitDisplayName(d.gear, w.magTrait, '')}`);
      if (w.brk !== undefined) st.push(`고장까지 탄창 ${w.brk}개`);
      if (e.firstMagDamageMul !== 1 || e.afterFirstMagDamageMul !== 1) st.push(w.used ? '체험 끝 (두 번째 탄창부터)' : '첫 탄창 사용 중');
      const head = def.headDamage * e.damageMul;
      out.push({
        id, label: `총 ${i + 1}`, name, trait: w.trait, color: this.color(w.trait), sub: `${w.mag}/${mag}`,
        card: () =>
          this.traitLines(w.trait) + this.state(st) +
          `<p class="bag-base">피해 머리 ${Math.round(head * zones.head)} · 몸통 ${Math.round(head * zones.torso)} · 팔다리 ${Math.round(head * zones.arm)}${def.pellets > 1 ? ` (×${def.pellets}알)` : ''}<br>` +
          `연사 ${(1 / (def.interval * e.intervalMul)).toFixed(1)}발/초 · 탄창 ${mag} · ${esc(d.items.ammo[def.ammo].name)} ${me.ammo[def.ammo]}발</p>`,
        actions: [
          ...(me.slot !== i ? [{ label: '손에 들기', run: () => this.act(i === 0 ? 'slot1' : 'slot2') }] : []),
          { label: '칸 바꾸기', run: () => this.send({ op: 'swap' }) },
          { label: '버리기', run: () => this.send({ op: 'drop', slot: id }) },
        ],
      });
    });
    // 근접 · 주먹
    if (me.melee) {
      const def = d.items.melee[me.melee]!;
      const e = effectsOf(d.gear, me.meleeTrait);
      const st = e.breakAfterHits > 0 ? [`부러질 때까지 ${Math.max(0, e.breakAfterHits - (me.meleeHits ?? 0))}번`] : [];
      out.push({
        id: 'melee', label: '근접', name: traitDisplayName(d.gear, me.meleeTrait, def.name), trait: me.meleeTrait, color: this.color(me.meleeTrait),
        card: () => this.traitLines(me.meleeTrait) + this.state(st) + `<p class="bag-base">피해 ${Math.round(def.damage * e.damageMul)} · 사거리 ${def.range}m</p>`,
        actions: [...(me.slot !== 2 ? [{ label: '손에 들기', run: () => this.act('slot3') }] : []), { label: '버리기', run: () => this.send({ op: 'drop', slot: 'melee' }) }],
      });
    } else out.push({ id: 'melee', label: '근접', color: '#888', card: () => '<p class="dim">빈 근접 칸</p>', actions: [] });
    const fist = d.items.melee[FISTS]!;
    out.push({
      id: 'fist', label: '주먹', name: traitDisplayName(d.gear, me.fistTrait, fist.name), trait: me.fistTrait, color: this.color(me.fistTrait),
      card: () => this.traitLines(me.fistTrait) + `<p class="bag-base">피해 ${Math.round(fist.damage * effectsOf(d.gear, me.fistTrait).damageMul)} · 버릴 수 없음</p>`,
      actions: me.slot !== 2 && !me.melee ? [{ label: '손에 들기', run: () => this.act('slot3') }] : [],
    });
    // 헬멧 · 조끼 · 신발
    const wear = (id: 'helmet' | 'armor' | 'shoes', label: string, base: string | undefined, trait: string | undefined, st: string[], baseLine: string) =>
      base
        ? {
          id, label, name: traitDisplayName(d.gear, trait, base), trait, color: this.color(trait),
          card: () => this.traitLines(trait) + this.state(st) + (baseLine ? `<p class="bag-base">${baseLine}</p>` : ''),
          actions: [{ label: '벗어서 버리기', run: () => this.send({ op: 'drop', slot: id }) }],
        }
        : { id, label, color: '#888', card: () => `<p class="dim">빈 ${label} 칸</p>`, actions: [] };
    out.push(wear('helmet', '헬멧', me.helmet ? d.gear.helmets[me.helmet]?.name : undefined, me.helmetTrait, [], ''));
    const vestSt: string[] = [];
    if (me.negate) vestSt.push(`남은 무효 ${me.negate}발`);
    const ve = effectsOf(d.gear, me.armorTrait);
    if (ve.armorBreakAfterHits > 0) vestSt.push(`찢어질 때까지 ${Math.max(0, ve.armorBreakAfterHits - (me.vestHits ?? 0))}번`);
    const vestRed = me.armor ? (me.armorTrait ? ve.torsoReduction : (d.items.armor[me.armor]?.reduction ?? 0)) : 0;
    out.push(wear('armor', '조끼', me.armor ? d.items.armor[me.armor]?.name : undefined, me.armorTrait, vestSt, vestRed > 0 ? `몸통 피해 −${Math.round(vestRed * 100)}%` : ''));
    const shoeSt: string[] = [];
    if (me.burst) {
      if (me.burst[0] > 0) shoeSt.push(`폭주 ${Math.ceil(me.burst[0])}초 남음`);
      else if (me.burst[1] > 0) shoeSt.push(`재충전 ${Math.ceil(me.burst[1])}초`);
    }
    if (me.shoes && effectsOf(d.gear, me.shoesTrait).randomSpeed && me.shoeRoll !== undefined) shoeSt.push(`오늘 기분 ×${me.shoeRoll.toFixed(2)}`);
    out.push(wear('shoes', '신발', me.shoes ? d.gear.shoes[me.shoes]?.name : undefined, me.shoesTrait, shoeSt, ''));
    return out;
  }

  private healSlots(me: SelfState): SlotInfo[] {
    const d = this.data;
    const out: SlotInfo[] = [];
    for (const [key, n] of Object.entries(me.heals)) {
      if (n <= 0) continue;
      const h = healDefOf(d.gear, d.items.heals, key);
      if (!h) continue;
      const trait = h.normal ? undefined : key;
      const st: string[] = [];
      if (me.healRef === key && me.heal > 0) st.push(`쓰는 중 ${me.heal.toFixed(1)}초`);
      if (h.fx.onlyBelowHp > 0 && this.hp > h.fx.onlyBelowHp) st.push(`지금은 못 씀 (체력 ${Math.round(this.hp)})`);
      if (h.fx.hotPerSec > 0 && me.hot) st.push(`지금 시간당 회복 ${Math.ceil(me.hot)}초 남음`);
      if (h.fx.buffSec > 0 && me.buff) st.push(me.buff[1] > 0 ? `버프 ${Math.ceil(me.buff[1])}초 남음` : `반동 ${Math.ceil(me.buff[3])}초 남음`);
      out.push({
        id: `heal:${key}`, label: '회복', name: h.name, trait, color: this.color(trait), sub: `${n}개`,
        card: () => (trait ? this.traitLines(trait, 'heal') : `<p class="bag-base">체력 +${h.heal} (최대 ${h.maxHp}까지) · 쓰는 시간 ${h.time}초</p>`) + this.state(st),
        actions: [
          { label: '지금 쓰기', run: () => this.send({ op: 'use', key }) },
          { label: '버리기', run: () => this.send({ op: 'drop', slot: `heal:${key}` }) },
        ],
      });
    }
    return out;
  }

  private ammoSlots(me: SelfState): SlotInfo[] {
    const d = this.data;
    return AMMO_TYPES.map((type) => {
      const a = d.items.ammo[type];
      const q = me.ammoQ?.[type] ?? [];
      const first = q[0];
      return {
        id: `ammo:${type}` as InvSlot, label: '탄약', name: a.name, trait: first, color: first ? this.color(first) : '#fff', sub: `${me.ammo[type]}발${q.length ? ` · 병맛 ${q.length}` : ''}`,
        card: () =>
          (q.length
            ? `<p class="bag-state">다음 장전부터 차례로: ${q.map((t) => `<b style="color:${this.color(t)}">${esc(traitDisplayName(d.gear, t, ''))}</b>`).join(' → ')}</p>` + this.traitLines(first, 'ammo')
            : '<p class="dim">보통 탄약</p>') + `<p class="bag-base">한 묶음 ${a.pickup}발 · 버리면 한 묶음씩</p>`,
        actions: me.ammo[type] > 0 ? [{ label: '한 묶음 버리기', run: () => this.send({ op: 'drop', slot: `ammo:${type}` }) }] : [],
      };
    });
  }

  /** 바닥 아이템 이름: 종류만 + '???' (죽어서 떨어진 것은 공개된 이름) */
  private floorName(it: Item): string {
    const d = this.data;
    const base =
      it.kind === 'weapon' ? d.items.weapons[it.ref]?.name : it.kind === 'melee' ? d.items.melee[it.ref]?.name : it.kind === 'armor' ? '조끼' : it.kind === 'helmet' ? '헬멧' : it.kind === 'shoes' ? '신발' : it.kind === 'heal' ? '회복 아이템' : d.items.ammo[it.ref as AmmoType]?.name;
    if (it.trait) return traitDisplayName(d.gear, it.trait, base ?? it.ref);
    const name = gearSlotOf(it.kind, it.ref, FISTS) ? `${base ?? it.ref} ???` : (base ?? it.ref);
    return it.supply ? `📦 ${name}` : name;
  }
}

/** 줍기 카드 (§8.2): 화면 위 가운데 2초 — 전체 이름(등급 색) + 한 줄 설명. 꽝은 빨간 도장, 희귀는 금색 반짝임 */
export class PickupCard {
  private readonly el: HTMLElement;
  private timer = 0;
  private readonly data: GameData;

  constructor(data: GameData) {
    this.data = data;
    this.el = document.createElement('div');
    this.el.id = 'pickup-card';
    this.el.hidden = true;
    document.body.appendChild(this.el);
  }

  /** 보여 준 등급 (소리는 main 이 고른다) */
  show(trait: string, baseName: string): Rarity | null {
    const t = this.data.gear.traits[trait];
    if (!t) return null;
    const r = this.data.gear.rarities[t.rarity];
    const name = traitDisplayName(this.data.gear, trait, baseName);
    this.el.className = `rar-${t.rarity}`;
    this.el.innerHTML =
      `<small style="color:${r.color}">${esc(r.name)}</small><b style="color:${t.rarity === 'normal' ? '#fff' : r.color}">${esc(name)}</b>` +
      `<p>${esc(t.desc || '평범한 장비')}</p>${t.rarity === 'dud' ? '<span class="stamp">꽝!</span>' : ''}`;
    this.el.hidden = false;
    // 같은 카드를 다시 띄우면 애니메이션 다시
    this.el.style.animation = 'none';
    void this.el.offsetWidth;
    this.el.style.animation = '';
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => (this.el.hidden = true), 2000);
    return t.rarity;
  }
}
