// Billets en PDF, un par page (format A6, lisible sur téléphone comme imprimé) : QR code et code-barres
// portant le même code unique, valable pour une seule personne et un seul passage.
import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import bwipjs from 'bwip-js';
import { EVENT, TICKETS, dayLabel } from '../src/config.js';

const require = createRequire(import.meta.url);
const FONTS = {
  title: require.resolve('@fontsource/dosis/files/dosis-latin-700-normal.woff'),
  text: require.resolve('@fontsource/figtree/files/figtree-latin-400-normal.woff'),
  bold: require.resolve('@fontsource/figtree/files/figtree-latin-700-normal.woff'),
};
const GREEN = '#1d6b3a';
const ORANGE = '#cf3800';
const AMBER = '#f5a000'; // jaune orangé : entrées enfant
/** Bandeau : vert adulte, jaune orangé enfant, orange exposant. Texte foncé sur le jaune, pour rester lisible. */
const band = (t) => (t.kind === 'exhibitor' ? { fill: ORANGE, text: '#fff' } : t.type === 'enfant' ? { fill: AMBER, text: '#1f2b1b' } : { fill: GREEN, text: '#fff' });
const INK = '#1f2b1b';
const MUTED = '#55624f';

/** Libellé du billet : « Entrée adulte », « Badge exposant ». */
export function ticketLabel(t) {
  if (t.kind === 'exhibitor') return 'Badge exposant';
  return `Entrée ${(TICKETS.find((x) => x.id === t.type)?.label ?? t.type).toLowerCase()}`;
}

/** Validité affichée : le jour choisi, ou tout le salon pour un badge. */
export function ticketDay(t) {
  return t.day ? dayLabel(t.day, true) : 'Tous les jours du salon';
}

/** PDF des billets d'une commande. `o` : commande (code, first, last, company) ; `tickets` : rendus par issue_tickets. */
export async function ticketsPdf(o, tickets) {
  const images = await Promise.all(
    tickets.map(async (t) => ({
      qr: await bwipjs.toBuffer({ bcid: 'qrcode', text: t.code, scale: 8, eclevel: 'M', paddingwidth: 0 }),
      bar: await bwipjs.toBuffer({ bcid: 'code128', text: t.code, scale: 3, height: 11 }),
    })),
  );
  const doc = new PDFDocument({ size: 'A6', margin: 0, autoFirstPage: false, info: { Title: `${EVENT.name} · billets ${o.code}`, Author: EVENT.name } });
  doc.registerFont('title', FONTS.title);
  doc.registerFont('text', FONTS.text);
  doc.registerFont('bold', FONTS.bold);
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => (doc.on('end', resolve), doc.on('error', reject)));

  const holder = (t) => (t.kind === 'exhibitor' ? o.company || `${o.first} ${o.last}`.trim() : `${o.first} ${o.last}`.trim());
  tickets.forEach((t, i) => {
    doc.addPage();
    const W = doc.page.width;
    const H = doc.page.height;
    const pad = 20;
    const inner = W - pad * 2;
    // bandeau
    const b = band(t);
    doc.rect(0, 0, W, 64).fill(b.fill);
    doc.fillColor(b.text).font('title').fontSize(24).text(EVENT.name, pad, 14, { width: inner, lineBreak: false });
    doc.font('text').fontSize(7).text(EVENT.fullName, pad, 43, { width: inner, lineBreak: false, ellipsis: true });
    // nature et validité
    doc.fillColor(INK).font('title').fontSize(19).text(ticketLabel(t).toUpperCase(), pad, 76, { width: inner, lineBreak: false });
    doc.font('bold').fontSize(10).text(ticketDay(t), pad, 99, { width: inner, lineBreak: false });
    doc.fillColor(MUTED).font('text').fontSize(8.5).text(EVENT.place, pad, 113, { width: inner, lineBreak: false, ellipsis: true });
    doc.text(t.kind === 'exhibitor' ? `Exposant : ${holder(t)}` : `Acheté par ${holder(t)}`, pad, 125, { width: inner, lineBreak: false, ellipsis: true });
    // QR code
    const size = 150;
    doc.image(images[i].qr, (W - size) / 2, 146, { width: size, height: size });
    // code-barres et code lisible
    const barW = inner - 20;
    doc.image(images[i].bar, pad + 10, 306, { width: barW, height: 38 });
    doc.fillColor(INK).font('bold').fontSize(12).text(t.code, pad, 349, { width: inner, align: 'center', characterSpacing: 1 });
    // pied
    doc.moveTo(pad, 370).lineTo(W - pad, 370).lineWidth(0.6).strokeColor('#d5ddcf').stroke();
    doc.fillColor(MUTED).font('text').fontSize(7).text('Valable pour une seule personne et un seul passage. Ne partagez pas ce billet : seul le premier code présenté est accepté.', pad, 376, { width: inner, align: 'center' });
    doc.font('bold').fontSize(7).text(`Billet ${t.seq} sur ${tickets.length} · Réservation ${o.code}`, pad, H - 18, { width: inner, align: 'center', lineBreak: false });
  });
  doc.end();
  await done;
  return Buffer.concat(chunks);
}
