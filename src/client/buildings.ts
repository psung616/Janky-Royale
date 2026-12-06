/**
 * 건물 렌더링: 종류(주택·상가·창고·사무실·아파트)별 외벽 무늬 + 지붕·장식.
 * 수백 채를 종류별로 한 메시에 합쳐 그리기 호출을 몇 번으로 줄인다.
 * 판정과는 무관하다 (충돌은 core 의 obstacles).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Building, BuildingKind } from '../core/map.ts';

const WALL_COLORS: Record<BuildingKind, number[]> = {
  house: [0xe8d9bc, 0xd9b48f, 0xc9d3d9, 0xf0e6cf, 0xc5d1ad, 0xd8bfa0],
  shop: [0xf2efe6, 0xe3c9a8, 0xbfd4dc, 0xe8d0d0, 0xd6e0c4, 0xcfc6e0],
  warehouse: [0xa9b3ba, 0x9aa69b, 0xb8a58c, 0x8fa0ad, 0xb0aca2, 0x9c9c94],
  office: [0x9fb6c9, 0xa8b8b0, 0xb5c2cf, 0x8fa7bd, 0xc2c9d1, 0x9db0a8],
  apartment: [0xece7dc, 0xdfe5ea, 0xe8ddd0, 0xd5dde0, 0xefe9e0, 0xdcd6cc],
};
const ROOF_COLORS = [0x8c3b2e, 0x4a5a6a, 0x6b4c3a, 0x3f5e4a, 0x7a6a55, 0x5a4a6a];
const AWNING_COLORS = [0xd9534f, 0x2f7fbf, 0x3fa34d, 0xe8a33d, 0x8e5bb5, 0x2aa198];

/** 외벽 한 칸(창 하나 × 한 층) 텍스처. 가장자리는 벽색(흰색 → 정점 색으로 물들임) */
interface Facade {
  tex: THREE.CanvasTexture;
  /** 한 칸의 가로 폭(m) */
  bay: number;
}

function facade(draw: (g: CanvasRenderingContext2D, s: number) => void, bay: number): Facade {
  const s = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, s, s);
  draw(g, s);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return { tex, bay };
}

function makeFacades(): Record<BuildingKind, Facade> {
  const glass = '#3b4d5c';
  return {
    house: facade((g) => {
      g.fillStyle = '#8a7a66';
      g.fillRect(18, 18, 28, 26);
      g.fillStyle = glass;
      g.fillRect(21, 21, 22, 20);
      g.fillStyle = '#8a7a66';
      g.fillRect(31, 21, 2, 20);
    }, 2.8),
    shop: facade((g) => {
      g.fillStyle = '#5d6b75';
      g.fillRect(8, 16, 48, 36);
      g.fillStyle = '#4c6e86';
      g.fillRect(10, 18, 44, 32);
    }, 3.2),
    warehouse: facade((g, s) => {
      g.fillStyle = 'rgba(0,0,0,0.12)';
      for (let x = 0; x < s; x += 8) g.fillRect(x, 0, 3, s);
      g.fillStyle = glass;
      g.fillRect(20, 6, 24, 7);
    }, 4),
    office: facade((g) => {
      g.fillStyle = '#2f4458';
      g.fillRect(3, 10, 58, 44);
      g.fillStyle = 'rgba(255,255,255,0.18)';
      g.fillRect(3, 10, 58, 6);
    }, 2.2),
    apartment: facade((g) => {
      g.fillStyle = glass;
      g.fillRect(14, 14, 36, 28);
      g.fillStyle = '#9aa3aa';
      g.fillRect(6, 44, 52, 4);
      g.fillRect(6, 44, 3, 14);
      g.fillRect(55, 44, 3, 14);
    }, 3),
  };
}

function colorize(geo: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const n = geo.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/** 벽 상자: 옆면 UV 를 (면 폭 / 칸 폭, 층수) 로 늘려 창문이 반복되게. 윗면·아랫면은 텍스처 모서리(벽색) */
function wallBox(b: Building, f: Facade): THREE.BufferGeometry {
  const w = b.hw * 2;
  const d = b.hd * 2;
  const geo = new THREE.BoxGeometry(w, b.h, d);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const floors = b.kind === 'warehouse' ? 1 : b.floors;
  // 면 순서: +x, -x, +y, -y, +z, -z (각 4정점)
  for (let face = 0; face < 6; face++) {
    for (let k = 0; k < 4; k++) {
      const i = face * 4 + k;
      if (face === 2 || face === 3) {
        uv.setXY(i, 0.01, 0.01);
        continue;
      }
      const width = face < 2 ? d : w;
      uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(width / f.bay)), uv.getY(i) * floors);
    }
  }
  geo.translate(b.x, b.h / 2, b.z);
  return colorize(geo, WALL_COLORS[b.kind][b.style % 6]!);
}

function box(x: number, y: number, z: number, w: number, h: number, d: number, color: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.deleteAttribute('uv');
  geo.translate(x, y, z);
  return colorize(geo, color);
}

/** 박공지붕: 긴 쪽을 따라 용마루가 놓인 삼각기둥 */
function gableRoof(b: Building, rise: number, color: number): THREE.BufferGeometry {
  const alongX = b.hw >= b.hd;
  const len = (alongX ? b.hw : b.hd) * 2 + 0.6;
  const span = (alongX ? b.hd : b.hw) + 0.4;
  const shape = new THREE.Shape();
  shape.moveTo(-span, 0);
  shape.lineTo(span, 0);
  shape.lineTo(0, rise);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
  geo.deleteAttribute('uv');
  geo.translate(0, 0, -len / 2);
  if (alongX) geo.rotateY(Math.PI / 2);
  geo.translate(b.x, b.h, b.z);
  return colorize(geo.toNonIndexed(), color);
}

/** 정면(문·차양을 붙일 면): 긴 면 중 하나 */
function front(b: Building): { nx: number; nz: number; along: number; off: number } {
  const s = b.style % 2 === 0 ? 1 : -1;
  return b.hw >= b.hd ? { nx: 0, nz: s, along: b.hw, off: b.hd } : { nx: s, nz: 0, along: b.hd, off: b.hw };
}

function extras(b: Building, out: THREE.BufferGeometry[]): void {
  const roofColor = ROOF_COLORS[b.style % ROOF_COLORS.length]!;
  const fr = front(b);
  const fx = b.x + fr.nx * (fr.off + 0.05);
  const fz = b.z + fr.nz * (fr.off + 0.05);
  const door = (w: number, h: number, color: number) => out.push(box(fx, h / 2, fz, fr.nx ? 0.12 : w, h, fr.nz ? 0.12 : w, color));
  switch (b.kind) {
    case 'house':
      out.push(gableRoof(b, Math.min(b.hw, b.hd) * 0.7 + 0.6, roofColor));
      door(1.1, 2.1, 0x6b4a2f);
      if (b.style % 3 === 0) out.push(box(b.x + b.hw * 0.5, b.h + 1.4, b.z + b.hd * 0.3, 0.6, 2.2, 0.6, 0x7d6b5d)); // 굴뚝
      break;
    case 'shop': {
      out.push(box(b.x, b.h + 0.35, b.z, b.hw * 2 + 0.3, 0.7, b.hd * 2 + 0.3, 0x8b8f93)); // 난간벽
      const aw = AWNING_COLORS[b.style % AWNING_COLORS.length]!;
      const ax = b.x + fr.nx * (fr.off + 0.7);
      const az = b.z + fr.nz * (fr.off + 0.7);
      out.push(box(ax, 3.1, az, fr.nx ? 1.4 : fr.along * 1.7, 0.18, fr.nz ? 1.4 : fr.along * 1.7, aw)); // 차양
      door(1.6, 2.3, 0x3d4a52);
      break;
    }
    case 'warehouse':
      out.push(gableRoof(b, 1.6, 0x6f7a80));
      door(Math.min(6, fr.along), 4.8, 0x5c6870); // 셔터
      break;
    case 'office':
      out.push(box(b.x, b.h + 0.3, b.z, b.hw * 2 + 0.2, 0.6, b.hd * 2 + 0.2, 0x5b6670));
      out.push(box(b.x - b.hw * 0.3, b.h + 1.5, b.z, b.hw * 0.7, 2.4, b.hd * 0.8, 0x8a949c)); // 옥상 기계실
      door(2.4, 2.8, 0x2c3a46);
      break;
    case 'apartment': {
      out.push(box(b.x, b.h + 0.5, b.z, b.hw * 2 + 0.2, 1, b.hd * 2 + 0.2, 0xbdb6aa)); // 옥상 난간
      out.push(box(b.x + b.hw * 0.55, b.h + 2.4, b.z, 3, 2.8, 3, 0x9aa7b0)); // 물탱크
      out.push(box(b.x - b.hw * 0.55, b.h + 1.6, b.z, 2.4, 2.2, 2.4, 0xc9c2b6)); // 계단실
      // 세로 줄눈(동 구분 기둥)
      const n = Math.max(2, Math.round(b.hw / 5));
      for (let k = 0; k <= n; k++) {
        const t = -1 + (2 * k) / n;
        const px = b.hw >= b.hd ? b.x + t * b.hw : b.x;
        const pz = b.hw >= b.hd ? b.z : b.z + t * b.hd;
        out.push(box(px, b.h / 2, pz, b.hw >= b.hd ? 0.4 : b.hw * 2 + 0.3, b.h, b.hw >= b.hd ? b.hd * 2 + 0.3 : 0.4, 0xcfc8bb));
      }
      door(2.2, 2.6, 0x4a4f55);
      break;
    }
  }
}

/** 모든 건물을 종류별 외벽 메시 + 장식 메시 하나로 만든다 */
export function buildBuildingMeshes(buildings: Building[]): THREE.Object3D[] {
  const facades = makeFacades();
  const meshes: THREE.Object3D[] = [];
  const byKind = new Map<BuildingKind, THREE.BufferGeometry[]>();
  const deco: THREE.BufferGeometry[] = [];
  for (const b of buildings) {
    let list = byKind.get(b.kind);
    if (!list) byKind.set(b.kind, (list = []));
    list.push(wallBox(b, facades[b.kind]).toNonIndexed());
    extras(b, deco);
  }
  for (const [kind, list] of byKind) {
    const geo = mergeGeometries(list);
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: facades[kind].tex, vertexColors: true }));
    mesh.castShadow = mesh.receiveShadow = true;
    meshes.push(mesh);
  }
  const normalized = deco.map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of normalized) if (!g.getAttribute('normal')) g.computeVertexNormals();
  const decoGeo = mergeGeometries(normalized);
  if (decoGeo) {
    const mesh = new THREE.Mesh(decoGeo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.castShadow = mesh.receiveShadow = true;
    meshes.push(mesh);
  }
  return meshes;
}
