// 바닥 아이템 그리기 (RC-107): 아이템마다 메시 2개 + 재질 1개 → 종류별 InstancedMesh 묶음.
// RC-106 에 밀도가 2배가 되어 마을 안 120m 에 그리는 아이템이 평균 136 → 257개(최대 862)로 늘어서,
// 그리기 호출을 '아이템 × 2' 에서 '종류 7 + 고리 2 + 줍기 고리 1' 로 줄인다. 보이는 모양·색·움직임은 그대로.
import * as THREE from 'three';
import type { GameData } from '../core/data.ts';
import type { Item, ItemKind } from '../core/match.ts';
import { KIND_COLOR } from './item_colors.ts';
import { lambert } from './toon.ts';
import { addHull, keepPostKind, showHulls } from './outline.ts';

/** 가까운 것만 그린다 (멀리 있는 건 어차피 안 보임) */
const DRAW_DIST2 = 120 * 120;
/** 몸체가 떠 있는 높이 (바닥 위) */
const ITEM_HEIGHT = 0.35;
/** 종류마다 한 번에 그릴 수 있는 최대 개수 — 넘치면 남는 것은 그 프레임에 안 그림(120m 안에 이만큼 몰릴 일은 없음) */
const CAP_PER_KIND = 1024;
const CAP_RINGS = 2048;

const KINDS: ItemKind[] = ['weapon', 'ammo', 'armor', 'heal', 'melee', 'helmet', 'shoes'];

/** 이번 프레임에 쓴 칸만 GPU 로 보낸다 (전체 버퍼 업로드 — 프레임당 약 0.66MB — 피함) */
function upload(attr: THREE.BufferAttribute | THREE.InstancedBufferAttribute | null | undefined, count: number, itemSize: number): void {
  if (!attr || count <= 0) return;
  attr.clearUpdateRanges();
  attr.addUpdateRange(0, count * itemSize);
  attr.needsUpdate = true;
}

interface Rec {
  x: number;
  y: number;
  z: number;
  kind: ItemKind;
  color: THREE.Color;
  phase: number;
  supply: boolean;
}

export class ItemView {
  readonly group = new THREE.Group();
  private readonly recs = new Map<number, Rec>();
  private readonly bodies = new Map<ItemKind, THREE.InstancedMesh>();
  private readonly rings: THREE.InstancedMesh;
  private readonly supplyRings: THREE.InstancedMesh;
  /** 지금 F 로 주울 아이템의 고리 (RC-099 — 금색·조금 크게) */
  private readonly pickRing: THREE.Mesh;
  private pickId: number | null = null;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3(1, 1, 1);
  private readonly ringRot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  private readonly up = new THREE.Vector3(0, 1, 0);
  /** 종류별 이번 프레임 개수 (프레임마다 새로 만들지 않게) */
  private readonly kindColor = Object.fromEntries(KINDS.map((k) => [k, new THREE.Color(KIND_COLOR[k])])) as Record<ItemKind, THREE.Color>;
  private readonly used = new Int32Array(KINDS.length);

  private readonly data: GameData;

  private readonly hulls = new Map<THREE.InstancedMesh, THREE.InstancedMesh>();
  private outlineOn = false;

  /** 바닥 아이템 외곽선 (RC-141, 중간 화질) — 처음 켤 때 껍데기를 만든다 */
  setOutline(on: boolean): void {
    this.outlineOn = on;
    if (on && !this.hulls.size) for (const im of this.bodies.values()) this.hulls.set(im, addHull(im) as THREE.InstancedMesh);
    showHulls([...this.hulls.values()], on);
  }

  constructor(data: GameData) {
    this.data = data;
    const geo: Record<ItemKind, THREE.BufferGeometry> = {
      weapon: new THREE.BoxGeometry(0.9, 0.18, 0.25),
      ammo: new THREE.BoxGeometry(0.35, 0.3, 0.25),
      armor: new THREE.BoxGeometry(0.55, 0.6, 0.2),
      heal: new THREE.BoxGeometry(0.4, 0.3, 0.4),
      melee: new THREE.BoxGeometry(0.08, 0.08, 0.9),
      // 병맛 장비 D 단계 (RC-065)
      helmet: new THREE.SphereGeometry(0.22, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2),
      shoes: new THREE.BoxGeometry(0.32, 0.14, 0.18),
    };
    // 예전 재질: Lambert(색) + 같은 색 emissive 0.25. 묶음에선 색이 인스턴스마다라 emissive 를 셰이더에서 인스턴스 색으로
    const mat = lambert({ color: 0xffffff });
    mat.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        // r187: 조각 셰이더엔 USE_INSTANCING_COLOR 가 없고, 인스턴스 색이 있으면 USE_COLOR 로 vColor 가 선언된다 (RC-107 검증)
        '#include <emissivemap_fragment>\n#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )\n  totalEmissiveRadiance += vColor.rgb * 0.25;\n#endif',
      );
    };
    for (const k of KINDS) {
      const im = new THREE.InstancedMesh(geo[k], mat, CAP_PER_KIND);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.setColorAt(0, new THREE.Color(1, 1, 1)); // instanceColor 버퍼를 만든다
      im.count = 0;
      im.frustumCulled = false; // 인스턴스가 매 프레임 바뀌어 묶음 경계 상자가 맞지 않음
      this.bodies.set(k, im);
      this.group.add(im);
    }
    const ringGeo = new THREE.RingGeometry(0.45, 0.6, 20);
    const ring = (color: number, opacity: number) => keepPostKind(new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide }));
    // 고리 색 = 아이템 종류 색 (RC-123) — 칸마다 setColorAt
    this.rings = new THREE.InstancedMesh(ringGeo, ring(0xffffff, 0.6), CAP_RINGS);
    /** UFO 보급품 바닥 표시 (초록 테두리, RC-072) */
    this.supplyRings = new THREE.InstancedMesh(ringGeo, ring(0x5dff8a, 0.85), CAP_RINGS);
    for (const r of [this.rings, this.supplyRings]) {
      r.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      r.count = 0;
      r.frustumCulled = false;
      this.group.add(r);
    }
    this.pickRing = new THREE.Mesh(ringGeo, ring(0xffd166, 0.95));
    this.pickRing.rotation.x = -Math.PI / 2;
    this.pickRing.scale.setScalar(1.25);
    this.pickRing.visible = false;
    this.group.add(this.pickRing);
  }

  get size(): number {
    return this.recs.size;
  }

  clear(): void {
    this.recs.clear();
    this.pickId = null;
    this.pickRing.visible = false;
    for (const im of this.bodies.values()) im.count = 0;
    for (const h of this.hulls.values()) h.count = 0;
    this.rings.count = 0;
    this.supplyRings.count = 0;
  }

  add(it: Item): void {
    const def = this.data.items;
    const hex =
      it.kind === 'weapon'
        ? def.weapons[it.ref]?.color
        : it.kind === 'ammo'
          ? def.ammo[it.ref as 'light']?.color
          : it.kind === 'armor'
            ? def.armor[it.ref]?.color
            : it.kind === 'melee'
              ? def.melee[it.ref]?.color
              : it.kind === 'helmet'
                ? this.data.gear.helmets[it.ref]?.color
                : it.kind === 'shoes'
                  ? this.data.gear.shoes[it.ref]?.color
                  : def.heals[it.ref]?.color;
    this.recs.set(it.id, { x: it.x, y: it.y, z: it.z, kind: it.kind, color: new THREE.Color(hex ?? '#ffffff'), phase: it.id * 0.7, supply: !!it.supply });
  }

  remove(id: number): void {
    if (id === this.pickId) this.pickId = null;
    this.recs.delete(id);
  }

  /** 줍기 대상 강조 (RC-099): 그 아이템 고리만 금색·조금 크게. null 이면 없음 */
  highlight(id: number | null): void {
    this.pickId = id;
  }

  /** 매 프레임: 카메라 주변 아이템만 묶음에 채운다 (도는 몸체·위아래 흔들림 — 예전과 같은 식) */
  update(time: number, cx: number, cz: number): void {
    const used = this.used;
    used.fill(0);
    let nr = 0;
    let ns = 0;
    this.pickRing.visible = false;
    for (const [id, r] of this.recs) {
      if ((r.x - cx) ** 2 + (r.z - cz) ** 2 >= DRAW_DIST2) continue;
      const k = KINDS.indexOf(r.kind);
      const i = used[k]!;
      if (i >= CAP_PER_KIND) continue; // 넘치면 몸체·고리 둘 다 빼서 어긋나지 않게
      const im = this.bodies.get(r.kind)!;
      this.q.setFromAxisAngle(this.up, time * 1.5 + r.phase);
      this.p.set(r.x, r.y + ITEM_HEIGHT + Math.sin(time * 2 + r.phase) * 0.08, r.z);
      this.m.compose(this.p, this.q, this.s);
      im.setMatrixAt(i, this.m);
      im.setColorAt(i, r.color);
      used[k] = i + 1;
      this.p.set(r.x, r.y + 0.05, r.z);
      if (id === this.pickId) {
        this.pickRing.position.copy(this.p);
        this.pickRing.visible = true;
        continue;
      }
      this.m.compose(this.p, this.ringRot, this.s);
      if (r.supply) {
        if (ns < CAP_RINGS) this.supplyRings.setMatrixAt(ns++, this.m);
      } else if (nr < CAP_RINGS) {
        this.rings.setColorAt(nr, this.kindColor[r.kind]);
        this.rings.setMatrixAt(nr++, this.m);
      }
    }
    KINDS.forEach((kind, k) => {
      const im = this.bodies.get(kind)!;
      im.count = used[k]!;
      const hull = this.hulls.get(im);
      if (hull) hull.count = im.count;
      upload(im.instanceMatrix, im.count, 16);
      upload(im.instanceColor, im.count, 3);
    });
    this.rings.count = nr;
    this.supplyRings.count = ns;
    upload(this.rings.instanceMatrix, nr, 16);
    upload(this.rings.instanceColor, nr, 3);
    upload(this.supplyRings.instanceMatrix, ns, 16);
  }
}
