// Implantation du parc des expositions, relevée sur le plan d'ensemble (planche A1 du 10/04/2025).
// Les rectangles sont notés en « unités plan » puis convertis en mètres.
// x = est, z = sud, y = hauteur. L'entrée des visiteurs est au sud.
const S = 0.34797;
export const X = (px) => px * S - 199.68;
export const Z = (py) => py * S - 264.55;

/** Rectangle du plan → { x, z, w, d } en mètres (centre et dimensions). */
export const R = (x0, y0, x1, y1) => ({ x: (X(x0) + X(x1)) / 2, z: (Z(y0) + Z(y1)) / 2, w: (x1 - x0) * S, d: (y1 - y0) * S });

export const SITE = {
  ground: R(47, 268, 1095, 1528),
  plaza: R(320, 517, 781, 1180),
  congress: R(359, 558, 752, 951),
  hallA: R(145, 805, 319, 1152),
  tentNorth: R(159, 389, 405, 504),
  tentSouth: R(196, 504, 313, 692),
  livestock: [R(425, 347, 540, 404), R(425, 404, 540, 462)],
  ringTent: R(562, 404, 620, 462),
  ring: R(570, 410, 604, 444),
  ringStands: [R(604, 410, 619, 444), R(573, 444, 602, 458)],
  vet: [R(566, 332, 581, 346), R(747, 358, 762, 373)],
  animalZones: [R(621, 332, 668, 355), R(687, 332, 734, 355), R(715, 379, 762, 402)],
  logistics: R(792, 338, 901, 582),
  restaurant: R(784, 877, 828, 963),
  tables: [R(918, 712, 975, 800), R(918, 656, 938, 706), R(955, 656, 975, 706), R(918, 826, 975, 943)],
  stage: R(900, 616, 993, 650),
  market: R(917, 956, 974, 1042),
  park: R(911, 1082, 1051, 1144),
  machines: [R(363, 995, 434, 1152), R(438, 995, 509, 1152)],
  welcome: R(522, 1126, 578, 1155),
  conference: [R(706, 994, 762, 1022), R(661, 1093, 704, 1150), R(719, 1093, 762, 1150), R(676, 1045, 703, 1072), R(734, 1045, 762, 1071), R(643, 995, 670, 1022), R(675, 995, 702, 1022)],
  parking: R(193, 1288, 919, 1488),
  roads: [R(120, 268, 145, 1180), R(120, 306, 954, 332), R(1031, 340, 1060, 1180), R(145, 706, 319, 805), R(160, 1195, 975, 1288), R(160, 1488, 975, 1512), R(160, 1288, 193, 1488), R(919, 1288, 975, 1488)],
};

/** Espaces d'exposition, dans l'ordre du menu « Exposer » : étiquettes, cadrage caméra, plan 2D, espace admin. */
export const SECTORS = {
  hall: { id: 'hall', name: 'Hall International & Institutionnels', short: 'Hall International', rect: SITE.hallA, dir: [0.35, 1] },
  agro: { id: 'agro', name: 'Chapiteau Agrofournitures, Machinisme & Innovations', short: 'Agrofournitures', rect: SITE.tentSouth, dir: [0.35, 1] },
  produits: { id: 'produits', name: 'Grand chapiteau Produits, Nature & Régions', short: 'Produits & Nature', rect: SITE.tentNorth, dir: [0.15, 1] },
  betail: { id: 'betail', name: 'Parc à bétail, près du ring', short: 'Parc à bétail', rect: SITE.livestock[1], dir: [0.1, 1] },
  filiere: { id: 'filiere', name: 'Stands des filières élevage', short: 'Filières élevage', rect: SITE.livestock[0], dir: [0.1, 1] },
  engins: { id: 'engins', name: 'Expo Engins, machines agricoles en plein air', short: 'Expo Engins', rect: R(363, 995, 509, 1152), dir: [0.2, 1] },
  village: { id: 'village', name: 'SARA Village, restauration', short: 'SARA Village', rect: R(884, 656, 1010, 955), dir: [-0.35, 1] },
  market: { id: 'market', name: 'SARA Market', short: 'SARA Market', rect: SITE.market, dir: [-0.25, 1] },
};

const inside = (r, x, z) => Math.abs(x - r.x) <= r.w / 2 && Math.abs(z - r.z) <= r.d / 2;

/** Espace d'un emplacement, d'après le préfixe de son numéro et sa position. */
export function sectorOf(id, x, z) {
  const prefix = id.match(/^[A-Z]+/)[0];
  if (prefix === 'ME') return 'betail';
  if (prefix === 'SE') return 'filiere';
  if (prefix === 'EN') return 'engins';
  if (prefix[0] === 'V') return 'village';
  if (prefix !== 'H') return 'market';
  if (inside(SITE.hallA, x, z)) return 'hall';
  return inside(SITE.tentSouth, x, z) ? 'agro' : 'produits';
}

/** Lieux à visiter depuis le sol : position de l'œil et point regardé (mètres). */
export const PLACES = [
  { id: 'entree', name: 'Esplanade', eye: [X(550), Z(1085)], look: [X(555), Z(900)] },
  { id: 'elevage', name: 'Élevage', eye: [X(552), Z(432)], look: [X(590), Z(425)] },
  { id: 'machines', name: 'Machines', eye: [X(474), Z(1146)], look: [X(472), Z(1000)] },
  { id: 'village', name: 'Village', eye: [X(946), Z(808)], look: [X(946), Z(640)] },
  { id: 'scene', name: 'Scène', eye: [X(946), Z(692)], look: [X(946), Z(633)] },
  { id: 'market', name: 'Market', eye: [X(945), Z(1074)], look: [X(945), Z(960)] },
  { id: 'park', name: 'SARA Park', eye: [X(918), Z(1092)], look: [X(990), Z(1114)] },
];
