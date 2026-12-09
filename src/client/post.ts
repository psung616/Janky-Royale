/**
 * '높음' 화질 후처리 (RC-027): 주변광 차폐(GTAO, 은은하게) + 안티에일리어싱(MSAA 렌더 타깃).
 * three 에 들어 있는 examples(jsm) 만 쓴다 — 의존성 추가 없음(D-008). 낮음·중간에서는 이 파일을 불러오지도 않는다.
 * 렌더 타깃에 그릴 때는 톤매핑이 안 걸리고, 마지막 OutputPass 가 톤매핑·sRGB 를 한 번 한다.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/** AO 계산 해상도 배율 (RC-077 성능 점검: 전체 해상도 GTAO 가 '높음'을 2.5배 느리게 했다 — 화면 크기의 절반으로 계산해 늘려 씀) */
const AO_SCALE = Number(new URLSearchParams(location.search).get('aoscale')) || 0.5;
/** ?aogbuffer — 예전처럼 법선을 따로 그려 비교 (측정용) */
const AO_GBUFFER = new URLSearchParams(location.search).has('aogbuffer');
const AO_MSAA = Number(new URLSearchParams(location.search).get('aomsaa') ?? 4);
const AO_SAMPLES = Number(new URLSearchParams(location.search).get('aosamples')) || 8;

export class PostFx {
  private readonly composer: EffectComposer;
  private readonly gtao: GTAOPass;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    // 깊이 텍스처를 붙여 AO 가 이 깊이로 법선을 계산하게 한다 (RC-077 — 법선용으로 장면을 한 번 더 그리지 않음)
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: AO_MSAA, depthTexture: new THREE.DepthTexture(size.x, size.y) });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.gtao = new GTAOPass(scene, camera, Math.round(size.x * AO_SCALE), Math.round(size.y * AO_SCALE));
    // 은은하게: 좁은 반경, 약한 혼합
    this.gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.2, scale: 1, samples: AO_SAMPLES });
    this.gtao.blendIntensity = 0.7;
    this.composer.addPass(this.gtao);
    this.bindDepth();
    this.composer.addPass(new OutputPass());
  }

  setSize(w: number, h: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    // 컴포저가 모든 패스를 전체 크기로 맞춘 뒤 AO 만 줄인다
    this.gtao.setSize(Math.round(w * pixelRatio * AO_SCALE), Math.round(h * pixelRatio * AO_SCALE));
    this.bindDepth();
  }

  /** 장면을 그리는 버퍼(RenderPass 가 쓰는 readBuffer)의 깊이를 AO 에 연결 */
  private bindDepth(): void {
    if (AO_GBUFFER) return;
    const depth = this.composer.readBuffer.depthTexture;
    if (depth) this.gtao.setGBuffer(depth);
  }

  render(): void {
    this.composer.render();
  }

  dispose(): void {
    this.gtao.dispose();
    this.composer.dispose();
  }
}
