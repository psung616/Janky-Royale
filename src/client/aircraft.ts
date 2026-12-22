/**
 * 수송기 모델 (RC-034): 기본 도형으로 만든 오리지널 화물 수송기. 앞쪽 = +z (world 가 rotation.y 로 돌린다).
 * - 둥근 동체(회전체) + 위로 들린 꼬리 + 열린 뒤 화물 문, 높은 날개, 엔진 4개 + 회전 프로펠러(흐린 원판), 꼬리날개, 창문, 항법등
 * - 재질별로 한 덩어리로 합친다 (동체·포인트색·유리·어두운 곳) + 프로펠러 4 + 원판 4 + 등 3 → 드로우콜 약 15 (수송기는 하나뿐)
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { keepPostKind } from './outline.ts';
import { standard } from './toon.ts';

/** 엔진 위치 (x, 날개 아래 y, 앞 z) */
const ENGINES: [number, number, number][] = [
  [-9.5, 1.15, 3.2],
  [-5, 1.0, 3.6],
  [5, 1.0, 3.6],
  [9.5, 1.15, 3.2],
];
const PROP_SPIN = 38; // rad/s

/** 동체: 옆에서 본 반지름 윤곽(꼬리 z=-11 → 기수 z=10.6)을 돌려 만들고, 꼬리 쪽을 위로 들어 올린다 */
function fuselage(): THREE.BufferGeometry {
  const prof: [number, number][] = [
    [0.05, -11.2], [0.55, -10.8], [1.0, -9.4], [1.45, -7], [1.75, -4], [1.82, 0], [1.8, 4.5], [1.62, 7], [1.2, 8.9], [0.6, 10.1], [0.05, 10.7],
  ];
  const geo = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 16).rotateX(Math.PI / 2);
  // rotateX(+90°): 회전축(y) → z (꼬리 −z, 기수 +z)
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);
    let y = p.getY(i);
    // 꼬리 들림: z < -3 부터 위로 (화물기 모양)
    if (z < -3) y += ((-3 - z) / 8.2) ** 1.6 * 1.25;
    // 아래 배는 조금 평평하게
    if (y < -1.2) y = -1.2 + (y + 1.2) * 0.5;
    p.setXYZ(i, p.getX(i), y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** 끝으로 갈수록 좁아지는 판 (날개·꼬리날개): 폭 span, 두께 th, 뿌리 시위 root, 끝 시위 tip */
function taperedPlate(span: number, th: number, root: number, tip: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(span, th, root, 8, 1, 1);
  const p = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const k = Math.abs(p.getX(i)) / (span / 2);
    const s = 1 + (tip / root - 1) * k;
    // 뒷전은 곧게, 앞전이 뒤로 젖혀지게
    const z = p.getZ(i);
    p.setZ(i, (z + root / 2) * s - root / 2 + (root - tip) * 0.15 * k);
  }
  geo.computeVertexNormals();
  return geo;
}

export class Aircraft {
  readonly root = new THREE.Group();
  /** 기체 흔들림·기울임을 주는 안쪽 묶음 */
  private readonly body = new THREE.Group();
  private readonly props: THREE.Object3D[] = [];
  private readonly strobe: THREE.Mesh;
  private time = 0;

  constructor() {
    const metal = standard({ color: 0xc3c9cf, roughness: 0.55, metalness: 0.35 });
    const accent = standard({ color: 0x2f4a62, roughness: 0.6, metalness: 0.2 });
    const glass = standard({ color: 0x1b2733, roughness: 0.15, metalness: 0.6 });
    const dark = standard({ color: 0x23262a, roughness: 0.9, metalness: 0 });

    const metalParts: THREE.BufferGeometry[] = [fuselage()];
    // 높은 날개 (동체 위)
    metalParts.push(taperedPlate(31, 0.38, 4.0, 2.0).translate(0, 1.72, 1.4));
    // 수평 꼬리날개 (들린 꼬리 위)
    metalParts.push(taperedPlate(11.5, 0.26, 2.6, 1.3).translate(0, 2.25, -9.6));
    // 세로 꼬리날개: 위로 갈수록 뒤로 젖힌 판
    const fin = new THREE.BoxGeometry(0.32, 4.6, 3.4, 1, 4, 1);
    {
      const p = fin.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const k = (p.getY(i) + 2.3) / 4.6;
        p.setZ(i, p.getZ(i) * (1 - 0.45 * k) - k * 1.6);
      }
      fin.computeVertexNormals();
    }
    metalParts.push(fin.translate(0, 4.4, -8.9));
    // 바퀴 덮개 (동체 아래 양옆 볼록)
    for (const x of [-1.55, 1.55]) metalParts.push(new THREE.CapsuleGeometry(0.55, 4.2, 4, 8).rotateX(Math.PI / 2).translate(x, -0.95, 0.2));
    // 엔진 몸통
    for (const [x, y, z] of ENGINES) {
      metalParts.push(new THREE.CylinderGeometry(0.55, 0.68, 3.6, 10).rotateX(Math.PI / 2).translate(x, y, z - 1.2));
      metalParts.push(new THREE.BoxGeometry(0.3, 0.6, 2.4).translate(x, y + 0.55, z - 1.4)); // 날개와 잇는 기둥
    }

    const accentParts: THREE.BufferGeometry[] = [];
    // 옆 띠 (동체 양옆, 창문 아래)
    for (const s of [-1, 1]) accentParts.push(new THREE.BoxGeometry(0.06, 0.22, 15).translate(s * 1.8, -0.05, 0.4));
    // 꼬리 끝 색, 엔진 앞 덮개(스피너)
    accentParts.push(new THREE.BoxGeometry(0.36, 1.0, 1.9).translate(0, 6.3, -10.8));
    for (const [x, y, z] of ENGINES) accentParts.push(new THREE.ConeGeometry(0.32, 0.8, 10).rotateX(Math.PI / 2).translate(x, y, z + 0.95));

    const glassParts: THREE.BufferGeometry[] = [];
    // 조종석 유리: 기수 위쪽에 비스듬한 판 4장
    for (const [x, ry] of [[-0.75, 0.55], [-0.26, 0.12], [0.26, -0.12], [0.75, -0.55]] as const) {
      glassParts.push(new THREE.BoxGeometry(0.5, 0.42, 0.06).rotateX(-0.75).rotateY(ry).translate(x, 1.12, 8.25 - Math.abs(x) * 0.35));
    }
    // 옆 창문 줄
    for (const s of [-1, 1]) for (let z = -3.5; z <= 5.5; z += 1.15) glassParts.push(new THREE.BoxGeometry(0.06, 0.34, 0.34).translate(s * 1.81, 0.42, z));

    const darkParts: THREE.BufferGeometry[] = [];
    // 열린 뒤 화물 문: 안쪽 어두운 구멍 + 아래로 내려간 경사판
    darkParts.push(new THREE.BoxGeometry(2.3, 0.05, 3.2).rotateX(0.52).translate(0, -0.15, -8.1));
    const ramp = new THREE.BoxGeometry(2.4, 0.14, 3.0).translate(0, 0, -1.5).rotateX(0.32).translate(0, -1.05, -6.6);
    metalParts.push(ramp);

    this.body.add(
      new THREE.Mesh(mergeGeometries(metalParts)!, metal),
      new THREE.Mesh(mergeGeometries(accentParts)!, accent),
      new THREE.Mesh(mergeGeometries(glassParts)!, glass),
      new THREE.Mesh(mergeGeometries(darkParts)!, dark),
    );

    // 프로펠러: 날 4개 + 돌 때 흐린 원판
    const bladeGeo = mergeGeometries([new THREE.BoxGeometry(0.2, 3.1, 0.06), new THREE.BoxGeometry(3.1, 0.2, 0.06)])!;
    const discGeo = new THREE.CircleGeometry(1.58, 24);
    const discMat = keepPostKind(new THREE.MeshBasicMaterial({ color: 0x30343a, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }));
    for (const [x, y, z] of ENGINES) {
      const blades = new THREE.Mesh(bladeGeo, dark);
      blades.position.set(x, y, z + 0.75);
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.position.set(x, y, z + 0.72);
      this.props.push(blades);
      this.body.add(blades, disc);
    }

    // 항법등: 왼쪽 빨강·오른쪽 초록, 꼬리 흰 깜빡이
    const lamp = new THREE.SphereGeometry(0.16, 8, 6);
    const red = new THREE.Mesh(lamp, new THREE.MeshBasicMaterial({ color: 0xff3030 }));
    red.position.set(-15.4, 1.72, 1.0);
    const green = new THREE.Mesh(lamp, new THREE.MeshBasicMaterial({ color: 0x30ff60 }));
    green.position.set(15.4, 1.72, 1.0);
    this.strobe = new THREE.Mesh(lamp, new THREE.MeshBasicMaterial({ color: 0xffffff }));
    this.strobe.position.set(0, 6.85, -11.6);
    this.body.add(red, green, this.strobe);

    this.root.add(this.body);
  }

  /** 프로펠러 회전·깜빡이·살짝 흔들림 */
  update(dt: number): void {
    this.time += dt;
    for (let i = 0; i < this.props.length; i++) this.props[i]!.rotation.z += PROP_SPIN * dt * (i < 2 ? -1 : 1);
    this.strobe.visible = this.time % 1.2 < 0.08;
    const t = this.time;
    this.body.position.y = Math.sin(t * 0.9) * 0.25 + Math.sin(t * 2.3) * 0.06;
    this.body.rotation.z = Math.sin(t * 0.6) * 0.025;
    this.body.rotation.x = Math.sin(t * 0.75 + 1) * 0.012;
  }
}
