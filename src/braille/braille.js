// Braille SARA : le code des badges exposants, que seules les applis de contrôle savent lire.
// Une grille régulière de 25 × 25 points entre 4 équerres d'angle.
// L'information est dans la TAILLE des points (deux tailles proches : la grille paraît uniforme).
// La FORME de chaque point (rond, carré, carré arrondi) est tirée à partir du code : elle rend chaque badge
// unique à l'œil, mais ne compte pas à la lecture (une caméra ne distingue pas la forme de points aussi petits).
// Contenu : 10 octets + 28 octets de correction Reed-Solomon, écrits deux fois à des endroits différents.
import { EncodeHintType, GenericGF, QRCodeDecoderErrorCorrectionLevel, QRCodeEncoder, ReedSolomonDecoder, ReedSolomonEncoder } from '@zxing/library';
import { bilinear, blobs, homography } from './vision.js';

const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans 0/O ni 1/I
export function toB32(bytes) {
  let bits = 0, val = 0, out = '';
  for (const x of bytes) {
    val = (val << 8) | x;
    bits += 8;
    while (bits >= 5) {
      out += B32[(val >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) out += B32[(val << (5 - bits)) & 31];
  return out;
}

/** Code base32 → 10 octets, ou null si le texte n'est pas un code de badge. */
export function fromB32(text) {
  if (typeof text !== 'string' || !/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{16}$/.test(text)) return null;
  const out = new Uint8Array(10);
  let bits = 0, val = 0, n = 0;
  for (const ch of text) {
    val = (val << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out[n++] = (val >>> (bits - 8)) & 255;
      bits -= 8;
    }
  }
  return out;
}

/** Matrice du QR (true = module foncé). Sert à redessiner le vrai QR dans les applis de contrôle. */
export function qrMatrix(text) {
  const hints = new Map([[EncodeHintType.MARGIN, 0]]);
  const qr = QRCodeEncoder.encode(text, QRCodeDecoderErrorCorrectionLevel.H, hints);
  const m = qr.getMatrix();
  const n = m.getWidth();
  const rows = [];
  for (let y = 0; y < n; y++) {
    const r = [];
    for (let x = 0; x < n; x++) r.push(m.get(x, y) === 1);
    rows.push(r);
  }
  return rows;
}

/** Dessine des formes sur un contexte 2D, échelle `s` pixels par unité. */
export function drawShapes(ctx, { shapes }, s, ox = 0, oy = 0) {
  for (const f of shapes) {
    ctx.fillStyle = f.c;
    if (f.t === 'circle') {
      ctx.beginPath();
      ctx.arc(ox + f.x * s, oy + f.y * s, f.r * s, 0, Math.PI * 2);
      ctx.fill();
    } else if (f.t === 'rect') {
      ctx.beginPath();
      ctx.roundRect(ox + f.x * s, oy + f.y * s, f.w * s, f.h * s, f.r * s);
      ctx.fill();
    }
  }
}

const G = 25; // cases par côté
const DATA = 10;
const EC = 28;
const NB = (DATA + EC) * 8; // 304 bits, écrits deux fois : 608 cases sur 625
const GF = GenericGF.QR_CODE_FIELD_256;
const M = 1.3; // écart entre la grille et les équerres
const A = 4.2; // longueur d'une branche d'équerre
const T = 0.62; // épaisseur
const Q = 1.6; // marge blanche
const O = M + Q; // décalage de la grille dans le dessin
export const SIZE = G + 2 * O;
const SMALL = 0.2;
const BIG = 0.34;

/** Ordre pseudo-aléatoire fixe des cases pour la seconde copie (éloigne les deux copies d'un même bit). */
const PERM = (() => {
  const p = Array.from({ length: G * G }, (_, i) => i);
  let s = 0x5a17;
  for (let i = p.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [p[i], p[j]] = [p[j], p[i]];
  }
  return p;
})();
const FREE = PERM.filter((c) => c >= NB);
const mask = (k) => ((k * 7 + ((k / G) | 0) * 3) % 5 < 2 ? 1 : 0);

function codeword(payload) {
  const w = new Int32Array(DATA + EC);
  w.set(payload);
  new ReedSolomonEncoder(GF).encode(w, EC);
  const bits = [];
  for (const x of w) for (let b = 7; b >= 0; b--) bits.push((x >> b) & 1);
  return bits;
}

/** Valeur (0/1) de chaque case, case k = ligne (k / G), colonne (k % G). */
export function brailleCells(payload) {
  const bits = codeword(payload);
  const cells = new Array(G * G).fill(-1);
  for (let k = 0; k < NB; k++) cells[k] = bits[k];
  // copie B : bit k dans une case libre tirée dans un ordre mélangé
  for (let k = 0; k < NB; k++) cells[FREE[k]] = bits[k];
  for (let c = 0; c < G * G; c++) if (cells[c] < 0) cells[c] = c % 2;
  return cells.map((v, c) => v ^ mask(c));
}


/** Centre de gravité d'une équerre (haut gauche), par rapport à son sommet. */
const LC = (() => {
  const a1 = A * T, a2 = (A - T) * T;
  const c = (a1 * (A / 2) + a2 * (T / 2)) / (a1 + a2);
  return c; // même valeur en x et en y (équerre symétrique)
})();
/** Centres des 4 équerres dans le repère de la grille (0..G), sens horaire depuis le haut gauche. */
const BRACKETS = [
  [-M + LC, -M + LC],
  [G + M - LC, -M + LC],
  [G + M - LC, G + M - LC],
  [-M + LC, G + M - LC],
];

/** Formes à dessiner, en unités (marge comprise). */
export function brailleShapes(payload, { ink = '#111111', paper = '#ffffff' } = {}) {
  const cells = brailleCells(payload);
  let seed = payload.reduce((s, x) => (s * 31 + x) >>> 0, 7);
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const shapes = [{ t: 'rect', x: 0, y: 0, w: SIZE, h: SIZE, r: 0, c: paper }];
  cells.forEach((v, k) => {
    const cx = O + (k % G) + 0.5, cy = O + ((k / G) | 0) + 0.5;
    const r = v ? BIG : SMALL;
    const kind = Math.floor(rnd() * 3);
    if (kind === 0) shapes.push({ t: 'circle', x: cx, y: cy, r, c: ink });
    else {
      const h = r * (kind === 1 ? 0.886 : 0.92);
      shapes.push({ t: 'rect', x: cx - h, y: cy - h, w: 2 * h, h: 2 * h, r: kind === 1 ? 0 : h * 0.4, c: ink });
    }
  });
  // équerres
  const L = (vx, vy, sx, sy) => {
    shapes.push({ t: 'rect', x: sx > 0 ? vx : vx - A, y: sy > 0 ? vy : vy - T, w: A, h: T, r: 0, c: ink });
    shapes.push({ t: 'rect', x: sx > 0 ? vx : vx - T, y: sy > 0 ? vy : vy - A, w: T, h: A, r: 0, c: ink });
  };
  L(O - M, O - M, 1, 1);
  L(O + G + M, O - M, -1, 1);
  L(O + G + M, O + G + M, -1, -1);
  L(O - M, O + G + M, 1, -1);
  return { size: SIZE, shapes };
}

function tryDecode(bits) {
  const w = new Int32Array(DATA + EC);
  for (let k = 0; k < NB; k++) w[k >> 3] |= bits[k] << (7 - (k & 7));
  try {
    new ReedSolomonDecoder(GF).decode(w, EC);
    return Uint8Array.from(w.slice(0, DATA));
  } catch {
    return null;
  }
}

function readGrid(gray, w, h, map) {
  const vals = new Float64Array(G * G);
  for (let k = 0; k < G * G; k++) {
    const i = k % G, j = (k / G) | 0;
    let s = 0;
    for (let a = 0; a < 8; a++) {
      const t = (a * Math.PI) / 4 + Math.PI / 8;
      const [x, y] = map(i + 0.5 + 0.27 * Math.cos(t), j + 0.5 + 0.27 * Math.sin(t));
      s += bilinear(gray, w, h, x, y);
    }
    vals[k] = s / 8;
  }
  // seuil : moyenne des deux groupes (k-moyennes à deux classes)
  let lo = Math.min(...vals), hi = Math.max(...vals);
  for (let it = 0; it < 12; it++) {
    const t = (lo + hi) / 2;
    let a = 0, na = 0, b = 0, nb = 0;
    for (const v of vals) if (v < t) { a += v; na++; } else { b += v; nb++; }
    if (!na || !nb) break;
    lo = a / na; hi = b / nb;
  }
  const t = (lo + hi) / 2, span = Math.max(1, hi - lo);
  // valeur « douce » : positive = gros point (sombre)
  return Array.from(vals, (v) => (t - v) / span);
}

/** Cherche un code braille SARA. Renvoie { payload, corners } ou null. */
export function brailleDecode(gray, w, h) {
  const cand = blobs(gray, w, h)
    .filter((b) => b.fill < 0.45 && b.bw >= 12 && b.bh >= 12 && b.bw / b.bh > 0.45 && b.bw / b.bh < 2.2)
    .sort((a, b) => b.area - a.area)
    .slice(0, 14);
  for (let a = 0; a < cand.length; a++) for (let b = a + 1; b < cand.length; b++)
    for (let c = b + 1; c < cand.length; c++) for (let d = c + 1; d < cand.length; d++) {
      const q = [cand[a], cand[b], cand[c], cand[d]];
      const areas = q.map((x) => x.area);
      if (Math.max(...areas) / Math.min(...areas) > 1.8) continue;
      const mx = q.reduce((s, x) => s + x.cx, 0) / 4, my = q.reduce((s, x) => s + x.cy, 0) / 4;
      q.sort((p, r) => Math.atan2(p.cy - my, p.cx - mx) - Math.atan2(r.cy - my, r.cx - mx));
      const pts = q.map((x) => [x.cx, x.cy]);
      // une équerre mesure ~1/6 du côté du carré qu'elles forment : écarte les amas de points
      const side = [0, 1, 2, 3].reduce((s, k) => s + Math.hypot(pts[k][0] - pts[(k + 1) % 4][0], pts[k][1] - pts[(k + 1) % 4][1]), 0) / 4;
      const box = q.reduce((s, x) => s + (x.bw + x.bh) / 2, 0) / 4;
      if (box / side < 0.08 || box / side > 0.32) continue;
      for (let rot = 0; rot < 4; rot++) {
        const img = [0, 1, 2, 3].map((k) => pts[(k + rot) % 4]);
        const map = homography(BRACKETS, img);
        if (!map) continue;
        const soft = readGrid(gray, w, h, map);
        const val = (c) => soft[c] * (mask(c) ? -1 : 1); // retire le masque
        const A_ = [], B_ = [], C_ = [];
        for (let k = 0; k < NB; k++) {
          const va = val(k), vb = val(FREE[k]);
          A_.push(va > 0 ? 1 : 0);
          B_.push(vb > 0 ? 1 : 0);
          C_.push(va + vb > 0 ? 1 : 0);
        }
        const p = tryDecode(C_) ?? tryDecode(A_) ?? tryDecode(B_);
        if (p) return { payload: p, corners: img };
      }
    }
  return null;
}
