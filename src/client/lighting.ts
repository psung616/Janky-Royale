/**
 * 렌더링 설정 (RC-025, RC-027 화질 3단계): 색공간 sRGB · ACES 톤매핑 · 하늘 환경맵(IBL) · 메인/보조 조명 · 그래픽 품질.
 * 경기 화면(world.ts)과 상점 미리보기(shop.ts)가 함께 쓴다.
 *
 * 환경맵: 외부 .hdr 파일 대신 코드로 만든 하늘(위 파랑 → 지평선 → 땅 + 밝은 해)을 PMREM 으로 구워 쓴다.
 * 해 부분은 색을 1 보다 크게(HDR) 넣어 반사·하이라이트가 살아난다. 외부 에셋 없음(D-005).
 */
import * as THREE from 'three';
import type { QualityProfile } from './gfx_presets.ts';
import { HORIZON, ZENITH } from './sky.ts';
import { toonStyle } from './toon.ts';

/** 톤매핑 노출 (ACES 는 중간 톤을 조금 어둡게 만들어 보정) */
export const EXPOSURE = 1.05;

export type { QualityProfile } from './gfx_presets.ts';
export { qualityProfile } from './gfx_presets.ts';

/** 렌더러 공통 설정: sRGB 출력 + 톤매핑 — 툰(RC-139)은 색을 덜 깎는 Neutral, 예전은 ACES */
export function setupRenderer(r: THREE.WebGLRenderer): void {
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = toonStyle() ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
  r.toneMappingExposure = EXPOSURE;
}

/** 품질을 렌더러에 적용. 그림자 설정이 바뀌었으면 true (→ refreshMaterials 로 재질을 다시 컴파일) */
export function applyQuality(r: THREE.WebGLRenderer, p: QualityProfile): boolean {
  r.setPixelRatio(p.pixelRatio);
  const changed = r.shadowMap.enabled !== p.shadows || r.shadowMap.type !== p.shadowType;
  r.shadowMap.enabled = p.shadows;
  r.shadowMap.type = p.shadowType;
  r.shadowMap.needsUpdate = true;
  return changed;
}

/** 그림자 종류가 바뀐 뒤 장면의 재질을 다시 컴파일하게 한다 */
export function refreshMaterials(scene: THREE.Object3D): void {
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (!m) return;
    for (const x of Array.isArray(m) ? m : [m]) x.needsUpdate = true;
  });
}

/** 해 방향 (정규화). 메인 조명도 이 방향에서 비춘다 */
export const SUN_DIR = new THREE.Vector3(40, 90, 25).normalize();

/** 경기 화면의 빛 한 벌. 색은 sRGB hex, 세기는 three 단위 */
export interface LightRig {
  sun: { color: number; power: number };
  /** 하늘빛(위·아래) — 그늘의 색을 정한다 */
  hemi: { sky: number; ground: number; power: number };
  /** 해 반대쪽 약한 빛 */
  fill: { color: number; power: number };
  /** 안개가 시작하는 거리 = 시야 거리 × 이 값, 단 fogMin(m) 보다 가까이 오지 않는다 */
  fogNear: number;
  fogMin: number;
}
/** 안개가 시작하는 거리(m) */
export const fogStart = (rig: LightRig, viewDistance: number): number => Math.max(rig.fogMin, viewDistance * rig.fogNear);
/** 툰 (RC-179, 수치의 뜻은 docs/design/visual_contract.md): 해는 노랗게, 땅 그림자는 푸르게(하늘빛만), 벽 그늘은 땅에서 되비친 따뜻한 빛으로 탁하지 않게, 안개는 전(0.4)보다 일찍 옅게 시작해 가까움·중간·멂이 층으로 보인다(140m 아래로 당기면 수송기에서 섬이 뿌옇다 — 낮음은 예전 거리 그대로) */
export const TOON_LIGHT: LightRig = {
  sun: { color: 0xffe8c2, power: 3.2 },
  hemi: { sky: 0xbfe0ff, ground: 0xc0b08c, power: 0.9 },
  fill: { color: 0xa9d0ff, power: 0.4 },
  fogNear: 0.28,
  fogMin: 140,
};
/** 예전 그림(?style=classic) — RC-096 값 그대로 */
export const CLASSIC_LIGHT: LightRig = {
  sun: { color: 0xfff1d6, power: 3 },
  hemi: { sky: 0xcfe6ff, ground: 0x6f7f4a, power: 0.9 },
  fill: { color: 0xc4d6ff, power: 0.35 },
  fogNear: 0.4,
  fogMin: 0,
};
export const lightRig = (): LightRig => (toonStyle() ? TOON_LIGHT : CLASSIC_LIGHT);

/**
 * 하늘 환경맵을 만든다: 큰 구 안쪽에 세로 그라데이션(정점 색) + 해 원반 + 옅은 구름 띠를 그리고 PMREM 으로 굽는다.
 * 같은 렌더러에서 한 번만 만들어 재사용한다.
 */
const envCache = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();
export function skyEnvironment(r: THREE.WebGLRenderer): THREE.Texture {
  const hit = envCache.get(r);
  if (hit) return hit;
  const scene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(50, 48, 24);
  const pos = geo.attributes.position!;
  const cols = new Float32Array(pos.count * 3);
  // 경기 화면의 하늘 돔과 같은 색 (반사에 비치는 하늘 = 보이는 하늘)
  const zenith = ZENITH.clone();
  const horizon = HORIZON.clone();
  const ground = new THREE.Color(0x5b5a48);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 50;
    if (y >= 0) c.copy(horizon).lerp(zenith, Math.pow(y, 0.6));
    else c.copy(horizon).lerp(ground, Math.min(1, -y * 4));
    // HDR: 하늘이 땅보다 훨씬 밝다
    c.multiplyScalar(y >= 0 ? 1.3 : 0.55);
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, toneMapped: false })));
  // 해: 아주 밝은 원반(HDR 값 > 1) → 금속·피부에 하이라이트
  const sun = new THREE.Mesh(new THREE.SphereGeometry(3.2, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(18, 16, 13), toneMapped: false }));
  sun.position.copy(SUN_DIR).multiplyScalar(44);
  scene.add(sun);
  // 지평선 근처 구름 띠 (부드러운 밝기 변화)
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const cloud = new THREE.Mesh(new THREE.SphereGeometry(6, 10, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.6, 1.65), toneMapped: false }));
    cloud.position.set(Math.cos(a) * 44, 6 + (i % 3) * 3, Math.sin(a) * 44);
    cloud.scale.set(1.8, 0.5, 1);
    scene.add(cloud);
  }
  const pmrem = new THREE.PMREMGenerator(r);
  const tex = pmrem.fromScene(scene, 0.035).texture;
  pmrem.dispose();
  geo.dispose();
  envCache.set(r, tex);
  return tex;
}

/** 캐릭터 그림자 여드름(shadow acne) 방지 값 */
export function tuneShadow(light: THREE.DirectionalLight): void {
  light.shadow.bias = -0.0004;
  light.shadow.normalBias = 0.03;
}

/**
 * 상점 미리보기·카드용 스튜디오 조명: 메인(따뜻한 앞 대각선, 그림자) + 보조(차가운 반대쪽) + 테두리광(뒤)
 * + 바닥 접지 그림자(ShadowMaterial: 그림자만 보이는 투명 바닥). 품질이 low 면 그림자·환경맵 없이.
 */
export function studioLights(scene: THREE.Scene, r: THREE.WebGLRenderer, p: QualityProfile): void {
  // 툰 재질은 환경맵을 받지 않는다 (RC-139) → 굽지 않음
  const env = p.environment && !toonStyle();
  scene.environment = env ? skyEnvironment(r) : null;
  scene.environmentIntensity = 0.7;
  scene.add(new THREE.HemisphereLight(0xfff4e0, 0x4a4f58, env ? 0.9 : 2.0));
  const key = new THREE.DirectionalLight(0xfff0dc, 2.0);
  key.position.set(2.2, 4, 3);
  key.castShadow = p.shadows;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = key.shadow.camera.bottom = -1.4;
  key.shadow.camera.right = key.shadow.camera.top = 1.4;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 10;
  tuneShadow(key);
  key.shadow.normalBias = 0.015;
  const fill = new THREE.DirectionalLight(0xb8ccff, 0.9);
  fill.position.set(-3, 1.5, 1.5);
  const rim = new THREE.DirectionalLight(0xffffff, 1.3);
  rim.position.set(-1, 2.5, -3.5);
  scene.add(key, fill, rim);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1.1, 40), p.shadows ? new THREE.ShadowMaterial({ opacity: 0.45 }) : new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
}
