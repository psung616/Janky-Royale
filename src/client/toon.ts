/**
 * 툰 재질 (RC-139, D-024 1a 단계): 땅·건물·캐릭터·소품의 '빛 받는' 재질을 한 곳에서 만든다.
 * 화질 설정의 그림 스타일이 '툰'(기본)이면 MeshToonMaterial + 코드로 만든 계단 명암표(그라데이션 맵),
 * '예전'이면 RC-025 의 Lambert·Standard 를 그대로 만든다. 스타일은 페이지를 열 때 정해진다(바꾸면 새로고침).
 * 외부 그림 파일 없음 — 명암표는 DataTexture 4칸.
 */
import * as THREE from 'three';

/**
 * 지금 그림 스타일. settings.ts 가 페이지를 열 때 setToonStyle 로 정한다(여기서 settings 를 import 하지 않아
 * DOM 없는 테스트에서도 캐릭터 모듈을 불러올 수 있다). 정하기 전 기본은 툰.
 */
let toonOn = true;
export const toonStyle = (): boolean => toonOn;
export function setToonStyle(on: boolean): void {
  toonOn = on;
}

/** 빛 받는 재질 공통 타입 (툰이든 예전이든 색·텍스처·투명도는 같은 이름) */
export type LitMaterial = THREE.MeshToonMaterial | THREE.MeshLambertMaterial | THREE.MeshStandardMaterial;

/**
 * 명암 계단: 그늘 · 반그늘 · 밝음 · 하이라이트. 값이 너무 낮으면 그늘이 새까매져 그늘에서 적이 안 보인다 →
 * 가장 어두운 칸도 반구광이 받쳐 주도록 0.42 부터.
 */
export const TOON_STEPS = [0.42, 0.66, 0.86, 1];

let gradient: THREE.DataTexture | null = null;
export function toonGradient(): THREE.DataTexture {
  if (gradient) return gradient;
  const data = new Uint8Array(TOON_STEPS.length * 4);
  TOON_STEPS.forEach((v, i) => {
    const b = Math.round(v * 255);
    data.set([b, b, b, 255], i * 4);
  });
  const t = new THREE.DataTexture(data, TOON_STEPS.length, 1, THREE.RGBAFormat);
  // 계단이 부드럽게 섞이지 않게 (툰의 핵심)
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  gradient = t;
  return t;
}

type Params = THREE.MeshStandardMaterialParameters & THREE.MeshLambertMaterialParameters;

/** 툰 재질에 없는 값(거칠기·금속감·환경맵)은 버리고, 각진 면(flatShading)은 셰이더 정의로 넘긴다 */
function toonFrom(p: Params): THREE.MeshToonMaterial {
  const { roughness: _r, metalness: _m, envMap: _e, envMapIntensity: _ei, roughnessMap: _rm, metalnessMap: _mm, flatShading, ...rest } = p;
  const m = new THREE.MeshToonMaterial({ ...rest, gradientMap: toonGradient() } as THREE.MeshToonMaterialParameters);
  // three 는 재질 종류와 상관없이 material.flatShading 을 읽어 FLAT_SHADED 를 켠다 (타입 정의엔 없음)
  if (flatShading) Object.assign(m, { flatShading: true });
  return m;
}

/** 예전 Lambert 자리 (땅·건물·나무·풀·소품) */
export function lambert(p: THREE.MeshLambertMaterialParameters = {}): THREE.MeshToonMaterial | THREE.MeshLambertMaterial {
  return toonStyle() ? toonFrom(p) : new THREE.MeshLambertMaterial(p);
}

/** 예전 Standard 자리 (캐릭터·총·차·수송기·UFO·가스통) */
export function standard(p: THREE.MeshStandardMaterialParameters = {}): THREE.MeshToonMaterial | THREE.MeshStandardMaterial {
  return toonStyle() ? toonFrom(p) : new THREE.MeshStandardMaterial(p);
}
