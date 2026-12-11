// Lien de paiement envoyé par mail à l'exposant confirmé : il paie par Mobile Money en scannant le QR code PI-SPI
// (ou par virement, ou chèque). Son commercial enregistre ensuite chaque paiement reçu : acompte, puis solde.
// Le paiement en ligne CinetPay est réservé aux entrées des visiteurs.
import '@fontsource/dosis/latin-700.css';
import '@fontsource/figtree/latin-400.css';
import '@fontsource/figtree/latin-600.css';
import './pay.css';
import { CATEGORIES, EVENT, formatArea, formatPrice } from './config.js';
import { SECTORS } from './venue/site.js';
import { logoSvg } from './logo.js';
import * as api from './net/api.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const LABELS = { pispi: 'Mobile Money PI-SPI', virement: 'virement bancaire', cheque: 'chèque' };
const token = new URLSearchParams(location.search).get('t') ?? '';

document.querySelectorAll('[data-logo]').forEach((el) => (el.innerHTML = logoSvg()));

function state(html) {
  $('state').innerHTML = html;
  $('state').hidden = !html;
}

function render(o) {
  $('content').hidden = false;
  state('');
  for (const el of document.querySelectorAll('[data-code]')) el.textContent = o.code;
  const paid = o.status === 'paid';
  const rest = o.amount - (o.paidSum ?? 0);
  const part = !paid && o.paidSum > 0;
  $('title').textContent = paid ? 'Votre réservation est soldée' : part ? `Solder la réservation ${o.code}` : `Régler la réservation ${o.code}`;
  $('lead').textContent = paid
    ? `Merci ${o.first || o.company}. Nous avons bien reçu votre paiement. À bientôt au ${EVENT.name}.`
    : o.declared && LABELS[o.method]
      ? `Vous avez choisi : ${LABELS[o.method]}. Votre commercial confirmera la réception des fonds. Vous pouvez changer de moyen ci-dessous.`
      : part
        ? `Merci ${o.first || o.company}, nous avons reçu votre acompte. Il reste ${formatPrice(rest)} à régler.`
        : `Bonjour ${o.first || o.company}, choisissez votre moyen de paiement. Vous pouvez verser un acompte puis solder plus tard.`;
  $('summary').innerHTML =
    o.stands.map((s) => `<tr><td><b>${CATEGORIES[s.cat]?.label ?? 'Emplacement'} ${esc(s.id)}</b><small>${SECTORS[s.sector]?.short ?? ''} · ${formatArea(Number(s.area))}</small></td><td>${formatPrice(s.price)}</td></tr>`).join('') +
    (part
      ? `<tr><td>Montant total</td><td>${formatPrice(o.amount)}</td></tr><tr><td>Déjà payé</td><td>${formatPrice(o.paidSum)}</td></tr><tr class="total"><td>Reste à solder</td><td>${formatPrice(rest)}</td></tr>`
      : `<tr class="total"><td>${paid ? 'Montant réglé' : 'Montant à régler'}</td><td>${formatPrice(o.amount)}</td></tr>`);
  $('choose').hidden = paid;
  const pay = o.payment ?? {};
  $('qr').innerHTML = pay.pispi?.qr ? `<img src="${esc(pay.pispi.qr)}" alt="QR code PI-SPI du SARA 2027" />` : '<span>QR code bientôt disponible. Contactez votre commercial.</span>';
  $('alias').innerHTML = pay.pispi?.alias ? `Ou payez à l’alias : <b>${esc(pay.pispi.alias)}</b>` : '';
  const bank = pay.bank ?? {};
  const rows = [['Titulaire', bank.holder || 'SARA 2027'], ['Banque', bank.name], ['RIB / IBAN', bank.iban], ['BIC / SWIFT', bank.bic]].filter(([, v]) => v);
  $('bank').innerHTML = bank.iban ? rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('') : '<dd>Coordonnées bancaires bientôt disponibles. Contactez votre commercial.</dd>';
  $('cheque-to').textContent = bank.holder || 'SARA 2027';
  if (o.method && !paid) {
    const input = document.querySelector(`input[value="${o.method}"]`);
    if (input) input.checked = true;
  }
  update();
}

function update() {
  const method = document.querySelector('input[name="method"]:checked')?.value;
  for (const d of document.querySelectorAll('.detail')) d.hidden = d.dataset.for !== method;
  $('finish').disabled = !method;
}

$('choose').addEventListener('change', () => {
  $('error').textContent = '';
  update();
});
$('choose').addEventListener('submit', async (e) => {
  e.preventDefault();
  const method = document.querySelector('input[name="method"]:checked')?.value;
  if (!method) return;
  $('finish').disabled = true;
  $('finish').textContent = 'Enregistrement…';
  try {
    const o = await api.declarePayment(token, method);
    render(o);
    state(`<p class="done">C’est noté : vous réglez par <b>${LABELS[method]}</b>. Votre commercial vous confirmera la réception du paiement.</p>`);
    scrollTo({ top: 0, behavior: 'smooth' });
  } catch {
    $('error').textContent = 'L’enregistrement n’a pas abouti. Vérifiez votre connexion, puis réessayez.';
    update();
  } finally {
    $('finish').textContent = 'Terminer';
  }
});

async function load() {
  if (!api.ONLINE) return state('<p class="err">Cette page fonctionne avec le site en ligne.</p>');
  if (token.length < 32) return state('<p class="err">Lien de paiement incomplet. Ouvrez de nouveau le lien reçu par e-mail.</p>');
  try {
    const o = await api.paymentInfo(token);
    if (!o) return state('<p class="err">Ce lien de paiement n’est plus valable. Contactez votre commercial.</p>');
    render(o);
  } catch {
    state('<p class="err">Le serveur ne répond pas. Réessayez dans un instant.</p>');
  }
}
load();
