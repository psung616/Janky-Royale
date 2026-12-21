/**
 * '높음' 화질 후처리 (RC-027): 주변광 차폐(GTAO, 은은하게) + 안티에일리어싱(MSAA 렌더 타깃).
 * 툰 외곽선 (RC-141, 1b-2): 깊이 차이로 모든 물체의 테두리를 검게 그린다(높음 화질 + 툰). 먼 곳은 안개에 맞춰 옅어진다.
 * three 에 들어 있는 examples(jsm) 만 쓴다 — 의존성 추가 없음(D-008). 낮음·중간에서는 이 파일을 불러오지도 않는다.
 * 렌더 타깃에 그릴 때는 톤매핑이 안 걸리고, 마지막 OutputPass 가 톤매핑·sRGB 를 한 번 한다.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/** 깊이 테두리 셰이더: 이웃 4점과의 거리 차이가 (가까운 쪽 거리 × EDGE_REL) 를 넘으면 선 */
const OutlineShader = {
  name: 'JrDepthOutline',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    texel: { value: new THREE.Vector2(1, 1) },
    cameraNear: { value: 0.1 },
    cameraFar: { value: 1000 },
    fadeNear: { value: 80 },
    fadeFar: { value: 400 },
    lineColor: { value: new THREE.Color(0x15121a) },
  },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    #include <packing>
    uniform sampler2D tDiffuse; uniform sampler2D tDepth;
    uniform vec2 texel; uniform float cameraNear; uniform float cameraFar; uniform float fadeNear; uniform float fadeFar;
    uniform vec3 lineColor;
    varying vec2 vUv;
    float dist(vec2 uv) { return -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, cameraNear, cameraFar); }
    // 알파 0 = 외곽선에서 뺀 재질(풀·캐릭터 껍데기, RC-142): 그 픽셀이 나보다 앞에 있으면 경계로 치지 않는다
    float nb(vec2 uv, float c) { float z = dist(uv); return (texture2D(tDiffuse, uv).a < 0.5 && z < c) ? c : z; }
    void main() {
      vec4 col = texture2D(tDiffuse, vUv);
      if (col.a < 0.5) { gl_FragColor = vec4(col.rgb, 1.0); return; }
      float c = dist(vUv);
      float l = nb(vUv - vec2(texel.x, 0.0), c); float r = nb(vUv + vec2(texel.x, 0.0), c);
      float d = nb(vUv - vec2(0.0, texel.y), c); float u = nb(vUv + vec2(0.0, texel.y), c);
      float near = min(c, min(min(l, r), min(d, u)));
      float diff = max(max(abs(l - c), abs(r - c)), max(abs(d - c), abs(u - c)));
      // 상대 차이: 가까운 쪽 거리의 4~8% 넘게 벌어지면 선 (땅 경사·같은 면은 안 걸림)
      float edge = smoothstep(0.04, 0.08, diff / max(near, 0.001));
      edge *= 1.0 - smoothstep(fadeNear, fadeFar, near);
      gl_FragColor = vec4(mix(col.rgb, lineColor, edge * 0.85), 1.0);
    }`,
};

/** AO 계산 해상도 배율 (RC-077 성능 점검: 전체 해상도 GTAO 가 '높음'을 2.5배 느리게 했다 — 화면 크기의 절반으로 계산해 늘려 씀) */
const AO_SCALE = Number(new URLSearchParams(location.search).get('aoscale')) || 0.5;
/** ?aogbuffer — 예전처럼 법선을 따로 그려 비교 (측정용) */
const AO_GBUFFER = new URLSearchParams(location.search).has('aogbuffer');
const AO_MSAA = Number(new URLSearchParams(location.search).get('aomsaa') ?? 4);
const AO_SAMPLES = Number(new URLSearchParams(location.search).get('aosamples')) || 8;

export class PostFx {
  private readonly composer: EffectComposer;
  private readonly gtao: GTAOPass | null;
  private readonly outline: ShaderPass | null;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly scene: THREE.Scene;
  readonly opts: { ao: boolean; outline: boolean };

  /** opts.ao = 주변광 차폐, opts.outline = 깊이 외곽선 (RC-141) */
  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, opts: { ao: boolean; outline: boolean }) {
    this.opts = opts;
    this.camera = camera;
    this.scene = scene;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    // 깊이 텍스처를 붙여 AO 가 이 깊이로 법선을 계산하게 한다 (RC-077 — 법선용으로 장면을 한 번 더 그리지 않음)
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: AO_MSAA, depthTexture: new THREE.DepthTexture(size.x, size.y) });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    if (opts.ao) {
      this.gtao = new GTAOPass(scene, camera, Math.round(size.x * AO_SCALE), Math.round(size.y * AO_SCALE));
      // 은은하게: 좁은 반경, 약한 혼합
      this.gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.2, scale: 1, samples: AO_SAMPLES });
      this.gtao.blendIntensity = 0.7;
      this.composer.addPass(this.gtao);
    } else this.gtao = null;
    if (opts.outline) {
      this.outline = new ShaderPass(OutlineShader);
      this.composer.addPass(this.outline);
    } else this.outline = null;
    this.bindDepth();
    this.composer.addPass(new OutputPass());
  }

  setSize(w: number, h: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    // 컴포저가 모든 패스를 전체 크기로 맞춘 뒤 AO 만 줄인다
    this.bound = null;
    this.gtao?.setSize(Math.round(w * pixelRatio * AO_SCALE), Math.round(h * pixelRatio * AO_SCALE));
    // 선 굵기: 1080p 기준 약 1.5px (작은 화면에선 1px 밑으로 내려가지 않게)
    const k = Math.max(1, (h * pixelRatio) / 720);
    this.outline?.uniforms.texel!.value.set(k / (w * pixelRatio), k / (h * pixelRatio));
    this.bindDepth();
  }

  /** 장면을 그리는 버퍼(RenderPass 가 쓰는 readBuffer)의 깊이를 AO 에 연결 */
  private bound: THREE.Texture | null = null;
  private bindDepth(): void {
    const depth = this.composer.readBuffer.depthTexture;
    if (!depth) return;
    // GTAO 의 setGBuffer 는 재질을 다시 준비시키므로 깊이가 바뀔 때만
    if (this.gtao && !AO_GBUFFER && depth !== this.bound) this.gtao.setGBuffer(depth);
    this.bound = depth;
    if (this.outline) this.outline.uniforms.tDepth!.value = depth;
  }

  render(): void {
    // 패스 수에 따라 두 버퍼가 매 프레임 바뀔 수 있어 그리기 전에 지금 장면을 그릴 버퍼의 깊이를 연결
    this.bindDepth();
    if (this.outline) {
      const u = this.outline.uniforms;
      u.cameraNear!.value = this.camera.near;
      u.cameraFar!.value = this.camera.far;
      const fog = this.scene.fog as THREE.Fog | null;
      if (fog) {
        u.fadeNear!.value = fog.near * 0.6;
        u.fadeFar!.value = fog.far * 0.8;
      }
    }
    this.composer.render();
  }

  dispose(): void {
    this.gtao?.dispose();
    this.outline?.dispose();
    this.composer.dispose();
  }
}
