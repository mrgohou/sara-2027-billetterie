// Logo SARA 2027 redessiné d'après le logo officiel de l'édition 2025 (le « 5 » devient un « 7 »).
// À remplacer par le fichier officiel 2027 quand il sera disponible.
// [x1, y1, x2, y2, demi-largeur, couleur] : chaque pétale relie deux pointes.
export const PETALS = [
  [527, 370, 742, 420, 58, '#68bc02'],
  [541, 235, 642, 300, 28, '#f2e000'],
  [658, 151, 780, 345, 55, '#febf00'],
  [765, 47, 792, 178, 35, '#ff7400'],
  [914, 81, 861, 309, 61, '#f40002'],
  [1062, 112, 979, 216, 32, '#ff5a00'],
  [1095, 253, 901, 374, 60, '#bc0182'],
  [1048, 400, 1167, 385, 32, '#5b1a80'],
  [901, 458, 1117, 508, 58, '#017bc8'],
];

export function petalPath([x1, y1, x2, y2, half]) {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const len = Math.hypot(x2 - x1, y2 - y1);
  const ox = (-(y2 - y1) / len) * half * 2;
  const oy = ((x2 - x1) / len) * half * 2;
  return { d: `M${x1} ${y1}Q${mx + ox} ${my + oy} ${x2} ${y2}Q${mx - ox} ${my - oy} ${x1} ${y1}Z`, a: [mx + ox, my + oy], b: [mx - ox, my - oy] };
}

const STEM = 'M848 340C775 560 745 730 852 958L877 890C800 730 790 560 848 340Z';
const LETTERS = [
  'M226 547C226 512 205 497 175 497H130C95 497 79 515 79 543C79 575 110 584 150 594C200 606 227 615 227 645C227 680 205 695 175 695H130C95 695 79 680 79 645',
  'M251 711L303 525C312 489 360 489 369 525L420 711M280 629H392',
  'M451 711V497H540C580 497 600 520 600 546C600 575 580 596 540 596H451M490 596L605 711',
  'M630 711L682 525C691 489 735 489 748 530V645M655 629H748',
  'M78 782C78 750 95 733 130 733H175C205 733 227 750 227 782C227 812 205 825 160 840C100 858 78 870 78 900C78 920 90 930 110 930H242',
  'M318 733H368C402 733 417 755 417 785V880C417 912 400 930 368 930H318C286 930 269 912 269 880V785C269 755 286 733 318 733Z',
  'M461 782C461 750 478 733 513 733H558C588 733 610 750 610 782C610 812 588 825 543 840C483 858 461 870 461 900C461 920 473 930 493 930H625',
  'M636 733H748C748 790 692 840 684 946',
];

export const logoSvg = (ink = '#666') =>
  `<svg viewBox="50 30 1130 940" role="img" aria-label="SARA 2027">${PETALS.map((p) => `<path fill="${p[5]}" d="${petalPath(p).d}"/>`).join('')}<path fill="#58a942" d="${STEM}"/><path fill="none" stroke="${ink}" stroke-width="33" d="${LETTERS.join('')}"/></svg>`;

/** Dessine le logo dans un canvas (hauteur h). Retourne la largeur dessinée. */
export function drawLogo(ctx, x, y, h, ink = '#666') {
  const k = h / 940;
  ctx.save();
  ctx.translate(x - 50 * k, y - 30 * k);
  ctx.scale(k, k);
  for (const p of PETALS) {
    ctx.fillStyle = p[5];
    ctx.fill(new Path2D(petalPath(p).d));
  }
  ctx.fillStyle = '#58a942';
  ctx.fill(new Path2D(STEM));
  ctx.strokeStyle = ink;
  ctx.lineWidth = 33;
  ctx.stroke(new Path2D(LETTERS.join('')));
  ctx.restore();
  return 1130 * k;
}
