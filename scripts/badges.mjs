// Badges exposants nominatifs en PDF, un par page (format A6, comme les billets) :
// photo, nom, fonction, entreprise, stand et espace, et le braille SARA du membre (au moins 5 cm de côté).
// Aucun code en clair ni code-barres : seules les applis de contrôle savent lire le badge.
import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { EVENT } from '../src/config.js';
import { SECTORS } from '../src/venue/site.js';
import { SIZE, brailleShapes, fromB32 } from '../src/braille/braille.js';

const require = createRequire(import.meta.url);
const FONTS = {
  title: require.resolve('@fontsource/dosis/files/dosis-latin-700-normal.woff'),
  text: require.resolve('@fontsource/figtree/files/figtree-latin-400-normal.woff'),
  bold: require.resolve('@fontsource/figtree/files/figtree-latin-700-normal.woff'),
};
const ORANGE = '#cf3800';
const INK = '#1f2b1b';
const MUTED = '#55624f';
const MM = 72 / 25.4;
const BRAILLE = 55 * MM; // côté du braille imprimé

/** Dessine le braille d'un code de badge, coin haut gauche en (x, y), côté `side` en points. */
function drawBraille(doc, code, x, y, side) {
  const k = side / SIZE;
  for (const f of brailleShapes(fromB32(code)).shapes) {
    if (f.t === 'circle') doc.circle(x + f.x * k, y + f.y * k, f.r * k).fill(f.c);
    else if (f.r) doc.roundedRect(x + f.x * k, y + f.y * k, f.w * k, f.h * k, f.r * k).fill(f.c);
    else doc.rect(x + f.x * k, y + f.y * k, f.w * k, f.h * k).fill(f.c);
  }
}

/**
 * PDF des badges d'une équipe. `order` : { code, company, stands: [{ id, sector }] } ;
 * `members` : [{ first, last, role, photo (Buffer JPEG), badge_code }].
 */
export async function badgesPdf(order, members) {
  const doc = new PDFDocument({ size: 'A6', margin: 0, autoFirstPage: false, info: { Title: `${EVENT.name} · badges ${order.code}`, Author: EVENT.name } });
  doc.registerFont('title', FONTS.title);
  doc.registerFont('text', FONTS.text);
  doc.registerFont('bold', FONTS.bold);
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => (doc.on('end', resolve), doc.on('error', reject)));

  const stands = order.stands.map((s) => s.id).join(', ');
  const spaces = [...new Set(order.stands.map((s) => SECTORS[s.sector]?.short).filter(Boolean))].join(', ');
  members.forEach((m, i) => {
    doc.addPage();
    const W = doc.page.width;
    const H = doc.page.height;
    const pad = 18;
    // bandeau
    doc.rect(0, 0, W, 50).fill(ORANGE);
    doc.fillColor('#fff').font('title').fontSize(22).text(`${EVENT.name} · EXPOSANT`, pad, 13, { width: W - pad * 2, lineBreak: false });
    // photo et identité
    const pw = 32 * MM;
    const ph = 40 * MM;
    doc.save().rect(pad, 62, pw, ph).clip();
    try {
      doc.image(m.photo, pad, 62, { cover: [pw, ph], align: 'center', valign: 'center' });
    } catch {
      doc.rect(pad, 62, pw, ph).fill('#e9ede4');
    }
    doc.restore();
    doc.rect(pad, 62, pw, ph).lineWidth(0.6).strokeColor('#d5ddcf').stroke();
    const tx = pad + pw + 12;
    const tw = W - tx - pad;
    doc.fillColor(INK).font('title').fontSize(17).text(m.last.toUpperCase(), tx, 64, { width: tw, lineBreak: false, ellipsis: true });
    doc.font('bold').fontSize(11).text(m.first, tx, 86, { width: tw, lineBreak: false, ellipsis: true });
    doc.fillColor(MUTED).font('text').fontSize(9).text(m.role, tx, 103, { width: tw, lineBreak: false, ellipsis: true });
    doc.fillColor(INK).font('bold').fontSize(10).text(order.company, tx, 128, { width: tw, height: 26, ellipsis: true });
    doc.fillColor(MUTED).font('text').fontSize(8.5).text(`Stand ${stands}`, tx, 158, { width: tw, lineBreak: false, ellipsis: true });
    doc.text(spaces, tx, 170, { width: tw, lineBreak: false, ellipsis: true });
    // braille SARA
    drawBraille(doc, m.badge_code, (W - BRAILLE) / 2, 190, BRAILLE);
    // pied
    doc.fillColor(MUTED).font('text').fontSize(7).text('Badge personnel, valable tous les jours du salon. À présenter à chaque contrôle.', pad, 352, { width: W - pad * 2, align: 'center' });
    doc.font('bold').fontSize(7).text(`Badge ${i + 1} sur ${members.length} · Réservation ${order.code}`, pad, H - 18, { width: W - pad * 2, align: 'center', lineBreak: false });
  });
  doc.end();
  await done;
  return Buffer.concat(chunks);
}
