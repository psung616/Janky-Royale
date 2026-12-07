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

export class PostFx {
  private readonly composer: EffectComposer;
  private readonly gtao: GTAOPass;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.gtao = new GTAOPass(scene, camera, size.x, size.y);
    // 은은하게: 좁은 반경, 약한 혼합
    this.gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.2, scale: 1, samples: 12 });
    this.gtao.blendIntensity = 0.7;
    this.composer.addPass(this.gtao);
    this.composer.addPass(new OutputPass());
  }

  setSize(w: number, h: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
  }

  render(): void {
    this.composer.render();
  }

  dispose(): void {
    this.gtao.dispose();
    this.composer.dispose();
  }
}
