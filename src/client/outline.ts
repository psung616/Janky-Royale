/**
 * 외곽선 (RC-140, D-024 1b-1): 물체 뒤에 검은 '껍데기'(뒷면만 그리는 살짝 부푼 복제)를 한 겹 둔다.
 * 지오메트리는 원본과 같이 쓰고(메모리 그대로) 재질 하나를 모두가 나눠 쓴다. 굵기는 카메라 거리에 비례해
 * 화면에서 거의 같은 굵기(약 2px — RC-152, 예전 3~4px)로 보인다. 화질별 범위는 outlineMode — 높음은 화면 후처리(1b-2, post.ts)가 맡는다.
 */
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { GfxSettings } from './gfx_presets.ts';

/** off = 없음 · near = 가까운 캐릭터만(낮음) · objects = 캐릭터·차·통·무기(중간) · post = 화면 후처리(높음, 1b-2) */
export type OutlineMode = 'off' | 'near' | 'objects' | 'post';

/** 화질 → 외곽선 범위. 툰이 아니거나 설정에서 끄면 없음 */
export function outlineMode(s: GfxSettings, toon: boolean): OutlineMode {
  if (!toon || s.outline === 'off') return 'off';
  const preset = s.preset === 'custom' ? (s.shadows === 'soft' || s.ao ? 'high' : s.shadows === 'on' ? 'medium' : 'low') : s.preset;
  if (preset === 'low') return 'near';
  if (preset === 'medium') return 'objects';
  return 'post';
}

/**
 * 화면 굵기: 거리(m) × 이 값 = 부푸는 양(m). 세로 시야 55°·1080px 에서 1px ≈ 거리 × 0.00096 → 약 1.9px
 * (RC-152 사용자 "캐릭터 테두리선이 너무 두껍다" → 절반쯤: 예전 0.0035·약 3.5px)
 */
export const OUTLINE_PER_M = 0.0018;
/** 아주 가까울 때 최소 굵기(m) (예전 0.012) */
export const OUTLINE_MIN = 0.006;
/** 아주 멀 때 최대 굵기(m) — 먼 사람이 검은 덩어리가 되지 않게 (예전 0.08) */
export const OUTLINE_MAX = 0.04;

let shared: THREE.MeshBasicMaterial | null = null;
/**
 * 높음 깊이 외곽선(post.ts)의 종류표 (RC-177): 재질이 화면 알파에 자기 종류를 적는다.
 * 물체 = 1 (아무것도 안 해도 됨, 선 있음) · 땅·바다·하늘·구름 = GROUND (자기 선은 없고 앞에 선 물체의 선은 받음) · 풀·껍데기 = 0.
 * MSAA 는 가장자리 픽셀의 알파를 네 표본의 평균으로 만든다 → GROUND 를 0.8 로 두면 풀이 한 표본이라도 섞인 픽셀은 0.75 이하,
 * 안 섞인 픽셀은 0.8 이상이라 평균이 되어도 종류가 뒤섞이지 않는다 (RC-142 의 0/1 두 종류는 풀 가장자리가 물체로 읽혀 검은 점이 됐음)
 */
export const POST_KIND = { none: 0, ground: 0.8, object: 1 } as const;
/**
 * 알파 표시는 외곽선 후처리를 쓰는 동안만 (world.ts 가 켜고 끔). three r187 은 화면 캔버스를 늘 알파 있는 것으로 만들기 때문에
 * 후처리 없이(낮음·중간) 알파를 줄이면 그 픽셀에 페이지 배경이 비친다
 */
const postTag = { value: 0 };
export function setPostTag(on: boolean): void {
  postTag.value = on ? 1 : 0;
}

/** 깊이 외곽선 굵기(px): 1080p 에서 2 — 캐릭터 껍데기(OUTLINE_PER_M, 약 1.9px)와 맞춘다. 셰이더가 픽셀 칸으로 세므로 정수 */
export const outlineWidth = (bufferHeight: number): number => Math.max(1, Math.round(bufferHeight / 540));

/** 이 재질이 그린 픽셀의 종류를 적는다 (불투명 재질용) */
export function setPostKind(m: THREE.Material, kind: 'none' | 'ground'): void {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    sh.uniforms.uPostTag = postTag;
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform float uPostTag;\nvoid main() {')
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>\n  gl_FragColor.a = mix(1.0, ${POST_KIND[kind].toFixed(2)}, uPostTag);`);
  };
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => `${key()}|post-${kind}`;
}

/** 하늘 돔처럼 셰이더를 직접 쓰는 재질이 같은 표시를 하게 (uniform 이름 uPostTag) */
export const postTagUniform = (): { value: number } => postTag;

/** 반투명 재질: 색만 섞고 뒤 픽셀의 종류 표시(알파)는 그대로 둔다 — 안 그러면 연기·이름표 뒤의 땅·풀이 물체로 읽혀 선이 생긴다 */
export function keepPostKind<T extends THREE.Material>(m: T): T {
  m.blendSrc = THREE.SrcAlphaFactor;
  m.blendDst = m.blending === THREE.AdditiveBlending ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
  m.blendEquation = THREE.AddEquation;
  m.blendSrcAlpha = THREE.ZeroFactor;
  m.blendDstAlpha = THREE.OneFactor;
  m.blending = THREE.CustomBlending;
  return m;
}

/** 반투명하지만 물체로 치는 재질(UFO 돔): 뒤가 땅·하늘이어도 선이 있다 */
export function solidPostKind<T extends THREE.Material>(m: T): T {
  keepPostKind(m).blendSrcAlpha = THREE.OneFactor;
  return m;
}

/**
 * 가까운 카메라에 비켜 주느라 반투명해진 캐릭터: 선이 없다(껍데기 선도 그동안 꺼진다). 표시를 0 으로 지워 뒤가 물체든 땅이든 같게 —
 * 후처리가 없을 때 0 으로 지우면 페이지 배경이 비치므로 그때는 그대로 둔다. on = false 면 보통 섞기로 되돌린다
 */
export function fadePostKind(m: THREE.Material, on: boolean): void {
  if (!on) {
    m.blending = THREE.NormalBlending;
    return;
  }
  if (m.blending !== THREE.CustomBlending) keepPostKind(m);
  m.blendDstAlpha = postTag.value > 0 ? THREE.ZeroFactor : THREE.OneFactor;
}

/** 모든 껍데기가 같이 쓰는 재질: 뒷면만, 법선 방향으로 거리 비례만큼 부풂 (인스턴스 메시도 됨) */
export function outlineMaterial(): THREE.MeshBasicMaterial {
  if (shared) return shared;
  const m = new THREE.MeshBasicMaterial({ color: 0x15121a, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        vec4 olp = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          olp = instanceMatrix * olp;
        #endif
        float olD = -(modelViewMatrix * olp).z;
        // 물체 배율로 나눠 세상 기준 굵기를 같게 (RC-152 — 캐릭터 팔다리 메시를 세로로 늘려 끝 테두리가 두꺼워졌음)
        vec3 olS = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
        #ifdef USE_INSTANCING
          olS *= vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        #endif
        transformed += normalize(normal) / max(olS, vec3(1e-4)) * clamp(olD * ${OUTLINE_PER_M.toFixed(5)}, ${OUTLINE_MIN.toFixed(4)}, ${OUTLINE_MAX.toFixed(4)});
      }`,
    );
  };
  // 셰이더가 달라졌음을 캐시에 알림
  m.customProgramCacheKey = () => 'jr-outline';
  // 높음에서도 캐릭터는 껍데기가 선 — 깊이 외곽선이 그 둘레에 한 겹 더 그리지 않게
  setPostKind(m, 'none');
  shared = m;
  return m;
}

const smooth = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
/**
 * 껍데기용 지오메트리: 위치가 같은 꼭짓점을 합쳐 법선을 평균낸다. 각진 도형(상자)은 면마다 법선이 갈라져 있어
 * 그대로 부풀리면 면끼리 벌어지기만 하고 테두리가 안 생긴다. 원본 지오메트리마다 한 번만 만든다(캐시)
 */
export function hullGeometry(src: THREE.BufferGeometry): THREE.BufferGeometry {
  let g = smooth.get(src);
  if (g) return g;
  const pos = src.getAttribute('position');
  const only = new THREE.BufferGeometry();
  only.setAttribute('position', pos);
  if (src.index) only.setIndex(src.index);
  g = mergeVertices(only, 1e-4);
  g.computeVertexNormals();
  g.boundingSphere = src.boundingSphere;
  if (!g.boundingSphere) g.computeBoundingSphere();
  smooth.set(src, g);
  return g;
}

/** 뼈로 움직이는 메시의 껍데기 지오메트리: 위치·뼈 번호·뼈 무게가 같은 꼭짓점을 합쳐 법선 평균 (캐시) */
export function skinnedHullGeometry(src: THREE.BufferGeometry): THREE.BufferGeometry {
  let g = smooth.get(src);
  if (g) return g;
  const only = new THREE.BufferGeometry();
  for (const a of ['position', 'skinIndex', 'skinWeight']) only.setAttribute(a, src.getAttribute(a));
  // 앞 hullCount 개까지만 외곽선 (그 뒤는 잎처럼 얇은 것 — clothes.ts)
  const n = src.userData.hullCount as number | undefined;
  if (src.index) only.setIndex(n === undefined ? src.index : Array.from(src.index.array.slice(0, n)));
  g = mergeVertices(only, 1e-4);
  g.computeVertexNormals();
  smooth.set(src, g);
  return g;
}

/** 메시 하나에 껍데기를 단다 (자식으로 — 같은 움직임). 이미 있으면 그것 */
export function addHull(mesh: THREE.Mesh): THREE.Mesh {
  const had = mesh.userData.hull as THREE.Mesh | undefined;
  if (had) return had;
  let hull: THREE.Mesh;
  if (mesh instanceof THREE.SkinnedMesh) {
    // 뼈로 움직이는 몸(새 몸 G1): 껍데기도 같은 뼈대에 묶는다 (자식이라 같은 자리 — bindMatrix 그대로)
    const sk = new THREE.SkinnedMesh(skinnedHullGeometry(mesh.geometry), outlineMaterial());
    sk.bind(mesh.skeleton, mesh.bindMatrix);
    sk.frustumCulled = false;
    hull = sk;
  } else hull = mesh instanceof THREE.InstancedMesh ? new THREE.InstancedMesh(hullGeometry(mesh.geometry), outlineMaterial(), mesh.count) : new THREE.Mesh(hullGeometry(mesh.geometry), outlineMaterial());
  if (hull instanceof THREE.InstancedMesh && mesh instanceof THREE.InstancedMesh) {
    // 위치는 원본 인스턴스 행렬을 그대로 같이 쓴다 (원본이 숨기면 껍데기도 숨음)
    hull.instanceMatrix = mesh.instanceMatrix;
    hull.boundingSphere = mesh.boundingSphere;
    hull.frustumCulled = mesh.frustumCulled;
  }
  hull.castShadow = false;
  hull.receiveShadow = false;
  hull.visible = false;
  hull.name = 'hull';
  mesh.add(hull);
  mesh.userData.hull = hull;
  return hull;
}

/** 무리(그룹) 안의 빛 받는 메시 모두에 껍데기 (기본 재질·투명·선은 뺌). 단 껍데기 목록을 돌려준다 */
export function addHulls(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.name === 'hull') return;
    const mat = o.material as THREE.Material;
    if (mat instanceof THREE.MeshBasicMaterial || mat.transparent || o.userData.noHull) return;
    meshes.push(o);
  });
  for (const m of meshes) out.push(addHull(m));
  return out;
}

/** 껍데기 목록 켜고 끄기 */
export function showHulls(hulls: readonly THREE.Mesh[], on: boolean): void {
  for (const h of hulls) h.visible = on;
}
