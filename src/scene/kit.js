// Boîte à outils 3D : géométries fusionnées à couleurs par sommet, lots de boîtes instanciées, panneaux de texte.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PETALS, petalPath } from '../logo.js';

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const P = new THREE.Vector3();
const SC = new THREE.Vector3();
const C = new THREE.Color();

/** Géométrie teintée, prête à être fusionnée. */
export function part(geometry, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute('uv');
  g.applyMatrix4(M.compose(P.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), SC.set(1, 1, 1)));
  C.set(color);
  const n = g.attributes.position.count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([C.r, C.g, C.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

export const merge = (parts) => mergeGeometries(parts);
export const paint = (opts = {}) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, ...opts });

/** Instancie `geometry` à chaque { x, y, z, ry, s }. */
export function scatter(scene, geometry, material, list, { cast = true, receive = false } = {}) {
  const mesh = new THREE.InstancedMesh(geometry, material, list.length);
  list.forEach((o, i) => {
    const s = o.s ?? 1;
    mesh.setMatrixAt(i, M.compose(P.set(o.x, o.y ?? 0, o.z), Q.setFromEuler(E.set(0, o.ry ?? 0, 0)), Array.isArray(s) ? SC.set(...s) : SC.set(s, s, s)));
    if (o.color) mesh.setColorAt(i, C.set(o.color));
  });
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  scene.add(mesh);
  return mesh;
}

/** Lot de boîtes colorées (y = base), dessinées en un seul appel. */
export class Boxes {
  constructor() {
    this.list = [];
  }

  add(w, h, d, color, x, y, z, ry = 0) {
    this.list.push({ x, y: y + h / 2, z, ry, s: [w, h, d], color });
    return this;
  }

  build(scene, opts) {
    return scatter(scene, new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.85 }), this.list, { receive: true, ...opts });
  }
}

export function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function textPanel(text, w, h, bg, ink = '#fff') {
  const map = canvasTexture(1024, Math.round((1024 * h) / w), (g, W, H) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.fillStyle = ink;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let size = H * 0.62;
    g.font = `700 ${size}px Dosis, sans-serif`;
    size *= Math.min(1, (W * 0.9) / g.measureText(text).width);
    g.font = `700 ${size}px Dosis, sans-serif`;
    g.fillText(text, W / 2, H * 0.53);
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map, roughness: 0.8 }));
}

/** La fleur du logo en volume, largeur `w`, posée sur sa base. */
export function flower(w) {
  const k = w / 640;
  const parts = PETALS.map((p) => {
    const { a, b } = petalPath(p);
    const at = (x, y) => [(x - 847) * k, (510 - y) * k];
    const s = new THREE.Shape();
    s.moveTo(...at(p[0], p[1]));
    s.quadraticCurveTo(...at(...a), ...at(p[2], p[3]));
    s.quadraticCurveTo(...at(...b), ...at(p[0], p[1]));
    return part(new THREE.ExtrudeGeometry(s, { depth: 0.18, bevelEnabled: false, curveSegments: 10 }), p[5], 0, 0, -0.09);
  });
  const mesh = new THREE.Mesh(merge(parts), paint({ side: THREE.DoubleSide, roughness: 0.6 }));
  mesh.castShadow = true;
  return mesh;
}

/** Barre ronde entre deux points, à fusionner. */
export function rod(a, b, r, color, sides = 6) {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const g = new THREE.CylinderGeometry(r, r, d.length(), sides, 1).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return part(g, color, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}

/** Surfaces planes texturées, réunies en un seul objet. `rect` : zone de la texture [u0, v0, u1, v1]. */
export class Quads {
  constructor() {
    this.pos = [];
    this.uv = [];
    this.index = [];
  }

  /** Coins dans l'ordre : bas gauche, bas droite, haut droite, haut gauche. */
  add(a, b, c, d, rect = [0, 0, 1, 1]) {
    const n = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c, ...d);
    this.uv.push(rect[0], rect[1], rect[2], rect[1], rect[2], rect[3], rect[0], rect[3]);
    this.index.push(n, n + 1, n + 2, n, n + 2, n + 3);
    return this;
  }

  /** Mur vertical de (x0, z0) à (x1, z1) ; `tile` = mètres par répétition. */
  wall(x0, z0, x1, z1, y0, y1, tile) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    return this.add([x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0], tile ? [0, y0 / tile, len / tile, y1 / tile] : undefined);
  }

  build(scene, material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.index);
    g.computeVertexNormals();
    if (material.map) material.map.wrapS = material.map.wrapT = THREE.RepeatWrapping;
    const mesh = new THREE.Mesh(g, material);
    scene.add(mesh);
    return mesh;
  }
}

export function rng(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}
