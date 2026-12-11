// Le décor de chaque zone, d'après les photos du salon : élevage, village, SARA Park et esplanade.
import * as THREE from 'three';
import { SITE, X, Z, R } from '../venue/site.js';
import { BRAND } from '../config.js';
import { QUALITY } from '../quality.js';
import { Boxes, Quads, canvasTexture, merge, paint, part, rng, rod, scatter } from './kit.js';

const HIGH = QUALITY.tier === 'high';
const DOUBLE = THREE.DoubleSide;
const PI = Math.PI;
const box = (w, h, d, c, x, y, z, rx, ry, rz) => part(new THREE.BoxGeometry(w, h, d), c, x, y, z, rx, ry, rz);
const tube = (r, h, c, x, y, z, rx, ry, rz, n = 10) => part(new THREE.CylinderGeometry(r, r, h, n), c, x, y, z, rx, ry, rz);

function solid(scene, parts, x = 0, z = 0, opts) {
  const m = new THREE.Mesh(merge(parts), paint(opts));
  m.position.set(x, 0, z);
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
}

/** Points régulièrement espacés de a vers b, orientés le long du segment. */
function along(ax, az, bx, bz, step, extra) {
  const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / step));
  return Array.from({ length: n }, (_, i) => ({ x: ax + ((bx - ax) * (i + 0.5)) / n, z: az + ((bz - az) * (i + 0.5)) / n, ry: -Math.atan2(bz - az, bx - ax), ...extra?.(i) }));
}

// ---------- éléments réutilisés ----------
/** Oriflammes : voile courbe aux couleurs du salon. */
function feathers(scene, list) {
  const colors = [BRAND.orange, BRAND.green, BRAND.blue, '#ffffff', BRAND.magenta, '#e0a800'];
  const map = canvasTexture(1152, 768, (g, W, H) =>
    colors.forEach((c, i) => {
      const w = W / 6;
      g.fillStyle = c;
      g.fillRect(i * w, 0, w, H);
      g.save();
      g.translate((i + 0.5) * w, H * 0.5);
      g.rotate(-PI / 2);
      g.fillStyle = c === '#ffffff' ? '#e0431a' : '#fff';
      g.font = '700 118px Dosis, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('SARA 2027', -30, 4);
      g.restore();
    }),
  );
  const q = new Quads();
  const poles = [];
  const N = 7;
  list.forEach((f, i) => {
    const c = i % 6;
    const at = (u, y) => [f.x + u, y, f.z + Math.sin(y * 2 + i) * 0.06 * u];
    const width = (t) => 0.95 * Math.min(1, 1.15 - 0.4 * t) * Math.sqrt(Math.max(0, 1 - Math.max(0, (t - 0.72) / 0.28) ** 2));
    for (let k = 0; k < N; k++) {
      const [a, b] = [k / N, (k + 1) / N];
      const [ya, yb] = [0.9 + a * 3.5, 0.9 + b * 3.5];
      q.add(at(0.03, ya), at(width(a), ya), at(width(b), yb), at(0.03, yb), [c / 6 + 0.004, a, (c + 1) / 6 - 0.004, b]);
    }
    poles.push(rod([f.x, 0, f.z], [f.x, 4.45, f.z], 0.025, '#d5d8da', 5), box(0.9, 0.05, 0.12, '#3a3d40', f.x, 0.03, f.z, 0, 0.6), box(0.9, 0.05, 0.12, '#3a3d40', f.x, 0.03, f.z, 0, -0.97));
  });
  q.build(scene, new THREE.MeshStandardMaterial({ map, side: DOUBLE, roughness: 0.9 })).castShadow = true;
  solid(scene, poles);
}

/** Barrière de foule, 2,2 m. */
function barrier(color) {
  const p = [0.2, 1.05].map((y) => tube(0.025, 2.1, color, 0, y, 0, 0, 0, PI / 2, 6));
  for (const s of [-1, 1]) p.push(tube(0.025, 1.05, color, s * 1.05, 0.53, 0, 0, 0, 0, 6), box(0.05, 0.04, 0.6, color, s * 0.8, 0.02, 0));
  for (let i = -6; i <= 6; i++) p.push(box(0.016, 0.85, 0.016, color, i * 0.155, 0.62, 0));
  return merge(p);
}

function bale() {
  const p = [box(1.1, 0.5, 0.6, '#d8b257', 0, 0.25, 0), ...[-1, 1].map((s) => box(0.03, 0.52, 0.62, '#a8782c', s * 0.28, 0.25, 0))];
  const r = rng(2);
  for (let i = 0; i < 26; i++) p.push(box(0.16, 0.02, 0.02, '#ecd07e', (r() - 0.5) * 1.1, 0.05 + r() * 0.46, (r() < 0.5 ? -1 : 1) * 0.305, 0, r() * 0.8, r() * 3));
  return merge(p);
}

/** Parasol sur son pied ; la toile prend la couleur de l'instance. */
const parasol = () => merge([part(new THREE.ConeGeometry(1.6, 0.6, 8), '#ffffff', 0, 2.5, 0), tube(0.03, 2.4, '#e5e7e8', 0, 1.2, 0, 0, 0, 0, 6), tube(0.28, 0.12, '#cfd2d4', 0, 0.06, 0)]);

/** Chaise de jardin en plastique. */
function plasticChair(x, z, ry) {
  const c = '#ffffff';
  const g = [box(0.46, 0.04, 0.44, c, 0, 0.43, 0), box(0.44, 0.09, 0.05, c, 0, 0.82, -0.25, -0.16), ...[-1, 1].map((s) => box(0.03, 0.04, 0.4, c, s * 0.25, 0.64, 0))];
  for (const i of [-2, -1, 0, 1, 2]) g.push(box(0.055, 0.36, 0.03, c, i * 0.095, 0.61, -0.215, -0.16));
  for (const i of [-1, 1]) g.push(box(0.05, 0.43, 0.05, c, i * 0.22, 0.21, -0.21, 0.07, 0, i * 0.05), box(0.05, 0.64, 0.05, c, i * 0.23, 0.32, 0.19, -0.05, 0, i * 0.05));
  return merge(g).applyMatrix4(new THREE.Matrix4().makeRotationY(ry).setPosition(x, 0, z));
}

/** Plante en pot. */
function plant() {
  const p = [part(new THREE.CylinderGeometry(0.24, 0.18, 0.4, 12), '#f3f2ee', 0, 0.2, 0), tube(0.03, 0.7, '#6b4e30', 0, 0.7, 0, 0, 0, 0, 5)];
  const r = rng(6);
  for (let i = 0; i < 44; i++) {
    const a = r() * 6.3;
    const y = 0.75 + r() * 0.85;
    const d = 0.16 + r() * 0.34 * (1.4 - Math.abs(y - 1.15));
    p.push(part(new THREE.CircleGeometry(0.17, 5).scale(0.42, 1, 1), ['#2f6a2a', '#3e8134', '#57993f'][i % 3], Math.cos(a) * d, y, Math.sin(a) * d, -0.9 + r() * 0.5, PI / 2 - a, 0));
  }
  return merge(p);
}

/** Mobilier léger des stands, devant vers +z : complète les modèles réalistes. */
export function fixtures() {
  const w = '#f4f3f0';
  const sofa = [box(1.7, 0.2, 0.75, w, 0, 0.32, 0.03), box(1.7, 0.5, 0.18, w, 0, 0.6, -0.36, -0.12)];
  for (const s of [-1, 1]) sofa.push(box(0.16, 0.42, 0.8, w, s * 0.88, 0.4, 0), box(0.76, 0.1, 0.62, '#ffffff', s * 0.4, 0.46, 0.06), ...[-1, 1].map((k) => box(0.05, 0.22, 0.05, '#2b2623', s * 0.75, 0.11, k * 0.28)));
  const screen = [box(1.5, 0.88, 0.05, '#15171a', 0, 1.65, 0), box(1.42, 0.8, 0.01, '#f26a2a', 0, 1.65, 0.03), box(0.5, 0.06, 0.012, '#ffffff', 0, 1.5, 0.034), box(0.07, 1.3, 0.07, '#24272b', 0, 0.65, -0.05), box(0.7, 0.03, 0.45, '#24272b', 0, 0.02, -0.02)];
  for (let i = 0; i < 5; i++) screen.push(part(new THREE.CircleGeometry(0.11, 8).scale(0.5, 1, 1), '#ffffff', Math.sin((i - 2) * 0.6) * 0.16, 1.7 + Math.cos((i - 2) * 0.6) * 0.14, 0.037, 0, 0, -(i - 2) * 0.6));
  const rack = [0.35, 0.65, 0.95, 1.25].flatMap((y, i) => [box(0.46, 0.3, 0.02, '#cfd4d8', 0, y, 0.02, i % 2 ? 0.4 : -0.4), box(0.19, 0.26, 0.015, ['#f0620f', '#2fa04c', '#1b5fb0', '#ffcf3a'][i], -0.11, y + 0.02, 0.045, i % 2 ? 0.4 : -0.4), box(0.19, 0.26, 0.015, ['#ffffff', '#f3e6c8', '#2fa04c', '#f0620f'][i], 0.11, y + 0.02, 0.045, i % 2 ? 0.4 : -0.4)]);
  for (const s of [-1, 1]) rack.push(box(0.025, 1.45, 0.025, '#9aa0a5', s * 0.24, 0.73, 0), box(0.025, 0.025, 0.4, '#9aa0a5', s * 0.24, 0.02, 0));
  const basse = [box(0.9, 0.05, 0.6, '#ffffff', 0, 0.4, 0), box(0.5, 0.38, 0.3, '#c9a77c', 0, 0.19, 0), box(0.2, 0.18, 0.2, '#2fa04c', 0.2, 0.52, 0)];
  const tapis = [box(4.4, 0.02, 3, '#d9624a', 0, 0.02, 0)];
  const material = paint({ roughness: 0.7, side: DOUBLE });
  return Object.fromEntries(Object.entries({ basse: merge(basse), tapis: merge(tapis), canape: merge(sofa), ecran: merge(screen), presentoir: merge(rack), plante: plant() }).map(([k, geometry]) => [k, { geometry, material }]));
}

// ---------- élevage ----------
function livestock(scene) {
  const r = rng(17);
  const ring = SITE.ring;
  const bales = along(ring.x - 5, ring.z - ring.d / 2 - 1, ring.x + 4, ring.z - ring.d / 2 - 1, 1.25);
  for (const t of SITE.livestock) bales.push(...along(t.x + t.w / 2 + 0.8, t.z - t.d * 0.4, t.x + t.w / 2 + 0.8, t.z + t.d * 0.2, 1.2));
  for (let i = 0; i < 6; i++) bales.push({ x: X(548) + (i % 3) * 1.15, z: Z(398), y: i > 2 ? 0.5 : 0 });
  scatter(scene, bale(), paint(), bales);

  // enclos : planches et abreuvoirs en tôle
  const fence = new Boxes();
  const planks = ['#b98e78', '#a97c66', '#c39b84'];
  for (const a of SITE.animalZones) {
    for (const s of [-1, 1]) {
      [0.25, 0.65, 1.05].forEach((y, k) => fence.add(a.w, 0.2, 0.05, planks[k], a.x, y, a.z + (s * a.d) / 2).add(0.05, 0.2, a.d, planks[k], a.x + (s * a.w) / 2, y, a.z));
      for (let i = 0; i <= 6; i++) fence.add(0.12, 1.4, 0.12, '#8e6450', a.x - a.w / 2 + (i * a.w) / 6, 0, a.z + (s * a.d) / 2);
    }
    for (const k of [-0.28, 0.28]) {
      const z = a.z - a.d / 2 + 0.7;
      fence.add(2.4, 0.08, 0.6, '#9ea5ab', a.x + k * a.w, 0.42, z);
      for (const s of [-1, 1]) fence.add(2.4, 0.26, 0.05, '#b5bbc0', a.x + k * a.w, 0.42, z + s * 0.3).add(0.06, 0.42, 0.5, '#7f868c', a.x + k * a.w + s * 1.05, 0, z);
    }
  }
  fence.build(scene);

  // volailles : cages étagées, et coqs autour de la mangeoire rouge
  const hen = merge([
    part(new THREE.SphereGeometry(0.15, 10, 8).scale(0.8, 0.85, 1.25), '#ffffff', 0, 0.24, 0),
    part(new THREE.SphereGeometry(0.065, 8, 6), '#ffffff', 0, 0.42, 0.17),
    part(new THREE.CylinderGeometry(0.045, 0.085, 0.2, 7), '#ffffff', 0, 0.33, 0.13, 0.4),
    part(new THREE.ConeGeometry(0.1, 0.26, 6), '#b9a08c', 0, 0.34, -0.21, -0.9),
    part(new THREE.ConeGeometry(0.022, 0.06, 5), '#e2a02c', 0, 0.41, 0.25, PI / 2),
    box(0.02, 0.07, 0.09, '#ff2a1c', 0, 0.49, 0.17),
    ...[-1, 1].map((s) => box(0.02, 0.15, 0.02, '#d9a23c', s * 0.05, 0.07, 0)),
  ]);
  const robes = ['#a5602f', '#8d4a22', '#b87a45', '#f3efe6', '#3a2f2a'];
  const hens = [];
  const p = [];
  const cx = X(676);
  const cz = Z(372);
  const bars = HIGH ? 24 : 10;
  for (let k = 0; k < 4; k++) {
    const x = cx + k * 3.4;
    for (let t = 0; t < 3; t++) {
      const y = 0.5 + t * 0.62;
      p.push(box(3, 0.03, 0.9, '#b9bfc4', x, y, cz), box(3, 0.1, 0.12, '#8f969c', x, y + 0.06, cz + 0.52));
      for (let i = 0; i <= bars; i++) p.push(box(0.012, 0.56, 0.012, '#d3d7da', x - 1.5 + (i * 3) / bars, y + 0.28, cz + 0.45));
      for (let i = 0; i < 6; i++) hens.push({ x: x - 1.2 + i * 0.48, y: y + 0.02, z: cz + (r() - 0.5) * 0.3, ry: (r() - 0.5) * 2, color: robes[(r() * 3) | 0] });
    }
    for (const s of [-1, 1]) for (const e of [-1, 1]) p.push(box(0.05, 2.45, 0.05, '#8f969c', x + s * 1.5, 1.22, cz + e * 0.45));
  }
  const [gx, gz] = [cx + 5, cz + 7];
  p.push(tube(0.22, 0.1, '#d2231c', gx, 0.05, gz), part(new THREE.CylinderGeometry(0.1, 0.16, 0.45, 12), '#f1f0ec', gx, 0.32, gz), part(new THREE.ConeGeometry(0.12, 0.1, 12), '#d2231c', gx, 0.6, gz));
  for (let i = 0; i < 16; i++) {
    const a = r() * 6.3;
    const d = 0.5 + r() * 2.2;
    hens.push({ x: gx + Math.cos(a) * d, z: gz + Math.sin(a) * d, ry: r() * 6.3, s: 1.15 + r() * 0.25, color: robes[(r() * 5) | 0] });
  }
  for (const s of [-1, 1]) for (const y of [0.1, 0.45, 0.8]) p.push(box(6.4, 0.04, 0.04, '#6f8f5c', gx, y, gz + s * 3.2), box(0.04, 0.04, 6.4, '#6f8f5c', gx + s * 3.2, y, gz));
  solid(scene, p, 0, 0, { roughness: 0.5 });
  scatter(scene, hen, paint(), hens);

  // potager de démonstration
  const pots = [];
  for (let i = 0; i < 13; i++) for (let j = 0; j < 4; j++) pots.push({ x: X(650) + i * 0.95, z: Z(402) + j * 1.1, ry: r() * 6, s: 0.8 + r() * 0.4, color: ['#8fae63', '#a9bd7c', '#6f9460', '#8d7490'][j] });
  scatter(scene, part(new THREE.CylinderGeometry(0.22, 0.16, 0.3, 10), '#2f3133', 0, 0.15, 0), paint(), pots.map((o) => ({ x: o.x, z: o.z })));
  const leaves = [];
  for (let i = 0; i < 9; i++) leaves.push(part(new THREE.SphereGeometry(0.2, 6, 4).scale(0.75, 0.16, 1), i % 2 ? '#ffffff' : '#dfe6d4', Math.cos(i * 0.7) * 0.15, 0.36 + (i % 3) * 0.06, Math.sin(i * 0.7) * 0.15, -0.6, PI / 2 - i * 0.7));
  scatter(scene, merge(leaves), paint(), pots);
}

// ---------- village ----------
function village(scene) {
  const V = R(884, 656, 1010, 955);
  const st = SITE.stage;
  const r = rng(40);
  const [dx, dz] = HIGH ? [3.1, 3.3] : [4.6, 4.8];
  const sets = [];
  for (const t of SITE.tables) {
    const nx = Math.max(1, Math.floor(t.w / dx));
    const nz = Math.max(1, Math.floor(t.d / dz));
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) sets.push({ x: t.x + (i - (nx - 1) / 2) * dx, z: t.z + (j - (nz - 1) / 2) * dz, ry: (r() - 0.5) * 0.3, color: ['#2fa04c', '#ffd21f', '#2fa04c', '#f5f4ee'][(r() * 4) | 0] });
  }
  const table = [box(0.95, 0.05, 0.95, '#ffffff', 0, 0.73, 0)];
  for (const i of [-1, 1]) for (const j of [-1, 1]) table.push(box(0.06, 0.72, 0.06, '#f0f0ec', i * 0.4, 0.36, j * 0.4));
  scatter(scene, merge(table), paint({ roughness: 0.5 }), sets.map((s) => ({ ...s, color: undefined })), { cast: HIGH });
  const chairs = [0, 1, 2, 3].map((k) => plasticChair(Math.sin((k * PI) / 2) * 0.85, Math.cos((k * PI) / 2) * 0.85, (k * PI) / 2 + PI));
  scatter(scene, merge(chairs), paint({ roughness: 0.45 }), sets, { cast: HIGH });

  // barrières orange sur les côtés de la scène
  scatter(scene, barrier('#f0620f'), paint({ roughness: 0.5 }), [-1, 1].flatMap((s) => [...along(st.x + s * 17, st.z + 9.4, st.x + s * 17, st.z - 4, 2.25), ...along(st.x + s * 17, st.z + 9.4, st.x + s * 12, st.z + 9.4, 2.25)]));

  // feu de bois : poissons et poulets en brochettes
  const fire = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * PI * 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    fire.push(rod([c, 0, s], [c * 0.72, 1.15, s * 0.72], 0.014, '#8a6a43', 4));
    fire.push(part(new THREE.SphereGeometry(0.1, 7, 6).scale(0.55, 2.4, 0.8), i % 3 ? '#b06a2c' : '#8f4b1e', c * 0.8, 0.82, s * 0.8, -s * 0.2, 0, c * 0.2));
  }
  for (let i = 0; i < 7; i++) fire.push(rod([Math.cos(i) * 0.5, 0.06, Math.sin(i) * 0.5], [-Math.cos(i) * 0.3, 0.2, -Math.sin(i) * 0.3], 0.06, '#3b2a20', 6));
  fire.push(part(new THREE.ConeGeometry(0.24, 0.5, 7), '#ff9a1f', 0, 0.36, 0), part(new THREE.ConeGeometry(0.13, 0.32, 6), '#ffe06a', 0.05, 0.34, 0.1), part(new THREE.TorusGeometry(0.62, 0.09, 6, 18), '#6f6a64', 0, 0.06, 0, PI / 2));
  scatter(scene, merge(fire), paint(), [-9, 9].map((x) => ({ x: V.x + x, z: Z(820) })));
  scatter(scene, parasol(), paint({ roughness: 0.7 }), along(V.x - 15, Z(813), V.x + 15, Z(813), 5, (i) => ({ color: ['#f0620f', '#ffffff', '#2fa04c'][i % 3] })));
}

// ---------- SARA Park ----------
/** Toboggan gonflable : boudins colorés, descente vers +z. */
function slide(main, side, ramp) {
  const sausage = (r, len, c, x, y, z, rx = 0, rz = 0) => part(new THREE.CapsuleGeometry(r, len, 5, 12), c, x, y, z, rx, 0, rz);
  const down = PI / 2 + 0.5;
  const p = [];
  for (const s of [-1, 1]) p.push(sausage(0.42, 7.4, side, s * 2.1, 2.5, 0, down), sausage(0.5, 4.2, main, s * 2.1, 2.6, -3.6), part(new THREE.ConeGeometry(0.6, 1.2, 12), ramp, s * 2.1, 5.7, -3.6));
  for (let i = -2; i <= 2; i++) p.push(sausage(0.36, 7.2, i % 2 ? ramp : main, i * 0.68, 2, 0, down));
  p.push(sausage(0.45, 3.6, side, 0, 5.1, -3.7, 0, PI / 2), sausage(0.45, 4, main, 0, 0.45, 3.9, 0, PI / 2));
  for (let k = 0; k < 4; k++) p.push(sausage(0.48, 3.4, k % 2 ? ramp : main, 0, 0.5 + k * 0.9, -4, 0, PI / 2));
  return p;
}

function park(scene) {
  const k = SITE.park;
  const [x0, x1, z0, z1] = [k.x - k.w / 2, k.x + k.w / 2, k.z - k.d / 2, k.z + k.d / 2];
  // clôture à lattes blanches, ouverte devant le portique
  const picket = [0.3, 0.75].map((y) => box(2, 0.08, 0.03, '#ffffff', 0, y, 0));
  for (let i = 0; i < 9; i++) picket.push(box(0.11, 0.95, 0.03, '#ffffff', -0.89 + i * 0.2225, 0.48, 0.03), part(new THREE.ConeGeometry(0.078, 0.12, 4), '#ffffff', -0.89 + i * 0.2225, 1.01, 0.03, 0, PI / 4));
  scatter(scene, merge(picket), paint({ roughness: 0.6 }), [...along(x0, z0, x1, z0, 2), ...along(x0, z1, x1, z1, 2), ...along(x1, z0, x1, z1, 2), ...along(x0, z0, x0, k.z - 4, 2), ...along(x0, k.z + 4, x0, z1, 2)]);
  const banners = new Quads();
  for (let i = 0; i < 5; i++) {
    const x = x0 + 3 + i * 9;
    banners.wall(x, z1 + 0.12, x + 5.5, z1 + 0.12, 0.1, 1.05).wall(x + 5.5, z0 - 0.12, x, z0 - 0.12, 0.1, 1.05).wall(x + 5.5, z1 - 0.1, x, z1 - 0.1, 0.1, 1.05).wall(x, z0 + 0.12, x + 5.5, z0 + 0.12, 0.1, 1.05);
  }
  const print = canvasTexture(1024, 176, (g, W, H) => {
    g.fillStyle = '#1d6fc4';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#fff';
    g.fillRect(W * 0.62, 0, W, H);
    g.font = '700 104px Dosis, sans-serif';
    g.textBaseline = 'middle';
    g.fillText('SARA PARK', 60, H * 0.54);
    g.fillStyle = '#e0431a';
    g.font = '700 74px Dosis, sans-serif';
    g.fillText('SARA 2027', W * 0.67, H * 0.54);
  });
  banners.build(scene, new THREE.MeshStandardMaterial({ map: print, roughness: 0.85 }));
  solid(scene, slide('#ffcf1c', '#e1261c', '#2fa04c'), k.x - 8, z0 + 5.8, { roughness: 0.4 });
  const tyres = [];
  for (let i = 0; i < 12; i++) for (let j = 0; j < 3; j++) tyres.push({ x: x0 + 5 + (i % 6) * 0.72, y: 0.12 + j * 0.24, z: z1 - 1.6 - (i > 5 ? 0.72 : 0), color: (i + j) % 2 ? '#e1261c' : '#ffcf1c' });
  scatter(scene, part(new THREE.TorusGeometry(0.25, 0.11, 8, 16), '#ffffff', 0, 0, 0, PI / 2), paint({ roughness: 0.6 }), tyres);
  scatter(scene, parasol(), paint({ roughness: 0.7 }), [...along(k.x - 3, z0 + 2, k.x + 11, z0 + 2, 4.6, (i) => ({ color: ['#20b5b0', '#e1261c', '#ffcf1c'][i % 3] })), ...along(k.x - 6, z1 - 2, k.x + 6, z1 - 2, 4.6, (i) => ({ color: ['#ffcf1c', '#20b5b0'][i % 2] }))]);
  const r = rng(52);
  const balloons = [];
  const strings = [];
  for (const [bx, bz] of [[x0 + 0.4, k.z - 4.4], [x0 + 0.4, k.z + 4.4], [k.x - 4, z1 - 1], [k.x + 4, z0 + 1]]) {
    for (let i = 0; i < 9; i++) {
      const o = { x: bx + (r() - 0.5) * 0.9, y: 2.5 + r() * 1.1, z: bz + (r() - 0.5) * 0.9, color: ['#e1261c', '#ffcf1c', '#2c7fd6', '#2fa04c', '#f0620f', '#c81f86'][i % 6] };
      balloons.push(o);
      strings.push(rod([bx, 0.9, bz], [o.x, o.y - 0.2, o.z], 0.006, '#f2f2f2', 3));
    }
  }
  scatter(scene, part(new THREE.SphereGeometry(0.2, 12, 10).scale(1, 1.2, 1), '#ffffff'), paint({ roughness: 0.25 }), balloons);
  solid(scene, strings);
}

export function buildDecor(scene) {
  livestock(scene);
  village(scene);
  park(scene);
  feathers(scene, [
    ...along(X(365), Z(1157), X(440), Z(1157), 5),
    ...along(X(512), Z(1000), X(512), Z(1150), 9),
    ...along(X(908), Z(662), X(908), Z(800), 11),
    ...along(X(984), Z(662), X(984), Z(800), 11),
    ...[908, 918, 972, 982].map((px) => ({ x: X(px), z: Z(1052) })),
    ...along(X(543), Z(410), X(543), Z(515), 8),
    ...along(X(905), Z(1090), X(905), Z(1140), 4.5),
  ]);
  scatter(scene, plant(), paint({ side: DOUBLE }), [...along(X(530), Z(1010), X(530), Z(1120), 7), ...along(X(655), Z(960), X(655), Z(1120), 8)].map((o) => ({ ...o, s: 1.15 })));
}
