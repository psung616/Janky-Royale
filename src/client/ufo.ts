/**
 * UFO 보급상자 연출 (RC-072, gear_design §11.2) — 모델은 기본 도형으로 진지하게(D-005), 다른 게임의 보급 연출(비행기·낙하산·연기)과 다르게(D-007).
 * 서버는 ufo 사건 한 번만 보낸다 → 위치는 경기 시각으로 계산: t0 등장 → t1 멈춤·빛기둥 → t2 상자 착지·열림 → t3 UFO 떠남
 */
import * as THREE from 'three';
import type { Ufo } from '../core/match.ts';
import { keepPostKind, solidPostKind } from './outline.ts';
import { standard } from './toon.ts';

/** 착지한 상자를 남겨 두는 시간(초) */
const CRATE_KEEP = 60;
/** 떠날 때 올라가는 높이(m) */
const LEAVE_RISE = 260;
/** 등장할 때 멈출 곳보다 이만큼 높이 */
const ARRIVE_HIGH = 40;

const smooth = (k: number) => k * k * (3 - 2 * k);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

interface View {
  u: Ufo;
  ship: THREE.Group;
  lights: THREE.Group;
  beam: THREE.Mesh;
  crate: THREE.Group;
  lids: THREE.Object3D[];
}

export class UfoView {
  readonly root = new THREE.Group();
  private readonly views = new Map<number, View>();
  private readonly metal = standard({ color: 0x9aa3ad, metalness: 0.85, roughness: 0.28 });
  private readonly dark = standard({ color: 0x3a4048, metalness: 0.7, roughness: 0.4 });
  private readonly glow = new THREE.MeshBasicMaterial({ color: 0x7dffb0, fog: false });
  private readonly dome = solidPostKind(standard({ color: 0x9fe8ff, metalness: 0.1, roughness: 0.05, transparent: true, opacity: 0.45 }));
  private readonly beamMat = keepPostKind(new THREE.MeshBasicMaterial({ color: 0x8dffc0, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));

  add(u: Ufo): void {
    if (this.views.has(u.id)) return;
    // 원반: 납작한 두 원뿔 + 가운데 빛나는 띠 + 반투명 돔 + 아래 불빛 8개(돈다)
    const ship = new THREE.Group();
    const top = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 7, 1.4, 40), this.metal);
    top.position.y = 0.7;
    const bottom = new THREE.Mesh(new THREE.CylinderGeometry(7, 3, 1.2, 40), this.dark);
    bottom.position.y = -0.6;
    const band = new THREE.Mesh(new THREE.TorusGeometry(7, 0.18, 8, 48), this.glow);
    band.rotation.x = Math.PI / 2;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(2.2, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), this.dome);
    dome.position.y = 1.4;
    const lights = new THREE.Group();
    for (let i = 0; i < 8; i++) {
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), this.glow);
      const a = (i / 8) * Math.PI * 2;
      l.position.set(Math.cos(a) * 4.6, -1.15, Math.sin(a) * 4.6);
      lights.add(l);
    }
    ship.add(top, bottom, band, dome, lights);
    // 빛기둥: 위는 좁고 아래는 넓게, 안개를 무시해 섬 어디서나 보이게 (높이 1 → scale.y 로 늘림)
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 4.5, 1, 24, 1, true), this.beamMat);
    beam.renderOrder = 2;
    // 상자: 육각 금속 캡슐 + 빛나는 줄 + 위 뚜껑 6장(착지하면 바깥으로 열림)
    const crate = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 1.1, 6), this.metal);
    body.position.y = 0.55;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.75, 0.25, 6), this.dark);
    cap.position.y = 0.05;
    crate.add(body, cap);
    for (const y of [0.3, 0.8]) {
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.77, 0.77, 0.06, 6, 1, true), this.glow);
      stripe.position.y = y;
      crate.add(stripe);
    }
    const lids: THREE.Object3D[] = [];
    for (let i = 0; i < 6; i++) {
      const pivot = new THREE.Group();
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      pivot.position.set(Math.cos(a) * 0.65, 1.1, Math.sin(a) * 0.65);
      pivot.rotation.y = -a;
      const lid = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.72), this.dark);
      lid.position.x = -0.32;
      pivot.add(lid);
      lids.push(pivot);
      crate.add(pivot);
    }
    this.root.add(ship, beam, crate);
    this.views.set(u.id, { u, ship, lights, beam, crate, lids });
  }

  clear(): void {
    for (const v of this.views.values()) this.root.remove(v.ship, v.beam, v.crate);
    this.views.clear();
  }

  /** 지금 경기 시각 기준으로 놓는다. 웅웅 소리용으로 가장 가까운 '날고 있는' UFO 위치를 돌려준다 */
  update(time: number, camX: number, camZ: number): { x: number; y: number; z: number } | null {
    let near: { x: number; y: number; z: number; d: number } | null = null;
    for (const v of this.views.values()) {
      const u = v.u;
      const hy = u.y + u.h;
      let x = u.x;
      let y = hy;
      let z = u.z;
      if (time < u.t1) {
        const k = smooth(clamp01((time - u.t0) / Math.max(0.1, u.t1 - u.t0)));
        x = u.fromX + (u.x - u.fromX) * k;
        z = u.fromZ + (u.z - u.fromZ) * k;
        y = hy + ARRIVE_HIGH * (1 - k);
      } else if (time >= u.t2) {
        const k = clamp01((time - u.t2) / Math.max(0.1, u.t3 - u.t2));
        y = hy + LEAVE_RISE * k * k;
      } else y = hy + Math.sin(time * 1.3) * 0.6;
      const flying = time >= u.t0 && time < u.t3;
      v.ship.visible = flying;
      v.ship.position.set(x, y, z);
      v.ship.rotation.y = time * 0.25;
      v.lights.rotation.y = time * 2.5;
      // 빛기둥: 멈춘 뒤부터 착지 1초 뒤까지, 착지 직전 밝게
      const beamOn = time >= u.t1 && time < u.t2 + 1;
      v.beam.visible = beamOn;
      if (beamOn) {
        v.beam.scale.set(1, u.h, 1);
        v.beam.position.set(u.x, u.y + u.h / 2, u.z);
      }
      // 상자: 빛기둥을 따라 천천히 → 착지하면 뚜껑이 열린다
      const crateOn = time >= u.t1 && time < u.t2 + CRATE_KEEP;
      v.crate.visible = crateOn;
      if (crateOn) {
        const k = clamp01((time - u.t1) / Math.max(0.1, u.t2 - u.t1));
        v.crate.position.set(u.x, u.y + (u.h - 2) * (1 - k), u.z);
        v.crate.rotation.y = time < u.t2 ? time * 0.6 : u.t2 * 0.6;
        const open = clamp01((time - u.t2) / 0.6);
        for (const l of v.lids) l.rotation.z = -open * 2.7;
      }
      if (flying) {
        const d = Math.hypot(x - camX, z - camZ);
        if (!near || d < near.d) near = { x, y, z, d };
      }
    }
    return near;
  }
}
