// Le Parc des Expositions d'Abidjan, d'après photos : Palais des congrès, hall, chapiteaux, esplanade, parking et lagune.
import * as THREE from 'three';
import { SITE, X, Z } from '../venue/site.js';
import { QUALITY } from '../quality.js';
import { PETALS, drawLogo, petalPath } from '../logo.js';
import { Boxes, Quads, canvasTexture, merge, paint, part, rng, rod, scatter } from './kit.js';

const HIGH = QUALITY.tier === 'high';
const DOUBLE = THREE.DoubleSide;
const panel = (map, opts) => new THREE.MeshStandardMaterial({ map, roughness: 0.8, side: DOUBLE, ...opts });

/** Semis du logo blanc sur fond orange : le décor du salon. */
export function logoWall(cols, rows, w = 1024) {
  return canvasTexture(w, Math.round((w * rows) / cols), (g, W, H) => {
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#f2552c');
    bg.addColorStop(1, '#f5852a');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = '#e0431a50';
    g.lineWidth = W / 90;
    for (let i = 1; i < 9; i++) {
      g.beginPath();
      g.arc(W * 0.2, H * 1.1, (i * W) / 9, 0, 7);
      g.stroke();
    }
    const s = W / cols;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) whiteLogo(g, (i + 0.2) * s, (j + 0.18) * s, s * 0.6);
  });
}

/** Le logo tout en blanc, largeur `w`. */
export function whiteLogo(g, x, y, w) {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w);
  c.height = Math.ceil(w * 0.84);
  const k = c.getContext('2d');
  drawLogo(k, 0, 0, (w * 940) / 1130, '#fff');
  k.globalCompositeOperation = 'source-in';
  k.fillStyle = '#fff';
  k.fillRect(0, 0, c.width, c.height);
  g.drawImage(c, x, y);
}

// ---------- Palais des congrès ----------
const P = SITE.congress;
const HALF = P.w / 2;
/** Point de la toiture : u et v vont de -1 à 1. */
const roofAt = (u, v) => [P.x + u * HALF * (1 - 0.06 * (1 - v * v)), 6.6 + 30 * Math.exp(-2.15 * (u * u + v * v)), P.z + v * HALF * (1 - 0.06 * (1 - u * u))];

function congress(scene, envMap) {
  const N = HIGH ? 72 : 40;
  const roof = new THREE.PlaneGeometry(2, 2, N, N).rotateX(-Math.PI / 2);
  const p = roof.attributes.position;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, ...roofAt(p.getX(i), p.getZ(i)));
  roof.computeVertexNormals();
  const r = rng(4);
  const tiles = canvasTexture(HIGH ? 4096 : 2048, HIGH ? 4096 : 2048, (g, W) => {
    const n = 52;
    const s = W / n;
    const diamond = (x, y, k) => {
      g.beginPath();
      g.moveTo(x, y - s * k);
      g.lineTo(x + s * 0.5 * k, y);
      g.lineTo(x, y + s * k);
      g.lineTo(x - s * 0.5 * k, y);
      g.fill();
    };
    g.fillStyle = '#37659a';
    g.fillRect(0, 0, W, W);
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const x = (i + (j % 2) / 2) * s;
        const t = r();
        g.fillStyle = `hsl(${208 + t * 6} ${42 + t * 8}% ${50 + t * 7}%)`;
        diamond(x, j * s, 0.95);
      }
    }
    // losanges vitrés, sur chaque versant
    g.fillStyle = '#12233d';
    for (let k = 0; k < 4; k++) {
      g.save();
      g.translate(W / 2, W / 2);
      g.rotate((k * Math.PI) / 2);
      for (let i = -2; i <= 2; i++) diamond(i * s * 3.4, W * 0.2 - i * i * s * 0.28, 1.25);
      g.restore();
    }
  });
  const top = new THREE.Mesh(roof, new THREE.MeshStandardMaterial({ map: tiles, roughness: 0.42, metalness: 0.25, envMap, envMapIntensity: 0.55 }));
  top.castShadow = true;
  // sous-face : résille de bois sur fond sombre
  const lattice = canvasTexture(256, 256, (g, W) => {
    g.fillStyle = '#4a2f1c';
    g.fillRect(0, 0, W, W);
    g.strokeStyle = '#b98d4d';
    g.lineWidth = 11;
    for (const o of [-1, 0, 1]) {
      g.beginPath();
      g.moveTo(o * W, 0);
      g.lineTo((o + 1) * W, W);
      g.moveTo((o + 1) * W, 0);
      g.lineTo(o * W, W);
      g.stroke();
    }
  });
  lattice.wrapS = lattice.wrapT = THREE.RepeatWrapping;
  lattice.repeat.set(40, 40);
  const under = new THREE.Mesh(roof, new THREE.MeshStandardMaterial({ map: lattice, roughness: 0.9, side: THREE.BackSide }));
  under.position.y = -0.8;
  scene.add(top, under);

  // rive claire
  const edge = new Quads();
  const drop = (q, h) => [q[0], q[1] - h, q[2]];
  for (let i = 0; i < N; i++) {
    const [a, b] = [-1 + (2 * i) / N, -1 + (2 * (i + 1)) / N];
    for (const f of [(t) => roofAt(t, 1), (t) => roofAt(t, -1), (t) => roofAt(1, t), (t) => roofAt(-1, t)]) edge.add(drop(f(a), 0.85), drop(f(b), 0.85), f(b), f(a));
  }
  edge.build(scene, new THREE.MeshStandardMaterial({ color: '#8fb7dc', roughness: 0.5, side: DOUBLE }));

  // tambour : lames de terre cuite, joints noirs décalés
  const clad = canvasTexture(1024, 512, (g, W, H) => {
    g.fillStyle = '#1c0f0a';
    g.fillRect(0, 0, W, H);
    for (let j = 0; j < 16; j++) {
      let x = -r() * 300;
      while (x < W) {
        const w = 150 + r() * 190;
        g.fillStyle = `hsl(${14 + r() * 4} ${62 + r() * 6}% ${33 + r() * 7}%)`;
        g.fillRect(x, (j * H) / 16 + 2, w - 3, H / 16 - 4);
        x += w;
      }
    }
  });
  clad.wrapS = clad.wrapT = THREE.RepeatWrapping;
  clad.repeat.set(32, 2.6);
  const R = HALF * 0.71;
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 13.4, 96, 1, true), new THREE.MeshStandardMaterial({ map: clad, roughness: 0.65 }));
  drum.position.set(P.x, 6.7, P.z);
  scene.add(drum);

  // entrées vitrées au sud, au nord, à l'est et à l'ouest
  const glass = canvasTexture(1024, 512, (g, W, H) => {
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#2a3b45');
    bg.addColorStop(0.55, '#54707c');
    bg.addColorStop(1, '#c79a5c');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#ffe9b8';
    for (let i = 0; i < 9; i++) g.fillRect(70 + i * 105, 120 + (i % 2) * 26, 34, 7);
    g.strokeStyle = '#191d20';
    g.lineWidth = 9;
    for (let i = 0; i <= 12; i++) g.strokeRect((i * W) / 12, 0, W / 12, H);
    for (const y of [0.3, 0.62]) g.strokeRect(0, H * y, W, 2);
  });
  const doors = new Quads();
  const b = new Boxes();
  for (let k = 0; k < 4; k++) {
    const [c, s] = [Math.round(Math.cos((k * Math.PI) / 2)), Math.round(Math.sin((k * Math.PI) / 2))];
    const at = (x, z) => [P.x + x * c + z * s, P.z - x * s + z * c];
    const w = k ? 7 : 10;
    const h = k ? 7 : 9;
    doors.wall(...at(-w, R + 0.7), ...at(w, R + 0.7), 0, h);
    for (const x of [-w, w]) b.add(c ? 0.8 : 4, h + 0.6, c ? 4 : 0.8, '#26221f', at(x, R - 0.8)[0], 0, at(x, R - 0.8)[1]);
    const [tx, tz] = at(0, R - 0.5);
    b.add(c ? w * 2 + 1.6 : 4.4, 0.8, c ? 4.4 : w * 2 + 1.6, '#26221f', tx, h, tz);
  }
  doors.build(scene, panel(glass, { roughness: 0.15, envMap, envMapIntensity: 0.6 }));

  // béquilles en V, du sol à la toiture
  const props = [];
  for (const e of [-1, 1]) {
    for (const t of [-0.72, -0.36, 0.36, 0.72]) {
      for (const at of [(d, k) => roofAt(t + d, e * k), (d, k) => roofAt(e * k, t + d)]) {
        const foot = at(0, 0.84);
        foot[1] = 0;
        for (const d of [-0.05, 0.05]) {
          const head = at(d, 0.9);
          head[1] -= 0.9;
          props.push(rod(foot, head, 0.2, '#b98b45', 8));
        }
      }
    }
  }
  const legs = new THREE.Mesh(merge(props), paint({ roughness: 0.6 }));
  legs.castShadow = true;
  scene.add(legs);

  // accueil officiel : tapis rouge, mur photo et panneau du salon
  const front = P.z + R;
  b.add(7, 0.06, 26, '#c3202c', P.x, 0.04, front + 13.5);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 9; i++) b.add(0.07, 1, 0.07, '#d9b45c', P.x + s * 3.7, 0.04, front + 2 + i * 2.9);
    b.add(0.05, 0.07, 23.2, '#a3131f', P.x + s * 3.7, 0.82, front + 13.6);
  }
  const walls = new Quads().wall(P.x - 27, front + 4, P.x - 12, front + 9, 0.1, 4.6).wall(P.x + 12, front + 9, P.x + 27, front + 4, 0.1, 4.6);
  walls.build(scene, panel(logoWall(10, 3, HIGH ? 2048 : 1024))).castShadow = true;
  b.build(scene);
}

// ---------- hall et chapiteaux ----------
/** Couleurs de drapeaux : [sens des bandes, couleurs]. */
const NATIONS = [
  ['v', '#f77f00', '#ffffff', '#009e60'], ['v', '#14b53a', '#fcd116', '#ce1126'], ['v', '#0055a4', '#ffffff', '#ef4135'], ['v', '#009246', '#ffffff', '#ce2b37'],
  ['h', '#ef2b2d', '#009e49'], ['h', '#ce1126', '#fcd116', '#006b3f'], ['v', '#ce1126', '#fcd116', '#009460'], ['v', '#008751', '#ffffff', '#008751'],
  ['v', '#000000', '#fdda24', '#ef3340'], ['h', '#000000', '#dd0000', '#ffce00'], ['v', '#007a5e', '#ce1126', '#fcd116'], ['h', '#009e60', '#fcd116', '#3a75c4'],
];

/**
 * Halls en coupe : murs bas vus du ciel. Toit, murs hauts et suspensions n'apparaissent qu'à hauteur d'yeux.
 */
function halls(scene, envMap) {
  const low = new Boxes();
  const inside = new THREE.Group();
  const tall = new Boxes();
  const DOOR = 5;
  /** Les quatre murs, percés d'une porte au milieu : fn(x0, z0, x1, z1, nx, nz, porte). */
  const around = (r, fn) => {
    const [x0, x1, z0, z1] = [r.x - r.w / 2, r.x + r.w / 2, r.z - r.d / 2, r.z + r.d / 2];
    for (const [ax, az, bx, bz, nx, nz] of [[x0, z0, x1, z0, 0, -1], [x0, z1, x1, z1, 0, 1], [x0, z0, x0, z1, -1, 0], [x1, z0, x1, z1, 1, 0]]) {
      const len = Math.hypot(bx - ax, bz - az);
      const k = (len - DOOR) / 2 / len;
      const at = (t) => [ax + (bx - ax) * t, az + (bz - az) * t];
      fn(...at(0), ...at(k), nx, nz, false);
      fn(...at(1 - k), ...at(1), nx, nz, false);
      fn(...at(k), ...at(1 - k), nx, nz, true);
    }
  };
  const lowWall = (r, color) => around(r, (ax, az, bx, bz, nx, nz, door) => door || low.add(Math.abs(bx - ax) + 0.3, 1.5, Math.abs(bz - az) + 0.3, color, (ax + bx) / 2, 0, (az + bz) / 2));

  // --- hall principal : bardage gris clair dehors, murs et plafond noirs dedans
  const A = SITE.hallA;
  const H = 12;
  lowWall(A, '#b9bfc5');
  const out = new Quads();
  const inn = new Quads();
  around(A, (ax, az, bx, bz, nx, nz, door) => {
    const y = door ? 3.2 : 0;
    out.wall(ax + nx * 0.2, az + nz * 0.2, bx + nx * 0.2, bz + nz * 0.2, y, H, 6);
    inn.wall(ax - nx * 0.2, az - nz * 0.2, bx - nx * 0.2, bz - nz * 0.2, y, H, 6);
  });
  out.build(inside, panel(canvasTexture(512, 512, (g, W) => {
    g.fillStyle = '#c5cbd1';
    g.fillRect(0, 0, W, W);
    g.fillStyle = '#b4bac1';
    for (let i = 0; i < W; i += 16) g.fillRect(i, 0, 2, W);
    g.fillStyle = '#8f969e';
    for (let i = 0; i < W; i += 128) g.fillRect(i, 0, 3, W);
    g.fillRect(0, W / 2, W, 3);
  })));
  inn.build(inside, new THREE.MeshBasicMaterial({ side: DOUBLE, map: canvasTexture(256, 256, (g, W) => {
    g.fillStyle = '#2b2d31';
    g.fillRect(0, 0, W, W);
    g.fillStyle = '#1d1f22';
    for (let i = 0; i < W; i += 16) g.fillRect(0, i, W, 5);
  }) }));
  const [x0, x1, z0, z1] = [A.x - A.w / 2, A.x + A.w / 2, A.z - A.d / 2, A.z + A.d / 2];
  const flat = (y, tile) => new Quads().add([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 0, A.w / tile, A.d / tile]);
  flat(H - 0.02, 8).build(inside, new THREE.MeshBasicMaterial({ side: DOUBLE, map: canvasTexture(512, 512, (g, W) => {
    g.fillStyle = '#131417';
    g.fillRect(0, 0, W, W);
    g.fillStyle = '#25272b';
    for (let i = 0; i < W; i += 64) g.fillRect(i, 0, 22, W);
    g.fillStyle = '#3a3d42';
    g.fillRect(0, 10, W, 5);
    g.fillRect(0, 266, W, 5);
  }) }));
  const lamps = new Quads();
  const L = HIGH ? 5 : 8;
  for (let x = x0 + 3; x < x1; x += L) for (let z = z0 + 3; z < z1; z += L) lamps.add([x - 0.3, H - 1, z + 0.16], [x + 0.3, H - 1, z + 0.16], [x + 0.3, H - 1, z - 0.16], [x - 0.3, H - 1, z - 0.16]);
  lamps.build(inside, new THREE.MeshBasicMaterial({ color: '#f8fbff', side: DOUBLE }));
  for (let z = z0 + 6; z < z1; z += 8) tall.add(A.w, 0.55, 0.3, '#1b1c1f', A.x, H - 0.95, z);
  for (let x = x0 + 6; x < x1; x += 12) tall.add(0.25, 0.3, A.d, '#232529', x, H - 0.6, A.z);

  // drapeaux des pays invités et écrans suspendus
  const r = rng(21);
  const flags = new Quads();
  for (let x = x0 + 5; x < x1 - 3; x += 7) {
    for (let z = z0 + 5; z < z1 - 3; z += 6) {
      const n = (r() * NATIONS.length) | 0;
      const a = r() * 0.8 - 0.4;
      const [c, s] = [Math.cos(a) * 0.55, Math.sin(a) * 0.55];
      const y = 7.2 + r() * 1.2;
      flags.add([x - c, y, z - s], [x + c, y, z + s], [x + c, y + 0.75, z + s], [x - c, y + 0.75, z - s], [(n % 4) / 4, Math.floor(n / 4) / 3, (n % 4 + 1) / 4, Math.floor(n / 4 + 1) / 3]);
      tall.add(0.02, H - y - 1.4, 0.02, '#5a5d62', x, y + 0.75, z);
    }
  }
  flags.build(inside, new THREE.MeshBasicMaterial({ side: DOUBLE, map: canvasTexture(512, 256, (g, W, h) => NATIONS.forEach(([dir, ...cols], n) => {
    const [w, k] = [W / 4, h / 3];
    cols.forEach((c, i) => {
      g.fillStyle = c;
      if (dir === 'v') g.fillRect((n % 4) * w + (i * w) / cols.length, h - Math.floor(n / 4 + 1) * k, w / cols.length + 1, k);
      else g.fillRect((n % 4) * w, h - Math.floor(n / 4 + 1) * k + (i * k) / cols.length, w, k / cols.length + 1);
    });
  })) }));
  const screens = new Quads();
  for (const z of [z0 + A.d * 0.25, A.z, z0 + A.d * 0.75]) {
    for (const s of [-1, 1]) screens.wall(A.x - s * 1.9, z + s * 0.42, A.x + s * 1.9, z + s * 0.42, 6.2, 8.4);
    tall.add(4, 2.4, 0.7, '#141518', A.x, 6.1, z).add(0.06, 3, 0.06, '#5a5d62', A.x - 1.6, 8.5, z).add(0.06, 3, 0.06, '#5a5d62', A.x + 1.6, 8.5, z);
  }
  screens.build(inside, new THREE.MeshBasicMaterial({ map: logoWall(2, 1, 512), side: DOUBLE }));

  // façades : bannières du salon
  const banner = (draw, w, h) => canvasTexture(1024, Math.round((1024 * h) / w), draw);
  const hang = (map, z, w, y, h) => new Quads().wall(x1 + 0.4, z + w / 2, x1 + 0.4, z - w / 2, y, y + h).build(inside, panel(map));
  hang(banner((g, W, h) => {
    g.fillStyle = '#2f3f86';
    g.fillRect(0, 0, W, h);
    g.fillStyle = '#fff';
    g.font = `600 ${h * 0.3}px Dosis, sans-serif`;
    g.fillText('PARC DES', W * 0.07, h * 0.42);
    g.fillText('EXPOSITIONS', W * 0.07, h * 0.78);
  }, 16, 6), A.z - 18, 16, 5.4, 6);
  hang(logoWall(1, 1, 512), A.z + 6, 6, 5.4, 6);
  hang(logoWall(5, 2), A.z + 32, 15, 5.4, 6);

  // auvent d'accès le long de la façade, sur poteaux inclinés
  const shed = [];
  for (let i = 0; i < 12; i++) {
    const z = z0 + 5 + (i * (A.d - 10)) / 11;
    for (const d of [-0.45, 0.45]) shed.push(rod([x1 + 4.6, 0, z], [x1 + 4.1, 3.6, z + d], 0.13, '#a9803f'));
    shed.push(part(new THREE.BoxGeometry(5, 0.22, 0.16), '#8c9299', x1 + 2.7, 3.62, z), part(new THREE.BoxGeometry(3.6, 0.05, 0.1), '#fff7df', x1 + 2.7, 3.48, z + 0.16));
  }
  shed.push(part(new THREE.BoxGeometry(5.4, 0.16, A.d - 6), '#aeb4ba', x1 + 2.8, 3.82, A.z));
  const awning = new THREE.Mesh(merge(shed), paint());
  awning.castShadow = true;
  inside.add(awning);

  // --- chapiteaux : toile blanche en pente sur arches d'aluminium
  const cloth = new Quads();
  const frames = [];
  const tent = (t, eave, ridge, open) => {
    const alongX = t.w >= t.d;
    const [len, span] = alongX ? [t.w, t.d] : [t.d, t.w];
    const at = (u, y, v) => (alongX ? [t.x + u, y, t.z + v] : [t.x + v, y, t.z + u]);
    const bays = Math.round(len / 5);
    for (const s of [-1, 1]) cloth.add(at(-len / 2, eave, (s * span) / 2), at(len / 2, eave, (s * span) / 2), at(len / 2, ridge, 0), at(-len / 2, ridge, 0), [0, 0, bays, 3]);
    for (const e of [-1, 1]) cloth.add(at((e * len) / 2, eave, -span / 2), at((e * len) / 2, eave, span / 2), at((e * len) / 2, ridge, 0), at((e * len) / 2, ridge, 0), [0, 0, 4, 1]);
    for (let i = 0; i <= bays; i++) {
      const u = -len / 2 + (i * len) / bays;
      for (const s of [-1, 1]) {
        frames.push(rod(at(u, eave, (s * span) / 2), at(u, ridge - 0.1, 0), 0.09, '#b9bdc1', 4));
        if (open) frames.push(rod(at(u, 0, (s * span) / 2), at(u, eave, (s * span) / 2), 0.08, '#c9cdd0', 4));
      }
      if (i % 2 === 0) for (const v of [-0.25, 0.25]) tall.add(0.3, 0.14, 0.3, '#ffffff', ...at(u, eave + (ridge - eave) * 0.5 - 0.35, v * span));
    }
    for (const k of [0.33, 0.66]) for (const s of [-1, 1]) frames.push(rod(at(-len / 2, eave + (ridge - eave) * k, (s * span * (1 - k)) / 2), at(len / 2, eave + (ridge - eave) * k, (s * span * (1 - k)) / 2), 0.05, '#b9bdc1', 4));
  };
  for (const t of [SITE.tentSouth, SITE.tentNorth]) {
    lowWall(t, '#f4f4f1');
    around(t, (ax, az, bx, bz, nx, nz, door) => cloth.wall(ax, az, bx, bz, door ? 3 : 1.4, 4.2, 5));
    tent(t, 4.2, 9.5, false);
  }
  // étables : grandes tentes ouvertes sur les côtés
  for (const t of SITE.livestock) tent(t, 3.6, 6.6, true);
  tent(SITE.ringTent, 4.6, 7.6, true);
  cloth.build(inside, new THREE.MeshBasicMaterial({ side: DOUBLE, map: canvasTexture(256, 256, (g, W) => {
    const bg = g.createLinearGradient(0, 0, W, 0);
    bg.addColorStop(0, '#d9dcdc');
    bg.addColorStop(0.5, '#f3f4f2');
    bg.addColorStop(1, '#d9dcdc');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, W);
  }) }));
  inside.add(new THREE.Mesh(merge(frames), paint({ roughness: 0.5 })));

  low.build(scene);
  tall.build(inside, { cast: false });
  inside.visible = false;
  scene.add(inside);

  // sols : résine bleue satinée, allées en moquette saumon
  const resin = new THREE.Mesh(new THREE.PlaneGeometry(A.w, A.d).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#3567ad', roughness: 0.3, envMap, envMapIntensity: 0.25 }));
  resin.position.set(A.x, 0.05, A.z);
  resin.receiveShadow = true;
  scene.add(resin);
  const carpet = new Quads();
  for (const z of [45.4, 71.9, 98.4, 124.9]) carpet.add([x0 + 11.8, 0.08, z + 1.6], [x1, 0.08, z + 1.6], [x1, 0.08, z - 1.6], [x0 + 11.8, 0.08, z - 1.6]);
  carpet.build(scene, new THREE.MeshStandardMaterial({ color: '#d9624a', roughness: 1, side: DOUBLE, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  return inside;
}

// ---------- esplanade ----------
/** Fleur du SARA peinte au sol : chaque pétale indique un pôle. */
function floorFlower(scene, x, z, w) {
  const NAMES = { 0: 'Machines', 2: 'Hall', 4: 'Conférences', 6: 'Élevage', 8: 'SARA Village' };
  const map = canvasTexture(HIGH ? 2048 : 1024, HIGH ? 2048 : 1024, (g, W) => {
    const k = W / 760;
    g.scale(k, k);
    g.translate(-847 + 380, 20);
    g.strokeStyle = '#4f9a1d';
    g.lineCap = 'round';
    g.lineWidth = 20;
    g.beginPath();
    g.moveTo(845, 500);
    g.quadraticCurveTo(850, 620, 800, 725);
    g.stroke();
    PETALS.forEach((p, i) => {
      g.fillStyle = p[5];
      g.fill(new Path2D(petalPath(p).d));
      if (!NAMES[i]) return;
      g.save();
      g.translate((p[0] + p[2]) / 2, (p[1] + p[3]) / 2);
      let a = Math.atan2(p[3] - p[1], p[2] - p[0]);
      if (Math.abs(a) > Math.PI / 2 + 0.01) a += Math.PI;
      g.rotate(a);
      g.fillStyle = '#fff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const len = Math.hypot(p[2] - p[0], p[3] - p[1]);
      g.font = '700 30px Dosis, sans-serif';
      g.font = `700 ${Math.min(46, (30 * len * 0.68) / g.measureText(NAMES[i]).width)}px Dosis, sans-serif`;
      g.fillText(NAMES[i], 0, 2);
      g.restore();
    });
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map, transparent: true, opacity: 0.92, roughness: 0.95, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }));
  m.position.set(x, 0.07, z);
  m.receiveShadow = true;
  scene.add(m);
}

// ---------- parking et accès ----------
function parking(scene) {
  const k = SITE.parking;
  const r = rng(8);
  const parts = [];
  const cars = [];
  for (let i = 0; i < 13; i++) {
    const x = k.x - k.w / 2 + 12 + i * ((k.w - 24) / 12);
    parts.push(part(new THREE.BoxGeometry(10.5, 0.22, 66), '#e3e6e8', x, 3.6, k.z, 0, 0, 0.05));
    for (let j = -3; j <= 3; j++) for (const s of [-1, 1]) parts.push(rod([x, 0, k.z + j * 10], [x + s * 3, 3.5 + s * 0.15, k.z + j * 10], 0.12, '#b08845', 5));
    for (let j = 0; j < 24; j++) for (const s of [-1, 1]) if (r() < 0.62) cars.push({ x: x + s * 2.7, z: k.z - 31 + j * 2.7, ry: (s * Math.PI) / 2, color: ['#f4f4f2', '#20242a', '#8e959c', '#b5bac0', '#8a1c1c', '#27446e', '#d9d3c4'][(r() * 7) | 0] });
  }
  // grand auvent central, puis galerie couverte
  const [ax, az] = [X(556), Z(1236)];
  for (const [w, d, y, x, z] of [[46, 30, 6.4, ax, az], [150, 5, 4, ax, Z(1190)]]) {
    parts.push(part(new THREE.BoxGeometry(w, 0.4, d), '#e6e9ea', x, y, z));
    for (let i = 0; i < w; i += w > 100 ? 12 : 11) for (const s of [-1, 1]) parts.push(rod([x - w / 2 + i + 1, 0, z + s * d * 0.3], [x - w / 2 + i + 1 + 0.5, y, z + s * d * 0.4], 0.16, '#b08845', 5));
  }
  const m = new THREE.Mesh(merge(parts), paint({ roughness: 0.6 }));
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
  const car = [part(new THREE.BoxGeometry(1.8, 0.62, 4.3), '#ffffff', 0, 0.68, 0), part(new THREE.BoxGeometry(1.6, 0.56, 2.2), '#39424a', 0, 1.24, -0.2), part(new THREE.BoxGeometry(1.5, 0.06, 1.8), '#ffffff', 0, 1.54, -0.2)];
  for (const i of [-1, 1]) for (const j of [-1, 1]) car.push(part(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 10), '#17191b', i * 0.82, 0.34, j * 1.35, 0, 0, Math.PI / 2));
  scatter(scene, merge(car), paint({ roughness: 0.35 }), cars, { cast: false });

  // mât d'éclairage de l'esplanade
  const mast = [part(new THREE.CylinderGeometry(0.16, 0.4, 32, 10), '#c9cdd0', 0, 16, 0), part(new THREE.CylinderGeometry(1.7, 1.2, 0.5, 16), '#8c9299', 0, 32, 0)];
  for (let i = 0; i < 8; i++) mast.push(part(new THREE.BoxGeometry(0.6, 0.4, 0.3), '#f3f3ee', Math.cos(i * 0.785) * 1.8, 31.6, Math.sin(i * 0.785) * 1.8, 0, -i * 0.785));
  scatter(scene, merge(mast), paint({ roughness: 0.5 }), [{ x: X(342), z: Z(985) }, { x: X(770), z: Z(1085) }]);
}

// ---------- horizon ----------
/** Lagune Ébrié au nord, cocoteraies et ville au loin. */
function horizon(scene, envMap) {
  const shore = new THREE.Shape();
  shore.moveTo(-1800, 285);
  for (let x = -1800; x <= 1800; x += 60) shore.lineTo(x, 285 + Math.sin(x * 0.011) * 22 + Math.sin(x * 0.037) * 9);
  for (let x = 1800; x >= -1800; x -= 60) shore.lineTo(x, 640 + Math.sin(x * 0.008 + 2) * 60);
  const water = new THREE.Mesh(new THREE.ShapeGeometry(shore).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#5f8ea3', roughness: 0.18, metalness: 0.2, envMap, envMapIntensity: 0.9 }));
  water.position.y = 0.05;
  scene.add(water);
  const r = rng(31);
  const city = new Boxes();
  const tones = ['#d9d4c8', '#c9c3b6', '#e6e2d8', '#b9b6ae', '#cbb79f'];
  for (let i = 0; i < (HIGH ? 900 : 350); i++) {
    const x = (r() - 0.5) * 3000;
    const tower = Math.abs(x + 250) < 260 && r() < 0.16;
    city.add(10 + r() * 26, tower ? 40 + r() * 70 : 5 + r() * 15, 10 + r() * 22, tones[(r() * 5) | 0], x, 0, -740 - r() * 480, r());
  }
  city.build(scene, { cast: false, receive: false });
}

/** Construit le parc. Renvoie le groupe visible seulement à hauteur d'yeux. */
export function buildVenue(scene, envMap) {
  horizon(scene, envMap);
  congress(scene, envMap);
  parking(scene);
  floorFlower(scene, X(590), Z(1052), 38);
  return halls(scene, envMap);
}

/** Vrai si le point est sous un toit. */
export const indoors = (p) => [SITE.hallA, SITE.tentSouth, SITE.tentNorth, ...SITE.livestock].some((r) => Math.abs(p.x - r.x) < r.w / 2 && Math.abs(p.z - r.z) < r.d / 2);
