// La scène du Village : podium, structure en treillis, écran LED, enceintes en ligne et caissons de basses.
// Repère local : le public est vers +z. Les instruments sont ajoutés par models.js.
import * as THREE from 'three';
import { BRAND } from '../config.js';
import { QUALITY } from '../quality.js';
import { PETALS, drawLogo, petalPath } from '../logo.js';
import { Boxes, canvasTexture, merge, paint, part, textPanel } from './kit.js';

const HIGH = QUALITY.tier === 'high';
/** Hauteur du plancher, et de l'estrade de la batterie. */
export const DECK = 1.4;
export const RISER = 0.4;
const BLACK = '#34373c';
const ALU = '#c3c7cb';

/** Barre carrée entre deux points. */
function bar(parts, a, b, t, color) {
  const v = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.BoxGeometry(t, t, v.length());
  g.lookAt(v.clone().normalize());
  parts.push(part(g, color, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2));
}

/** Poutre en treillis : quatre tubes et des diagonales. */
function truss(parts, from, to, size = 0.4) {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const dir = b.clone().sub(a).normalize();
  const u = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const w = new THREE.Vector3().crossVectors(dir, u).normalize();
  const h = size / 2;
  const corner = (p, i) => p.clone().addScaledVector(u, i === 0 || i === 3 ? -h : h).addScaledVector(w, i < 2 ? -h : h);
  const len = a.distanceTo(b);
  const n = Math.max(1, Math.round(len / (HIGH ? 0.55 : 1.1)));
  for (let i = 0; i < 4; i++) {
    bar(parts, corner(a, i), corner(b, i), 0.055, ALU);
    for (let k = 0; k < n; k++) {
      const p = a.clone().addScaledVector(dir, (k / n) * len);
      const q = a.clone().addScaledVector(dir, ((k + 1) / n) * len);
      bar(parts, corner(k % 2 ? p : q, i), corner(k % 2 ? q : p, (i + 1) % 4), 0.028, ALU);
    }
  }
}

/** Écran LED : visuel du salon en ultra-haute définition, ondes de lumière et trame de pixels. */
function ledScreen(w, h) {
  const map = canvasTexture(HIGH ? 3840 : 1280, HIGH ? 2160 : 720, (g, W, H) => {
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0a2a1c');
    bg.addColorStop(0.5, '#0d4a2c');
    bg.addColorStop(1, '#06202f');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    // pétales géants du logo
    g.save();
    g.globalAlpha = 0.5;
    g.translate(W * 0.02, -H * 0.28);
    g.scale((W / 1130) * 1.12, (W / 1130) * 1.12);
    for (const p of PETALS) {
      g.fillStyle = p[5];
      g.fill(new Path2D(petalPath(p).d));
    }
    g.restore();
    const veil = g.createRadialGradient(W / 2, H * 0.5, H * 0.1, W / 2, H * 0.5, W * 0.6);
    veil.addColorStop(0, '#041a10e8');
    veil.addColorStop(0.55, '#041a1099');
    veil.addColorStop(1, '#041a1000');
    g.fillStyle = veil;
    g.fillRect(0, 0, W, H);
    drawLogo(g, W * 0.13, H * 0.2, H * 0.6, '#ffffff');
    g.fillStyle = '#fff';
    g.font = `700 ${H * 0.17}px Dosis, sans-serif`;
    g.fillText('Village', W * 0.54, H * 0.46);
    g.fillText('du SARA', W * 0.54, H * 0.64);
    g.fillStyle = BRAND.amber;
    g.fillRect(W * 0.543, H * 0.72, W * 0.3, H * 0.014);
  });
  const uniforms = { uMap: { value: map }, uTime: { value: 0 }, uDots: { value: new THREE.Vector2(w / 0.016, h / 0.016) } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform sampler2D uMap; uniform float uTime; uniform vec2 uDots;
      void main(){
        vec3 c = texture2D(uMap, vUv).rgb * 1.25;
        float w1 = sin(vUv.x * 7.0 + uTime * 0.9 + sin(vUv.y * 5.0 + uTime * 0.6) * 1.4);
        float w2 = sin(vUv.x * -5.0 + uTime * 0.7 + vUv.y * 6.0);
        c += vec3(0.95, 0.45, 0.05) * pow(max(w1, 0.0), 14.0) * 0.22 * (1.0 - vUv.y);
        c += vec3(0.1, 0.8, 0.45) * pow(max(w2, 0.0), 16.0) * 0.2 * vUv.y;
        // diodes visibles de près seulement
        vec2 p = vUv * uDots;
        float near = 1.0 - smoothstep(0.15, 0.5, max(fwidth(p.x), fwidth(p.y)));
        vec2 f = fract(p) - 0.5;
        c *= mix(1.0, 1.35 * smoothstep(0.5, 0.25, length(f)), near);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  return { mesh: new THREE.Mesh(new THREE.PlaneGeometry(w, h), material), uniforms };
}

/** Grille perforée d'une enceinte ; `cones` : rayon des haut-parleurs devinés derrière. */
function grille(w, h, cones) {
  return canvasTexture(512, Math.round((512 * h) / w), (g, W, H) => {
    g.fillStyle = '#5a5e65';
    g.fillRect(0, 0, W, H);
    for (const [x, r] of cones) {
      const c = g.createRadialGradient(W * x, H / 2, H * r * 0.15, W * x, H / 2, H * r);
      c.addColorStop(0, '#8b9098');
      c.addColorStop(0.35, '#33363b');
      c.addColorStop(0.85, '#777c84');
      c.addColorStop(1, '#1d1f22');
      g.fillStyle = c;
      g.beginPath();
      g.arc(W * x, H / 2, H * r, 0, 7);
      g.fill();
    }
    g.fillStyle = '#00000080';
    for (let y = 0, k = 0; y < H; y += 7, k++) for (let x = k % 2 ? 4 : 0; x < W; x += 8) g.fillRect(x, y, 4, 4);
    g.strokeStyle = '#0b0c0d';
    g.lineWidth = 12;
    g.strokeRect(0, 0, W, H);
  });
}

/** Plancher : panneaux noirs, reflet de l'écran et halos des projecteurs. */
function floor(w, d) {
  const map = canvasTexture(HIGH ? 2048 : 1024, HIGH ? 1024 : 512, (g, W, H) => {
    g.fillStyle = '#3b3d42';
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 7; i++) for (let k = 0; k < 4; k++) {
      g.fillStyle = `rgba(${(i * 5 + k * 3) % 4 < 2 ? '255,255,255' : '0,0,0'},0.05)`;
      g.fillRect((i * W) / 7, (k * H) / 4, W / 7 - 3, H / 4 - 3);
    }
    g.globalCompositeOperation = 'lighter';
    const sheen = g.createLinearGradient(0, 0, 0, H * 0.6);
    sheen.addColorStop(0, '#1f7a4a90');
    sheen.addColorStop(1, '#1f7a4a00');
    g.fillStyle = sheen;
    g.fillRect(W * 0.14, 0, W * 0.72, H * 0.6);
    for (const [x, y, r, c] of [[0.5, 0.3, 0.2, '#ffc27a'], [0.2, 0.42, 0.17, '#7a5cff'], [0.8, 0.5, 0.17, '#ff8a3c'], [0.36, 0.62, 0.15, '#ffd9a0'], [0.64, 0.62, 0.15, '#ffd9a0'], [0.24, 0.72, 0.15, '#ff5fa8'], [0.5, 0.82, 0.16, '#fff0d0']]) {
      const c0 = g.createRadialGradient(x * W, y * H, 0, x * W, y * H, r * H * 1.5);
      c0.addColorStop(0, `${c}90`);
      c0.addColorStop(0.6, `${c}38`);
      c0.addColorStop(1, `${c}00`);
      g.fillStyle = c0;
      g.fillRect(0, 0, W, H);
    }
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: '#ffffff', emissiveIntensity: 0.55, roughness: 0.45 }));
  mesh.receiveShadow = true;
  return mesh;
}

/** Faisceaux des projecteurs, légers comme en plein jour. */
function beams(list) {
  const parts = list.map(([x, y, z, tx, tz, color]) => {
    const a = new THREE.Vector3(x, y, z);
    const v = new THREE.Vector3(tx, DECK, tz).sub(a);
    const g = new THREE.CylinderGeometry(0.14, 1.05, v.length(), 20, 1, true).translate(0, -v.length() / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), v.normalize()));
    return part(g, color, x, y, z);
  });
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: 'attribute vec3 color; varying vec3 vC; varying float vY; varying vec3 vN; varying vec3 vV; void main(){ vC = color; vY = (position.y - 0.4) / 9.4; vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }',
    fragmentShader: 'varying vec3 vC; varying float vY; varying vec3 vN; varying vec3 vV; void main(){ float e = abs(dot(normalize(vN), normalize(vV))); gl_FragColor = vec4(vC * e * e * vY * vY * 0.5, 1.0); }',
  });
  return new THREE.Mesh(merge(parts), material);
}

/** Enceintes identiques : `list` = matrices. */
function cabinets(group, size, map, list) {
  const side = new THREE.MeshStandardMaterial({ color: BLACK, roughness: 0.75 });
  const front = new THREE.MeshStandardMaterial({ map, roughness: 0.6 });
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(...size), [side, side, side, side, front, side], list.length);
  list.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.castShadow = true;
  group.add(mesh);
}

export function concert(scene, { x, z }) {
  const group = new THREE.Group();
  group.position.set(x, 0, z - 0.8);
  scene.add(group);

  // ---------- podium ----------
  const W = 17;
  const D = 8.6;
  const b = new Boxes();
  b.add(W, 0.13, D, '#3b3d42', 0, DECK - 0.14, 0);
  const deck = floor(W, D);
  deck.position.y = DECK;
  group.add(deck);
  b.add(W - 0.2, DECK - 0.14, D - 0.2, '#26282c', 0, 0, 0);
  b.add(W + 0.04, 0.05, 0.06, ALU, 0, DECK - 0.1, D / 2);
  b.add(3.4, RISER, 2.8, '#3a3c41', 0, DECK, -2.1); // estrade de la batterie
  b.add(3.44, 0.04, 2.84, '#3a3c40', 0, DECK + RISER - 0.02, -2.1);
  for (const s of [-1, 1]) {
    // escaliers latéraux et garde-corps
    for (let k = 0; k < 6; k++) b.add(0.29, DECK - 0.2 - k * 0.22, 1.2, '#2c2e32', s * (W / 2 + 0.15 + k * 0.29), 0, -2.6).add(0.31, 0.04, 1.3, '#8a8e94', s * (W / 2 + 0.15 + k * 0.29), DECK - 0.2 - k * 0.22, -2.6);
    for (const dz of [-0.68, 0.68]) b.add(0.05, 1.05, 0.05, ALU, s * (W / 2 + 0.05), DECK, -2.6 + dz);
    for (const y of [0.5, 1]) b.add(0.05, 0.05, 2.1, ALU, s * (W / 2 - 0.06), DECK + y, -0.75);
    // pendrillons noirs de part et d'autre de l'écran
    b.add(2.36, 8.6, 0.12, '#26282c', s * 7.35, DECK, -D / 2 + 0.35);
  }
  // amplis et retours de scène
  for (const [ax, az] of [[-2.9, -2.4], [2.9, -2.4], [4.1, -2.5]]) b.add(0.75, 0.75, 0.36, '#34363b', ax, DECK, az).add(0.67, 0.5, 0.02, '#5c5f63', ax, DECK + 0.06, az + 0.19).add(0.67, 0.09, 0.02, '#b9a36b', ax, DECK + 0.62, az + 0.19);
  const wedge = new THREE.Shape([[0, 0], [0.5, 0], [0.42, 0.16], [0.1, 0.36], [0, 0.3]].map((p) => new THREE.Vector2(...p)));
  const wedges = [];
  for (const wx of [-5.4, -2.7, 0, 2.7, 5.4]) wedges.push(part(new THREE.ExtrudeGeometry(wedge, { depth: 0.62, bevelEnabled: false }), '#3a3c41', wx - 0.31, DECK, D / 2 - 0.25, 0, Math.PI / 2));
  // micros sur pied
  for (const [mx, mz] of [[0, 2.6], [-2.5, 2.2], [2.5, 2.2], [5.3, 1.4]]) {
    const at = (g, c, dx, y, dz, rx = 0) => wedges.push(part(g, c, mx + dx, DECK + y, mz + dz, rx));
    at(new THREE.CylinderGeometry(0.14, 0.16, 0.03, 16), '#202124', 0, 0.015, 0);
    at(new THREE.CylinderGeometry(0.012, 0.012, 1.5, 6), '#303236', 0, 0.75, 0);
    at(new THREE.CylinderGeometry(0.017, 0.012, 0.17, 8), '#202124', 0, 1.53, -0.04, -0.9);
    at(new THREE.SphereGeometry(0.032, 10, 8), '#8b8f94', 0, 1.585, -0.11);
  }

  // ---------- structure ----------
  const parts = [];
  const X = 9.3;
  const ZB = -D / 2 - 0.3;
  const ZF = D / 2 + 0.2;
  const TOP = 10.6;
  for (const sx of [-1, 1]) {
    for (const tz of [ZB, ZF]) {
      truss(parts, [sx * X, 0, tz], [sx * X, TOP, tz], 0.46);
      b.add(1.1, 0.12, 1.1, '#3c3e42', sx * X, 0, tz);
    }
    truss(parts, [sx * X, TOP, ZB], [sx * X, TOP, ZF]);
    truss(parts, [sx * X, TOP, ZF], [sx * (X + 2.1), TOP, ZF]); // bras qui porte les enceintes
    bar(parts, new THREE.Vector3(sx * X, TOP - 1.7, ZF), new THREE.Vector3(sx * (X + 1.7), TOP - 0.2, ZF), 0.06, ALU);
  }
  for (const tz of [ZB, 0, ZF]) truss(parts, [-X, TOP, tz], [X, TOP, tz]);
  // toile de toit, inclinée vers l'arrière
  parts.push(part(new THREE.BoxGeometry(2 * X + 1.2, 0.1, ZF - ZB + 1.6), '#1c1e21', 0, TOP + 0.75, 0, -0.06));
  parts.push(part(new THREE.BoxGeometry(2 * X + 1.2, 1.2, 0.08), '#1c1e21', 0, TOP + 0.9, ZF + 0.8));
  const steel = new THREE.Mesh(merge([...parts, ...wedges]), paint({ roughness: 0.5 }));
  steel.castShadow = true;
  steel.receiveShadow = true;
  group.add(steel);

  const name = textPanel('SARA VILLAGE', 2 * X + 1.2, 1.9, '#f0620f', '#ffffff');
  name.position.set(0, TOP + 0.55, ZF + 0.85);
  const skirt = textPanel('SARA 2027', 5, 0.8, '#26282c', BRAND.amber);
  skirt.position.set(0, 0.66, D / 2 - 0.08);
  group.add(name, skirt);

  // projecteurs accrochés aux poutres
  const heads = [];
  const lens = [];
  const tint = ['#ffd28a', '#8fe0ff', '#ff9ad6', '#b6ff9a'];
  for (const [tz, n] of [[0, 8], [ZF, 10]]) {
    for (let i = 0; i < n; i++) {
      const hx = ((i + 0.5) / n - 0.5) * 2 * (X - 0.8);
      heads.push(part(new THREE.BoxGeometry(0.32, 0.16, 0.26), BLACK, hx, TOP - 0.34, tz), part(new THREE.CylinderGeometry(0.15, 0.19, 0.42, 12), BLACK, hx, TOP - 0.66, tz - 0.06, 0.45));
      lens.push(part(new THREE.CircleGeometry(0.15, 14), tint[i % 4], hx, TOP - 0.852, tz - 0.152, Math.PI / 2 + 0.45));
    }
  }
  group.add(new THREE.Mesh(merge(heads), paint({ roughness: 0.6 })), new THREE.Mesh(merge(lens), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));

  group.add(beams([[-6.5, 0, -5.2, -0.8, '#7a5cff'], [-3.8, ZF, -2.4, 0.6, '#ffc27a'], [-1.4, 0, -0.6, -2, '#ffd9a0'], [1.4, 0, 0.6, -2, '#ffd9a0'], [3.8, ZF, 2.4, 0.6, '#ffc27a'], [6.5, 0, 5.2, -0.2, '#ff8a3c']].map(([hx, hz, tx, tz, c]) => [hx, TOP - 0.85, hz - 0.15, tx, tz, c])));

  // ---------- écran LED ----------
  const sw = 12.4;
  const sh = (sw * 9) / 16;
  const led = ledScreen(sw, sh);
  led.mesh.position.set(0, DECK + 1.15 + sh / 2, -D / 2 + 0.42);
  b.add(sw + 0.24, sh + 0.24, 0.2, '#0c0d0e', 0, DECK + 1.03, -D / 2 + 0.3);
  b.add(sw + 0.24, 1.03, 0.1, '#26282c', 0, DECK, -D / 2 + 0.3);
  group.add(led.mesh);

  // ---------- son ----------
  const line = [];
  const subs = [];
  const one = new THREE.Vector3(1, 1, 1);
  for (const s of [-1, 1]) {
    // ligne suspendue : dix enceintes, de plus en plus inclinées vers le public proche
    let y = TOP - 0.75;
    let pz = ZF + 0.1;
    for (let i = 0; i < 10; i++) {
      const a = 0.01 + 0.0042 * i * i;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(a, s * -0.06, 0, 'YXZ'));
      const step = 0.18;
      y -= Math.cos(a) * step;
      pz -= Math.sin(a) * step;
      line.push(new THREE.Matrix4().compose(new THREE.Vector3(s * (X + 1.35), y, pz), q, one));
      y -= Math.cos(a) * step;
      pz -= Math.sin(a) * step;
    }
    b.add(1.2, 0.1, 0.6, '#3c3e42', s * (X + 1.35), TOP - 0.74, ZF + 0.1);
    for (const dx of [-0.4, 0.4]) b.add(0.03, 0.5, 0.03, ALU, s * (X + 1.35) + dx, TOP - 0.66, ZF + 0.1);
    // caissons de basses empilés au sol, de chaque côté
    for (let c = 0; c < 2; c++) for (let r = 0; r < 3; r++) subs.push(new THREE.Matrix4().makeTranslation(s * (X + 0.75 + c * 1.24), 0.32 + r * 0.62, ZF + 0.75));
  }
  // et alignés devant le podium
  for (const k of [-3, -2, 2, 3]) subs.push(new THREE.Matrix4().makeTranslation(k * 1.75 + Math.sign(k) * 0.6, 0.32, D / 2 + 0.5));
  cabinets(group, [1.15, 0.34, 0.62], grille(1.15, 0.34, [[0.2, 0.42], [0.8, 0.42]]), line);
  cabinets(group, [1.2, 0.6, 0.8], grille(1.2, 0.6, [[0.27, 0.43], [0.73, 0.43]]), subs);

  // barrières de sécurité
  for (let i = -5; i <= 5; i++) {
    if (!i) continue;
    b.add(1.9, 0.05, 0.05, ALU, i * 2, 1.1, D / 2 + 2.1).add(1.9, 0.75, 0.03, '#8e9398', i * 2, 0.3, D / 2 + 2.1).add(0.05, 1.1, 0.05, ALU, i * 2 - 0.95, 0, D / 2 + 2.1).add(0.05, 1.1, 0.05, ALU, i * 2 + 0.95, 0, D / 2 + 2.1);
  }
  b.build(group);
  return { group, tick: (t) => (led.uniforms.uTime.value = t) };
}
