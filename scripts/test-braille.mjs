// Vérifie la lecture du braille SARA sur des photos simulées : en biais, floues, petites, mal éclairées.   npm run test:braille
import { randomBytes } from 'node:crypto';
import { brailleDecode, brailleShapes, fromB32, qrMatrix, toB32 } from '../src/braille/braille.js';
import { simulate } from './braille-simulation.mjs';
import { badgesPdf } from './badges.mjs';

let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? '  ok  ' : '  RATÉ'} ${label}${ok || detail === '' ? '' : ` (${detail})`}`);
  if (!ok) failures++;
};
const W = 480;
const H = 480;
/** 4 coins d'un carré de côté ~`side`, tourné au hasard, avec un biais de ±12 % par coin. */
function corners(side) {
  const a = Math.random() * 2 * Math.PI;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
    const k = 1 + (Math.random() - 0.5) * 0.24;
    const px = (x * side * k) / 2;
    const py = (y * side * k) / 2;
    return [W / 2 + px * Math.cos(a) - py * Math.sin(a), H / 2 + px * Math.sin(a) + py * Math.cos(a)];
  });
}

const CASES = [
  ['net', 310, { blur: 0, noise: 6 }, 10],
  ['flou', 300, { blur: 2, noise: 14, light: 0.4 }, 9],
  ['petit', 220, { blur: 1, noise: 12 }, 9],
  ['très flou', 300, { blur: 3, noise: 18, light: 0.5 }, 9],
];
for (const [name, side, opts, need] of CASES) {
  let ok = 0;
  for (let t = 0; t < 10; t++) {
    const payload = new Uint8Array(randomBytes(10));
    const found = brailleDecode(simulate(brailleShapes(payload), corners(side), W, H, opts), W, H);
    if (found && toB32(found.payload) === toB32(payload)) ok++;
  }
  check(`lecture « ${name} » : ${ok}/10`, ok >= need, `au moins ${need} attendus`);
}

const payload = new Uint8Array(randomBytes(10));
const code = toB32(payload);
check('code base32 sur 16 caractères', /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{16}$/.test(code), code);
check('fromB32(toB32(x)) redonne x', toB32(fromB32(code)) === code);
check('fromB32 refuse un code invalide', fromB32('SARA-0000-0000-0000') === null && fromB32('ABC') === null);

let falses = 0;
for (let t = 0; t < 20; t++) {
  const noise = new Uint8Array(W * H).map(() => Math.random() * 255);
  if (brailleDecode(noise, W, H)) falses++;
}
check('bruit seul : aucun code inventé (20 essais)', falses === 0, `${falses} faux codes`);

// un QR de billet n'est pas un braille SARA
const qr = qrMatrix('SARA-1234-5678-9ABC');
const n = qr.length;
const shapes = [{ t: 'rect', x: 0, y: 0, w: n + 8, h: n + 8, c: '#ffffff' }];
qr.forEach((row, y) => row.forEach((on, x) => on && shapes.push({ t: 'rect', x: x + 4, y: y + 4, w: 1, h: 1, c: '#111111' })));
check('un QR de billet n’est pas lu comme un badge', brailleDecode(simulate({ size: n + 8, shapes }, corners(300), W, H, { blur: 0, noise: 6 }), W, H) === null);


// badges PDF : une page A6 par membre, sans code en clair, braille lisible
{
  const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');
  const members = ['Konan', 'Yao', 'Kone'].map((last) => ({ first: 'Awa', last, role: 'Commerciale', photo: jpeg, badge_code: toB32(new Uint8Array(randomBytes(10))) }));
  const order = { code: 'SARA-12AB34CD', company: 'Agro Plus SARL', stands: [{ id: 'H-012', sector: 'hall' }] };
  const pdf = await badgesPdf(order, members);
  const text = pdf.toString('latin1');
  check('badges : un PDF', text.startsWith('%PDF'));
  check('badges : une page par membre', (text.match(/\/Type \/Page\b/g) ?? []).length === 3);
  check('badges : aucun code en clair dans le PDF', members.every((m) => !text.includes(m.badge_code)));
  // le dessin du badge est celui que lit l'appli : même code après une photo simulée
  const m = members[0];
  const found = brailleDecode(simulate(brailleShapes(fromB32(m.badge_code)), corners(300), W, H, { blur: 1, noise: 10 }), W, H);
  check('badges : le braille imprimé redonne le code du membre', found && toB32(found.payload) === m.badge_code);
}

console.log(failures ? `\n${failures} vérification(s) ratée(s)` : '\nTout est bon');
process.exit(failures ? 1 : 0);
