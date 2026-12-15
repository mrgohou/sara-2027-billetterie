// Le parc des expositions en plein jour : rendu, lumière, ciel, sols, bâtiments et décor.
import * as THREE from 'three';
import { SITE, SECTORS, X, Z, R } from '../venue/site.js';
import { BRAND } from '../config.js';
import { QUALITY } from '../quality.js';
import { drawLogo } from '../logo.js';
import { concert } from './concert.js';
import { Boxes, canvasTexture, flower, merge, paint, part, rng, rod, scatter, textPanel } from './kit.js';
import { buildVenue, indoors } from './venue.js';
import { buildDecor } from './decor.js';

const HIGH = QUALITY.tier === 'high';
const ORANGE = '#e8590c';
const WHITE = '#f6f4ee';

function sky(scene) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: /* glsl */ `
      varying vec3 vD; uniform float uTime;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*n(p); p=p*2.03+7.1; a*=0.5; } return s; }
      void main(){
        vec3 d = normalize(vD);
        float y = max(d.y, 0.0);
        vec3 c = mix(vec3(0.60,0.77,0.90), vec3(0.10,0.31,0.62), pow(y, 0.55));
        vec2 uv = d.xz / (y + 0.16) * 1.5 + uTime * 0.004;
        float cl = smoothstep(0.50, 0.78, fbm(uv)) * smoothstep(0.01, 0.2, y);
        c = mix(c, vec3(0.94,0.95,0.96), cl * 0.85);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1900, 32, 20), material);
  dome.frustumCulled = false;
  scene.add(dome);
  return material;
}

function floorNoise(base, spots, seed, size = 512) {
  return canvasTexture(size, size, (g) => {
    const r = rng(seed);
    g.fillStyle = base;
    g.fillRect(0, 0, size, size);
    for (let i = 0; i < size * 14; i++) {
      g.fillStyle = spots[(r() * spots.length) | 0];
      g.globalAlpha = 0.1 + r() * 0.25;
      g.fillRect(r() * size, r() * size, 1 + r() * 2.5, 1 + r() * 2.5);
    }
  });
}

/** Esplanade : dalles de béton rosé, joints et traces d'usage. */
function slabs() {
  return canvasTexture(1024, 1024, (g, W) => {
    const r = rng(5);
    const s = W / 4;
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        g.fillStyle = `hsl(${17 + r() * 5} ${26 + r() * 7}% ${64 + r() * 5}%)`;
        g.fillRect(i * s, j * s, s, s);
      }
    }
    for (let i = 0; i < 26000; i++) {
      g.fillStyle = r() < 0.5 ? '#8d6a58' : '#e6cbb9';
      g.globalAlpha = 0.08 + r() * 0.16;
      g.fillRect(r() * W, r() * W, 1 + r() * 2.5, 1 + r() * 2.5);
    }
    g.globalAlpha = 0.75;
    g.fillStyle = '#8f6f60';
    for (let i = 0; i < 4; i++) {
      g.fillRect(i * s, 0, 4, W);
      g.fillRect(0, i * s, W, 4);
    }
  });
}

/** Grandes nuances irrégulières : un sol réel n'a jamais la même teinte partout. */
const patches = (() => {
  const r = rng(9);
  const t = new THREE.DataTexture(Uint8Array.from({ length: 64 * 64 }, () => r() * 255), 64, 64, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
})();

function weather(material, amount) {
  material.onBeforeCompile = (sh) => {
    sh.uniforms.uPatches = { value: patches };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(position, 1.0)).xz / 64.0;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vGround;\nuniform sampler2D uPatches;').replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      float gv = texture2D(uPatches, vGround * 0.018).r * 0.5 + texture2D(uPatches, vGround * 0.071).r * 0.3 + texture2D(uPatches, vGround * 0.31).r * 0.2;
      diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.72, 0.74, 0.70), vec3(1.24, 1.2, 1.12), gv), ${amount.toFixed(2)});`,
    );
  };
  // une variante de programme par intensité
  material.customProgramCacheKey = () => `sol${amount}`;
  return material;
}

/** Cocotier : stipe courbe et palmes retombantes. */
function palmTree() {
  const pos = [];
  const uv = [];
  const nor = [];
  const N = HIGH ? 14 : 9;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + (i % 2) * 0.2;
    const lift = 0.9 - (i % 3) * 0.45;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const at = (t, w) => [0.9 + c * t * 3.4 - s * w, 8.2 + lift * t * 1.8 - t * t * 2.6, s * t * 3.4 + c * w];
    for (let k = 0; k < 4; k++) {
      const [t, u] = [k / 4, (k + 1) / 4];
      for (const [p, w] of [[t, 0], [u, 0], [u, 1], [t, 0], [u, 1], [t, 1]]) {
        pos.push(...at(p, (w - 0.5) * 1.24));
        nor.push(c * 0.4, 0.85, s * 0.4);
        uv.push(p, w);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const map = canvasTexture(256, 96, (g, W, H) => {
    g.lineCap = 'round';
    g.lineWidth = 4.2;
    const line = (x0, y0, x1, y1) => {
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
    };
    for (let i = 0; i < 46; i++) {
      const x = 6 + (i / 46) * (W - 30);
      const reach = H * 0.47 * Math.sin(Math.PI * Math.min(1, 0.22 + (i / 46) * 0.76));
      g.strokeStyle = ['#4f7a2e', '#659240', '#3f6626'][i % 3];
      for (const s of [-1, 1]) line(x, H / 2, x + 20, H / 2 + s * reach);
    }
    g.strokeStyle = '#9aa257';
    line(0, H / 2, W - 6, H / 2);
  });
  const trunk = [];
  const stem = (t) => [0.9 * t * t, t * 8.3, 0];
  for (let k = 0; k < 6; k++) trunk.push(rod(stem(k / 6), stem((k + 1) / 6), 0.2 - k * 0.018, '#9a8468', 7));
  return { geometry, trunk: merge(trunk), material: new THREE.MeshStandardMaterial({ map, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1 }) };
}

/** Sol rectangulaire ; `tile` = mètres par répétition de la texture. */
function ground(scene, r, y, color, map, tile = 12) {
  const g = new THREE.PlaneGeometry(r.w, r.d).rotateX(-Math.PI / 2);
  if (map) {
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * r.w) / tile, (uv.getY(i) * r.d) / tile);
  }
  const mesh = new THREE.Mesh(g, weather(new THREE.MeshStandardMaterial({ color, map, roughness: 1 }), map ? 1 : 0.35));
  mesh.position.set(r.x, y, r.z);
  mesh.receiveShadow = true;
  scene.add(mesh);
}

/** Tente pagode : toile à pente concave sur quatre poteaux, carré de côté 1. */
function pagoda() {
  const prof = [[0.71, 0.5], [0.71, 0.56], [0.45, 0.68], [0.2, 0.85], [0.02, 1.12]].map(([r, y]) => new THREE.Vector2(r, y));
  const parts = [part(new THREE.LatheGeometry(prof, 4), '#fbfaf6', 0, 0, 0, 0, Math.PI / 4)];
  for (const i of [-1, 1]) for (const j of [-1, 1]) parts.push(part(new THREE.BoxGeometry(0.025, 0.5, 0.025), '#c9c7c0', i * 0.48, 0.25, j * 0.48));
  return merge(parts);
}

function portal(scene, text, x, z, { w = 9, h = 6, ry = 0, color = ORANGE, bloom = 4 } = {}) {
  const g = new THREE.Group();
  const b = new Boxes();
  b.add(1, h, 1, color, -w / 2, 0, 0).add(1, h, 1, color, w / 2, 0, 0).add(w + 1, 1.6, 1.1, color, 0, h - 0.4, 0);
  b.build(g);
  for (const s of [1, -1]) {
    const t = textPanel(text, w * 0.94, 1.25, '#fff7ea', '#c8400a');
    t.position.set(0, h + 0.4, s * 0.57);
    if (s < 0) t.rotation.y = Math.PI;
    g.add(t);
  }
  const f = flower(bloom);
  f.position.y = h + 1.2 + bloom * 0.06;
  g.add(f);
  g.position.set(x, 0, z);
  g.rotation.y = ry;
  scene.add(g);
}

/** Portique Élevage : silhouette de zébu, l'arche se franchit entre les pattes. */
function bullGate(scene, x, z) {
  const s = new THREE.Shape();
  const pts = [[-6.5, 0], [-6.5, 4.2], [-7, 6.2], [-6.2, 7.6], [-3, 8], [0.5, 7.8], [2.2, 9.2], [3.8, 8.2], [5, 8.4], [5.4, 10.4], [6, 8.8], [7.2, 9], [8.4, 10.2], [8, 8.4], [9.2, 6.6], [8.6, 5.8], [7, 6], [6, 4.4], [5.4, 3.4], [5.4, 0], [3.8, 0], [3.4, 3.6], [-3.6, 3.6], [-4.6, 2.6], [-4.8, 0]];
  s.moveTo(...pts[0]);
  s.splineThru(pts.slice(1, 4).map((p) => new THREE.Vector2(...p)));
  for (const p of pts.slice(4)) s.lineTo(...p);
  const m = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.8, bevelEnabled: false }), new THREE.MeshStandardMaterial({ color: ORANGE, roughness: 0.7 }));
  m.position.set(x, 0, z);
  m.castShadow = true;
  const t = textPanel('ÉLEVAGE', 7, 1.7, ORANGE);
  t.position.set(x - 0.8, 5.8, z + 0.83);
  scene.add(m, t);
}

export function cow(body, patch) {
  const B = (w, h, d, c, x, y, z, rx = 0) => part(new THREE.BoxGeometry(w, h, d), c, x, y, z, rx);
  const legs = [-1, 1].flatMap((i) => [-1, 1].map((j) => B(0.16, 0.75, 0.16, patch, i * 0.24, 0.37, j * 0.62)));
  return merge([B(0.68, 0.72, 1.7, body, 0, 1.06, 0), B(0.4, 0.36, 0.45, body, 0, 1.5, 0.5), B(0.36, 0.4, 0.62, patch, 0, 1.42, 1.15, 0.25), B(0.7, 0.08, 0.08, '#e9dfc7', 0, 1.72, 0.98), B(0.06, 0.7, 0.06, patch, 0, 0.98, -0.9), ...legs]);
}

function tractor() {
  const wheel = (r, w, x, z) => [part(new THREE.CylinderGeometry(r, r, w, 18), '#20221f', x, r, z, 0, 0, Math.PI / 2), part(new THREE.CylinderGeometry(r * 0.5, r * 0.5, w + 0.04, 12), '#f3c416', x, r, z, 0, 0, Math.PI / 2)];
  const B = (w, h, d, c, x, y, z) => part(new THREE.BoxGeometry(w, h, d), c, x, y, z);
  return merge([B(0.95, 0.9, 2.2, '#2f8f2c', 0, 1.35, 1.0), B(1.4, 0.4, 1.5, '#2f8f2c', 0, 1.2, -0.8), B(1.3, 1.3, 1.3, '#9cc3cf', 0, 2.05, -0.7), B(1.5, 0.14, 1.6, '#2f8f2c', 0, 2.78, -0.7), B(0.1, 0.9, 0.1, '#30332e', 0.3, 2.2, 1.4), ...wheel(0.95, 0.5, -0.95, -0.9), ...wheel(0.95, 0.5, 0.95, -0.9), ...wheel(0.55, 0.36, -0.75, 1.6), ...wheel(0.55, 0.36, 0.75, 1.6)]);
}

function tableSet() {
  const parts = [part(new THREE.BoxGeometry(0.9, 0.06, 0.9), '#c8591b', 0, 0.74, 0), part(new THREE.BoxGeometry(0.1, 0.74, 0.1), '#8d3b16', 0, 0.37, 0)];
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const [s, c] = [Math.sin(a), Math.cos(a)];
    parts.push(part(new THREE.BoxGeometry(0.46, 0.44, 0.46), '#fbfaf6', s * 0.8, 0.22, c * 0.8), part(new THREE.BoxGeometry(0.46, 0.5, 0.06), '#fbfaf6', s * 1.02, 0.68, c * 1.02, 0, a));
  }
  return merge(parts);
}

/** Feuillage : touffes de feuilles découpées, éclairées comme une seule masse ronde. */
function foliage() {
  const r = rng(77);
  const map = canvasTexture(256, 256, (g) => {
    const tones = ['#2f5a1f', '#3f7328', '#548c34', '#6aa343'];
    for (let i = 0; i < 520; i++) {
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * 108;
      g.save();
      g.translate(128 + Math.cos(a) * d, 128 + Math.sin(a) * d);
      g.rotate(r() * 6.3);
      g.fillStyle = tones[Math.min(3, ((i / 520) * 3 + r()) | 0)];
      g.beginPath();
      g.ellipse(0, 0, 13, 4.6, 0, 0, 6.3);
      g.fill();
      g.restore();
    }
  });
  const pos = [];
  const nor = [];
  const uv = [];
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const rot = new THREE.Euler();
  const N = HIGH ? 30 : 16;
  for (let i = 0; i < N; i++) {
    const y = 1 - (2 * (i + 0.5)) / N;
    const a = i * 2.4;
    const k = Math.sqrt(1 - y * y);
    const c = new THREE.Vector3(Math.cos(a) * k * 1.75, 4.9 + y * 1.3, Math.sin(a) * k * 1.75);
    rot.set((r() - 0.5) * 1.6, a, (r() - 0.5) * 1.6);
    const s = (HIGH ? 1.25 : 1.6) + r() * 0.35;
    for (const [x, yy] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
      v.set(x * s, yy * s, 0).applyEuler(rot).add(c);
      n.set(v.x, (v.y - 4.2) * 1.2, v.z).normalize();
      pos.push(v.x, v.y, v.z);
      nor.push(n.x, n.y, n.z);
      uv.push((x + 1) / 2, (yy + 1) / 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const material = new THREE.MeshStandardMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 1 });
  // les deux faces d'une touffe reçoivent la même lumière
  material.onBeforeCompile = (sh) => (sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal ); vec3 nonPerturbedNormal = normal;'));
  return { geometry, material };
}

function grid(r, dx, dz) {
  const out = [];
  const nx = Math.max(1, Math.floor(r.w / dx));
  const nz = Math.max(1, Math.floor(r.d / dz));
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) out.push({ x: r.x + (i - (nx - 1) / 2) * dx, z: r.z + (j - (nz - 1) / 2) * dz });
  return out;
}

function sculpture(scene, x, z) {
  const parts = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    parts.push(part(new THREE.CylinderGeometry(0.14, 0.3, 9, 8), '#b81e1e', Math.cos(a) * 0.9, 4.5, Math.sin(a) * 0.9, Math.sin(a) * 0.16, 0, -Math.cos(a) * 0.16));
    parts.push(part(new THREE.CylinderGeometry(1.7, 1.5, 0.22, 20), i % 2 ? '#e8890c' : '#f0a52a', Math.cos(a) * 3, 9.4 + (i % 2) * 0.8, Math.sin(a) * 3, Math.sin(a) * 0.25, 0, -Math.cos(a) * 0.25));
  }
  parts.push(part(new THREE.CylinderGeometry(1.8, 1.6, 0.22, 20), '#d63a1a', 0, 10.4, 0));
  const m = new THREE.Mesh(merge(parts), paint());
  m.position.set(x, 0, z);
  m.castShadow = true;
  scene.add(m);
}

/** SARA Park : grande roue, manège et château gonflable. */
function playground(scene, x, z) {
  const tint = [BRAND.red, BRAND.amber, BRAND.green, BRAND.magenta, BRAND.blue, BRAND.orange];
  const parts = [];
  for (const s of [-1, 1]) {
    parts.push(part(new THREE.TorusGeometry(6.5, 0.16, 8, 40), '#ffffff', 10, 8, s * 0.9));
    for (const r of [-1, 1]) parts.push(part(new THREE.CylinderGeometry(0.16, 0.22, 8.6, 8), '#e8590c', 10 + r * 1.6, 4, s * 1.5, 0, 0, r * 0.38));
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    parts.push(part(new THREE.BoxGeometry(0.1, 6.5, 0.1), '#ffffff', 10 + Math.cos(a) * 3.25, 8 + Math.sin(a) * 3.25, 0.9, 0, 0, a - Math.PI / 2));
    parts.push(part(new THREE.CylinderGeometry(0.75, 0.55, 1.1, 10), tint[i % 6], 10 + Math.cos(a) * 6.5, 7.2 + Math.sin(a) * 6.5, 0));
  }
  parts.push(part(new THREE.CylinderGeometry(4, 4.2, 0.4, 24), '#f6f4ee', -2, 0.2, -3), part(new THREE.CylinderGeometry(0.5, 0.5, 4, 12), BRAND.amber, -2, 2, -3), part(new THREE.ConeGeometry(4.4, 1.8, 12), BRAND.red, -2, 4.6, -3));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    parts.push(part(new THREE.CylinderGeometry(0.06, 0.06, 3.5, 6), '#ffffff', -2 + Math.cos(a) * 3.2, 2, -3 + Math.sin(a) * 3.2), part(new THREE.BoxGeometry(0.4, 0.6, 1.2), tint[i % 6], -2 + Math.cos(a) * 3.2, 1.4, -3 + Math.sin(a) * 3.2, 0, -a));
  }
  parts.push(part(new THREE.BoxGeometry(6, 0.8, 5), BRAND.blue, -14, 0.4, 3), part(new THREE.BoxGeometry(6, 2.4, 0.6), BRAND.amber, -14, 1.6, 5.2));
  for (const i of [-1, 1]) for (const j of [-1, 1]) parts.push(part(new THREE.CylinderGeometry(0.7, 0.7, 3.2, 12), BRAND.green, -14 + i * 2.9, 1.6, 3 + j * 2.3), part(new THREE.ConeGeometry(0.95, 1.5, 12), BRAND.red, -14 + i * 2.9, 3.9, 3 + j * 2.3));
  const mesh = new THREE.Mesh(merge(parts), paint({ roughness: 0.6 }));
  mesh.position.set(x, 0, z);
  mesh.castShadow = true;
  scene.add(mesh);
  return mesh;
}

/** `breathe` : rend la main à la page entre deux étapes longues. */
export async function createStage(canvas, breathe = async () => {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, QUALITY.maxDpr));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.debug.checkShaderErrors = import.meta.env.DEV; // contrôle lent, utile seulement au développement
  renderer.shadowMap.enabled = HIGH;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  await breathe();
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#b9d0df', 600, 2100);
  const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 2600);
  const skyScene = new THREE.Scene();
  sky(skyScene);
  const skyMat = sky(scene);

  const hemi = new THREE.HemisphereLight('#eaf2fa', '#d9d2c2', 2);
  let dim = 0;
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff1d8', 2.5);
  sun.position.set(120, 190, 130);
  sun.target.position.set(0, 0, 10);
  sun.castShadow = HIGH;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -190, right: 190, top: 190, bottom: -190, near: 10, far: 520 });
  sun.shadow.normalBias = 0.25;
  scene.add(sun, sun.target);

  // ---------- sols ----------
  const grass = floorNoise('#838f5a', ['#707d48', '#97a06c', '#65733f', '#aba97c', '#a0956a'], 3);
  const earth = floorNoise('#c9b3a2', ['#b89e8b', '#d8c6b7', '#a98f7d'], 5);
  const straw = floorNoise('#c8b78c', ['#ddd0aa', '#a8946a', '#e9dfbf', '#8f7d58'], 11);
  const tar = floorNoise('#62666a', ['#565a5e', '#70747a'], 9);
  ground(scene, { x: 0, z: 0, w: 3600, d: 3600 }, -0.12, '#dfe6cf', grass, 26);
  ground(scene, SITE.ground, -0.02, '#ffffff', grass, 14);
  for (const r of SITE.roads) ground(scene, r, 0.01, '#ffffff', tar, 10);
  ground(scene, SITE.parking, 0.015, '#d9dcdf', tar, 10);
  ground(scene, SITE.plaza, 0.03, '#ffffff', slabs(), 12);
  for (const r of [SITE.tentSouth, SITE.tentNorth]) ground(scene, r, 0.05, '#85888c', null);
  for (const r of [...SITE.livestock, SITE.ringTent, ...SITE.animalZones]) ground(scene, r, 0.04, '#ffffff', straw, 5);
  ground(scene, R(884, 650, 1010, 956), 0.02, '#fffbe9', grass, 9);
  ground(scene, SITE.market, 0.03, '#f3e6d2', earth, 9);
  ground(scene, SITE.park, 0.02, '#fff6e0', straw, 7);
  ground(scene, SITE.ring, 0.07, '#fff3d6', straw, 4);
  ground(scene, R(540, 462, 560, 517), 0.04, '#c9c3b6', null);
  await breathe();
  // reflets du ciel sur les toitures, les vitres et l'eau
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(skyScene, 0, 1, 4000).texture;
  await breathe();
  const inside = buildVenue(scene, envMap);
  await breathe();

  // ---------- volumes simples ----------
  const b = new Boxes();
  const solid = (r, h, color) => b.add(r.w, h, r.d, color, r.x, 0, r.z);
  solid(SITE.logistics, 9, '#b9c0c6');
  const depot = SITE.logistics;
  b.add(depot.w + 0.6, 0.5, depot.d + 0.6, '#dfe3e6', depot.x, 9, depot.z);
  for (let i = 0; i < 7; i++) {
    const z = depot.z - depot.d / 2 + (i + 0.5) * (depot.d / 7);
    b.add(0.2, 4.4, 4.6, '#7d868e', depot.x - depot.w / 2, 0, z).add(3, 0.12, 1.4, '#c8d6de', depot.x, 9.45, z);
  }
  for (const r of SITE.vet) solid(r, 3, '#7fb8e6');
  // cuisines à l'arrière des stands de restauration
  for (const px of [888, 1005]) for (const [y0, y1] of [[656, 800], [812, 955]]) solid(R(px - 4, y0, px + 4, y1), 2.8, '#d9d3ea');
  // gradins du ring et barrières
  SITE.ringStands.forEach((r, i) => {
    for (let k = 0; k < 4; k++) {
      if (i === 0) b.add(r.w / 4, 0.45 * (k + 1), r.d, '#4d5fd0', r.x - r.w / 2 + (k + 0.5) * (r.w / 4), 0, r.z);
      else b.add(r.w, 0.45 * (k + 1), r.d / 4, '#4d5fd0', r.x, 0, r.z - r.d / 2 + (k + 0.5) * (r.d / 4));
    }
  });
  const ring = SITE.ring;
  for (const s of [-1, 1]) for (const y of [0.35, 0.7, 1.05]) b.add(ring.w, 0.09, 0.06, '#fff', ring.x, y, ring.z + (s * ring.d) / 2).add(0.06, 0.09, ring.d, '#fff', ring.x + (s * ring.w) / 2, y, ring.z);
  const show = concert(scene, SITE.stage);
  // chapiteau d'accueil, en coupe : on entre par le milieu
  const wl = SITE.welcome;
  for (const s of [-1, 1]) b.add(wl.w * 0.36, 4, wl.d, WHITE, wl.x + s * wl.w * 0.32, 0, wl.z);
  b.add(wl.w, 0.5, wl.d, '#fbfaf6', wl.x, 4, wl.z);
  // jeux du SARA Park
  const rides = playground(scene, SITE.park.x, SITE.park.z);
  b.build(scene);
  buildDecor(scene);

  // ---------- tentes ----------
  const tents = SITE.conference.map((r) => ({ x: r.x, z: r.z, s: [r.w, 7, r.d] }));
  for (const [px, py] of [[371, 989], [424, 989], [445, 989], [502, 989], [888, 1089], [888, 1103], [888, 1117], [888, 1131], [1006, 975], [1006, 1000], [1006, 1025]]) tents.push({ x: X(px), z: Z(py), s: [4.6, 5.6, 4.6] });
  tents.push(...grid(SITE.restaurant, 15, 10).map((o) => ({ ...o, s: [15, 7, 10] })));
  const simpleMeshes = [rides, scatter(scene, pagoda(), paint({ side: THREE.DoubleSide, roughness: 0.75 }), tents)];

  // ---------- tables du restaurant ----------
  const tableList = [SITE.restaurant].flatMap((r) => grid(r, HIGH ? 2.7 : 4, HIGH ? 2.8 : 4.4));
  const tables = { list: tableList, mesh: scatter(scene, tableSet(), paint(), tableList, { cast: HIGH }) };

  // ---------- machines et animaux ----------
  const machines = SITE.machines.flatMap((r) => [-1, 1].flatMap((s) => Array.from({ length: 6 }, (_, i) => ({ x: r.x + s * r.w * 0.36, z: r.z - r.d * 0.42 + i * r.d * 0.165, ry: (-s * Math.PI) / 2, s: 1.35 }))));
  simpleMeshes.push(scatter(scene, tractor(), paint({ roughness: 0.5 }), machines));
  const rand = rng(12);
  const herd = [];
  SITE.animalZones.forEach((r, k) => {
    const kind = ['boeuf', 'mouton', 'chevre'][k];
    const n = k ? 12 : 8;
    // le premier enclos réunit zébus, chevaux et ânes
    for (let i = 0; i < n; i++) herd.push({ kind: k || i < 3 ? kind : i < 6 ? 'cheval' : 'ane', s: 0.9 + rand() * 0.15, x: r.x + ((i + 0.5) / n - 0.5) * r.w * 0.86, z: r.z + (i % 2 ? 0.24 : -0.2) * r.d + (rand() - 0.5), ry: rand() * 6.3 });
  });
  for (let i = 0; i < 5; i++) herd.push({ kind: i % 2 ? 'cheval' : 'boeuf', x: ring.x + Math.cos(i * 1.26) * 3.6, z: ring.z + Math.sin(i * 1.26) * 3.6, y: 0.07, ry: -i * 1.26 });
  const small = herd.map((a) => ({ ...a, s: ['mouton', 'chevre'].includes(a.kind) ? 0.55 : 1 }));
  simpleMeshes.push(scatter(scene, cow('#f1e9da', '#c9a677'), paint(), small.filter((_, i) => i % 2)), scatter(scene, cow('#8d5a34', '#5f3a20'), paint(), small.filter((_, i) => i % 2 === 0)));

  await breathe();
  // ---------- arbres ----------
  const trees = [];
  const free = (x, z) => !(x > X(40) && x < X(1300) && z > Z(262) && z < Z(1540));
  for (let i = 0; i < (HIGH ? 800 : 240); i++) {
    const a = rand() * Math.PI * 2;
    const d = 220 + rand() * 260;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d * 1.15 + 20;
    if (free(x, z) && z > -262 && !(z > 190 && Math.abs(x + 7) < 70)) trees.push({ x, z, s: 0.7 + rand() * 1.1, ry: rand() * 6 });
  }
  for (let i = 0; i < 22; i++) trees.push({ x: X(1078), z: Z(300 + i * 40), s: 0.9 + rand() * 0.4 }, { x: X(62), z: Z(300 + i * 38), s: 0.9 + rand() * 0.4 });
  const trunk = merge([
    part(new THREE.CylinderGeometry(0.16, 0.32, 3.4, 7), '#6b4a2c', 0, 1.7, 0),
    part(new THREE.CylinderGeometry(0.07, 0.15, 2.2, 5), '#6b4a2c', 0.6, 3.6, 0.2, 0.2, 0, -0.6),
    part(new THREE.CylinderGeometry(0.07, 0.15, 2.2, 5), '#6b4a2c', -0.6, 3.5, -0.2, -0.2, 0, 0.6),
  ]);
  scatter(scene, trunk, paint(), trees);
  const leaves = foliage();
  const greens = ['#ffffff', '#e2f0c4', '#cfe3b4', '#f3edc0'];
  scatter(scene, leaves.geometry, leaves.material, trees.map((t, i) => ({ ...t, color: greens[i % 4] })), { receive: false });

  // cocoteraie au bord de la lagune, et le long des voies
  const palms = [];
  for (let i = 0; i < (HIGH ? 170 : 70); i++) palms.push({ x: (rand() - 0.5) * 900, z: -200 - rand() * 66, s: 0.85 + rand() * 0.6, ry: rand() * 6 });
  for (let i = 0; i < 16; i++) palms.push({ x: X(1066), z: Z(310 + i * 54), s: 0.8 + rand() * 0.3, ry: i });
  const palm = palmTree();
  scatter(scene, palm.trunk, paint(), palms);
  scatter(scene, palm.geometry, palm.material, palms);

  // ---------- portiques ----------
  portal(scene, 'SARA 2027', X(555), Z(1172), { w: 16, h: 7.5, bloom: 7.5 });
  portal(scene, 'EXPOSITION MACHINES', X(474), Z(1160), { w: 9, h: 5, bloom: 3 });
  portal(scene, 'VILLAGE DU SARA', X(946), Z(806), { w: 12, h: 5.5, ry: 0, bloom: 4 });
  portal(scene, 'SARA MARKET', X(945), Z(1048), { w: 8, h: 4.5, bloom: 3 });
  portal(scene, 'SARA PARK', X(909), Z(1113), { w: 7, h: 4.5, ry: -Math.PI / 2, bloom: 3 });
  bullGate(scene, X(556), Z(478));
  sculpture(scene, X(640), Z(1112));

  // logo en grand sur la façade du hall principal
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(9, 8),
    new THREE.MeshStandardMaterial({ roughness: 0.8, map: canvasTexture(900, 800, (g, w, h) => ((g.fillStyle = '#fff'), g.fillRect(0, 0, w, h), drawLogo(g, 50, 70, 660, '#e0431a'))) }),
  );
  board.position.set(X(520), 4.6, Z(1158) - 0.2);
  board.position.x = X(602);
  scene.add(board);

  return {
    renderer,
    scene,
    camera,
    sectors: SECTORS,
    /** Formes simples, remplacées par les modèles réalistes (voir models.js). */
    simple: { meshes: simpleMeshes, herd, machines, tents, tables, podium: show.group.position },
    /** À hauteur d'yeux, les halls retrouvent leur toit et leurs murs. */
    setInside(v) {
      inside.visible = v;
    },
    tick(t) {
      // sous les toits, la lumière vient des plafonds et non du soleil
      dim += ((inside.visible && indoors(camera.position) ? 1 : 0) - dim) * 0.15;
      sun.intensity = 2.5 - dim * 1.9;
      sun.shadow.intensity = 1 - dim;
      hemi.intensity = 2 + dim * 0.9;
      // la brume recule quand la caméra s'élève (vue d'ensemble sur téléphone)
      scene.fog.near = Math.max(600, camera.position.y * 1.7);
      scene.fog.far = scene.fog.near + 1500;
      skyMat.uniforms.uTime.value = t;
      show.tick(t);
    },
  };
}
