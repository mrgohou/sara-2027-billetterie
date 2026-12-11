// Modèles 3D réalistes (Hyper3D) : animaux, machines et mobilier des stands.
// Ils arrivent après l'ouverture du salon ; les formes simples restent en place s'ils ne se chargent pas.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { QUALITY } from '../quality.js';
import { SITE } from '../venue/site.js';
import { DECK, RISER } from './concert.js';
import { Crowd, marketGoods } from './life.js';
import { fixtures } from './decor.js';

const FILES = import.meta.glob('../models/*.glb', { query: '?url', import: 'default', eager: true });
const HIGH = QUALITY.tier === 'high';
const M = new THREE.Matrix4();
const L = new THREE.Matrix4();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const C = new THREE.Color();
/** Robes : teintes appliquées au pelage, pour varier le troupeau. */
const ROBES = {
  boeuf: [[1, 1, 1], [1.7, 2.1, 2.5], [0.5, 0.48, 0.5], [1.25, 1.3, 1.3]],
  mouton: [[1, 1, 1], [0.95, 0.88, 0.78], [0.7, 0.55, 0.45]],
  chevre: [[1, 1, 1], [0.5, 0.5, 0.55], [1.5, 1.7, 1.9]],
  cheval: [[0.75, 0.62, 0.55], [1, 1, 1], [0.45, 0.4, 0.4]],
};
/** Autres couleurs de carrosserie ou de pagne : teinte d'origine, nouvelle teinte (degrés), luminosité, clarté minimale des pixels changés. */
const LIVERIES = {
  'tracteur-rouge': [120, 2, 1.35],
  'tracteur-bleu': [120, 215, 1.3],
  'moissonneuse-verte': [48, 130, 0.62],
  'motoculteur-rouge': [212, 4, 0.9],
  'remorque-verte': [358, 135, 0.62],
  'remorque-bleue': [358, 212, 0.95],
  'pagne-bleu': [22, 222, 0.85, 150],
  'pagne-rose': [22, 325, 0.8, 150],
};
/** Exposition de machines : une ligne par rangée, de l'ouest vers l'est. Les deux colonnes du centre se tournent le dos : engins courts. */
const EXPO = [
  ['moissonneuse', 'tracteur', 'motoculteur', 'tractopelle'],
  ['tracteur-rouge', 'charrue', 'remorque', 'moissonneuse-verte'],
  ['pulverisateur', 'remorque-verte', 'tracteur-bleu', 'tracteur'],
  ['tractopelle', 'motoculteur-rouge', 'charrue', 'pulverisateur'],
  ['tracteur-bleu', 'tracteur', 'tracteur-rouge', 'remorque-bleue'],
  ['moissonneuse-verte', 'remorque', 'motoculteur', 'moissonneuse'],
];
/** L'orchestre, dans le repère du podium : [modèle, x, hauteur, z, rotation, échelle]. */
const BAND = [
  ['batterie', 0, RISER, -2, 0, 1.3],
  ['clavier', -5, 0, -0.7, Math.PI + 0.5, 1.2],
  ['guitare', 2.5, 0, -0.9, -0.25, 1.15],
  ['guitare', -2.5, 0, -0.9, 0.25, 1.25],
  ['congas', 5.2, 0, 0, -0.3, 1.3],
  ['balafon', -4.4, 0, 1.9, 0.25, 1.15],
];
const UP = new THREE.Vector3(0, 1, 0);
const Q = new THREE.Quaternion();

/** Chaque modèle : devant vers +z, posé à y = 0, en mètres. */
async function loadModels() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const entries = await Promise.all(
    Object.entries(FILES).map(async ([path, url]) => {
      const gltf = await loader.loadAsync(url);
      let mesh;
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => (mesh ??= o.isMesh ? o : undefined));
      // les positions compressées sont redéployées en mètres
      const g = mesh.geometry;
      for (const key of ['position', 'normal']) {
        const a = g.attributes[key];
        const out = new Float32Array(a.count * 3);
        for (let i = 0; i < a.count; i++) out.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3);
        g.setAttribute(key, new THREE.BufferAttribute(out, 3));
      }
      g.applyMatrix4(mesh.matrixWorld);
      const map = mesh.material.map;
      map.anisotropy = HIGH ? 8 : 2;
      return [path.match(/(\w+)\.glb/)[1], { geometry: g, material: new THREE.MeshStandardMaterial({ map, roughness: 0.8, side: THREE.DoubleSide }) }];
    }),
  );
  return Object.fromEntries(entries);
}

/** Même modèle, autre peinture : seuls les pixels de la couleur d'origine changent de teinte. */
function repaint({ geometry, material }, [from, to, gain, floor = 0]) {
  const { image } = material.map;
  const cv = document.createElement('canvas');
  cv.width = image.width;
  cv.height = image.height;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(image, 0, 0);
  const px = g.getImageData(0, 0, cv.width, cv.height);
  const d = px.data;
  const wheel = [0, 8, 4].map((n) => (n + to / 30) % 12).map((k) => Math.max(0, Math.min(1, 0.5 + Math.max(-1, Math.min(k - 3, 9 - k, 1)) * -0.5)));
  for (let i = 0; i < d.length; i += 4) {
    const max = Math.max(d[i], d[i + 1], d[i + 2]);
    const c = max - Math.min(d[i], d[i + 1], d[i + 2]);
    if (max < floor || c < 24 || c < max * 0.25) continue;
    const h = 60 * (max === d[i] ? (d[i + 1] - d[i + 2]) / c : max === d[i + 1] ? 2 + (d[i + 2] - d[i]) / c : 4 + (d[i] - d[i + 1]) / c);
    if (Math.abs(((h - from + 540) % 360) - 180) > 40) continue;
    for (let k = 0; k < 3; k++) d[i + k] = (max - c + c * wheel[k]) * gain;
  }
  g.putImageData(px, 0, 0);
  const map = new THREE.CanvasTexture(cv);
  map.flipY = false;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = material.map.anisotropy;
  const m = material.clone();
  m.map = map;
  return { geometry, material: m };
}

const place = (x, y, z, ry, s = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), Q.setFromAxisAngle(UP, ry).clone(), Array.isArray(s) ? new THREE.Vector3(...s) : new THREE.Vector3(s, s, s));

/** Orientation et dimensions d'un stand vu depuis son allée : x = largeur, z = profondeur (devant en +z). */
export function frameOf(s) {
  const ry = { S: 0, E: Math.PI / 2, N: Math.PI, W: -Math.PI / 2 }[s.front];
  const turned = s.front === 'E' || s.front === 'W';
  const right = { S: 'E', E: 'N', N: 'W', W: 'S' }[s.front];
  const left = { S: 'W', E: 'S', N: 'E', W: 'N' }[s.front];
  return { m: place(s.x, s.floorY, s.z, ry), W: turned ? s.d : s.w, D: turned ? s.w : s.d, left: s.walls.includes(left), right: s.walls.includes(right), back: s.walls.includes({ S: 'N', E: 'W', N: 'S', W: 'E' }[s.front]) };
}

/** Mobilier d'un stand. L'allée reste dégagée : le visiteur se tient au milieu et regarde devant. */
function furnish(s) {
  const { m, W, D, left, right } = frameOf(s);
  const out = [];
  const add = (kind, x, z, ry = 0, k = 1) => out.push({ kind, m: new THREE.Matrix4().multiplyMatrices(m, place(x, 0, z, ry, k)) });
  const k = Math.min(1, W / 3.2);
  // même coin que le comptoir simplifié : x croissant vers l'est ou le sud du plan
  const side = s.front === 'S' || s.front === 'W' ? 1 : -1;
  const wallSide = (side > 0 ? left : right) ? -side : (side > 0 ? right : left) ? side : 0;
  add('comptoir', side * (W / 2 - 0.7 * k - 0.2), D / 2 - 0.5, 0, k);
  if (s.cat === 'resto') {
    add('cuisine', -side * (W / 2 - 1.3), D / 2 - 0.65);
    add('etal', -side * (W / 2 - 0.5), -0.5, (side * Math.PI) / 2);
    return out;
  }
  if (s.sector === 'market') return out; // ses articles sont dans life.js
  const big = W >= 7.5 && D >= 7.5;
  if (big) {
    for (const x of [-1, 1]) add('etal', x * (W / 2 - 1.4), -D / 2 + 0.6);
    add('table', side * (W / 2 - 1.8), -D * 0.1);
    // îlot d'accueil et coin salon au milieu du stand
    add('tapis', 0, 0.2);
    add('comptoir', 0, -D * 0.2);
    add('canape', -1.3, 0.5, Math.PI / 2);
    add('canape', 1.3, 0.5, -Math.PI / 2);
    add('basse', 0, 0.5);
    add('canape', -side * (W / 2 - 2), -D * 0.12, side * 0.5);
    add('ecran', 0, -D / 2 + 0.6);
    for (const x of [-1, 1]) add('plante', x * (W / 2 - 0.5), D / 2 - (x === side ? 1.6 : 0.5), x);
    add('presentoir', side * (W / 2 - 2.2), D / 2 - 0.6);
    if (s.sector === 'agro' || s.index % 3 === 0) add('tracteur', -side * (W / 2 - 2), D / 2 - 2.8, side * 0.35);
    return out;
  }
  // plante à l'angle de l'allée, écran ou présentoir au fond
  if (W >= 2.8) add('plante', -side * (W / 2 - 0.35), D / 2 - 0.35, s.index, 0.8);
  if (D >= 2.8 && W >= 2.8) add(s.index % 2 ? 'ecran' : 'presentoir', -side * (W / 2 - (s.index % 2 ? 1 : 0.5)), -D / 2 + 0.35, 0, s.index % 2 ? 0.85 : 1);
  // étal de produits contre une cloison, sinon coin discussion
  const shelf = wallSide && D >= 1.9 && (s.sector !== 'hall' || s.index % 3 === 0);
  if (shelf) {
    const e = Math.min(1, W / 3.3, D / 2.4);
    const z = wallSide === side ? -D / 2 + 0.9 * e : Math.min(D / 2 - 0.9 * e, 0.1 * D);
    add('etal', wallSide * (W / 2 - 0.12 - 0.4 * e), z, (-wallSide * Math.PI) / 2, e);
  }
  if (W >= 4.5 && D >= 2.8) add('table', side * (W / 2 - 1.25), -D / 2 + 1.2, 0.4, 0.95);
  else if (D >= 5.5 && W >= 2.8) add('table', -side * 0.35, D * 0.18, 0.4, 0.85);
  else if (!shelf && W >= 2.8 && D >= 2.8) add('table', -side * (W / 2 - 0.9), 0.35, 0.4, 0.75);
  return out;
}

/** Animaux d'un enclos, rangés sur les côtés. */
function stock(s) {
  const { m, W, D } = frameOf(s);
  const out = [];
  const add = (kind, x, z, ry, k = 1) => out.push({ kind, m: new THREE.Matrix4().multiplyMatrices(m, place(x, 0, z, ry, k)) });
  if (D >= 2.7 && s.index % 3 === 0) add('boeuf', W / 2 - 0.48, D / 2 - 1.35, 0, 0.95);
  else {
    const kind = s.index % 3 === 1 ? 'mouton' : 'chevre';
    add(kind, W * 0.28, D * 0.16, 0.3 + (s.index % 5) * 0.2);
    if (HIGH) add(kind, -W * 0.28, D * 0.2, -0.5 - (s.index % 4) * 0.3, 0.88);
    if (HIGH && W > 2.5) add(kind, W * 0.3, -D * 0.3, 2.4, 0.8);
  }
  return out;
}

/** Objets détaillés affichés seulement autour du visiteur. Plus loin, la version simple reste visible. */
class Nearby {
  constructor(scene, models, groups, { radius, max }) {
    this.groups = groups;
    this.radius = radius;
    this.max = max;
    this.last = new THREE.Vector3(1e6, 0, 0);
    this.shown = [];
    const need = {};
    for (const g of groups) {
      const n = {};
      for (const p of g.parts) n[p.kind] = (n[p.kind] ?? 0) + 1;
      for (const k in n) need[k] = Math.max(need[k] ?? 0, n[k]);
    }
    this.meshes = {};
    for (const k in need) {
      const { geometry, material } = models[k];
      const mesh = new THREE.InstancedMesh(geometry, material, need[k] * max);
      mesh.count = 0;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.meshes[k] = mesh;
    }
  }

  update(eye) {
    if (eye.distanceToSquared(this.last) < 4) return;
    this.last.copy(eye);
    for (const g of this.shown) for (const f of g.far) f.mesh.setMatrixAt(f.i, f.m);
    const touched = new Set(this.shown.flatMap((g) => g.far.map((f) => f.mesh)));
    const d = (g) => Math.hypot(g.x - eye.x, g.z - eye.z, eye.y);
    this.shown = this.groups
      .filter((g) => (g.dist = d(g)) < this.radius)
      .sort((a, b) => a.dist - b.dist)
      .slice(0, this.max);
    for (const k in this.meshes) this.meshes[k].count = 0;
    for (const g of this.shown) {
      for (const p of g.parts) {
        const mesh = this.meshes[p.kind];
        mesh.setMatrixAt(mesh.count++, p.m);
      }
      for (const f of g.far) {
        f.m ??= (f.mesh.getMatrixAt(f.i, M), M.clone());
        f.mesh.setMatrixAt(f.i, ZERO);
        touched.add(f.mesh);
      }
    }
    for (const k in this.meshes) this.meshes[k].instanceMatrix.needsUpdate = true;
    for (const mesh of touched) mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Charge les modèles et remplace les formes simples. Renvoie la mise à jour à appeler à chaque image. */
export async function installModels(stage, system, prepare) {
  const models = { ...(await loadModels()), ...fixtures() };
  const { renderer, simple } = stage;
  const scene = new THREE.Group(); // ajouté au salon une fois prêt à dessiner
  marketGoods(scene, system.stands, frameOf);

  const fixed = {};
  const put = (kind, m) => (fixed[kind] ??= []).push(m);
  for (const s of system.stands) if (s.cat === 'betail') for (const a of stock(s)) put(a.kind, a.m);
  for (const a of simple.herd) put(a.kind, place(a.x, a.y ?? 0, a.z, a.ry, a.s));
  for (const id in LIVERIES) models[id] = repaint(models[id.split('-')[0]], LIVERIES[id]);
  const crowd = new Crowd(scene, system.stands, models);
  simple.machines.forEach((t, i) => {
    const kind = EXPO[i % 6][Math.floor(i / 6)];
    // les petits engins sont exposés par trois
    for (const k of kind.startsWith('motoculteur') ? [-1, 0, 1] : [0]) put(kind, place(t.x, 0, t.z + k * 1.9, t.ry));
  });
  const { podium } = simple;
  for (const [kind, px, py, pz, ry, s] of BAND) put(kind, place(podium.x + px, DECK + py, podium.z + pz, ry, s));
  for (const t of simple.tents) put('tente', place(t.x, 0, t.z, 0, t.s));
  const { x, z } = SITE.park;
  put('roue', place(x + 11, 0, z, 0));
  put('manege', place(x - 2, 0, z - 3, 0));
  put('chateau', place(x - 14, 0, z + 2, 0));
  for (const kind in fixed) {
    const { geometry, material } = models[kind];
    const mesh = new THREE.InstancedMesh(geometry, material, fixed[kind].length);
    fixed[kind].forEach((m, i) => {
      mesh.setMatrixAt(i, L.copy(m));
      if (ROBES[kind]) mesh.setColorAt(i, C.setRGB(...ROBES[kind][i % ROBES[kind].length]));
    });
    mesh.castShadow = true;
    // sous le toit de la scène, les projecteurs éclairent les instruments
    if (BAND.some((i) => i[0] === kind)) Object.assign(material, { emissiveMap: material.map, emissive: new THREE.Color('#fff1dc'), emissiveIntensity: 0.45 });
    scene.add(mesh);
  }
  const stands = system.stands
    .filter((s) => s.cat !== 'betail' && s.cat !== 'engins') // parcelles engins : la machine suffit
    .map((s) => ({ x: s.x, z: s.z, parts: furnish(s), far: s.counter.map((i) => ({ mesh: system.counters, i })) }));
  const tables = simple.tables.list.map((t, i) => ({ x: t.x, z: t.z, parts: [{ kind: 'table', m: place(t.x, 0.04, t.z, i * 1.3) }], far: [{ mesh: simple.tables.mesh, i }] }));
  const near = [new Nearby(scene, models, stands, HIGH ? { radius: 32, max: 44 } : { radius: 18, max: 14 }), new Nearby(scene, models, tables, HIGH ? { radius: 34, max: 60 } : { radius: 18, max: 16 })];
  await prepare(scene);
  stage.scene.add(scene);
  for (const mesh of [...simple.meshes, ...system.simpleAnimals]) mesh.removeFromParent();
  renderer.shadowMap.needsUpdate = true;
  return (eye) => {
    near.forEach((n) => n.update(eye));
    crowd.update(eye);
  };
}
