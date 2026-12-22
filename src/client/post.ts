/**
 * '높음' 화질 후처리 (RC-027): 주변광 차폐(GTAO, 은은하게) + 안티에일리어싱(MSAA 렌더 타깃).
 * 툰 외곽선 (RC-141, 1b-2 · RC-177 종류표): 깊이 차이로 물체의 테두리를 검게 그린다(높음 화질 + 툰). 땅·하늘·풀은 선이 없다. 먼 곳은 안개에 맞춰 옅어진다.
 * three 에 들어 있는 examples(jsm) 만 쓴다 — 의존성 추가 없음(D-008). 낮음·중간에서는 이 파일을 불러오지도 않는다.
 * 렌더 타깃에 그릴 때는 톤매핑이 안 걸리고, 마지막 OutputPass 가 톤매핑·sRGB 를 한 번 한다.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { outlineWidth, POST_KIND } from './outline.ts';

/**
 * 깊이 테두리 셰이더 (RC-177): 둘레 8점 가운데 '나보다 앞에 있는 물체' 가 있으면 선 — 선은 물체 바깥쪽에 생기고
 * (캐릭터 껍데기와 같은 방식·같은 굵기 — 뒤도 물체면 한 칸은 안쪽), 땅끼리·풀·하늘은 앞에 있어도 선이 되지 않는다. 종류는 알파로 읽는다(outline.ts POST_KIND).
 * 픽셀을 정확히 한 칸씩 읽는다(texelFetch) — 1.5칸 옆을 부드럽게 읽으면 두 픽셀의 알파가 평균 나서 풀이 물체로 읽혔다
 */
const OutlineShader = {
  name: 'JrDepthOutline',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    width: { value: 2 },
    cameraNear: { value: 0.1 },
    cameraFar: { value: 1000 },
    fadeNear: { value: 80 },
    fadeFar: { value: 400 },
    lineColor: { value: new THREE.Color(0x15121a) },
  },
  vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    #include <packing>
    uniform sampler2D tDiffuse; uniform sampler2D tDepth;
    uniform int width; uniform float cameraNear; uniform float cameraFar; uniform float fadeNear; uniform float fadeFar;
    uniform vec3 lineColor;
    // 물체가 덮은 비율: 물체(1)와 땅(${POST_KIND.ground})이 섞인 가장자리는 0~1, 풀(0)이 한 표본이라도 섞이면 0
    float cover(ivec2 p) { return clamp((texelFetch(tDiffuse, p, 0).a - ${POST_KIND.ground.toFixed(2)}) / ${(1 - POST_KIND.ground).toFixed(2)}, 0.0, 1.0); }
    float dist(ivec2 p) { return -perspectiveDepthToViewZ(texelFetch(tDepth, p, 0).x, cameraNear, cameraFar); }
    // 상대 차이: 앞 물체까지 거리의 4~8% 넘게 벌어지면 선 (비스듬한 같은 면은 안 걸림). 먼 물체는 옅게
    float gap(float n, float f) { return smoothstep(0.04, 0.08, (f - n) / max(n, 0.001)) * (1.0 - smoothstep(fadeNear, fadeFar, n)); }
    ivec2 top;
    // p 에서 dir 만큼 떨어진 칸에 behind 보다 앞선 물체가 있으면 선의 진하기. far = 그 칸까지의 거리(땅·하늘이라도) — 쓸 때(needFar)만
    // 화면 대부분은 옆에 물체가 없는 땅·하늘이라, 깊이는 물체가 있을 때만 읽는다 (RC-179 성능)
    float look(ivec2 p, ivec2 dir, float behind, bool needFar, inout float far) {
      ivec2 q = clamp(p + dir, ivec2(0), top);
      float f = cover(q);
      if (f < 0.05 && !needFar) return 0.0;
      float n = dist(q);
      far = max(far, n);
      if (f < 0.05) return 0.0;
      if (f < 0.95) {
        // 섞인 픽셀의 깊이는 네 표본 중 하나라 믿을 수 없다 → 한 칸 더 안쪽이 온전한 물체일 때만 그 깊이로
        q = clamp(q + sign(dir), ivec2(0), top);
        if (cover(q) < 0.95) return 0.0;
        n = dist(q);
      }
      return f * gap(n, behind);
    }
    // 섞인 픽셀의 주인: 바로 옆 온전한 물체 가운데 가장 먼 것 (앞 물체와 뒤 물체가 함께 닿으면 앞 물체의 선은 look 이 그린다). 없으면 0
    float owner(ivec2 p) {
      float o = 0.0;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        ivec2 q = clamp(p + ivec2(x, y), ivec2(0), top);
        if (cover(q) >= 0.95) o = max(o, dist(q));
      }
      return o;
    }
    // 뒤도 물체인 가장자리는 알파로 섞인 비율을 알 수 없다 → 앞 물체의 맨 바깥 칸까지 선으로 덮어 틈이 없게
    float inner(ivec2 p, ivec2 dir, float here) {
      ivec2 q = clamp(p + dir, ivec2(0), top);
      return cover(q) < 0.95 ? 0.0 : gap(here, dist(q));
    }
    // look 과 inner 가 같은 칸을 볼 때(물체 위, 바깥 폭 1칸) 한 번만 읽는다 — 결과는 둘을 따로 부른 것과 같다
    float both(ivec2 p, ivec2 dir, float here) {
      ivec2 q = clamp(p + dir, ivec2(0), top);
      if (cover(q) >= 0.95) { float n = dist(q); return max(gap(n, here), gap(here, n)); }
      float far = 0.0;
      return look(p, dir, here, false, far);
    }
    void main() {
      ivec2 p = ivec2(gl_FragCoord.xy);
      top = textureSize(tDiffuse, 0) - 1;
      vec3 col = texelFetch(tDiffuse, p, 0).rgb;
      float here = dist(p);
      float f = cover(p);
      bool mixed = f > 0.05 && f < 0.95;
      float own = mixed ? owner(p) : 0.0;
      if (own > 0.0) here = own;
      float line = 0.0; float far = 0.0;
      // 물체 위에서는 바깥쪽 한 칸을 줄인다 (안쪽 한 칸을 더 그리므로 굵기는 같다)
      int w = f >= 0.95 ? width - 1 : width;
      bool nf = own > 0.0;
      if (f >= 0.95 && w == 1) {
        line = max(max(both(p, ivec2(1, 0), here), both(p, ivec2(-1, 0), here)), max(both(p, ivec2(0, 1), here), both(p, ivec2(0, -1), here)));
        line = max(line, look(p, ivec2(1, 1), here, nf, far)); line = max(line, look(p, ivec2(-1, -1), here, nf, far));
        line = max(line, look(p, ivec2(1, -1), here, nf, far)); line = max(line, look(p, ivec2(-1, 1), here, nf, far));
      } else if (w > 0) {
        int k = max(1, (w * 7 + 5) / 10);
        line = max(line, look(p, ivec2(w, 0), here, nf, far)); line = max(line, look(p, ivec2(-w, 0), here, nf, far));
        line = max(line, look(p, ivec2(0, w), here, nf, far)); line = max(line, look(p, ivec2(0, -w), here, nf, far));
        line = max(line, look(p, ivec2(k, k), here, nf, far)); line = max(line, look(p, ivec2(-k, -k), here, nf, far));
        line = max(line, look(p, ivec2(k, -k), here, nf, far)); line = max(line, look(p, ivec2(-k, k), here, nf, far));
      }
      if (f >= 0.95) {
        if (w != 1) {
          line = max(line, max(inner(p, ivec2(1, 0), here), inner(p, ivec2(-1, 0), here)));
          line = max(line, max(inner(p, ivec2(0, 1), here), inner(p, ivec2(0, -1), here)));
        }
      } else if (own > 0.0) {
        // 땅·하늘과 섞인 물체 가장자리: 물체가 덮고 남은 만큼만 선 (물체와 선 사이에 배경색이 비치지 않게)
        line = max(line, (1.0 - f) * gap(own, far));
      }
      gl_FragColor = vec4(mix(col, lineColor, line * 0.85), 1.0);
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
    if (this.outline) this.outline.uniforms.width!.value = outlineWidth(h * pixelRatio);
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
