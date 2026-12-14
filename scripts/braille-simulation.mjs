// Photo simulée d'un dessin (braille SARA, QR) : perspective, flou, bruit, éclairage inégal. Pour les tests sans caméra.
import { homography } from '../src/braille/vision.js';

const lum = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
};

/**
 * Photo simulée : le dessin vu en perspective (4 coins en pixels), sur fond gris, avec flou, bruit et éclairage inégal.
 * Le texte est ignoré. Sert aux essais sans caméra.
 */
export function simulate({ size, shapes }, corners, w, h, { blur = 1, noise = 12, light = 0.35, bg = 120 } = {}) {
  const back = homography(corners, [[0, 0], [size, 0], [size, size], [0, size]]);
  // index des formes par case unité, pour ne tester que les formes proches
  const S = Math.ceil(size) + 1;
  const buckets = Array.from({ length: S * S }, () => []);
  shapes.forEach((f, i) => {
    if (f.t === 'text') return;
    const [x0, y0, x1, y1] = f.t === 'circle' ? [f.x - f.r, f.y - f.r, f.x + f.r, f.y + f.r] : [f.x, f.y, f.x + f.w, f.y + f.h];
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(S - 1, Math.floor(y1)); y++)
      for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(S - 1, Math.floor(x1)); x++) buckets[y * S + x].push(i);
  });
  const L = shapes.map((f) => (f.c ? lum(f.c) : 0));
  const img = new Float32Array(w * h);
  const ss = 2; // suréchantillonnage
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const [u, v] = back(x + (sx + 0.5) / ss, y + (sy + 0.5) / ss);
        let val = bg;
        const bu = Math.floor(u), bv = Math.floor(v);
        if (bu >= 0 && bv >= 0 && bu < S && bv < S) {
          for (const i of buckets[bv * S + bu]) {
            const f = shapes[i];
            if (f.t === 'circle') { if ((u - f.x) ** 2 + (v - f.y) ** 2 <= f.r * f.r) val = L[i]; }
            else if (f.t === 'rect') {
              const dx = Math.max(f.x + f.r - u, 0, u - (f.x + f.w - f.r));
              const dy = Math.max(f.y + f.r - v, 0, v - (f.y + f.h - f.r));
              if (u >= f.x && u <= f.x + f.w && v >= f.y && v <= f.y + f.h && dx * dx + dy * dy <= f.r * f.r) val = L[i];
            }
          }
        }
        acc += val;
      }
      img[y * w + x] = acc / (ss * ss);
    }
  }
  // flou en boîte
  let cur = img;
  for (let pass = 0; pass < blur; pass++) {
    const nxt = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h) { s += cur[yy * w + xx]; n++; }
      }
      nxt[y * w + x] = s / n;
    }
    cur = nxt;
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const shade = 1 - light * (x / w) * (y / h);
    out[y * w + x] = Math.max(0, Math.min(255, cur[y * w + x] * shade + (Math.random() - 0.5) * 2 * noise));
  }
  return out;
}
