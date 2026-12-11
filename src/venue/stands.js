// Construit les emplacements vendus à partir de la géométrie du plan : catégorie, secteur,
// côtés ouverts sur l'allée, point de vue à hauteur d'yeux et disponibilité.
import * as THREE from 'three';
import raw from './stands.json';
import { CATEGORIES, PREFIX_CATEGORY } from '../config.js';
import { SITE, SECTORS, sectorOf } from './site.js';

/** PRNG déterministe : mêmes disponibilités simulées à chaque chargement. */
function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SIDES = [
  { id: 'S', dx: 0, dz: 1 },
  { id: 'N', dx: 0, dz: -1 },
  { id: 'E', dx: 1, dz: 0 },
  { id: 'W', dx: -1, dz: 0 },
];

/** Distance libre devant un côté, et part du côté collée à un voisin ou à une cloison. */
function probe(s, side, all, shell) {
  const along = side.dx ? 'd' : 'w';
  const edge = side.dx ? s.x + (side.dx * s.w) / 2 : s.z + (side.dz * s.d) / 2;
  const sign = side.dx || side.dz;
  let gap = 14;
  let touch = 0;
  for (const o of all) {
    if (o === s) continue;
    const lat = side.dx ? Math.min(s.z + s.d / 2, o.z + o.d / 2) - Math.max(s.z - s.d / 2, o.z - o.d / 2) : Math.min(s.x + s.w / 2, o.x + o.w / 2) - Math.max(s.x - s.w / 2, o.x - o.w / 2);
    if (lat < 0.4) continue;
    const near = side.dx ? o.x - (sign * o.w) / 2 : o.z - (sign * o.d) / 2;
    const g = (near - edge) * sign;
    if (g < -0.5) continue;
    if (g < 0.5) touch += lat;
    gap = Math.min(gap, Math.max(0, g));
  }
  if (shell) {
    const wall = side.dx ? shell.x + (sign * shell.w) / 2 : shell.z + (sign * shell.d) / 2;
    const g = (wall - edge) * sign;
    if (g < 1.6) return { side, closed: true, gap: 0 };
    gap = Math.min(gap, g);
  }
  return { side, closed: touch > s[along] * 0.45, gap };
}

export function buildStands() {
  const rand = mulberry32(2026);
  const shells = { hall: SITE.hallA, agro: SITE.tentSouth, produits: SITE.tentNorth };
  const stands = raw.map(([id, x, z, w, d, area], index) => {
    const prefix = id.match(/^[A-Z]+/)[0];
    const cat = PREFIX_CATEGORY[prefix];
    const roll = rand();
    return { index, id, prefix, x, z, w, d, area, cat, sector: sectorOf(id, x, z), price: Math.round(area * CATEGORIES[cat].rate), status: roll < 0.24 ? 'sold' : roll < 0.28 ? 'held' : 'free' };
  });

  for (const s of stands) {
    const probes = SIDES.map((side) => probe(s, side, stands, shells[s.sector]));
    // cuisine à l'arrière : les stands du village s'ouvrent sur les tables
    if (s.prefix === 'VG') for (const p of probes) p.closed = p.side.id !== 'E';
    if (s.prefix === 'VD') for (const p of probes) p.closed = p.side.id !== 'W';
    const open = probes.filter((p) => !p.closed);
    const front = (open.length ? open : probes).reduce((a, b) => (b.gap > a.gap + 0.3 ? b : a)).side;
    // stand en îlot : une seule cloison, au fond
    let walls = probes.filter((p) => p.closed && p.side !== front).map((p) => p.side.id);
    if (!walls.length) walls = [SIDES.find((o) => o.dx === -front.dx && o.dz === -front.dz).id];
    s.walls = walls;
    s.front = front.id;
    s.corner = open.length > 1;
    s.forward = new THREE.Vector3(front.dx, 0, front.dz);
    s.position = new THREE.Vector3(s.x, 0.1, s.z);
    const depth = front.dx ? s.w : s.d;
    s.eye = s.position.clone().addScaledVector(s.forward, -depth * 0.2).setY(1.7);
    s.target = s.eye.clone().addScaledVector(s.forward, 12).setY(1.5);
    s.radius = Math.max(s.w, s.d) * 0.6 + 4.5;
  }
  return { stands, byId: new Map(stands.map((s) => [s.id, s])) };
}

/** Meilleur emplacement libre : d'abord en angle (deux côtés ouverts), puis le plus central du secteur. */
export function bestStand(stands, match) {
  let best = null;
  for (const s of stands) {
    if (s.status !== 'free' || !match(s)) continue;
    const r = SECTORS[s.sector].rect;
    const score = Math.hypot(s.x - r.x, s.z - r.z) - (s.corner ? 12 : 0);
    if (!best || score < best.score) best = { s, score };
  }
  return best?.s ?? null;
}
