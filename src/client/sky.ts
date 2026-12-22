/**
 * 하늘 (RC-027): 위아래 그라데이션 하늘 돔 + 코드로 만든 로우폴리 구름(천천히 흐름). 외부 파일 없음(D-005).
 * 돔·구름은 카메라를 따라다녀 항상 같은 거리에 보이고, 안개를 받지 않는다. 드로우콜 2개.
 * 지평선 색 = 안개 색(HORIZON) → 먼 곳이 하늘로 자연스럽게 사라진다.
 * RC-055: 지평선에 먼 섬·산이 빙 둘러 보이는 띠(사용자가 준 파노라마 그림, D-005 예외 — public/images/bg/horizon_band.webp).
 *   그림의 하늘 색은 미리 HORIZON 으로 옮기고 하늘 부분은 투명하게 만들어 둠(`scripts/make_bg_layers.py` 로 변환).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { keepPostKind, POST_KIND, postTagUniform, setPostKind } from './outline.ts';
import { lambert, toonStyle } from './toon.ts';

/** 하늘 꼭대기·지평선 색. 안개와 환경맵이 같은 값을 쓴다 */
export const ZENITH = new THREE.Color(0x4f8fd6);
/** 툰의 하늘 꼭대기 — 더 진한 파랑 (RC-179). 지평선 색은 띠 그림이 거기에 맞춰져 있어 그대로 */
export const TOON_ZENITH = new THREE.Color(0x2f88dc);
export const HORIZON = new THREE.Color(0xcfe4f2);
/** 지평선 아래(바다 끝 너머)도 안개 색과 같게 → 경계선이 안 보인다 */
const BELOW = HORIZON.clone();

const DOME_R = 1000;
const MAX_CLOUDS = 14;
/** 구름이 흩어진 반경·높이, 바람(m/s) */
const CLOUD_SPREAD = 900;
const WIND = new THREE.Vector2(2.2, 0.9);
/** 지평선 띠: 반지름, 지평선 위·아래 각도(라디안 — 원본 파노라마 2508px = 360° 에서 땅 54px 위·바다 8px 아래) */
const BAND_URL = './images/bg/horizon_band.webp';
const BAND_R = 900;
const BAND_UP = 54 / (2508 / (Math.PI * 2));
const BAND_DOWN = 8 / (2508 / (Math.PI * 2));

export class Sky {
  readonly group = new THREE.Group();
  private readonly clouds: THREE.InstancedMesh;
  private readonly base: { x: number; z: number; y: number; s: number; r: number }[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly sc = new THREE.Vector3();
  private t = 0;
  private readonly band: THREE.Mesh;

  constructor() {
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(DOME_R, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        // 안개는 톤매핑 뒤에 섞이므로 하늘도 톤매핑하지 않아야 지평선에서 안개와 같은 색이 된다
        toneMapped: false,
        uniforms: { zenith: { value: (toonStyle() ? TOON_ZENITH : ZENITH).clone() }, horizon: { value: HORIZON.clone() }, below: { value: BELOW.clone() }, uPostTag: postTagUniform() },
        vertexShader: /* glsl */ `
          varying float vH;
          void main() {
            vH = normalize(position).y;
            vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_Position = p.xyww; // 항상 가장 먼 깊이
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 zenith; uniform vec3 horizon; uniform vec3 below; uniform float uPostTag;
          varying float vH;
          void main() {
            vec3 c = vH >= 0.0 ? mix(horizon, zenith, pow(clamp(vH, 0.0, 1.0), 0.55)) : mix(horizon, below, clamp(-vH * 6.0, 0.0, 1.0));
            gl_FragColor = vec4(c, mix(1.0, ${POST_KIND.ground.toFixed(2)}, uPostTag)); // 외곽선 종류 = 땅·하늘 (RC-177)
            #include <colorspace_fragment>
          }`,
      }),
    );
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    this.group.add(dome);

    // 지평선 띠 (RC-055): 안쪽을 보는 열린 원기둥. 그림이 없으면 그냥 안 보임(투명)
    const top = BAND_R * Math.tan(BAND_UP);
    const bottom = -BAND_R * Math.tan(BAND_DOWN);
    const bandGeo = new THREE.CylinderGeometry(BAND_R, BAND_R, top - bottom, 96, 1, true);
    bandGeo.translate(0, (top + bottom) / 2, 0);
    const tex = new THREE.TextureLoader().load(BAND_URL);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    this.band = new THREE.Mesh(bandGeo, keepPostKind(new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false })));
    this.band.renderOrder = -9;
    this.band.frustumCulled = false;
    this.group.add(this.band);

    // 구름 한 덩어리 = 납작한 로우폴리 구 5개 (모든 구름이 같은 모양을 크기·회전만 달리 쓴다)
    const lumps: THREE.BufferGeometry[] = [];
    const parts: [number, number, number, number][] = [[0, 0, 0, 1], [1.1, -0.15, 0.2, 0.75], [-1.05, -0.2, -0.1, 0.7], [0.4, 0.35, -0.3, 0.65], [-0.5, 0.25, 0.35, 0.6]];
    for (const [x, y, z, r] of parts) {
      const g = new THREE.IcosahedronGeometry(r, 1);
      g.scale(1, 0.62, 1);
      g.translate(x, y, z);
      lumps.push(g);
    }
    const geo = mergeGeometries(lumps)!;
    for (const g of lumps) g.dispose();
    this.clouds = new THREE.InstancedMesh(geo, lambert({ color: 0xffffff, emissive: 0xc9d6e2, emissiveIntensity: toonStyle() ? 0.8 : 0.55, flatShading: true, fog: false }), MAX_CLOUDS);
    setPostKind(this.clouds.material as THREE.Material, 'ground');
    this.clouds.frustumCulled = false;
    // 고정 시드(보기용)로 흩어 놓는다 — 게임 로직이 아니라 Math.random 금지 규칙과 무관하지만 매번 같은 하늘이 되게
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < MAX_CLOUDS; i++) {
      this.base.push({ x: (rnd() * 2 - 1) * CLOUD_SPREAD, z: (rnd() * 2 - 1) * CLOUD_SPREAD, y: 190 + rnd() * 80, s: 22 + rnd() * 26, r: rnd() * Math.PI });
    }
    this.group.add(this.clouds);
  }

  /** 보이는 구름 개수 (화질) */
  setCloudCount(n: number): void {
    this.clouds.count = Math.max(0, Math.min(MAX_CLOUDS, n));
  }

  /** 매 프레임: 카메라를 따라가고 구름을 바람 방향으로 흘린다(범위를 넘으면 반대편에서 다시 나온다) */
  update(dt: number, cam: THREE.Vector3): void {
    this.t += dt;
    this.group.position.set(cam.x, 0, cam.z);
    this.group.children[0]!.position.y = cam.y;
    this.band.position.y = cam.y; // 아주 먼 곳의 지평선은 늘 눈높이
    const span = CLOUD_SPREAD * 2;
    const wrap = (v: number) => ((((v + CLOUD_SPREAD) % span) + span) % span) - CLOUD_SPREAD;
    for (let i = 0; i < this.clouds.count; i++) {
      const b = this.base[i]!;
      // 세계 좌표로 흐르게: 카메라가 움직여도 구름은 제자리에서 바람만큼만 움직인다
      const x = wrap(b.x + WIND.x * this.t - cam.x);
      const z = wrap(b.z + WIND.y * this.t - cam.z);
      this.q.setFromAxisAngle(this.v.set(0, 1, 0), b.r);
      this.m.compose(this.v.set(x, b.y, z), this.q, this.sc.set(b.s, b.s, b.s));
      this.clouds.setMatrixAt(i, this.m);
    }
    this.clouds.instanceMatrix.needsUpdate = true;
  }
}
