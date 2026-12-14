// Outils de vision pour lire le braille SARA : taches sombres, homographie (4 points), échantillonnage bilinéaire.

export function homography(src, dst) {
  // src, dst : 4 points [x, y] ; renvoie h (3×3, h33 = 1) tel que dst ≈ H(src)
  const A = [];
  const b = [];
  for (let k = 0; k < 4; k++) {
    const [x, y] = src[k];
    const [u, v] = dst[k];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    if (Math.abs(A[c][c]) < 1e-12) return null;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const h = b.map((v, i) => v / A[i][i]);
  return (x, y) => {
    const w = h[6] * x + h[7] * y + 1;
    return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
  };
}

/** Taches sombres (seuil adaptatif + composantes connexes). gray : Uint8Array, w×h. */
export function blobs(gray, w, h) {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x];
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  const R = Math.max(8, Math.round(Math.min(w, h) / 10));
  const dark = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1);
      const s = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
      const mean = s / ((x1 - x0) * (y1 - y0));
      dark[y * w + x] = gray[y * w + x] < mean * 0.82 ? 1 : 0;
    }
  }
  const label = new Int32Array(w * h);
  const out = [];
  const stack = [];
  let next = 1;
  for (let p0 = 0; p0 < w * h; p0++) {
    if (!dark[p0] || label[p0]) continue;
    let area = 0, sx = 0, sy = 0, minx = w, maxx = 0, miny = h, maxy = 0;
    label[p0] = next;
    stack.push(p0);
    while (stack.length) {
      const p = stack.pop();
      const x = p % w, y = (p / w) | 0;
      area++; sx += x; sy += y;
      if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      if (x > 0 && dark[p - 1] && !label[p - 1]) { label[p - 1] = next; stack.push(p - 1); }
      if (x < w - 1 && dark[p + 1] && !label[p + 1]) { label[p + 1] = next; stack.push(p + 1); }
      if (y > 0 && dark[p - w] && !label[p - w]) { label[p - w] = next; stack.push(p - w); }
      if (y < h - 1 && dark[p + w] && !label[p + w]) { label[p + w] = next; stack.push(p + w); }
    }
    next++;
    if (area < 40) continue;
    const bw = maxx - minx + 1, bh = maxy - miny + 1;
    const cx = sx / area, cy = sy / area;
    out.push({ area, cx, cy, bw, bh, fill: area / (bw * bh), hole: !dark[Math.round(cy) * w + Math.round(cx)] });
  }
  return out;
}

export const bilinear = (gray, w, h, x, y) => {
  if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return 255;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, p = y0 * w + x0;
  return gray[p] * (1 - fx) * (1 - fy) + gray[p + 1] * fx * (1 - fy) + gray[p + w] * (1 - fx) * fy + gray[p + w + 1] * fx * fy;
};
