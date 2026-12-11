// La vie du salon : marchandises du SARA Market et visiteurs dans les allées.
import * as THREE from 'three';
import { SITE, R } from '../venue/site.js';
import { QUALITY } from '../quality.js';
import { Quads, canvasTexture, merge, paint, part, rng, scatter } from './kit.js';

const HIGH = QUALITY.tier === 'high';
const PI = Math.PI;

/** Tissus imprimés : fond, motif, cœur du motif. */
const WAX = [['#e8690b', '#1b1a17', '#ffd24a'], ['#1b5fb0', '#f4c92c', '#ffffff'], ['#2c8c46', '#f7e8c4', '#c2281c'], ['#b3186d', '#ffce3a', '#2b1a4e']];

/** Huit vignettes : quatre boubous ; sandales, colliers, vannerie, pagne. */
function goodsTexture() {
  const S = HIGH ? 512 : 256;
  return canvasTexture(S * 4, S * 2, (g) => {
    const pattern = ([a, b, c], x, y) => {
      g.fillStyle = a;
      g.fillRect(x, y, S, S);
      const k = S / 8;
      for (let j = 0; j < 9; j++) {
        for (let i = 0; i < 9; i++) {
          const [px, py] = [x + (i + (j % 2) / 2) * k, y + j * k];
          g.fillStyle = b;
          for (let p = 0; p < 6; p++) {
            g.beginPath();
            g.ellipse(px + Math.cos(p * 1.05) * k * 0.2, py + Math.sin(p * 1.05) * k * 0.2, k * 0.19, k * 0.08, p * 1.05, 0, 7);
            g.fill();
          }
          g.fillStyle = c;
          g.beginPath();
          g.arc(px, py, k * 0.08, 0, 7);
          g.fill();
        }
      }
    };
    const cell = (i, j, draw) => {
      g.save();
      g.translate(i * S, j * S);
      g.beginPath();
      g.rect(0, 0, S, S);
      g.clip();
      draw();
      g.restore();
    };
    const dress = [[0.38, 0.04], [0.5, 0.1], [0.62, 0.04], [0.98, 0.26], [0.88, 0.46], [0.7, 0.36], [0.8, 0.97], [0.2, 0.97], [0.3, 0.36], [0.12, 0.46], [0.02, 0.26]];
    WAX.forEach((w, i) =>
      cell(i, 0, () => {
        g.beginPath();
        for (const [x, y] of dress) g.lineTo(x * S, y * S);
        g.clip();
        pattern(w, 0, 0);
        g.fillStyle = w[2];
        g.fillRect(S * 0.44, S * 0.05, S * 0.12, S * 0.32);
      }),
    );
    cell(0, 1, () => {
      g.fillStyle = '#e9e2d4';
      g.fillRect(0, 0, S, S);
      for (let n = 0; n < 84; n++) {
        const [i, j] = [n % 14, Math.floor(n / 14)];
        const [x, y] = [((i + 0.5) * S) / 14, ((j + 0.5) * S) / 6];
        g.fillStyle = ['#8a5528', '#3c2415', '#c98a45', '#1c1b1a', '#a3371c'][(j * 3 + (i >> 1)) % 5];
        g.beginPath();
        g.ellipse(x, y, S / 44, S / 15, 0, 0, 7);
        g.fill();
        g.strokeStyle = WAX[((i >> 1) + j) % 4][2];
        g.lineWidth = S / 120;
        g.beginPath();
        g.moveTo(x - S / 46, y);
        g.lineTo(x, y - S / 26);
        g.lineTo(x + S / 46, y);
        g.stroke();
      }
    });
    cell(1, 1, () => {
      g.fillStyle = '#2a211b';
      g.fillRect(0, 0, S, S);
      for (let i = 0; i < 16; i++) {
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * PI * 2;
          g.fillStyle = ['#e1261c', '#ffcf1c', '#2c7fd6', '#f4f1e8', '#2fa04c', '#d08a3a'][(i + (k >> 2)) % 6];
          g.beginPath();
          g.arc(((i % 8) + 0.5) * (S / 8) + Math.sin(a) * S * 0.045, S * (i > 7 ? 0.73 : 0.23) - Math.cos(a) * S * 0.17, S * 0.011, 0, 7);
          g.fill();
        }
      }
    });
    cell(2, 1, () => {
      g.fillStyle = '#efe3c8';
      g.fillRect(0, 0, S, S);
      for (let i = 0; i < 9; i++) {
        // vannerie : spirale de paille et rayons teints
        for (let k = 9; k > 0; k--) {
          for (let a = 0; a < 18; a++) {
            g.fillStyle = (a + (k >> 1) + i) % 3 ? (k % 2 ? '#d8b67a' : '#c79f60') : ['#8a4a22', '#a3371c', '#4a2f1c'][i % 3];
            g.beginPath();
            g.moveTo(((i % 3) + 0.5) * (S / 3), (Math.floor(i / 3) + 0.5) * (S / 3));
            g.arc(((i % 3) + 0.5) * (S / 3), (Math.floor(i / 3) + 0.5) * (S / 3), (S / 6.6) * (k / 9), a * 0.349, (a + 1) * 0.349 + 0.01);
            g.fill();
          }
        }
      }
    });
    cell(3, 1, () => pattern(WAX[0], 0, 0));
  });
}

/** SARA Market : articles accrochés aux cloisons et table nappée de pagne. */
export function marketGoods(scene, stands, frameOf) {
  const q = new Quads();
  const uv = (i, j) => [(i + 0.01) / 4, j ? 0.005 : 0.505, (i + 0.99) / 4, j ? 0.495 : 0.995];
  const v = new THREE.Vector3();
  for (const s of stands) {
    if (s.sector !== 'market') continue;
    const { m, W, D, left, right, back: wall } = frameOf(s);
    const at = (x, y, z) => v.set(x, y, z).applyMatrix4(m).toArray();
    const kind = s.index % 3;
    for (const side of [left && -1, right && 1].filter(Boolean)) {
      const x = side * (W / 2 - 0.14);
      const n = kind ? 1 : Math.max(1, Math.floor((D - 0.5) / 0.8));
      const w = (D - 0.5) / n;
      for (let i = 0; i < n; i++) {
        const z = -D / 2 + 0.2 + i * w;
        const [a, b] = side < 0 ? [z + w, z] : [z, z + w];
        const y = kind ? 0.95 : 0.7;
        q.add(at(x, y, a), at(x, y, b), at(x, 2.15, b), at(x, 2.15, a), kind ? uv(kind === 1 ? s.index % 2 : 2, 1) : uv((i + s.index) % 4, 0));
      }
    }
    // fond du stand
    const back = uv(kind === 1 ? 2 : kind ? 0 : 1, 1);
    const n = Math.max(1, Math.round(W / 2.4));
    const b = (W - 0.4) / n;
    for (let i = 0; wall && i < n; i++) {
      const x = -W / 2 + 0.2 + i * b;
      q.add(at(x, 0.95, -D / 2 + 0.14), at(x + b, 0.95, -D / 2 + 0.14), at(x + b, 2.15, -D / 2 + 0.14), at(x, 2.15, -D / 2 + 0.14), back);
    }
    const [w, h] = [Math.min(1.7, W * 0.5) / 2, 0.78];
    const c = [[-w, 0.3], [w, 0.3], [w, -0.3], [-w, -0.3]].map(([x, z]) => [x, z - D / 2 + 0.55]);
    const cloth = uv(3, 1);
    q.add(...c.map(([x, z]) => at(x, h, z)), cloth);
    c.forEach((a, i) => {
      const b = c[(i + 1) % 4];
      q.add(at(a[0], 0.02, a[1]), at(b[0], 0.02, b[1]), at(b[0], h, b[1]), at(a[0], h, a[1]), cloth);
    });
  }
  q.build(scene, new THREE.MeshStandardMaterial({ map: goodsTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.95 }));
}

/** Répartit les visiteurs dans les allées et les espaces ouverts, jamais sur un emplacement. */
function visitors(stands) {
  const r = rng(61);
  const COLORS = ['#e8690b', '#1b5fb0', '#f4f1ea', '#2c8c46', '#b3186d', '#ffcf3a', '#253a66', '#f4f1ea', '#8c2a1c', '#5fb3c9', '#2a2c31'];
  const free = (x, z, m) => !stands.some((s) => Math.abs(s.x - x) < s.w / 2 + m && Math.abs(s.z - z) < s.d / 2 + m);
  const out = [];
  const add = (x, z, ry) => out.push({ x, z, ry, y: 0.05, s: 0.94 + r() * 0.12, color: COLORS[(r() * COLORS.length) | 0] });
  const fill = (t, n) => {
    for (let left = HIGH ? n : n * 0.4, tries = 0; left > 0 && tries < 3000; tries++) {
      const x = t.x + (r() - 0.5) * (t.w - 1);
      const z = t.z + (r() - 0.5) * (t.d - 1);
      if (!free(x, z, 0.45)) continue;
      const ry = r() * PI * 2;
      add(x, z, ry);
      left--;
      // un visiteur sur deux est accompagné
      if (r() < 0.5 && free(x + 0.7, z + 0.2, 0.3)) add(x + 0.7, z + 0.2, ry + 0.3);
    }
  };
  fill(SITE.hallA, 60);
  fill(SITE.tentSouth, 22);
  fill(SITE.tentNorth, 30);
  for (const t of SITE.livestock) fill(t, 12);
  fill(R(520, 960, 645, 1120), 34); // esplanade
  for (const x of [359, 399, 436, 473]) fill(R(x - 3, 990, x + 3, 1150), 6); // allées des machines
  fill(R(360, 965, 750, 985), 16);
  fill(SITE.market, 14);
  fill(R(935, 1050, 1000, 1078), 8);
  for (const x of [904, 986]) fill(R(x - 9, 660, x + 9, 950), 14); // village
  fill(R(915, 651, 975, 662), 18); // devant la scène
  fill(R(918, 1106, 965, 1122), 9); // SARA Park
  fill(R(546, 408, 560, 516), 9);
  return out;
}

/** Visiteurs réalistes, montrés près du spectateur : un modèle par groupe, choisi à tour de rôle. */
const LOOKS = [['homme', 'boubou'], ['pagne', 'femme', 'pagne-bleu', 'pagne-rose']];
const NEAR = HIGH ? { radius: 30, max: 45 } : { radius: 16, max: 12 };
/** Teintes des boubous. */
const ROBES = ['#ffffff', '#ffe2b4', '#c9f2d6', '#f7d3dc'].map((c) => new THREE.Color(c));
const M = new THREE.Matrix4();

/** Les visiteurs : au loin, des silhouettes où corps et vêtements sont séparés pour varier les tissus. */
export class Crowd {
  constructor(scene, stands, models) {
    const SKIN = '#5a3825';
    const cap = (r, len, c, x, y, z, rx = 0, rz = 0) => part(new THREE.CapsuleGeometry(r, len, 2, 6), c, x, y, z, rx, 0, rz);
    const lathe = (pts) => part(new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(...p)), 9).scale(1, 1, 0.66), '#ffffff');
    const both = (fn) => [-1, 1].map(fn);
    const head = () => [part(new THREE.SphereGeometry(0.105, 9, 7).scale(0.9, 1.15, 1), SKIN, 0, 1.6, 0), cap(0.048, 0.08, SKIN, 0, 1.46, 0), ...both((s) => part(new THREE.BoxGeometry(0.09, 0.07, 0.25), '#241a15', s * 0.09, 0.035, 0.04 + s * 0.1))];
    const man = {
      body: [...head(), part(new THREE.SphereGeometry(0.112, 9, 5, 0, 7, 0, 1.7).scale(0.94, 1.15, 1.04), '#15110f', 0, 1.615, -0.015), ...both((s) => cap(0.072, 0.66, '#23262d', s * 0.09, 0.45, s * 0.05, -s * 0.12)), ...both((s) => cap(0.04, 0.05, SKIN, s * 0.28, 0.78, s * 0.1))],
      cloth: [lathe([[0.14, 0.78], [0.2, 0.82], [0.19, 1.05], [0.215, 1.3], [0.17, 1.41], [0.06, 1.46]]), ...both((s) => cap(0.052, 0.46, '#f2f2f2', s * 0.25, 1.07, s * 0.05, -s * 0.2, s * 0.08))],
    };
    const woman = {
      body: [...head(), ...both((s) => cap(0.038, 0.05, SKIN, s * 0.26, 0.8, s * 0.07))],
      cloth: [lathe([[0.27, 0.1], [0.23, 0.55], [0.22, 0.85], [0.15, 1.05], [0.19, 1.28], [0.16, 1.39], [0.06, 1.45]]), ...both((s) => cap(0.06, 0.42, '#f2f2f2', s * 0.22, 1.09, s * 0.04, -s * 0.15, s * 0.1)), part(new THREE.SphereGeometry(0.135, 8, 6).scale(1, 0.85, 1.05), '#ffffff', 0, 1.69, -0.03)],
    };
    const list = visitors(stands);
    this.groups = [man, woman].map((kind, k) => {
      const people = list.filter((_, i) => i % 2 === k);
      const meshes = ['body', 'cloth'].map((key) => scatter(scene, merge(kind[key]), paint({ roughness: 0.9 }), key === 'cloth' ? people : people.map((p) => ({ ...p, color: undefined })), { cast: HIGH }));
      return { people, meshes, saved: meshes[0].instanceMatrix.array.slice() };
    });
    this.looks = {};
    for (const kind of LOOKS.flat()) {
      const mesh = new THREE.InstancedMesh(models[kind].geometry, models[kind].material, NEAR.max);
      mesh.frustumCulled = false; // ses positions changent avec le spectateur
      if (kind === 'boubou') mesh.setColorAt(0, ROBES[0]);
      mesh.count = 0;
      scene.add(mesh);
      this.looks[kind] = mesh;
    }
    this.last = new THREE.Vector3(1e6, 0, 0);
  }

  /** Les visiteurs proches deviennent réalistes ; ceux qui boucheraient la vue s'effacent. */
  update(eye) {
    if (eye.distanceToSquared(this.last) < 1) return;
    this.last.copy(eye);
    const close = [];
    this.groups.forEach(({ people, meshes, saved }, g) => {
      for (const m of meshes) m.instanceMatrix.array.set(saved);
      people.forEach((p, i) => {
        const d = Math.hypot(p.x - eye.x, p.z - eye.z, eye.y - 1.7);
        if (d < NEAR.radius) close.push({ g, i, d });
      });
    });
    close.sort((a, b) => a.d - b.d);
    for (const k in this.looks) this.looks[k].count = 0;
    let shown = 0;
    for (const { g, i, d } of close) {
      const tooClose = d < 3;
      if (!tooClose && shown >= NEAR.max) break;
      const { meshes, saved } = this.groups[g];
      for (const m of meshes) m.instanceMatrix.array.fill(0, i * 16, i * 16 + 15);
      if (tooClose) continue;
      const kind = LOOKS[g][i % LOOKS[g].length];
      const mesh = this.looks[kind];
      if (kind === 'boubou') mesh.setColorAt(mesh.count, ROBES[(i >> 1) % ROBES.length]);
      mesh.setMatrixAt(mesh.count++, M.fromArray(saved, i * 16));
      shown++;
    }
    for (const { meshes } of this.groups) for (const m of meshes) m.instanceMatrix.needsUpdate = true;
    for (const k in this.looks) {
      this.looks[k].instanceMatrix.needsUpdate = true;
      if (this.looks[k].instanceColor) this.looks[k].instanceColor.needsUpdate = true;
    }
  }
}
