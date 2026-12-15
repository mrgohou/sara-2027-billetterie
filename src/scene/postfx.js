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
    this.output = new OutputPass();
    // réglages que la passe calcule d'habitude à sa première image : connus d'avance, pour la préparer avec le reste
    Object.assign(this.output, { _outputColorSpace: renderer.outputColorSpace, _toneMapping: renderer.toneMapping });
    this.output.material.defines = { SRGB_TRANSFER: '', NEUTRAL_TONE_MAPPING: '' };
    this.composer.addPass(this.output);
    this.checked = new WeakSet(); // programmes graphiques déjà vérifiés
    this.depth = []; // matériaux d'ombre préparés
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

  /**
   * Prépare les effets graphiques en arrière-plan : sans cela, la première image fige la page plusieurs secondes.
   * Trois familles : matériaux de la scène, ombres portées et filtres d'image.
   */
  async prepare(objects, camera, scene = objects) {
    const { renderer } = this;
    renderer.setRenderTarget(this.composer.renderTarget2); // mêmes réglages de couleur que le vrai rendu
    const ready = [renderer.compileAsync(objects, camera, scene), this._prepareShadows(objects, camera, scene), this._prepareFilter(this.output.material, camera)];
    renderer.setRenderTarget(null);
    ready.push(this._prepareFilter(this.grade.material, camera)); // dernier filtre : dessiné à l'écran
    await Promise.race([Promise.all(ready), new Promise((r) => setTimeout(r, 15000))]); // jamais bloqué sur l'écran de chargement
    // three.js interroge chaque programme à son premier usage, ce qui attend la carte graphique :
    // fait ici un par un, pour que la page réponde entre deux
    for (const program of [...renderer.info.programs]) {
      if (this.checked.has(program)) continue;
      this.checked.add(program);
      program.getUniforms();
      program.getAttributes();
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  /** Ombres : three.js dessine chaque objet avec un matériau de profondeur, que compileAsync ne connaît pas. */
  _prepareShadows(objects, camera, scene) {
    if (!this.renderer.shadowMap.enabled) return null;
    const side = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };
    const casters = [];
    objects.traverse((o) => o.isMesh && o.castShadow && !Array.isArray(o.material) && casters.push([o, o.material]));
    for (const [o, m] of casters) {
      o.material = new THREE.MeshDepthMaterial({ side: m.shadowSide ?? side[m.side], map: m.map, alphaMap: m.alphaMap, alphaTest: m.alphaTest });
      this.depth.push(o.material); // gardés : three.js oublie un programme dont plus aucun matériau ne se sert
    }
    const each = (fn) => casters.forEach(([o]) => fn(o));
    const { fog } = scene;
    scene.fog = null; // pas de brume dans les ombres
    const ready = this.renderer.compileAsync({ traverse: each, traverseVisible: each }, camera, scene);
    scene.fog = fog;
    for (const [o, m] of casters) o.material = m;
    return ready;
  }

  /** Filtre appliqué à l'image entière. */
  _prepareFilter(material, camera) {
    return this.renderer.compileAsync(new THREE.Mesh(new THREE.PlaneGeometry(2, 2).deleteAttribute('normal'), material), camera);
  }

  /**
   * Premier dessin réparti : un objet par effet graphique, en attendant à chaque fois la carte graphique sans bloquer
   * la page. Dessinés d'un coup, ils la figeraient plusieurs secondes. À faire avant de lancer la boucle d'images.
   */
  async rehearse(scene, camera) {
    const { renderer } = this;
    const gl = renderer.getContext();
    const all = [];
    const samples = new Map();
    scene.traverseVisible((o) => {
      if (!o.isMesh && !o.isPoints && !o.isLine && !o.isSprite) return;
      all.push([o, o.layers.mask, o.frustumCulled]);
      const material = [o.material].flat()[0];
      const key = `${renderer.properties.get(material).currentProgram?.id}|${o.castShadow}|${Object.keys(o.geometry.attributes)}`;
      if (!samples.has(key)) samples.set(key, o);
    });
    for (const [o] of all) o.layers.mask = 0;
    const limit = performance.now() + 15000;
    for (const o of samples.values()) {
      o.layers.mask = 1;
      o.frustumCulled = false;
      renderer.shadowMap.needsUpdate = o.castShadow;
      renderer.setRenderTarget(this.composer.renderTarget2);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      o.layers.mask = 0;
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      do await new Promise((r) => setTimeout(r, 4));
      while (performance.now() < limit && gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.UNSIGNALED);
      gl.deleteSync(fence);
      if (performance.now() > limit) break;
    }
    for (const [o, mask, culled] of all) Object.assign(o, { frustumCulled: culled }).layers.mask = mask;
    renderer.shadowMap.needsUpdate = true;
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
