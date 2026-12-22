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
 * 명암 계단 (RC-178): 해를 얼마나 마주 보나(N·L, −1~1)가 from 이상이면 그 색을 햇빛에 곱한다.
 * 해를 등진 면과 드리운 그림자는 같은 '그늘' 색 — 그늘은 살짝 푸르게(탁한 회색·남색이 되지 않게 밝기는 남김).
 * 집·상자는 축에 맞춰 서 있어 벽 넷의 N·L 이 ±0.39·±0.25 로 정해져 있다 → 네 벽이 서로 다른 칸에 들도록 경계를 잡았다.
 * 0.16 아래는 그늘: 해를 비스듬히 스치는 면은 그림자 지도 한 칸 안에서 높이가 크게 달라 자기 그림자로 빗금이 생긴다.
 */
export const TOON_STEPS: readonly { from: number; color: readonly [number, number, number] }[] = [
  { from: -1, color: [0.17, 0.19, 0.22] },
  { from: -0.32, color: [0.25, 0.275, 0.31] },
  { from: 0.16, color: [0.82, 0.82, 0.81] },
  { from: 0.32, color: [1, 1, 1] },
];
/** 드리운 그림자의 색 = 해와 직각인(N·L 0) 면의 색 */
export const TOON_SHADE = TOON_STEPS[1]!.color;
/** 사람에게 그늘을 얼마나 옅게 하나 (0 = 그대로, 1 = 그늘 없음) */
export const SOFT_SHADE = 0.35;
/** 명암표 칸 수. 칸 사이는 부드럽게 읽어 계단 경계가 한 칸(N·L 0.03)만큼만 번진다 — 계단 톱니를 없앤다 */
export const TOON_TEXELS = 64;

let gradient: THREE.DataTexture | null = null;
export function toonGradient(): THREE.DataTexture {
  if (gradient) return gradient;
  const data = new Uint8Array(TOON_TEXELS * 4);
  for (let i = 0; i < TOON_TEXELS; i++) {
    const nl = ((i + 0.5) / TOON_TEXELS) * 2 - 1;
    const step = [...TOON_STEPS].reverse().find((s) => nl >= s.from)!;
    data.set([...step.color.map((v) => Math.round(v * 255)), 255], i * 4);
  }
  const t = new THREE.DataTexture(data, TOON_TEXELS, 1, THREE.RGBAFormat);
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  gradient = t;
  return t;
}

/**
 * 툰 그림자 (RC-178). three 는 그림자 값을 빛 색에 곱한 뒤 명암 칸을 고른다. 툰은 해를 등진 면도 햇빛을 일부 받으므로
 * 그 면이 그림자 지도에서 자기 자신(기본으로 뒷면이 그려짐)과 비교돼 점무늬가 생겼다(흰 티 얼룩·나무상자·벽의 탁한 남색).
 * → 그림자 값을 따로 들고 있다가 '마주 본 칸의 색 ↔ 그늘 색' 을 고르는 데만 쓴다. 등진 면은 이미 그늘 색 이하라 그림자가 아무 영향도 주지 않는다.
 * 재질의 onBeforeCompile 은 옷·얼굴·아이템이 통째로 갈아 끼우므로 셰이더 조각(ShaderChunk) 한 곳에서 바꾼다 — 툰 재질에만 걸린다(TOON).
 */
export function patchToonShadow(chunk: Record<string, string>): void {
  if (chunk.gradientmap_pars_fragment?.includes('jrShadow')) return; // 개발 서버가 이 파일만 다시 불러온 때
  const swap = (key: string, from: string, to: string) => {
    if (!chunk[key]?.includes(from)) throw new Error(`three 셰이더 조각 ${key} 가 바뀜 — toon.ts patchToonShadow 를 새 버전에 맞출 것`);
    chunk[key] = chunk[key].replace(from, () => to);
  };
  const vec = (c: readonly number[]) => `vec3( ${c.map((v) => v.toFixed(3)).join(', ')} )`;
  swap('gradientmap_pars_fragment', 'vec3 getGradientIrradiance(', `float jrShadow = 1.0;\nvec3 getGradientIrradiance(`);
  swap(
    'gradientmap_pars_fragment',
    'return vec3( texture2D( gradientMap, coord ).r );',
    `vec3 lit = texture2D( gradientMap, coord ).rgb;
		#ifdef JR_SOFT_SHADE
			lit = mix( lit, vec3( 1.0 ), ${SOFT_SHADE.toFixed(2)} );
			vec3 shade = mix( ${vec(TOON_SHADE)}, vec3( 1.0 ), ${SOFT_SHADE.toFixed(2)} );
		#else
			vec3 shade = ${vec(TOON_SHADE)};
		#endif
		// 그림자 가장자리는 흐린 폭의 가운데만 남겨 또렷하게 — 넓게 흐린 표본의 점(노이즈)도 같이 사라진다
		return mix( min( lit, shade ), lit, smoothstep( 0.25, 0.75, jrShadow ) );`,
  );
  // 표본 방향을 픽셀마다 무작위로 돌리면 경계가 점으로 흩어진다 → 툰은 방향을 고정해 매끈하게
  swap('shadowmap_pars_fragment', 'return fract( 52.9829189', '#ifdef TOON\n\t\t\t\treturn 0.0;\n\t\t\t#endif\n\t\t\treturn fract( 52.9829189');
  swap('lights_fragment_begin', 'getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight );\n\t\t#ifdef TOON\n\t\tjrShadow = 1.0;\n\t\t#endif');
  const line = /directLight\.color \*= (\( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap[^;]*);/.exec(chunk.lights_fragment_begin!);
  if (!line) throw new Error('three 셰이더 조각 lights_fragment_begin 이 바뀜 — toon.ts patchToonShadow 를 새 버전에 맞출 것');
  swap('lights_fragment_begin', line[0], `#ifdef TOON\n\t\tjrShadow = ${line[1]};\n\t\t#else\n\t\t${line[0]}\n\t\t#endif`);
}
patchToonShadow(THREE.ShaderChunk as unknown as Record<string, string>);

/** 사람의 피부·옷은 그늘을 옅게 — 얼굴이 얼룩져 보이지 않고, 그늘 속에서도 사람이 배경보다 밝게 남는다 (RC-178) */
export function softShade<T extends THREE.Material>(m: T): T {
  if (m instanceof THREE.MeshToonMaterial) m.defines = { ...m.defines, JR_SOFT_SHADE: '' };
  return m;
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
