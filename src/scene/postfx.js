// Post-production temps réel : « étalonnage After Effects » sobre
// (légère aberration, flou de zoom pendant les mouvements, vignette, grain, flash).
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { QUALITY } from '../quality.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAberr: { value: 0.0004 },
    uZoom: { value: 0 },
    uFlash: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uAberr, uZoom, uFlash;
    uniform vec2 uRes;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 c = vUv - 0.5;
      float d = length(c);
      vec2 off = c * uAberr * (0.6 + d * 2.0);
      vec3 col = vec3(
        texture2D(tDiffuse, vUv + off).r,
        texture2D(tDiffuse, vUv).g,
        texture2D(tDiffuse, vUv - off).b
      );
      if (uZoom > 0.001) {
        vec3 acc = col;
        for (int i = 1; i < 10; i++) {
          float s = 1.0 - uZoom * 0.011 * float(i) * (0.3 + d * 2.2);
          acc += texture2D(tDiffuse, 0.5 + c * s).rgb;
        }
        col = acc / 10.0;
      }
      col *= mix(1.0, smoothstep(1.0, 0.35, d), 0.16);
      col += (hash(vUv * uRes + fract(uTime) * 91.7) - 0.5) * 0.008;
      col += vec3(1.0, 0.55, 0.2) * uFlash * 0.10;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export class PostFX {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    // Anti-crénelage matériel (MSAA) sur le rendu de la scène. Pas de bloom : il faisait
    // « baver » les blancs et les lumières, et son mélange additif est incompatible avec le MSAA.
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: QUALITY.msaa });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    /** Paramètres animables par la caméra et les interactions. */
    this.params = { aberration: 0.0004, zoomBlur: 0, flash: 0 };
  }

  setSize(w, h) {
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.grade.uniforms.uRes.value.copy(size);
  }

  /** Prépare les effets graphiques en arrière-plan : sans cela, la première image fige la page plusieurs secondes. */
  async prepare(objects, camera, scene = objects) {
    const { renderer } = this;
    renderer.setRenderTarget(this.composer.renderTarget2); // mêmes réglages de couleur que le vrai rendu
    const ready = renderer.compileAsync(objects, camera, scene);
    renderer.setRenderTarget(null);
    await Promise.race([ready, new Promise((r) => setTimeout(r, 15000))]); // jamais bloqué sur l'écran de chargement
  }

  render(dt, t) {
    const u = this.grade.uniforms;
    u.uTime.value = t;
    u.uAberr.value = this.params.aberration;
    u.uZoom.value = this.params.zoomBlur;
    u.uFlash.value = this.params.flash;
    this.composer.render(dt);
  }
}
