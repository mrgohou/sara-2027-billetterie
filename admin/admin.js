// Espace admin de la billetterie, selon le rôle :
// - superadmin : tableau de bord et performances de l'équipe, toutes les réservations, remboursements,
//   emplacements, équipe (commerciaux, emplacements confiés, coordonnées), hors ventes, réglages ;
// - commercial : son tableau de bord, ses réservations et alertes, ses remboursements, ses emplacements, son compte.
// Tableau de bord : un résumé en phrases d'abord, 4 ou 5 chiffres clés, la liste de ce qui presse,
// puis les graphiques ; le détail (équipe, espaces, visiteurs) est replié.
import '@fontsource/dosis/latin-700.css';
import '@fontsource/figtree/latin-400.css';
import '@fontsource/figtree/latin-600.css';
import './admin.css';
import { CATEGORIES, SPECIES, TICKETS, applyCatalog, dayLabel, formatArea, formatPrice } from '../src/config.js';
import { SECTORS } from '../src/venue/site.js';
import { logoSvg } from '../src/logo.js';

const $ = (id) => document.getElementById(id);
// en ligne, l'adresse du site client est donnée à la construction (VITE_SITE_URL)
if (import.meta.env.VITE_SITE_URL) $('site-link').href = import.meta.env.VITE_SITE_URL;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const plural = (n, one, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const STATUS = { new: 'À contacter', contacted: 'Contacté', confirmed: 'Confirmé', deposit: 'Acompte', paid: 'Soldé', withdrawn: 'Désisté', expired: 'Délai dépassé', cancelled: 'Annulé' };
const ACTIVE = ['new', 'contacted', 'confirmed', 'deposit', 'paid'];
const RUNNING = ['new', 'contacted', 'confirmed']; // délai de déblocage en cours
const STATES = { free: 'Libre', held: 'En cours', reserved: 'Réservé', blocked: 'Retiré' };
const KINDS = { all: 'Tous', stands: 'Exposants', entries: 'Visiteurs', direct: 'Hors ventes' };
const REFUND = { pending: 'Remboursement en cours', done: 'Remboursé' };
const PAY = { orange: 'Orange Money', wave: 'Wave', mtn: 'MTN MoMo', moov: 'Moov Money', card: 'Carte bancaire', cinetpay: 'CinetPay (en ligne)', pispi: 'Mobile Money PI-SPI', virement: 'Virement bancaire', cheque: 'Chèque', especes: 'Espèces', autre: 'Autre moyen' };
const REFRESH_MS = 10000;
const DAY = 864e5;

let data = null;
let skew = 0; // écart entre l'horloge du serveur et celle de cet appareil
let lastSync = null;
let offline = false;
const now = () => Date.now() + skew;
const view = { ctrlOpen: true, ticketQ: '', cal: 0, spacesOpen: new Set(), tab: 'dash', order: null, orderFilter: 'todo', orderKind: 'all', refund: 'pending', stand: null, standFilter: 'all', standSpace: 'all', team: null, sale: { space: 'hall', stands: new Set() } };
const isSuper = () => data?.me.role === 'super';

const ICONS = {
  dash: 'M4 13h7V4H4Zm0 7h7v-5H4Zm9 0h7v-9h-7Zm0-16v5h7V4Z',
  orders: 'M7 4h13v2H7Zm0 7h13v2H7Zm0 7h13v2H7ZM3 4h2v2H3Zm0 7h2v2H3Zm0 7h2v2H3Z',
  refunds: 'M12 4a8 8 0 1 1-7.4 5H2l3.5-4L9 9H6.8A6 6 0 1 0 12 6Zm-1 3h2v1.1c1.2.3 2 1.1 2 2.2h-2c0-.4-.4-.7-1-.7s-1 .3-1 .7.5.6 1.4.8c1.5.3 2.6.9 2.6 2.3 0 1.1-.8 1.9-2 2.2V17h-2v-1.1c-1.3-.3-2.1-1.2-2.1-2.4h2c0 .5.5.9 1.1.9s1-.3 1-.8-.5-.6-1.5-.9C9.6 12.4 9 11.7 9 10.6c0-1.1.8-2 2-2.3Z',
  stands: 'M3 3h8v8H3Zm2 2v4h4V5Zm8-2h8v8h-8Zm2 2v4h4V5ZM3 13h8v8H3Zm2 2v4h4v-4Zm8-2h8v8h-8Zm2 2v4h4v-4Z',
  team: 'M9 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm-7 9c0-3.3 3.1-6 7-6s7 2.7 7 6Zm15.5-9a3 3 0 1 0-.9-5.9 6 6 0 0 1 0 5.8ZM18 14c2.4.5 4 2.5 4 6h-4c0-2.3-.8-4.3-2-5.6Z',
  direct: 'M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm10 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM3 2h3l.7 2H21l-2.5 9H8.2l-.6 2H19v2H5l1.4-4.4L3.7 4H3Z',
  control: 'M3 3h6v2H5v4H3Zm12 0h6v6h-2V5h-4ZM3 15h2v4h4v2H3Zm16 0h2v6h-6v-2h4ZM7 11h10v2H7Z',
  scan: 'M4 4h6v6H4Zm2 2v2h2V6Zm8-2h6v6h-6Zm2 2v2h2V6ZM4 14h6v6H4Zm2 2v2h2v-2Zm8-2h2v2h-2Zm2 2h2v2h-2Zm2-2h2v2h-2Zm-4 4h2v2h-2Zm4 0h2v2h-2Z',
  passages: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4Z',
  billets: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3a3 3 0 0 0 0 6v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a3 3 0 0 0 0-6Zm11 0v2h2V6Zm0 5v2h2v-2Zm0 5v2h2v-2Z',
  parcours: 'M5 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm14 12a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM8 6h8a4 4 0 0 1 0 8H8a2 2 0 0 0 0 4h8v2H8a4 4 0 0 1 0-8h8a2 2 0 0 0 0-4H8Z',
  postes: 'M12 2a7 7 0 0 1 7 7c0 5-7 13-7 13S5 14 5 9a7 7 0 0 1 7-7Zm0 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  appli: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm0 3v13h10V5Zm4 14.5a1 1 0 1 0 2 0 1 1 0 0 0-2 0Z',
  settings: 'M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.4 2.9a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.4 7.4 0 0 0 1.7 1L11 21h4l.4-2.9a7.4 7.4 0 0 0 1.7-1l2.5 1 2-3.5ZM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z',
};
// une couleur de la charte par rubrique ; texte foncé ou blanc selon le contraste
const TAB_COLORS = {
  dash: ['#68bc02', '#1f2b1b'],
  orders: ['#ff7400', '#1f2b1b'],
  refunds: ['#bc0182', '#ffffff'],
  stands: ['#017bc8', '#ffffff'],
  team: ['#5b1a80', '#ffffff'],
  direct: ['#febf00', '#1f2b1b'],
  settings: ['#3d4a37', '#ffffff'],
  passages: ['#2e6b10', '#ffffff'],
  billets: ['#2e6b10', '#ffffff'],
  parcours: ['#2e6b10', '#ffffff'],
  postes: ['#2e6b10', '#ffffff'],
  appli: ['#2e6b10', '#ffffff'],
};
// rubriques du groupe « Contrôle des entrées », ouvertes à toute l'équipe
const CTRL = { passages: 'Passages', billets: 'Billets émis', parcours: 'Parcours', postes: 'Postes', appli: 'Applis mobiles' };
/** Rubriques de contrôle visibles : les postes sont réservés au superadmin. */
const ctrlTabs = () => Object.fromEntries(Object.entries(CTRL).filter(([id]) => id !== 'postes' || isSuper()));
const CTRL_COLOR = '#2e6b10';
// une couleur par espace du salon
const SPACE_COLORS = { hall: '#017bc8', agro: '#ff7400', produits: '#68bc02', betail: '#bc0182', filiere: '#5b1a80', engins: '#febf00', village: '#f40002', market: '#2e6b10' };
const spaceColor = (id) => SPACE_COLORS[id] ?? '#55624f';
const dot = (id) => `<i class="sdot" style="--c:${spaceColor(id)}" aria-hidden="true"></i>`;
const icon = (id) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[id]}"/></svg>`;

async function api(action, body = {}) {
  let res;
  let out = {};
  try {
    res = await fetch(`/api/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    out = await res.json();
  } catch {
    throw new Error('Le serveur ne répond pas. Vérifiez qu’il est lancé.');
  }
  if (res.status === 401 && action !== 'login') start();
  if (!res.ok) throw new Error(out.message ?? 'Action impossible.');
  return out;
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 5000);
}

/** Action d'un bouton : désactivé pendant la demande, erreur affichée, puis données relues. */
async function run(button, action, body, done) {
  button.disabled = true;
  try {
    const out = await api(action, body);
    await refresh(true);
    if (done) toast(typeof done === 'function' ? done(out) : done);
    return out;
  } catch (e) {
    toast(e.message);
    return null;
  } finally {
    button.disabled = false;
  }
}

// ---------- connexion ----------
function gate(mode) {
  const form = $('gate-form');
  form.dataset.action = mode;
  for (const el of form.querySelectorAll('[data-for]')) el.hidden = el.dataset.for !== mode;
  form.id.required = form.password.required = mode === 'login';
  form.current.required = form.next.required = mode === 'change';
  $('gate-title').textContent = mode === 'login' ? 'Espace admin' : 'Choisissez votre mot de passe';
  $('gate-text').textContent = mode === 'login' ? 'Réservations, emplacements et équipe du SARA 2027.' : 'Votre mot de passe est provisoire. Remplacez-le pour continuer.';
  form.querySelector('.primary').textContent = mode === 'login' ? 'Se connecter' : 'Enregistrer et continuer';
}

async function start() {
  const s = await api('state').catch((e) => (toast(e.message), null));
  if (!s) return setTimeout(start, 3000);
  const ready = s.logged && !s.me.temporary;
  $('gate').hidden = ready;
  $('app').hidden = !ready;
  if (ready) {
    if (!data) $('dash').innerHTML = skeleton();
    return refresh(true);
  }
  data = null;
  gate(s.logged ? 'change' : 'login');
}
$('gate-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const [error, ok] = [form.querySelector('.error'), form.querySelector('.ok')];
  error.textContent = ok.textContent = '';
  try {
    if (form.dataset.action === 'login') await api('login', { id: form.id.value.trim(), password: form.password.value });
    else await api('password', { current: form.current.value, password: form.next.value });
    form.reset();
    start();
  } catch (err) {
    error.textContent = err.message;
  }
});
$('forgot').addEventListener('click', async () => {
  const form = $('gate-form');
  const [error, ok] = [form.querySelector('.error'), form.querySelector('.ok')];
  error.textContent = ok.textContent = '';
  if (!form.id.value.trim()) {
    error.textContent = 'Indiquez d’abord votre identifiant.';
    return form.id.focus();
  }
  try {
    ok.textContent = (await api('forgot', { id: form.id.value.trim() })).message;
  } catch (err) {
    error.textContent = err.message;
  }
});
$('logout').addEventListener('click', async () => {
  await api('logout').catch(() => {});
  location.reload(); // plus aucune coordonnée à l'écran
});

// ---------- données ----------
async function refresh(force) {
  if (!force && (document.hidden || !data)) return;
  let next;
  try {
    next = await api('data');
  } catch (e) {
    offline = true;
    if (data) syncLine();
    else {
      $('dash').innerHTML = `<div class="card state error" role="alert"><h2>Données indisponibles</h2><p>${esc(e.message)}</p><button class="primary" data-retry>Réessayer</button></div>`;
    }
    return;
  }
  offline = false;
  skew = Date.parse(next.now) - Date.now();
  lastSync = new Date();
  // alertes nouvelles depuis le dernier passage
  const known = new Set(data?.notifications.map((n) => n.id));
  const fresh = data ? next.notifications.filter((n) => !known.has(n.id) && !n.readAt) : [];
  const changed = JSON.stringify({ ...next, now: 0 }) !== JSON.stringify({ ...data, now: 0 });
  const first = !data;
  data = next;
  applyCatalog(data.catalog);
  if (fresh.length) toast(fresh.length > 1 ? `${fresh.length} nouvelles alertes` : noteText(fresh[0]).replace(/<[^>]+>/g, ''));
  if (first) {
    view.tab = 'dash';
    openHash();
  }
  if (changed || force) render();
  else syncLine();
}
setInterval(refresh, REFRESH_MS);
setInterval(() => data && render(), 60000); // comptes à rebours
document.addEventListener('visibilitychange', () => refresh());
document.addEventListener('click', (e) => e.target.closest('[data-retry]') && start());

/** Lien reçu par mail : /#SARA-1234ABCD */
function openHash() {
  const o = data?.orders.find((x) => `#${x.code}` === location.hash);
  if (o) Object.assign(view, { tab: 'orders', order: o.id, orderFilter: 'all', orderKind: 'all' });
}
addEventListener('hashchange', () => (openHash(), data && render()));

const chips = (counts, labels, on, key = 'f') => Object.entries(labels).map(([id, label]) => `<button data-key="${key}-${id}" data-filter="${id}" aria-pressed="${id === on}"${counts && !counts[id] && id !== on ? ' class="zero"' : ''}>${label}${counts ? ` <b>${counts[id] ?? 0}</b>` : ''}</button>`).join('');
const count = (list, key) => list.reduce((n, x) => ({ ...n, all: n.all + 1, [x[key]]: (n[x[key]] ?? 0) + 1 }), { all: 0 });
const when = (d) => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const hour = (d) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const kindOf = (o) => (o.channel === 'direct' ? 'direct' : o.stands.length ? 'stands' : 'entries');
const nameOf = (id) => data.accounts?.find((a) => a.id === id)?.name ?? (id === data.me.id ? data.me.name : id);
const owners = (o) => (o.sellers.length ? o.sellers.map((s) => s.name).join(', ') : o.stands.length ? 'Superadmin (non attribué)' : '—');
const who = (o) => o.company || `${o.first} ${o.last}`;
const statusLabel = (o) => (kindOf(o) === 'entries' ? (o.status === 'paid' ? 'Payé' : 'Non payé') : STATUS[o.status]);
const statusChip = (o) => `<i class="st ${kindOf(o) === 'entries' && o.status === 'new' ? 'unpaid' : o.status}">${statusLabel(o)}</i>`;

/** Temps restant avant le déblocage : texte et gravité. */
function countdown(o) {
  if (!o.releaseAt || !RUNNING.includes(o.status)) return null;
  const ms = Date.parse(o.releaseAt) - now();
  const d = Math.floor(ms / DAY);
  const h = Math.floor((ms % DAY) / 36e5);
  const m = Math.max(0, Math.floor((ms % 36e5) / 6e4));
  const text = ms <= 0 ? 'Délai dépassé' : d ? `${d} j ${h} h` : h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`;
  return { ms, text, level: ms < DAY ? 'danger' : ms < 2 * DAY ? 'warn' : 'calm' };
}
const timer = (o, long) => {
  const c = countdown(o);
  return c ? `<span class="timer ${c.level}" title="Délai de déblocage : ${when(o.releaseAt)}">${long ? 'Déblocage dans ' : ''}<b>${c.text}</b></span>` : '';
};

/** Remplace le contenu sans perdre le bouton actif au clavier. */
const drawn = new WeakMap();
function fill(el, html) {
  if (drawn.get(el) === html) return; // rien n'a changé : on ne touche ni au survol ni au focus
  drawn.set(el, html);
  const key = el.contains(document.activeElement) && document.activeElement.dataset.key;
  el.innerHTML = html;
  if (key) el.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

const refunds = () => data.orders.filter((o) => o.status === 'withdrawn' && o.paidSum > 0);

function tabs() {
  return isSuper()
    ? { dash: 'Tableau de bord', orders: 'Réservations', refunds: 'Remboursements', stands: 'Emplacements', team: 'Équipe', direct: 'Hors ventes', settings: 'Réglages' }
    : { dash: 'Mon tableau de bord', orders: 'Mes réservations', refunds: 'Remboursements', stands: 'Mes emplacements', settings: 'Mon compte' };
}

const navButton = (id, label, n) =>
  `<button data-key="tab-${id}" data-tab="${id}" style="--c:${TAB_COLORS[id][0]};--on:${TAB_COLORS[id][1]}" aria-current="${id === view.tab ? 'page' : 'false'}">${icon(id === 'settings' && !isSuper() ? 'settings' : id)}<span>${label}</span>${n ? `<b aria-label="${n} à traiter">${n}</b>` : ''}</button>`;

function syncLine() {
  $('sync').className = offline ? 'off' : '';
  $('sync').textContent = offline ? `Hors connexion · données de ${hour(lastSync)}` : `À jour · ${hour(lastSync)}`;
}

function render() {
  const t = { ...tabs(), ...ctrlTabs() };
  if (!t[view.tab]) view.tab = 'dash';
  const inCtrl = view.tab in CTRL;
  if (inCtrl) view.ctrlOpen = true;
  const todo = data.orders.filter((o) => o.status === 'new' && o.stands.length).length;
  const asks = data.accounts?.filter((a) => a.resetRequested).length ?? 0;
  const pendingRefunds = refunds().filter((o) => o.refund === 'pending').length;
  const badge = { orders: todo, team: asks, refunds: pendingRefunds };
  fill(
    $('nav'),
    Object.entries(tabs())
      .map(([id, label]) => navButton(id, label, badge[id]))
      .join('') +
      `<div class="nav-group" style="--c:${CTRL_COLOR}">
        <button class="nav-head" data-key="ctrl-head" data-ctrl-toggle aria-expanded="${view.ctrlOpen}" aria-controls="nav-ctrl" aria-current="false">${icon('control')}<span>Contrôle des entrées</span><i class="caret" aria-hidden="true"></i></button>
        <div class="nav-sub" id="nav-ctrl"${view.ctrlOpen ? '' : ' hidden'}>
          <a href="/controle-entree.html" target="_blank" rel="noopener" data-key="ctrl-scan">${icon('scan')}<span>Scanner</span><small aria-label="(nouvel onglet)">↗</small></a>
          ${Object.entries(ctrlTabs()).map(([id, label]) => navButton(id, label)).join('')}
        </div>
      </div>`,
  );
  $('page-title').textContent = t[view.tab];
  $('app').style.setProperty('--accent', TAB_COLORS[view.tab][0]);
  $('app').style.setProperty('--on-accent', TAB_COLORS[view.tab][1]);
  if (view.tab === 'dash' && shownTab !== 'dash') animate($('dash'));
  $('who').innerHTML = `<span class="avatar" aria-hidden="true">${esc(data.me.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase())}</span><span>${esc(data.me.name)}<small>${isSuper() ? 'Superadmin' : 'Commercial'} · ${esc(data.me.id)}</small></span>`;
  for (const id of ['dash', 'orders', 'refunds', 'stands', 'team', 'direct', 'settings', ...Object.keys(CTRL)]) $(id).hidden = id !== view.tab;
  const unread = data.notifications.filter((n) => !n.readAt).length;
  $('bell-count').hidden = !unread;
  $('bell-count').textContent = unread > 99 ? '99+' : unread;
  $('bell').setAttribute('aria-label', unread ? `Alertes : ${unread} non lues` : 'Alertes');
  document.title = `${unread ? `(${unread}) ` : ''}Espace admin · SARA 2027`;
  syncLine();
  const waiting = data.orders.flatMap((o) => o.mails).filter((m) => !m.sent);
  const failed = waiting.find((m) => m.error);
  const noMail = !isSuper() && (!data.me.email || !data.me.phone);
  const showBanner = (isSuper() && (!data.smtp || failed)) || noMail;
  $('banner').hidden = !showBanner;
  if (showBanner)
    $('banner').innerHTML = noMail
      ? `Ajoutez votre e-mail et votre téléphone : ils sont donnés à vos clients et vous recevez vos alertes par mail. <button data-go="settings">Compléter mon compte</button>`
      : !data.smtp
        ? `Les mails ne partent pas encore${waiting.length ? ` (${waiting.length} en attente)` : ''}. <button data-go="settings">Régler la messagerie</button>`
        : `${plural(waiting.length, 'mail')} en attente. ${esc(failed?.error ?? '')} <button data-go="settings">Vérifier la messagerie</button>`;
  if (!$('notif-panel').hidden) renderNotes();
  if (view.tab === 'dash') renderDash();
  if (view.tab === 'orders') renderOrders();
  if (view.tab === 'refunds') renderRefunds();
  if (view.tab === 'stands') renderStands();
  if (view.tab === 'team') renderTeam();
  if (view.tab === 'direct') renderDirect();
  if (inCtrl) renderControl();
  // réglages : redessinés à l'ouverture seulement, pour ne jamais effacer une saisie
  if (view.tab === 'settings' && shownTab !== 'settings') renderSettings();
  shownTab = view.tab;
}
let shownTab = null;
/** Rejoue l'apparition des graphiques à l'arrivée sur le tableau de bord, pas aux mises à jour. */
function animate(el) {
  el.classList.remove('anim');
  void el.offsetWidth;
  el.classList.add('anim');
  clearTimeout(animate.t);
  animate.t = setTimeout(() => el.classList.remove('anim'), 2200);
}
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-ctrl-toggle]')) {
    view.ctrlOpen = !view.ctrlOpen;
    return render();
  }
  const tab = e.target.closest('[data-tab], [data-go]');
  if (!tab || !data) return;
  view.tab = tab.dataset.tab ?? tab.dataset.go;
  if (tab.dataset.filter && view.tab === 'orders') Object.assign(view, { orderFilter: tab.dataset.filter, orderKind: 'all' });
  closeNotes();
  render();
  scrollTo(0, 0);
  if (tab.dataset.tab) $('content').focus({ preventScroll: true });
});
const openOrder = (id) => {
  Object.assign(view, { tab: 'orders', order: id, orderFilter: 'all', orderKind: 'all' });
  closeNotes();
  render();
  scrollTo(0, 0);
  seen(id);
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-open]');
  if (b && data) openOrder(b.dataset.open);
});

// ---------- alertes ----------
function noteText(n) {
  const o = data.orders.find((x) => x.id === n.order);
  const name = o ? esc(o.company ? `${o.company} (${o.first} ${o.last})` : who(o)) : 'Réservation';
  const places = o?.stands.map((s) => s.id).join(', ');
  return {
    booked: `Nouvelle réservation : <b>${name}</b>${places ? ` · ${places}` : ''}`,
    deposit: `Acompte de <b>${formatPrice(n.amount ?? 0)}</b> : ${name}`,
    balance: `Réservation soldée (${formatPrice(n.amount ?? 0)}) : <b>${name}</b>`,
    withdrawn: `Désistement : <b>${name}</b>${n.amount ? ` · ${formatPrice(n.amount)} à rembourser` : ''}`,
    expired: `Délai dépassé, emplacements remis en vente : <b>${name}</b>`,
    declared: `<b>${name}</b> a choisi son moyen de paiement`,
  }[n.kind] ?? name;
}
function renderNotes() {
  const list = data.notifications;
  fill(
    $('notif-panel'),
    `<div class="head"><h2>Alertes</h2>${list.some((n) => !n.readAt) ? '<button class="plain" data-key="seen-all" data-seen-all>Tout marquer comme lu</button>' : ''}</div>
    ${list.length ? `<ul class="notes">${list.map((n) => `<li class="${n.readAt ? '' : 'unread'}"><button data-key="n-${n.id}" data-open="${n.order}"><span class="dot ${n.kind}" aria-hidden="true"></span><span>${noteText(n)}<small>${when(n.at)}${n.readAt ? '' : ' · non lue'}</small></span></button></li>`).join('')}</ul>` : '<p class="empty">Aucune alerte. Vous serez prévenu ici à chaque réservation, paiement ou désistement.</p>'}`,
  );
}
function closeNotes() {
  $('notif-panel').hidden = true;
  $('bell').setAttribute('aria-expanded', 'false');
}
$('bell').addEventListener('click', () => {
  const open = $('notif-panel').hidden;
  $('notif-panel').hidden = !open;
  $('bell').setAttribute('aria-expanded', String(open));
  if (open) {
    renderNotes();
    $('notif-panel').querySelector('button')?.focus();
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('notif-panel').hidden) {
    closeNotes();
    $('bell').focus();
  }
});
document.addEventListener('click', (e) => {
  if (!$('notif-panel').hidden && !e.target.closest('#notif-panel, #bell')) closeNotes();
});
$('notif-panel').addEventListener('click', async (e) => {
  if (!e.target.closest('[data-seen-all]')) return;
  await api('seen', {}).catch((err) => toast(err.message));
  refresh(true);
});
async function seen(order) {
  if (!data.notifications.some((n) => n.order === order && !n.readAt)) return;
  await api('seen', { order }).catch(() => {});
  refresh(true);
}

// ---------- info-bulles des graphiques ----------
function showTip(el) {
  const tip = $('tip');
  tip.innerHTML = el.dataset.tip;
  tip.hidden = false;
  const r = el.getBoundingClientRect();
  const w = tip.offsetWidth;
  tip.style.left = `${Math.min(innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2))}px`;
  tip.style.top = `${Math.max(8, r.top - tip.offsetHeight - 8)}px`;
}
document.addEventListener('pointerover', (e) => {
  const el = e.target.closest('[data-tip]');
  if (el) showTip(el);
  else $('tip').hidden = true;
});
document.addEventListener('focusin', (e) => {
  const el = e.target.closest('[data-tip]');
  if (el) showTip(el);
  else $('tip').hidden = true;
});
addEventListener('scroll', () => ($('tip').hidden = true), { passive: true });

// ---------- tableau de bord ----------
/** Chiffres d'un ensemble d'emplacements et des réservations qui les contiennent. */
function figures(stands, orders) {
  const ids = new Set(stands.map((s) => s.id));
  const mine = orders.filter((o) => o.stands.some((s) => ids.has(s.id)));
  const value = (o) => o.stands.filter((s) => ids.has(s.id)).reduce((n, s) => n + s.price, 0);
  const share = (o) => (o.amount ? (o.paidSum * value(o)) / o.amount : 0); // part payée de ces emplacements
  const by = (...st) => mine.filter((o) => st.includes(o.status));
  const count = (list) => list.reduce((n, o) => n + o.stands.filter((x) => ids.has(x.id)).length, 0);
  const active = by(...ACTIVE);
  return {
    stands: stands.length,
    free: stands.filter((s) => s.state === 'free').length,
    reserved: stands.filter((s) => s.state === 'reserved').length,
    todo: by('new').length,
    contacted: by('contacted').length,
    confirmed: by('confirmed').length,
    deposit: by('deposit').length,
    paid: by('paid').length,
    withdrawn: by('withdrawn').length,
    expired: by('expired').length,
    active: active.length,
    booked: active.reduce((n, o) => n + value(o), 0),
    cashed: Math.round(active.reduce((n, o) => n + share(o), 0)),
    standsPaid: count(by('paid')),
    standsDeposit: count(by('deposit')),
    standsWaiting: count(by(...RUNNING)),
    soldStands: count(by('confirmed', 'deposit', 'paid')),
    activeStands: count(active),
  };
}
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const rate = (a, b) => (!b ? '—' : a && !pct(a, b) ? '< 1 %' : `${pct(a, b)} %`);
const money = (n) => (n >= 1e6 ? `${(n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M FCFA` : formatPrice(n));

function skeleton() {
  return `<div class="bento">${'<div class="card sk span-12"></div><div class="card sk span-3"></div>'.repeat(1)}<div class="card sk span-3"></div><div class="card sk span-3"></div><div class="card sk span-3"></div><div class="card sk span-7 tall"></div><div class="card sk span-5 tall"></div></div>`;
}

/** Barre de progression étiquetée. */
const meter = (value, max, label, tone = '') => `<div class="meter ${tone}" role="meter" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${value}" aria-label="${label}"><span style="width:${Math.min(100, pct(value, max))}%"></span></div>`;

function kpiCard({ label, value, sub = '', tone = '', bar = '', go = '', tint = '' }) {
  return `<div class="card kpi ${tint}${tone ? ` tone-${tone}` : ''}">
    <p class="kpi-label">${label}</p>
    <strong class="num">${value}</strong>
    ${bar}
    ${sub ? `<p class="kpi-sub">${sub}</p>` : ''}
    ${go}
  </div>`;
}

/** Réservations d'emplacements par jour sur 30 jours : courbe, moyenne et pic annotés. */
function lineChart(orders) {
  const days = 30;
  const today = new Date(now());
  today.setHours(0, 0, 0, 0);
  const start = today.getTime() - (days - 1) * DAY;
  const n = Array(days).fill(0);
  for (const o of orders) {
    const i = Math.floor((new Date(o.createdAt).setHours(0, 0, 0, 0) - start) / DAY);
    if (i >= 0 && i < days) n[i]++;
  }
  const total = n.reduce((a, b) => a + b, 0);
  if (!total) return '<p class="empty">Aucune réservation d’emplacement sur les 30 derniers jours. La courbe apparaîtra avec la première.</p>';
  const W = 640;
  const H = 210;
  const P = { l: 34, r: 74, t: 22, b: 28 };
  const max = Math.max(2, ...n);
  const x = (i) => P.l + (i * (W - P.l - P.r)) / (days - 1);
  const y = (v) => H - P.b - (v * (H - P.t - P.b)) / max;
  const date = (i) => new Date(start + i * DAY).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  const pts = n.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  const avg = total / days;
  const peak = n.indexOf(Math.max(...n));
  const ticks = [0, Math.round(max / 2), max].filter((v, i, a) => a.indexOf(v) === i);
  const step = (W - P.l - P.r) / (days - 1);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Réservations d’emplacements par jour : ${total} en 30 jours, pic de ${n[peak]} le ${date(peak)}.">
    ${ticks.map((v) => `<line class="grid" x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${P.l - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
    <path class="area" d="M${x(0)},${y(0)} L${pts.join(' L')} L${x(days - 1)},${y(0)} Z"/>
    <polyline class="line" pathLength="1" points="${pts.join(' ')}"/>
    <line class="ref" x1="${P.l}" x2="${W - P.r}" y1="${y(avg)}" y2="${y(avg)}"/>
    <text class="note" x="${P.l + 6}" y="${y(avg) - 6}">moyenne ${avg.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}/j</text>
    <circle class="dot" cx="${x(peak)}" cy="${y(n[peak])}" r="5"/>
    <text class="note strong" x="${Math.min(x(peak), W - P.r - 60)}" y="${y(n[peak]) - 10}" text-anchor="middle">pic : ${n[peak]} le ${date(peak)}</text>
    ${peak === days - 1 ? '' : `<circle class="dot" cx="${x(days - 1)}" cy="${y(n[days - 1])}" r="4"/>`}
    <text class="note" x="${x(days - 1) + 8}" y="${y(n[days - 1]) - 8}">${n[days - 1]} aujourd’hui</text>
    ${[0, 14, days - 1].map((i) => `<text class="axis" x="${x(i)}" y="${H - 8}" text-anchor="${i ? (i === days - 1 ? 'end' : 'middle') : 'start'}">${date(i)}</text>`).join('')}
    ${n.map((v, i) => `<rect class="hit" x="${x(i) - step / 2}" y="${P.t}" width="${step}" height="${H - P.t - P.b}" data-tip="<b>${date(i)}</b><br>${plural(v, 'réservation')}"/>`).join('')}
  </svg>
  <p class="chart-note">${plural(total, 'réservation')} en 30 jours. La ligne pointillée montre la moyenne par jour.</p>`;
}

/** Jauge segmentée du remplissage : soldé, acompte, réservé non payé, puis libre. */
function gauge(f) {
  const N = 40;
  const R = 88;
  const cx = 110;
  const cy = 108;
  const total = Math.max(1, f.stands);
  const cut = [f.standsPaid, f.standsPaid + f.standsDeposit, f.activeStands].map((v) => (v / total) * N);
  const kind = (i) => (i < cut[0] ? 'paid' : i < cut[1] ? 'deposit' : i < cut[2] ? 'waiting' : 'free');
  const segs = Array.from({ length: N }, (_, i) => {
    const a = Math.PI * (1.1 - (1.2 * i) / (N - 1)); // de gauche à droite sur 216°
    const [c, sn] = [Math.cos(a), Math.sin(a)];
    return `<line class="gseg ${kind(i)}" style="--i:${i}" x1="${(cx + c * (R - 16)).toFixed(1)}" y1="${(cy - sn * (R - 16)).toFixed(1)}" x2="${(cx + c * R).toFixed(1)}" y2="${(cy - sn * R).toFixed(1)}"/>`;
  }).join('');
  const chip = (k, label, v) => `<li><i class="sw ${k}"></i>${label} <b class="num">${v}</b></li>`;
  return `<div class="gauge"><svg viewBox="0 0 220 150" role="img" aria-label="Remplissage : ${rate(f.activeStands, f.stands)} des emplacements réservés, dont ${f.standsPaid} soldés et ${f.standsDeposit} avec acompte.">${segs}
      <text class="g-big" x="${cx}" y="${cy - 4}" text-anchor="middle">${rate(f.activeStands, f.stands)}</text>
      <text class="g-small" x="${cx}" y="${cy + 18}" text-anchor="middle">${f.activeStands} sur ${f.stands} réservés</text></svg>
    <ul class="pills">${chip('paid', 'Soldés', f.standsPaid)}${chip('deposit', 'Acompte', f.standsDeposit)}${chip('waiting', 'Non payés', f.standsWaiting)}${chip('free', 'Libres', f.free)}</ul></div>`;
}

const days = (orders, from, n) => {
  const out = Array(n).fill(0);
  for (const o of orders) {
    const i = Math.floor((new Date(o.createdAt).setHours(0, 0, 0, 0) - from) / DAY);
    if (i >= 0 && i < n) out[i]++;
  }
  return out;
};

/** 7 derniers jours en barres arrondies : aujourd'hui en vert, le jour le plus fort en foncé. */
function weekPills(orders) {
  const today = new Date(now()).setHours(0, 0, 0, 0);
  const from = today - 6 * DAY;
  const n = days(orders, from, 7);
  const max = Math.max(1, ...n);
  const peak = n.indexOf(Math.max(...n));
  const total = n.reduce((a, b) => a + b, 0);
  return `<div class="week" role="img" aria-label="Réservations des 7 derniers jours : ${n.join(', ')}. Total ${total}.">${n
    .map((v, i) => {
      const d = new Date(from + i * DAY);
      const label = d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '');
      const cls = i === 6 ? 'today' : v && i === peak ? 'peak' : '';
      return `<div class="wcol"><span class="wval num">${v}</span><span class="wtrack"><span class="wbar ${cls}" style="--h:${Math.max(14, (v / max) * 100)}%;--i:${i}" data-tip="<b>${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</b><br>${plural(v, 'réservation')}" tabindex="0"></span></span><span class="wday">${label}</span></div>`;
    })
    .join('')}</div><p class="chart-note"><b class="num">${total}</b> cette semaine · vert : aujourd’hui${total ? ' · foncé : le jour le plus fort' : ''}</p>`;
}

/** Calendrier du mois : jours avec réservations en pastille, nombre en point. */
function calendar(orders) {
  const base = new Date(now());
  const first = new Date(base.getFullYear(), base.getMonth() + view.cal, 1);
  const count = days(orders, first.getTime(), 31);
  const len = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7;
  const todayKey = new Date(now()).toDateString();
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push('<span class="cday out"></span>');
  for (let d = 1; d <= len; d++) {
    const v = count[d - 1];
    const date = new Date(first.getFullYear(), first.getMonth(), d);
    const prev = d > 1 && count[d - 2];
    const next = d < len && count[d];
    const col = (lead + d - 1) % 7;
    const cls = [v ? 'on' : '', v && prev && col ? 'join-l' : '', v && next && col < 6 ? 'join-r' : '', date.toDateString() === todayKey ? 'today' : ''].join(' ');
    cells.push(`<span class="cday ${cls}"${v ? ` data-tip="<b>${date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}</b><br>${plural(v, 'réservation')}" tabindex="0"` : ''}><span class="num">${d}</span>${v > 1 ? `<i>${v}</i>` : ''}</span>`);
  }
  const title = first.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  return `<div class="cal"><div class="cal-head"><button class="round" data-cal="-1" aria-label="Mois précédent"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7 1.4-1.4L10.8 12l5.6-5.6Z"/></svg></button><b>${title[0].toUpperCase() + title.slice(1)}</b><button class="round" data-cal="1" aria-label="Mois suivant"${view.cal >= 0 ? ' disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7-1.4-1.4 5.6-5.6-5.6-5.6Z"/></svg></button></div>
    <div class="cal-grid" role="img" aria-label="${title} : ${plural(count.slice(0, len).reduce((a, b) => a + b, 0), 'réservation')}">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((x) => `<span class="cwd">${x}</span>`).join('')}${cells.join('')}</div>
    <p class="chart-note">En vert : jours avec au moins une réservation. Le chiffre indique plusieurs réservations.</p></div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cal]');
  if (!b || !data) return;
  view.cal = Math.min(0, view.cal + Number(b.dataset.cal));
  renderDash();
});

const SERIES = [
  ['paid', 'Soldé', 'standsPaid'],
  ['deposit', 'Acompte versé', 'standsDeposit'],
  ['waiting', 'Réservé, non payé', 'standsWaiting'],
];
const legend = () => `<ul class="legend">${SERIES.map(([k, l]) => `<li><i class="sw ${k}"></i>${l}</li>`).join('')}<li><i class="sw free"></i>Libre</li></ul>`;

/** Occupation par espace : barres empilées soldé / acompte / réservé, le reste libre ; taux écrit au bout. */
function spaceBars(groups) {
  if (!groups.length) return '<p class="empty">Aucun emplacement ne vous est encore confié. Le superadmin vous les attribue.</p>';
  return `${legend()}<ul class="hbars">${groups
    .map(({ sec, g }) => {
      const seg = SERIES.map(([k, l, key]) => (g[key] ? `<span class="seg ${k}" style="flex:${g[key]}" data-tip="<b>${sec.short}</b><br>${l} : ${plural(g[key], 'emplacement')}" tabindex="0"></span>` : '')).join('');
      const freeN = Math.max(0, g.stands - g.activeStands);
      return `<li><span class="hb-label">${dot(sec.id)}${sec.short}</span><span class="track">${seg}${freeN ? `<span class="seg free" style="flex:${freeN}" data-tip="<b>${sec.short}</b><br>Libre ou retiré : ${freeN}"></span>` : ''}</span><span class="hb-value num"><b>${rate(g.activeStands, g.stands)}</b> ${g.activeStands}/${g.stands}</span></li>`;
    })
    .join('')}</ul>`;
}

/** Barres simples, une seule couleur, valeur écrite au bout. */
function simpleBars(rows, fmt = (v) => v) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return `<ul class="hbars single">${rows.map(([label, v, tip]) => `<li><span class="hb-label">${label}</span><span class="track">${v ? `<span class="seg one" style="width:${Math.max(2, (v / max) * 100)}%" data-tip="${tip ?? `<b>${label}</b><br>${fmt(v)}`}"></span>` : ''}</span><span class="hb-value num">${fmt(v)}</span></li>`).join('')}</ul>`;
}

function renderDash() {
  $('dash').removeAttribute('aria-busy');
  const f = figures(data.stands, data.orders);
  const exhibitors = data.orders.filter((o) => o.stands.length);
  const active = exhibitors.filter((o) => ACTIVE.includes(o.status));
  const urgent = exhibitors.filter((o) => countdown(o)?.ms < 2 * DAY).sort((a, b) => Date.parse(a.releaseAt) - Date.parse(b.releaseAt));
  const todo = exhibitors.filter((o) => o.status === 'new');
  const refundList = refunds().filter((o) => o.refund === 'pending');
  const toRefund = refundList.reduce((n, o) => n + o.paidSum, 0);
  const rest = f.booked - f.cashed;
  const week = (from, to) => exhibitors.filter((o) => now() - Date.parse(o.createdAt) >= from * DAY && now() - Date.parse(o.createdAt) < to * DAY).length;
  const [thisWeek, lastWeek] = [week(0, 7), week(7, 14)];

  // résumé en phrases, calculé par règles fixes
  const lines = [];
  if (todo.length) lines.push(`<b>${plural(todo.length, 'réservation attend', 'réservations attendent')} un premier appel.</b> <button class="link" data-go="orders" data-filter="new">Les voir</button>`);
  if (urgent.length) lines.push(`<b>${plural(urgent.length, 'délai de déblocage expire', 'délais de déblocage expirent')} dans moins de 48 h</b> : ${urgent.slice(0, 3).map((o) => `${esc(who(o))} (${countdown(o).text})`).join(', ')}${urgent.length > 3 ? '…' : ''}. Sans acompte, leurs emplacements seront remis en vente.`);
  if (refundList.length) lines.push(`${plural(refundList.length, 'remboursement', 'remboursements')} en cours, ${formatPrice(toRefund)} à rendre. <button class="link" data-go="refunds">Suivre</button>`);
  lines.push(`${rate(f.activeStands, f.stands)} des ${plural(f.stands, 'emplacement')} ${isSuper() ? 'sont' : 'qui vous sont confiés sont'} réservés. ${money(f.cashed)} encaissés sur ${money(f.booked)} réservés${rest > 0 ? `, ${money(rest)} restent à encaisser` : ''}.`);
  if (thisWeek || lastWeek) lines.push(`${plural(thisWeek, 'nouvelle réservation', 'nouvelles réservations')} ces 7 derniers jours${lastWeek ? `, contre ${lastWeek} la semaine précédente` : ''}.`);
  if (!todo.length && !urgent.length && !refundList.length) lines.unshift('<b>Rien d’urgent pour l’instant.</b>');
  const hello = new Date(now()).getHours() < 18 ? 'Bonjour' : 'Bonsoir';

  // ce qui presse
  const queue = [...urgent, ...todo.filter((o) => !urgent.includes(o))].slice(0, 6);
  const todoList = queue.length
    ? `<ul class="todo">${queue
        .map((o) => {
          const c = countdown(o);
          return `<li><button data-key="q-${o.id}" data-open="${o.id}"><span><strong>${esc(who(o))}</strong><small>${o.code} · ${o.stands.map((s) => s.id).join(', ')}</small></span><span class="todo-end">${statusChip(o)}${c ? timer(o) : ''}</span></button></li>`;
        })
        .join('')}</ul>`
    : '<p class="empty ok-empty">Tout est à jour : aucune réservation à appeler, aucun délai proche.</p>';

  // occupation par espace
  const groups = Object.values(SECTORS)
    .map((sec) => ({ sec, st: data.stands.filter((s) => s.sector === sec.id) }))
    .filter((x) => x.st.length)
    .map(({ sec, st }) => ({ sec, st, g: figures(st, data.orders) }));

  // paiements par canal
  const byMethod = {};
  for (const o of active) for (const p of o.payments) byMethod[p.method] = (byMethod[p.method] ?? 0) + p.amount;
  const methods = Object.entries(byMethod).sort((a, b) => b[1] - a[1]);

  // entonnoir des états
  const funnel = [
    ['À contacter', f.todo],
    ['Contacté', f.contacted],
    ['Confirmé', f.confirmed],
    ['Acompte', f.deposit],
    ['Soldé', f.paid],
  ];
  const lost = f.withdrawn + f.expired;

  // détail replié
  let team = '';
  if (isSuper()) {
    const users = data.accounts.filter((a) => a.role === 'user');
    team = `<details class="card span-12 more"><summary><h2>Performances de l’équipe</h2><small>${plural(users.length, 'commercial', 'commerciaux')} · taux de vente, montants réservés et encaissés</small></summary>
      ${users.length ? `<div class="scroll"><table class="grid"><thead><tr><th>Commercial</th><th>Emplacements</th><th>À contacter</th><th>Acomptes</th><th>Soldés</th><th>Désistés</th><th>Taux de vente</th><th>Réservé</th><th>Encaissé</th></tr></thead><tbody>
      ${users
        .map((a) => {
          const g = figures(data.stands.filter((s) => s.assignedTo === a.id), data.orders);
          return `<tr><td><b>${esc(a.name)}</b><small>${esc(a.id)}${a.active ? '' : ' · désactivé'}</small></td><td class="num">${g.stands}</td><td class="num">${g.todo}</td><td class="num">${g.deposit}</td><td class="num">${g.paid}</td><td class="num">${g.withdrawn}</td><td><span class="cell-meter">${meter(g.activeStands, g.stands, `Taux de vente de ${a.name}`)}<span class="num">${rate(g.activeStands, g.stands)}</span></span></td><td class="num">${formatPrice(g.booked)}</td><td class="num">${formatPrice(g.cashed)}</td></tr>`;
        })
        .join('')}</tbody></table></div>` : '<p class="empty">Aucun commercial pour l’instant. <button class="link" data-go="team">Créer un commercial</button></p>'}
    </details>`;
  }
  const spaces = `<details class="card span-12 more"><summary><h2>${isSuper() ? 'Détail par espace' : 'Détail de mes espaces'}</h2><small>Tableau des emplacements, réservations et montants</small></summary>
    ${groups.length ? `<div class="scroll"><table class="grid"><thead><tr><th>Espace</th>${isSuper() ? '<th>Commerciaux</th>' : ''}<th>Emplacements</th><th>Libres</th><th>Non payés</th><th>Acompte</th><th>Soldés</th><th>Réservé</th><th>Encaissé</th></tr></thead><tbody>${groups
      .map(({ sec, st, g }) => {
        const names = [...new Set(st.map((s) => s.assignedTo).filter(Boolean))].map(nameOf).join(', ');
        return `<tr><td><b>${sec.short}</b></td>${isSuper() ? `<td>${names ? esc(names) : '<small>Non attribué</small>'}</td>` : ''}<td class="num">${g.stands}</td><td class="num">${g.free}</td><td class="num">${g.standsWaiting}</td><td class="num">${g.standsDeposit}</td><td class="num">${g.standsPaid}</td><td class="num">${formatPrice(g.booked)}</td><td class="num">${formatPrice(g.cashed)}</td></tr>`;
      })
      .join('')}</tbody></table></div>` : '<p class="empty">Aucun emplacement.</p>'}
  </details>`;
  let visitors = '';
  if (isSuper()) {
    const v = data.orders.filter((o) => kindOf(o) === 'entries');
    const paid = v.filter((o) => o.status === 'paid');
    const tickets = paid.reduce((n, o) => n + o.entries.reduce((k, e) => k + e.qty, 0), 0);
    const direct = data.orders.filter((o) => o.channel === 'direct' && ACTIVE.includes(o.status));
    visitors = `<details class="card span-12 more"><summary><h2>Visiteurs et hors ventes</h2><small>${plural(tickets, 'entrée payée', 'entrées payées')} · ${plural(direct.length, 'vente directe', 'ventes directes')}</small></summary>
      <div class="two">
        <div class="mini tint-blue"><p class="kpi-label">Entrées visiteurs payées</p><strong class="num">${tickets}</strong><p class="kpi-sub">${formatPrice(paid.reduce((n, o) => n + o.amount, 0))} · ${plural(v.length - paid.length, 'commande non aboutie', 'commandes non abouties')}</p></div>
        <div class="mini tint-amber"><p class="kpi-label">Hors ventes</p><strong class="num">${direct.length}</strong><p class="kpi-sub">${formatPrice(direct.reduce((n, o) => n + o.amount, 0))} · <button class="link" data-go="direct">Vendre directement</button></p></div>
      </div></details>`;
  }

  fill(
    $('dash'),
    `<div class="bento">
      <article class="card summary span-12 tint-green" aria-labelledby="sum-title">
        <div class="summary-head"><h2 id="sum-title">${hello} ${esc(data.me.name.split(' ')[0])}, voici l’essentiel</h2>
          <p class="source" title="Phrases calculées par des règles fixes, sans intelligence artificielle">Résumé automatique · calculé à partir de ${plural(exhibitors.length, 'réservation')} d’emplacement${isSuper() ? '' : ' de vos espaces'} · ${hour(lastSync ?? now())}</p></div>
        <ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>
      </article>

      ${kpiCard({ label: 'À traiter', value: todo.length + urgent.length, tone: todo.length + urgent.length ? 'warn' : 'good', sub: `${plural(todo.length, 'à contacter', 'à contacter')} · ${plural(urgent.length, 'délai', 'délais')} &lt; 48 h`, go: '<button class="link" data-go="orders" data-filter="todo">Ouvrir la liste</button>', tint: 'span-3' })}
      ${kpiCard({ label: 'Emplacements réservés', value: rate(f.activeStands, f.stands), bar: meter(f.activeStands, f.stands, 'Emplacements réservés'), sub: `${f.activeStands} sur ${f.stands} · ${f.free} libres`, tint: 'span-3' })}
      ${kpiCard({ label: 'Montant réservé', value: money(f.booked), sub: `${plural(f.active, 'réservation active', 'réservations actives')}`, tint: 'span-3' })}
      ${kpiCard({ label: 'Encaissé', value: money(f.cashed), bar: meter(f.cashed, f.booked, 'Part encaissée', 'good'), sub: rest > 0 ? `${rate(f.cashed, f.booked)} du réservé · reste ${money(rest)}` : 'Tout est encaissé', tint: 'span-3' })}

      <article class="card span-4 tint-amber">
        <div class="card-head"><h2>À faire maintenant</h2><small>Délais les plus proches, puis premiers appels</small></div>
        ${todoList}
      </article>
      <article class="card span-4">
        <div class="card-head"><h2>Remplissage</h2><small>Emplacements ${isSuper() ? 'du salon' : 'qui vous sont confiés'}, selon le paiement</small></div>
        ${gauge(f)}
      </article>
      <article class="card span-4">
        <div class="card-head"><h2>7 derniers jours</h2><small>Nouvelles réservations d’emplacements</small></div>
        ${weekPills(exhibitors)}
      </article>

      <article class="card span-7">
        <div class="card-head"><h2>Réservations des 30 derniers jours</h2><small>Emplacements, tous canaux</small></div>
        ${lineChart(exhibitors)}
      </article>
      <article class="card span-5">
        <div class="card-head"><h2>Calendrier des réservations</h2><small>Jour par jour</small></div>
        ${calendar(exhibitors)}
      </article>

      <article class="card span-7">
        <div class="card-head"><h2>Occupation par espace</h2><small>Part des emplacements réservés, selon le paiement</small></div>
        ${spaceBars(groups)}
      </article>
      <article class="card span-5 tint-blue">
        <div class="card-head"><h2>Où en sont les réservations</h2><small>Réservations actives, par étape</small></div>
        ${f.active ? simpleBars(funnel) : '<p class="empty">Aucune réservation active.</p>'}
        ${lost ? `<p class="chart-note">Hors de la vente : ${plural(f.withdrawn, 'désistement')}, ${plural(f.expired, 'délai dépassé', 'délais dépassés')}.</p>` : ''}
        <h3>Encaissements par canal</h3>
        ${methods.length ? simpleBars(methods.map(([m, v]) => [PAY[m] ?? m, v]), formatPrice) : '<p class="empty">Aucun paiement enregistré pour l’instant.</p>'}
      </article>

      ${team}
      ${spaces}
      ${visitors}
    </div>`,
  );
}

// ---------- réservations ----------
const FILTERS = { todo: 'À traiter', new: STATUS.new, contacted: STATUS.contacted, confirmed: STATUS.confirmed, deposit: STATUS.deposit, paid: STATUS.paid, withdrawn: STATUS.withdrawn, expired: STATUS.expired, cancelled: STATUS.cancelled, all: 'Toutes' };
const inFilter = (o, f) => f === 'all' || (f === 'todo' ? o.status === 'new' || countdown(o)?.ms < 2 * DAY : o.status === f);

const ORDER_GROUPS = [
  ['Priorité', ['todo', 'all']],
  ['Suivi', ['new', 'contacted', 'confirmed']],
  ['Paiement', ['deposit', 'paid']],
  ['Sorties', ['withdrawn', 'expired', 'cancelled']],
];
const fgroup = (label, html) => `<div class="fgroup"><span class="flabel">${label}</span><div class="chips" role="group" aria-label="${label}">${html}</div></div>`;

function renderOrders() {
  const kinds = isSuper() ? KINDS : null;
  const base = data.orders.filter((o) => view.orderKind === 'all' || kindOf(o) === view.orderKind);
  const counts = { ...count(base, 'status'), todo: base.filter((o) => inFilter(o, 'todo')).length };
  fill(
    $('order-filter'),
    ORDER_GROUPS.map(([label, ids]) => fgroup(label, chips(counts, Object.fromEntries(ids.map((id) => [id, FILTERS[id]])), view.orderFilter))).join(''),
  );
  $('order-kind').hidden = !kinds;
  if (kinds) fill($('order-kind'), chips(count(data.orders.map((o) => ({ k: kindOf(o) })), 'k'), kinds, view.orderKind, 'k'));
  const q = fold($('order-search').value.trim());
  const list = base
    .filter((o) => (q ? fold([o.code, o.first, o.last, o.company, o.email, o.phone, ...o.stands.map((s) => s.id)].join(' ')).includes(q) : inFilter(o, view.orderFilter)))
    .sort((a, b) => (view.orderFilter === 'todo' ? (Date.parse(a.releaseAt ?? 0) || 9e15) - (Date.parse(b.releaseAt ?? 0) || 9e15) : 0));
  const what = (o) => [o.stands.map((s) => s.id).join(', '), o.entries.length && plural(o.entries.reduce((n, x) => n + x.qty, 0), 'entrée')].filter(Boolean).join(' + ');
  fill(
    $('order-list'),
    list
      .map(
        (o) => `<li><button data-key="${o.id}" data-order="${o.id}" aria-pressed="${o.id === view.order}">
      <span><strong>${esc(who(o))}</strong><small>${o.company ? `${esc(o.first)} ${esc(o.last)}` : 'Visiteur'}${o.channel === 'direct' ? ' · hors vente' : ''} · ${o.code}</small></span>
      <span>${what(o)}<small class="num">${formatPrice(o.amount)}${o.paidSum && o.paidSum < o.amount ? ` · payé ${formatPrice(o.paidSum)}` : ''}${isSuper() && o.stands.length ? ` · ${esc(owners(o))}` : ''}</small></span>
      <span class="end">${statusChip(o)}${timer(o) || `<small>${when(o.createdAt)}</small>`}</span></button></li>`,
      )
      .join('') || `<li class="empty">${q ? 'Aucune réservation ne correspond.' : data.orders.length ? 'Rien dans cette liste.' : 'Aucune réservation pour l’instant.'}</li>`,
  );
  renderOrder();
}

const HISTORY = (ev) => {
  const [a, b] = ev.action.split(':');
  if (a === 'declared') return `l’exposant choisit ${PAY[b]}`;
  if (a === 'deposit') return `acompte de ${formatPrice(Number(b))}`;
  if (a === 'paid' && b) return `solde de ${formatPrice(Number(b))}`;
  if (a === 'refund') return b === 'done' ? 'remboursé' : 'remboursement en cours';
  if (a === 'direct') return 'vente directe';
  if (a === 'cinetpay_orphan') return `paiement CinetPay de ${formatPrice(Number(b))} reçu mais non rattaché : réservation plus payable, à régler (remboursement ou rattachement)`;
  if (a === 'expired') return 'délai de déblocage dépassé, emplacements remis en vente';
  return STATUS[a] ?? a;
};
const MAIL_KIND = { booked: 'Réservation', payment: 'Lien de paiement', paid: 'Reçu des entrées', deposit: 'Acompte', balance: 'Solde', withdrawn: 'Désistement' };
const MAIL_TO = { client: 'client', seller: 'commercial', admin: 'superadmin' };
const localInput = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);

function renderOrder() {
  const box = $('order-detail');
  const o = data.orders.find((x) => x.id === view.order);
  box.hidden = !o;
  if (!o || box.contains(document.activeElement) && document.activeElement.matches('textarea, input, select')) return; // saisie en cours
  const visitor = kindOf(o) === 'entries';
  const rest = o.amount - o.paidSum;
  const payable = !visitor && ['new', 'contacted', 'confirmed', 'deposit'].includes(o.status);
  const off = ['withdrawn', 'expired', 'cancelled'].includes(o.status);
  const c = countdown(o);
  const mail = (m) => `${MAIL_KIND[m.kind]} → ${MAIL_TO[m.to]}${m.account ? ` (${esc(nameOf(m.account))})` : ''} : ${m.sent ? `envoyé le ${when(m.sent)}` : esc(m.error || 'en attente')}`;

  let steps = '';
  if (!visitor && !off && !o.paidSum)
    steps = `<div class="block"><h3>Étape</h3><div class="steps" role="group" aria-label="Étape">${['new', 'contacted', 'confirmed']
      .map((id) => `<button data-key="s-${id}" data-status="${id}" aria-pressed="${id === o.status}">${STATUS[id]}</button>`)
      .join('')}</div>${o.status !== 'confirmed' ? '<p class="hint">Après votre appel, passez à « Confirmé » : l’exposant reçoit son lien de paiement par mail.</p>' : ''}</div>`;

  let deadline = '';
  if (c)
    deadline = `<div class="block deadline ${c.level}"><p class="kpi-label">Délai de déblocage à la vente</p><strong class="num">${c.text}</strong>
      <p>Jusqu’au ${when(o.releaseAt)}. Sans acompte ni solde à cette date, les emplacements sont remis en vente.</p></div>`;
  else if (!visitor && ['deposit', 'paid'].includes(o.status)) deadline = '<p class="okbox">Délai de déblocage arrêté : le client a payé.</p>';

  let pay = '';
  if (visitor) pay = o.status === 'paid' ? `<p class="okbox">Payé en ligne${o.payMethod ? ` par ${PAY[o.payMethod]}` : ''} le ${when(o.paidAt)}.</p>` : '<p class="warnbox">Paiement non abouti : le visiteur n’a pas terminé.</p>';
  else {
    const list = o.payments.map((p) => `<tr><td>${PAY[p.method]}<small>${when(p.at)}${p.account ? ` · ${esc(nameOf(p.account))}` : ''}</small></td><td class="num">${formatPrice(p.amount)}</td></tr>`).join('');
    pay = `<div class="block"><h3>Paiement</h3>
      ${meter(o.paidSum, o.amount, 'Part payée', 'good')}
      <dl class="sums"><div><dt>Total</dt><dd class="num">${formatPrice(o.amount)}</dd></div><div><dt>Payé</dt><dd class="num">${formatPrice(o.paidSum)}</dd></div><div><dt>Reste à solder</dt><dd class="num">${formatPrice(Math.max(0, rest))}</dd></div></dl>
      ${list ? `<table>${list}</table>` : ''}
      ${o.payDeclaredAt && payable ? `<p class="hint">L’exposant a indiqué payer par <b>${PAY[o.payMethod]}</b> (${when(o.payDeclaredAt)}).</p>` : ''}
      ${payable ? `<form class="pay-form" data-pay>
        <h4>Enregistrer un paiement reçu</h4>
        <div class="two">
          <label>Montant <span class="unit"><input name="amount" type="number" min="1" max="${rest}" step="1" value="${rest}" required /> FCFA</span></label>
          <label>Canal <select name="method" required>${Object.entries(PAY).filter(([k]) => k !== 'card' && k !== 'cinetpay').map(([k, l]) => `<option value="${k}"${k === o.payMethod ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
          <label>Date et heure <input name="at" type="datetime-local" max="${localInput()}" value="${localInput()}" required /></label>
        </div>
        <p class="hint">Moins que le reste : <b>acompte</b>, le délai s’arrête. Le reste entier : <b>soldé</b>. Le client, son commercial et le superadmin reçoivent un mail.</p>
        <button class="primary" data-key="pay">Enregistrer le paiement</button>
      </form>` : ''}
    </div>`;
  }

  let refund = '';
  if (o.status === 'withdrawn' && o.paidSum)
    refund = `<div class="block refund"><h3>Procédure de remboursement</h3><p>${formatPrice(o.paidSum)} à rendre au client.</p>
      <div class="steps" role="group" aria-label="Remboursement">${Object.entries(REFUND).map(([k, l]) => `<button data-key="r-${k}" data-refund="${k}" aria-pressed="${o.refund === k}">${l}</button>`).join('')}</div>
      ${o.refundAt ? `<p class="hint">Remboursé le ${when(o.refundAt)}.</p>` : ''}</div>`;

  const exits = [];
  if (!visitor && ACTIVE.includes(o.status)) exits.push(`<button class="danger" data-key="withdraw" data-status="withdrawn">Le client se désiste</button>`);
  if (!visitor && ACTIVE.includes(o.status) && !o.paidSum) exits.push(`<button class="plain" data-key="cancel" data-status="cancelled">Annuler (erreur, doublon)</button>`);
  if (!visitor && off && !o.paidSum) exits.push(`<button class="ghost" data-key="back" data-status="contacted">Remettre en cours</button><small>Reprend les emplacements s’ils sont encore libres, avec un nouveau délai de 7 jours.</small>`);

  let team = '';
  if (o.stands.length && o.quota != null) {
    const teamUrl = o.teamToken && `${import.meta.env.VITE_SITE_URL || `${location.protocol}//${location.hostname}:5176`}/exposants/equipe?t=${o.teamToken}`;
    team = `<div class="block team-block"><h3>Équipe</h3>
      <p><b class="num">${o.members}/${o.quota}</b> badge${o.quota > 1 ? 's' : ''} · ${o.teamAt ? `équipe validée le ${when(o.teamAt)}` : 'équipe pas encore validée'}</p>
      ${o.team.length ? `<ul class="team-list">${o.team.map((m) => `<li><b>${esc(m.first)} ${esc(m.last)}</b> <small>${esc(m.role)} · ${esc(m.phone)}</small></li>`).join('')}</ul>` : '<p class="hint">Aucun membre inscrit.</p>'}
      <div class="row">${off ? '' : '<button class="ghost" data-key="team-link" data-teamlink>Envoyer le lien d’équipe</button>'}${teamUrl ? `<button class="plain" data-key="team-copy" data-teamcopy="${esc(teamUrl)}">Copier le lien</button>` : ''}</div>
      ${isSuper() ? `<form class="extra-form" data-extra><label>Badges en plus <input name="n" type="number" min="0" max="20" step="1" value="${o.extra}" required /></label><button class="plain" data-key="extra">Enregistrer</button></form>` : ''}
    </div>`;
  }

  const link = o.payToken && `${import.meta.env.VITE_SITE_URL || `${location.protocol}//${location.hostname}:5176`}/paiement.html?t=${o.payToken}`;
  fill(
    box,
    `<div class="detail-head"><div><h2>${esc(who(o))}</h2><p>${o.company ? `${esc(o.first)} ${esc(o.last)}${o.species ? ` · ${esc(o.species)}` : ''}` : 'Visiteur'}${o.channel === 'direct' ? ' · <b>hors vente</b>' : ''}</p></div>${statusChip(o)}</div>
    <p class="hint">Réservation <b>${o.code}</b> · ${when(o.createdAt)}${o.stands.length ? ` · suivie par ${esc(owners(o))}` : ''}</p>
    <div class="contact">
      <a class="tonal" href="tel:${esc(o.phone)}">Appeler<small>${esc(o.phone)}</small></a>
      <a class="tonal" href="mailto:${encodeURIComponent(o.email)}?subject=${encodeURIComponent(`SARA 2027 : réservation ${o.code}`)}">Écrire<small>${esc(o.email)}</small></a>
    </div>
    ${exits.length ? `<div class="exits">${exits.join('')}</div>` : ''}
    ${deadline}
    ${steps}
    ${pay}
    ${refund}
    ${team}
    ${link ? `<p class="hint">Lien de paiement de l’exposant : <a href="${esc(link)}" target="_blank" rel="noopener">ouvrir</a></p>` : ''}
    <details class="more" open><summary><h3>Détail de la réservation</h3></summary>
    <table>${o.stands.map((s) => `<tr><td>${CATEGORIES[s.cat].label} ${s.id}<small>${SECTORS[s.sector]?.short ?? ''} · ${formatArea(Number(s.area))}</small></td><td class="num">${formatPrice(s.price)}</td></tr>`).join('')}
    ${o.entries.map((e) => `<tr><td>Entrée ${TICKETS.find((t) => t.id === e.type).label.toLowerCase()} × ${e.qty}<small>${dayLabel(e.day, true)}</small></td><td class="num">${formatPrice(e.price * e.qty)}</td></tr>`).join('')}
    <tr class="total"><td>Montant</td><td class="num">${formatPrice(o.amount)}</td></tr></table></details>
    <label>Note interne <textarea id="note" rows="3" maxlength="2000">${esc(o.note)}</textarea></label>
    <details class="more"><summary><h3>Historique et mails</h3></summary>
      <p class="mails">${[`${when(o.createdAt)} : réservation`, ...o.events.map((ev) => `${when(ev.at)} : ${HISTORY(ev)}${ev.account ? ` (${esc(nameOf(ev.account))})` : ''}`)].join('<br>')}</p>
      <h4>Mails</h4>
      <p class="mails">${o.mails.map(mail).join('<br>') || 'Aucun'}</p>
      ${o.mails.length ? '<button data-key="resend" data-resend class="plain">Renvoyer les mails</button>' : ''}
    </details>`,
  );
}
$('order-filter').addEventListener('click', (e) => {
  const b = e.target.closest('[data-filter]');
  if (!b) return;
  view.orderFilter = b.dataset.filter;
  $('order-search').value = '';
  renderOrders();
});
$('order-kind').addEventListener('click', (e) => {
  const b = e.target.closest('[data-filter]');
  if (!b) return;
  view.orderKind = b.dataset.filter;
  view.orderFilter = 'all';
  renderOrders();
});
$('order-search').addEventListener('input', renderOrders);
$('order-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-order]');
  if (!b) return;
  view.order = b.dataset.order;
  renderOrders();
  seen(view.order);
  if (innerWidth <= 1000) $('order-detail').scrollIntoView();
});
$('order-detail').addEventListener('click', (e) => {
  const b = e.target.closest('[data-status], [data-resend], [data-refund], [data-teamlink], [data-teamcopy]');
  const o = data.orders.find((x) => x.id === view.order);
  if (!b || !o) return;
  if ('teamlink' in b.dataset) {
    if (!confirm(`Envoyer à ${who(o)} le mail avec le lien de son formulaire d’équipe ?`)) return;
    return run(b, 'sendTeamLink', { id: o.id }, `${who(o)} : lien d’équipe envoyé par mail`);
  }
  if (b.dataset.teamcopy) return navigator.clipboard?.writeText(b.dataset.teamcopy).then(() => toast('Lien d’équipe copié.'), () => toast(b.dataset.teamcopy));
  if ('resend' in b.dataset) return run(b, 'resend', { id: o.id }, 'Renvoi terminé. Le résultat est affiché sous la réservation.');
  if (b.dataset.refund) return b.dataset.refund !== o.refund && run(b, 'refund', { id: o.id, refund: b.dataset.refund }, `${who(o)} : ${REFUND[b.dataset.refund].toLowerCase()}`);
  const { status } = b.dataset;
  if (status === o.status) return;
  const places = o.stands.map((s) => s.id).join(', ');
  if (status === 'withdrawn' && !confirm(`${who(o)} se désiste ?\n${places} : de nouveau en vente sur le site.${o.paidSum ? `\nDéjà payé : ${formatPrice(o.paidSum)}. La réservation passe en procédure de remboursement.` : ''}\nLe client, son commercial et le superadmin reçoivent un mail.`)) return;
  if (status === 'cancelled' && !confirm(`Annuler la réservation de ${who(o)} (erreur ou doublon) ?\n${places} : de nouveau en vente sur le site. Aucun mail n’est envoyé.`)) return;
  if (status === 'confirmed' && !confirm(`${who(o)} a confirmé avec vous ?\nIl reçoit maintenant par mail son lien de paiement.`)) return;
  run(b, 'status', { id: o.id, status }, `${who(o)} : ${STATUS[status].toLowerCase()}${status === 'confirmed' ? ', lien de paiement envoyé' : ''}`);
});
$('order-detail').addEventListener('submit', async (e) => {
  e.preventDefault();
  const o = data.orders.find((x) => x.id === view.order);
  if ('extra' in e.target.dataset) {
    const n = Number(e.target.elements.n.value);
    if (!Number.isInteger(n) || n < 0 || n > 20) return toast('Badges en plus : de 0 à 20.');
    return run(e.target.querySelector('button'), 'extraBadges', { id: o.id, n }, (out) => `${who(o)} : ${out.quota} badges au total`);
  }
  const f = Object.fromEntries(new FormData(e.target));
  const amount = Number(f.amount);
  const rest = o.amount - o.paidSum;
  if (!Number.isInteger(amount) || amount <= 0 || amount > rest) return toast(`Montant entre 1 et ${formatPrice(rest)}.`);
  const kind = amount === rest ? 'le solde' : 'un acompte';
  if (!confirm(`Enregistrer ${kind} de ${formatPrice(amount)} par ${PAY[f.method]} pour ${who(o)} ?\nLe client, son commercial et le superadmin reçoivent un mail.`)) return;
  document.activeElement?.blur();
  await run(e.target.querySelector('.primary'), 'pay', { id: o.id, amount, method: f.method, at: new Date(f.at).toISOString() }, (out) => `${who(o)} : ${out.status === 'paid' ? 'réservation soldée' : `acompte enregistré, reste ${formatPrice(rest - amount)}`}`);
});
$('order-detail').addEventListener('change', async (e) => {
  if (e.target.id !== 'note') return;
  await api('note', { id: view.order, note: e.target.value }).then(() => toast('Note enregistrée'), (err) => toast(err.message));
  refresh(true);
});

// ---------- remboursements ----------
function renderRefunds() {
  const all = refunds();
  const list = all.filter((o) => (o.refund ?? 'pending') === view.refund);
  const sum = (l) => l.reduce((n, o) => n + o.paidSum, 0);
  fill(
    $('refunds'),
    `<div class="head"><div><h2>Procédure de remboursement</h2><p class="hint">Clients désistés après avoir payé un acompte ou le solde.</p></div></div>
    <div class="filterbar"><div class="segmented" role="group" aria-label="État du remboursement">${Object.entries(REFUND)
      .map(([k, l]) => `<button data-key="rf-${k}" data-rf="${k}" aria-pressed="${k === view.refund}">${l} <b>${all.filter((o) => (o.refund ?? 'pending') === k).length}</b></button>`)
      .join('')}</div></div>
    <p class="total-line">${view.refund === 'pending' ? 'À rembourser' : 'Remboursé'} : <b class="num">${formatPrice(sum(list))}</b></p>
    ${list.length ? `<ul class="rows">${list
      .map(
        (o) => `<li><div class="refund-row"><span><strong>${esc(who(o))}</strong><small>${o.code} · ${o.stands.map((s) => s.id).join(', ')}${isSuper() ? ` · ${esc(owners(o))}` : ''}</small></span>
        <span class="num"><b>${formatPrice(o.paidSum)}</b><small>sur ${formatPrice(o.amount)} · ${o.payments.map((p) => PAY[p.method]).join(', ')}</small></span>
        <span class="row">${o.refund === 'done' ? `<i class="st refunded">Remboursé${o.refundAt ? ` le ${when(o.refundAt)}` : ''}</i><button class="plain" data-key="rp-${o.id}" data-set="${o.id}" data-to="pending">Remettre en cours</button>` : `<i class="st withdrawn">En cours</i><button class="primary small" data-key="rd-${o.id}" data-set="${o.id}" data-to="done">Marquer remboursé</button>`}<button class="plain" data-open="${o.id}">Voir</button></span></div></li>`,
      )
      .join('')}</ul>` : `<p class="card empty">${view.refund === 'pending' ? 'Aucun remboursement en cours.' : 'Aucun remboursement effectué pour l’instant.'}</p>`}`,
  );
}
$('refunds').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rf], [data-set]');
  if (!b) return;
  if (b.dataset.rf) {
    view.refund = b.dataset.rf;
    return renderRefunds();
  }
  const o = data.orders.find((x) => x.id === b.dataset.set);
  if (b.dataset.to === 'done' && !confirm(`Confirmer le remboursement de ${formatPrice(o.paidSum)} à ${who(o)} ?`)) return;
  run(b, 'refund', { id: o.id, refund: b.dataset.to }, `${who(o)} : ${REFUND[b.dataset.to].toLowerCase()}`);
});

// ---------- emplacements ----------
const spaceChips = (list, on, key = 'sp', withAll = true) =>
  (withAll ? `<button data-key="${key}-all" data-space="all" aria-pressed="${on === 'all'}">Tous <b>${list.length}</b></button>` : '') +
  Object.values(SECTORS)
    .map((sec) => [sec, list.filter((s) => s.sector === sec.id).length])
    .filter(([, n]) => n)
    .map(([sec, n]) => `<button data-key="${key}-${sec.id}" data-space="${sec.id}" aria-pressed="${on === sec.id}">${dot(sec.id)}${sec.short} <b>${n}</b></button>`)
    .join('');

function renderStands() {
  const inSpace = data.stands.filter((s) => view.standSpace === 'all' || s.sector === view.standSpace);
  fill($('stand-space'), spaceChips(data.stands, view.standSpace));
  fill($('stand-filter'), chips(count(inSpace, 'state'), { all: 'Tous', ...STATES }, view.standFilter));
  const short = (s) => fold(s).replace(/[\s-]/g, '');
  const q = short($('stand-search').value);
  const list = inSpace.filter((s) => (view.standFilter === 'all' || s.state === view.standFilter) && short(s.id).includes(q));
  const orderOf = (s) => s.code && data.orders.find((x) => x.code === s.code);
  const groups = Object.values(SECTORS)
    .map((sec) => [sec, list.filter((s) => s.sector === sec.id)])
    .filter(([, l]) => l.length);
  // tout ouvert quand on cherche, qu'on filtre ou qu'il n'y a qu'un espace
  const forced = q || view.standFilter !== 'all' || groups.length === 1;
  fill(
    $('stand-list'),
    groups
      .map(([sec, l]) => {
        const n = (st) => l.filter((s) => s.state === st).length;
        const open = forced || view.spacesOpen.has(sec.id) || l.some((s) => s.id === view.stand);
        return `<details class="acc" data-acc="${sec.id}" style="--c:${spaceColor(sec.id)}"${open ? ' open' : ''}>
          <summary data-key="acc-${sec.id}"><span class="acc-mark" aria-hidden="true"></span><span class="acc-title"><b>${sec.short}</b><small>${plural(l.length, 'emplacement')} · ${n('free')} ${n('free') > 1 ? 'libres' : 'libre'} · ${n('reserved')} ${n('reserved') > 1 ? 'réservés' : 'réservé'}</small></span>
          <span class="acc-bar" aria-hidden="true"><span style="width:${pct(n('reserved'), l.length)}%"></span></span><span class="num acc-rate">${rate(n('reserved'), l.length)}</span><span class="chev" aria-hidden="true"></span></summary>
          <div class="tiles">${l.map((s) => `<button class="${s.state} ${orderOf(s)?.status ?? ''}" data-key="${s.id}" data-stand="${s.id}" aria-pressed="${s.id === view.stand}">${s.id}<small>${s.state === 'reserved' && orderOf(s) ? STATUS[orderOf(s).status] : STATES[s.state]}</small>${isSuper() ? `<small class="who">${s.assignedTo ? esc(nameOf(s.assignedTo)) : '—'}</small>` : ''}</button>`).join('')}</div>
        </details>`;
      })
      .join('') || `<p class="card empty">${data.stands.length ? 'Aucun emplacement ne correspond.' : 'Aucun emplacement ne vous est encore confié.'}</p>`,
  );
  const s = data.stands.find((x) => x.id === view.stand);
  $('stand-detail').hidden = !s;
  if (!s) return;
  const o = orderOf(s);
  const blocked = s.state === 'blocked';
  let body = isSuper() ? `<p>Les clients ${blocked ? 'ne peuvent pas' : 'peuvent'} le réserver sur le site.</p><button class="primary" data-key="block" data-block="${!blocked}">${blocked ? 'Remettre en vente' : 'Retirer de la vente'}</button>` : `<p>${blocked ? 'Retiré de la vente par le superadmin.' : 'Libre : les exposants peuvent le réserver sur le site.'}</p>`;
  if (o) body = `<p>Réservé par <strong>${esc(o.first)} ${esc(o.last)}</strong>${o.company ? `, ${esc(o.company)}` : ''}.</p><p>${statusChip(o)} ${timer(o, true)}</p><button class="primary" data-open="${o.id}">Voir la réservation</button>`;
  else if (s.state === 'held') body = '<p>Un exposant est en train de le réserver.</p>';
  fill(
    $('stand-detail'),
    `<h2>${dot(s.sector)}${s.id}</h2><p>${CATEGORIES[s.cat].label} · ${SECTORS[s.sector]?.short ?? ''} · ${formatArea(Number(s.area))} · ${formatPrice(s.price)}</p>
    ${isSuper() ? `<p class="hint">Commercial : ${s.assignedTo ? esc(nameOf(s.assignedTo)) : 'aucun'}</p>` : ''}${body}`,
  );
}
$('stand-space').addEventListener('click', (e) => {
  const b = e.target.closest('[data-space]');
  if (!b) return;
  view.standSpace = b.dataset.space;
  view.standFilter = 'all';
  renderStands();
});
$('stand-filter').addEventListener('click', (e) => {
  const b = e.target.closest('[data-filter]');
  if (!b) return;
  view.standFilter = b.dataset.filter;
  renderStands();
});
$('stand-search').addEventListener('input', renderStands);
$('stand-list').addEventListener(
  'toggle',
  (e) => {
    const id = e.target.dataset?.acc;
    if (!id) return;
    if (e.target.open) view.spacesOpen.add(id);
    else view.spacesOpen.delete(id);
  },
  true,
);
$('stand-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-stand]');
  if (!b) return;
  view.stand = b.dataset.stand;
  renderStands();
  if (innerWidth <= 1000) $('stand-detail').scrollIntoView();
});
$('stand-detail').addEventListener('click', (e) => {
  const b = e.target.closest('[data-block]');
  if (!b) return;
  const blocked = b.dataset.block === 'true';
  run(b, 'block', { id: view.stand, blocked }, `${view.stand} ${blocked ? 'n’est plus en vente' : 'est de nouveau en vente'}`);
});

// ---------- équipe (superadmin) ----------
// view.team : null (liste), ou { id (null = nouveau), name, login, email, phone, stands: Set, space }
let lastPassword = null; // mot de passe provisoire à transmettre, montré une seule fois

function renderTeam() {
  const box = $('team');
  if (view.team) return renderEditor(box);
  const users = data.accounts.filter((a) => a.role === 'user');
  const spacesOf = (id) => {
    const st = data.stands.filter((s) => s.assignedTo === id);
    return Object.values(SECTORS).map((sec) => [sec.short, st.filter((s) => s.sector === sec.id).length]).filter(([, n]) => n).map(([n, k]) => `${n} : ${k}`).join(' · ');
  };
  fill(
    box,
    `
    ${lastPassword ? `<div class="card secret" role="status"><h2>Accès à transmettre à ${esc(lastPassword.name)}</h2>
      <p>Identifiant : <b>${esc(lastPassword.id)}</b><br>Mot de passe provisoire : <b class="pwd">${esc(lastPassword.password)}</b></p>
      <p class="hint">Il le remplacera à sa première connexion. Ce mot de passe ne sera plus affiché.</p>
      <div class="row"><button class="primary" data-copy>Copier les accès</button><button class="plain" data-hide>J’ai transmis les accès</button></div></div>` : ''}
    <div class="head"><div><h2>Équipe</h2><p class="hint">Chaque commercial reçoit les réservations, alertes et mails des emplacements qui lui sont confiés.</p></div><button class="primary" data-new>Nouveau commercial</button></div>
    <ul class="people">
      <li class="person card"><div><strong>${esc(data.me.name)}</strong><small>${esc(data.me.id)} · superadmin · accès à tout · mails à ${esc(data.email || 'adresse à régler')}</small></div></li>
      ${users
        .map(
          (a) => `<li class="person card${a.active ? '' : ' off'}"><div><strong>${esc(a.name)}</strong><small>${esc(a.id)}${a.active ? '' : ' · désactivé'}${a.temporary ? ' · mot de passe provisoire' : ''}</small>
          <small>${a.phone ? esc(a.phone) : 'Téléphone manquant'} · ${a.email ? esc(a.email) : 'E-mail manquant'}</small>
          <small>${spacesOf(a.id) || 'Aucun emplacement confié'}</small>
          ${!a.email ? '<p class="warnbox">Sans e-mail, il ne reçoit pas les alertes de réservation et ses clients n’ont pas son adresse.</p>' : ''}
          ${a.resetRequested ? '<p class="warnbox">Demande un nouveau mot de passe.</p>' : ''}</div>
          <div class="row"><button class="ghost" data-edit="${a.id}">Modifier</button><button class="ghost" data-reset="${a.id}">Nouveau mot de passe</button>
          <button class="plain" data-active="${a.id}" data-on="${!a.active}">${a.active ? 'Désactiver' : 'Réactiver'}</button></div></li>`,
        )
        .join('')}
    </ul>
    ${users.length ? '' : '<p class="card empty">Créez un commercial, puis confiez-lui des emplacements : il ne verra que ceux-là.</p>'}`,
  );
}

function renderEditor(box) {
  const t = view.team;
  const inSpace = data.stands.filter((s) => s.sector === t.space);
  const chosen = data.stands.filter((s) => t.stands.has(s.id));
  const summary = Object.values(SECTORS).map((sec) => [sec.short, chosen.filter((s) => s.sector === sec.id).length]).filter(([, n]) => n).map(([n, k]) => `${n} : ${k}`).join(' · ');
  const all = inSpace.length && inSpace.every((s) => t.stands.has(s.id));
  fill(
    box,
    `<div class="card editor">
      <div class="back-row"><button class="back" data-key="back" data-cancel aria-label="Annuler et revenir à l’équipe"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20Z"/></svg>Retour à l’équipe</button><span class="hint">Rien n’est enregistré tant que vous ne validez pas.</span></div>
      <div class="head"><h2>${t.id ? `Modifier ${esc(t.name)}` : 'Nouveau commercial'}</h2></div>
      <div class="two">
        <label>Nom et prénoms <input id="t-name" value="${esc(t.name)}" maxlength="60" autocomplete="off" /></label>
        ${t.id ? '' : `<label>Identifiant de connexion <input id="t-login" value="${esc(t.login)}" maxlength="30" autocapitalize="none" spellcheck="false" autocomplete="off" placeholder="ex. awa.kone" /><small>Un mot de passe provisoire unique sera créé.</small></label>`}
        <label>E-mail <input id="t-email" type="email" value="${esc(t.email)}" maxlength="120" autocomplete="off" /><small>Reçoit les alertes ; donné aux clients.</small></label>
        <label>Téléphone <input id="t-phone" type="tel" value="${esc(t.phone)}" placeholder="07 07 12 34 56" autocomplete="off" /><small>Donné aux clients dans leurs mails.</small></label>
      </div>
      <h3>1. Choisissez un espace</h3>
      <div class="chips" role="group" aria-label="Espace">${spaceChips(data.stands, t.space, 'te', false)}</div>
      <h3>2. Sélectionnez les emplacements à lui confier</h3>
      <div class="row"><button class="ghost" data-key="all" data-all="${!all}">${all ? 'Tout désélectionner' : `Tout l’espace ${SECTORS[t.space].short}`}</button><span class="hint">Un emplacement déjà confié à un autre commercial lui sera retiré.</span></div>
      <div class="tiles pick">${inSpace
        .map((s) => {
          const other = s.assignedTo && s.assignedTo !== t.id ? nameOf(s.assignedTo) : '';
          return `<button data-key="p-${s.id}" data-pick="${s.id}" aria-pressed="${t.stands.has(s.id)}" class="${s.state}">${s.id}<small>${formatArea(Number(s.area))}</small>${other ? `<small class="who">${esc(other)}</small>` : ''}</button>`;
        })
        .join('')}</div>
      <div class="footer"><p><b>${plural(chosen.length, 'emplacement')}</b>${summary ? ` · ${summary}` : ''}</p><div class="row"><button class="ghost" data-key="cancel" data-cancel>Annuler</button><button class="primary" data-key="save" data-save>${t.id ? 'Enregistrer' : 'Créer le commercial'}</button></div></div>
    </div>`,
  );
}

$('team').addEventListener('input', (e) => {
  if (!view.team) return;
  const k = { 't-name': 'name', 't-login': 'login', 't-email': 'email', 't-phone': 'phone' }[e.target.id];
  if (k) view.team[k] = e.target.value;
});
$('team').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  const t = view.team;
  if (('new' in d || d.edit) && !view.team) history.pushState({ team: true }, ''); // « retour » du navigateur ferme l'éditeur
  if ('cancel' in d && history.state?.team) return history.back();
  if ('new' in d) view.team = { id: null, name: '', login: '', email: '', phone: '', stands: new Set(), space: 'hall' };
  else if (d.edit) {
    const a = data.accounts.find((x) => x.id === d.edit);
    const mine = data.stands.filter((s) => s.assignedTo === a.id);
    view.team = { id: a.id, name: a.name, login: a.id, email: a.email, phone: a.phone, stands: new Set(mine.map((s) => s.id)), space: mine[0]?.sector ?? 'hall' };
  } else if ('cancel' in d) view.team = null;
  else if (d.space && t) t.space = d.space;
  else if (d.pick && t) t.stands.has(d.pick) ? t.stands.delete(d.pick) : t.stands.add(d.pick);
  else if (d.all && t) for (const s of data.stands.filter((x) => x.sector === t.space)) d.all === 'true' ? t.stands.add(s.id) : t.stands.delete(s.id);
  else if ('save' in d && t) {
    const stands = [...t.stands];
    const phone = t.phone.trim() ? normalizePhone(t.phone) : '';
    if (t.phone.trim() && !phone) return toast('Téléphone du commercial à vérifier. Exemple : 07 07 12 34 56');
    const contact = { email: t.email.trim(), phone };
    if (t.id) {
      if (!(await run(b, 'rename', { id: t.id, name: t.name, ...contact }))) return;
      if (!(await run(b, 'assign', { id: t.id, stands }, `${t.name} : ${plural(stands.length, 'emplacement confié', 'emplacements confiés')}`))) return;
    } else {
      const out = await run(b, 'createUser', { id: t.login.trim(), name: t.name.trim(), stands, ...contact }, `${t.name.trim()} est créé`);
      if (!out) return;
      lastPassword = { ...out, name: t.name.trim() };
    }
    view.team = null;
    if (history.state?.team) history.back();
  } else if (d.reset) {
    const a = data.accounts.find((x) => x.id === d.reset);
    if (!confirm(`Donner un nouveau mot de passe provisoire à ${a.name} ?\nL’ancien ne fonctionnera plus.`)) return;
    const out = await run(b, 'resetPassword', { id: a.id }, `Nouveau mot de passe provisoire pour ${a.name}`);
    if (out) lastPassword = { ...out, name: a.name };
  } else if (d.active) {
    const a = data.accounts.find((x) => x.id === d.active);
    const on = d.on === 'true';
    if (!on && !confirm(`Désactiver ${a.name} ? Il ne pourra plus se connecter. Ses emplacements lui restent confiés.`)) return;
    await run(b, 'setActive', { id: a.id, active: on }, `${a.name} ${on ? 'réactivé' : 'désactivé'}`);
  } else if ('copy' in d) {
    await navigator.clipboard?.writeText(`Espace admin SARA 2027 : ${location.origin}\nIdentifiant : ${lastPassword.id}\nMot de passe provisoire : ${lastPassword.password}`).then(() => toast('Accès copiés'), () => toast('Copie impossible : notez-les à la main.'));
    return;
  } else if ('hide' in d) lastPassword = null;
  else return;
  renderTeam();
});

addEventListener('popstate', () => {
  if (!view.team) return;
  view.team = null;
  if (view.tab === 'team') renderTeam();
  scrollTo(0, 0);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && view.team && view.tab === 'team' && !e.target.matches('input, select, textarea')) $('team').querySelector('[data-cancel]')?.click();
});

// ---------- hors ventes (superadmin) ----------
function renderDirect() {
  const box = $('direct');
  if (box.contains(document.activeElement) && document.activeElement.matches('input, select')) return; // saisie en cours
  const v = view.sale;
  const free = data.stands.filter((s) => s.state === 'free');
  const inSpace = free.filter((s) => s.sector === v.space);
  for (const id of v.stands) if (!free.some((s) => s.id === id)) v.stands.delete(id); // pris entre-temps
  const chosen = free.filter((s) => v.stands.has(s.id));
  const total = chosen.reduce((n, s) => n + s.price, 0);
  const pen = chosen.some((s) => s.cat === 'betail');
  const done = data.orders.filter((o) => o.channel === 'direct');
  const keep = Object.fromEntries([...box.querySelectorAll('[name]')].map((i) => [i.name, i.type === 'checkbox' ? i.checked : i.value]));
  fill(
    box,
    `<form class="card editor" id="sale-form" novalidate>
      <h2>Vendre directement un emplacement</h2>
      <p class="hint">La vente est enregistrée confirmée, au nom du superadmin, avec un délai de déblocage de 7 jours. Le client, le commercial de l’espace et le superadmin reçoivent le mail de réservation ; l’exposant reçoit aussi son lien de paiement, sauf s’il a déjà tout payé.</p>
      <h3>1. Emplacements libres</h3>
      <div class="chips" role="group" aria-label="Espace">${spaceChips(free, v.space, 'ds', false)}</div>
      <div class="tiles pick">${inSpace.map((s) => `<button type="button" data-key="d-${s.id}" data-sell="${s.id}" aria-pressed="${v.stands.has(s.id)}">${s.id}<small>${formatArea(Number(s.area))} · ${formatPrice(s.price)}</small></button>`).join('') || '<p class="empty">Plus rien de libre dans cet espace.</p>'}</div>
      <h3>2. Client</h3>
      <div class="two">
        <label>Entreprise ou exploitation <input name="company" maxlength="80" required /></label>
        <label>Prénom <input name="first" maxlength="50" /></label>
        <label>Nom <input name="last" maxlength="50" required /></label>
        <label>E-mail <input name="email" type="email" required /></label>
        <label>Téléphone <input name="tel" type="tel" placeholder="07 07 12 34 56" required /></label>
        ${pen ? `<label>Animaux présentés <select name="species"><option value="">Choisissez</option>${SPECIES.map((x) => `<option>${x}</option>`).join('')}</select></label>` : ''}
      </div>
      <label class="check"><input name="paid" type="checkbox" /> L’exposant a déjà tout payé</label>
      <div class="footer"><p><b>${plural(chosen.length, 'emplacement')}</b>${chosen.length ? ` · ${chosen.map((s) => s.id).join(', ')} · <b>${formatPrice(total)}</b>` : ''}</p><button class="primary" data-key="sell">Enregistrer la vente</button></div>
    </form>
    <div class="card"><h2>Hors ventes enregistrées</h2>
      ${done.length ? `<ul class="rows flat">${done.map((o) => `<li><button data-key="o-${o.id}" data-open="${o.id}"><span><strong>${esc(o.company)}</strong><small>${esc(o.first)} ${esc(o.last)}</small></span><span>${o.stands.map((s) => s.id).join(', ')}<small class="num">${formatPrice(o.amount)}</small></span><span class="end">${statusChip(o)}<small>${when(o.createdAt)}</small></span></button></li>`).join('')}</ul>` : '<p class="empty">Aucune pour l’instant.</p>'}
    </div>`,
  );
  for (const [k, val] of Object.entries(keep)) {
    const i = box.querySelector(`[name="${k}"]`);
    if (i) i.type === 'checkbox' ? (i.checked = val) : (i.value = val);
  }
}
$('direct').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const v = view.sale;
  if (b.dataset.space) v.space = b.dataset.space;
  else if (b.dataset.sell) v.stands.has(b.dataset.sell) ? v.stands.delete(b.dataset.sell) : v.stands.add(b.dataset.sell);
  else return;
  renderDirect();
});
$('direct').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  if (!view.sale.stands.size) return toast('Choisissez au moins un emplacement.');
  const tel = normalizePhone(f.tel ?? '');
  if (!tel) return toast('Téléphone à vérifier. Exemple : 07 07 12 34 56');
  const buyer = { company: f.company.trim(), first: f.first.trim(), last: f.last.trim(), email: f.email.trim(), tel, species: f.species ?? '' };
  const out = await run(e.target.querySelector('.primary'), 'directSale', { stands: [...view.sale.stands], buyer, paid: !!f.paid }, (o) => `Vente ${o.code} enregistrée pour ${buyer.company}`);
  if (!out) return;
  view.sale.stands.clear();
  e.target.reset();
  document.activeElement?.blur();
  renderDirect();
});

/** « 07 07 12 34 56 » (Côte d'Ivoire), « +33 6… » → format international, ou ''. */
function normalizePhone(raw) {
  let d = raw.replace(/[\s.\-()]/g, '');
  if (d.startsWith('00')) d = `+${d.slice(2)}`;
  if (/^(01|05|07|2\d)\d{8}$/.test(d)) return `+225${d}`;
  return /^\+\d{8,15}$/.test(d) ? d : '';
}

// ---------- réglages ----------
function renderSettings() {
  const password = `<form class="card" data-form="password">
      <h2>Mon mot de passe</h2>
      <label>Mot de passe actuel <input name="current" type="password" autocomplete="current-password" required /></label>
      <label>Nouveau mot de passe <input name="password" type="password" autocomplete="new-password" minlength="10" required /><small>Au moins 10 caractères.</small></label>
      <button class="primary">Changer le mot de passe</button>
    </form>`;
  if (!isSuper()) {
    $('settings').innerHTML = `<form class="card tint-green" data-form="profile">
        <h2>Mes coordonnées</h2>
        <p>Données à vos clients dans leurs mails de réservation et de paiement. Vos alertes arrivent à cet e-mail.</p>
        <label>E-mail <input name="email" type="email" value="${esc(data.me.email)}" maxlength="120" required /></label>
        <label>Téléphone <input name="phone" type="tel" value="${esc(data.me.phone)}" placeholder="07 07 12 34 56" required /></label>
        <button class="primary">Enregistrer</button>
      </form>${password}<div class="card"><h2>Mot de passe oublié</h2><p>Seul le superadmin peut vous en donner un nouveau. Demandez-le depuis la page de connexion, avec « Mot de passe oublié ? ».</p></div>`;
    return;
  }
  const { catalog: c, smtp, email, payment } = data;
  const bank = payment?.bank ?? {};
  const pispi = payment?.pispi ?? {};
  const gmail = !smtp || smtp.host === 'smtp.gmail.com';
  const money = (name, label, v, step) => `<label>${label}<span class="unit"><input name="${name}" type="number" min="${step}" step="${step}" value="${v}" required /> FCFA</span></label>`;
  $('settings').innerHTML = `
    <form class="card" data-form="mail">
      <h2>Messagerie</h2>
      <p>Elle envoie les mails de réservation, d’acompte, de solde et de désistement au client, au commercial et au superadmin.</p>
      <label>Le superadmin reçoit ses mails à <input name="email" type="email" value="${esc(email)}" required /></label>
      <label>Service d’envoi <select name="provider"><option value="gmail">Gmail</option><option value="other"${gmail ? '' : ' selected'}>Autre messagerie</option></select></label>
      <label>Adresse qui envoie les mails <input name="from" type="email" value="${esc(smtp?.from ?? '')}" autocomplete="off" required /></label>
      <div data-other ${gmail ? 'hidden' : ''}>
        <label>Serveur d’envoi (SMTP) <input name="host" value="${esc(gmail ? '' : smtp.host)}" placeholder="mail.exemple.ci" /></label>
        <label>Port <input name="port" type="number" value="${gmail ? 465 : smtp.port}" /></label>
        <label>Identifiant <input name="user" value="${esc(gmail ? '' : smtp.user)}" autocomplete="off" /></label>
      </div>
      <label>Mot de passe <input name="pass" type="password" autocomplete="new-password" placeholder="${smtp ? 'Inchangé' : ''}" />
        <small data-gmail ${gmail ? '' : 'hidden'}>Gmail demande un « mot de passe d’application » : <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">le créer chez Google</a>.</small></label>
      <button class="primary">Enregistrer et envoyer un mail d’essai</button>
    </form>
    <form class="card" data-form="payment">
      <h2>Paiement des exposants</h2>
      <p>Affiché sur le lien de paiement envoyé aux exposants confirmés.</p>
      <h3>Mobile Money PI-SPI</h3>
      <label>QR code PI-SPI du SARA 2027 <input name="qr" type="file" accept="image/png,image/jpeg,image/webp" /><small>Image PNG ou JPG, moins de 500 Ko.</small></label>
      <div class="qr">${pispi.qr ? `<img src="${pispi.qr}" alt="QR code PI-SPI actuel" />` : '<span>Aucun QR code</span>'}</div>
      ${pispi.qr ? '<label class="check"><input name="qrRemove" type="checkbox" /> Retirer ce QR code</label>' : ''}
      <label>Alias ou numéro PI-SPI <input name="alias" value="${esc(pispi.alias ?? '')}" maxlength="80" /></label>
      <h3>Virement bancaire</h3>
      <label>Banque <input name="bankName" value="${esc(bank.name ?? '')}" maxlength="80" /></label>
      <label>Titulaire du compte <input name="holder" value="${esc(bank.holder ?? 'SARA 2027')}" maxlength="80" /></label>
      <label>RIB ou IBAN <input name="iban" value="${esc(bank.iban ?? '')}" maxlength="60" /></label>
      <label>Code BIC / SWIFT <input name="bic" value="${esc(bank.bic ?? '')}" maxlength="20" /></label>
      <button class="primary">Enregistrer</button>
    </form>
    <form class="card" data-form="catalog">
      <h2>Dates et tarifs</h2>
      <p>Le site client les applique dès que la page est rechargée. Les réservations déjà reçues gardent leur montant.</p>
      <label>Premier jour du salon <input name="startDate" type="date" value="${c.startDate ?? ''}" /></label>
      ${Object.values(CATEGORIES).map((k) => money(`r-${k.id}`, `${k.plural}, prix au m²`, c.rates[k.id], 100)).join('')}
      ${TICKETS.map((t) => money(`t-${t.id}`, `Entrée ${t.label.toLowerCase()}`, c.tickets[t.id], 1)).join('')}
      <label class="check"><input name="provisional" type="checkbox" ${c.provisional ? 'checked' : ''} /> Afficher « Tarifs provisoires »</label>
      <button class="primary">Enregistrer</button>
    </form>
    ${password}`;
}
$('settings').addEventListener('change', (e) => {
  if (e.target.name !== 'provider') return;
  const gmail = e.target.value === 'gmail';
  e.target.form.querySelector('[data-other]').hidden = gmail;
  e.target.form.querySelector('[data-gmail]').hidden = !gmail;
});
const readImage = (file) =>
  new Promise((resolve, reject) => {
    if (!file?.size) return resolve(null);
    if (file.size > 500 * 1024) return reject(new Error('Image trop lourde : 500 Ko au plus.'));
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('Image illisible.'));
    r.readAsDataURL(file);
  });
$('settings').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const action = form.dataset.form;
  const f = Object.fromEntries(new FormData(form));
  const pick = (p) => Object.fromEntries(Object.entries(f).filter(([k]) => k.startsWith(p)).map(([k, v]) => [k.slice(2), Number(v)]));
  let body = { current: f.current, password: f.password };
  let done = 'Mot de passe changé';
  if (action === 'catalog') {
    body = { rates: pick('r-'), tickets: pick('t-'), startDate: f.startDate, provisional: !!f.provisional };
    done = 'Dates et tarifs enregistrés';
  } else if (action === 'profile') {
    const phone = normalizePhone(f.phone ?? '');
    if (!phone) return toast('Téléphone à vérifier. Exemple : 07 07 12 34 56');
    body = { email: f.email.trim(), phone };
    done = 'Coordonnées enregistrées';
  } else if (action === 'mail') {
    const from = f.from.trim();
    const server = f.provider === 'gmail' ? { host: 'smtp.gmail.com', port: 465, user: from, pass: f.pass.replace(/\s/g, '') } : { host: f.host.trim(), port: Number(f.port), user: f.user.trim(), pass: f.pass };
    body = { email: f.email.trim(), from, ...server };
    done = `Messagerie enregistrée. Un mail d’essai est parti à ${body.email}.`;
  } else if (action === 'payment') {
    let qr;
    try {
      qr = (await readImage(f.qr)) ?? (f.qrRemove ? '' : (data.payment?.pispi?.qr ?? ''));
    } catch (err) {
      return toast(err.message);
    }
    body = { bank: { name: f.bankName, holder: f.holder, iban: f.iban, bic: f.bic }, pispi: { alias: f.alias, qr } };
    done = 'Moyens de paiement enregistrés';
  }
  if (await run(form.querySelector('button.primary'), action, body, done)) {
    for (const i of form.querySelectorAll('[type=password]')) i.value = '';
    document.activeElement?.blur();
    renderSettings();
  }
});

document.querySelectorAll('[data-logo]').forEach((el) => (el.innerHTML = logoSvg()));
start();

// ---------- contrôle des entrées ----------
// Données lues à l'ouverture d'une rubrique du groupe, puis à chaque mise à jour (toutes les 10 secondes).
let entries = null;
let entriesAt = 0;
let entriesQ = '';
const KIND_LABEL = (t) => (t.kind === 'exhibitor' ? 'Badge exposant' : `Entrée ${TICKETS.find((x) => x.id === t.type)?.label.toLowerCase() ?? t.type}`);
const ticketDay = (t) => (t.day ? dayLabel(t.day, true) : 'Tous les jours');
const ticketState = (t) =>
  t.status !== 'paid'
    ? `<i class="st cancelled">Annulé</i><small>${STATUS[t.status] ?? t.status}</small>`
    : t.usedAt
      ? `<i class="st in">Passé</i><small>${when(t.usedAt)}${t.usedBy ? ` · ${esc(t.usedBy)}` : ''}</small>`
      : '<i class="st valid">Valable</i>';

async function loadEntries(force) {
  if (!force && entries && Date.now() - entriesAt < 4000 && entriesQ === view.ticketQ) return;
  entriesQ = view.ticketQ;
  try {
    entries = await api('entries', { q: view.ticketQ });
    entriesAt = Date.now();
  } catch (e) {
    toast(e.message);
  }
}

async function renderControl() {
  const tab = view.tab;
  const el = $(tab);
  if (!el.dataset.built) buildControl(tab, el);
  if (tab === 'appli') return renderAppli();
  if (tab === 'parcours') return renderJourney();
  if (tab === 'postes') return renderPostes();
  await loadEntries();
  if (!entries || view.tab !== tab) return;
  if (tab === 'passages') renderPassages();
  else renderBillets();
}

function buildControl(tab, el) {
  el.dataset.built = '1';
  if (tab === 'passages')
    el.innerHTML = `<div class="head"><div><h2>Passages à l’entrée</h2><p class="hint">Chaque billet scanné apparaît ici. Mis à jour toutes les 10 secondes.</p></div>
      <a class="primary" href="/controle-entree.html" target="_blank" rel="noopener">Scanner les billets</a></div>
      <div id="ps-kpis" class="kpis4"></div><div id="ps-list"></div>`;
  if (tab === 'billets')
    el.innerHTML = `<div class="head"><div><h2>Billets émis</h2><p class="hint">Un billet par personne et par jour, créé quand la commande est payée et envoyé en pièce jointe du mail.</p></div></div>
      <div id="bl-kpis" class="kpis4"></div>
      <div class="searchrow"><label class="search"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3a7 7 0 0 1 5.6 11.2l5.1 5.1-1.4 1.4-5.1-5.1A7 7 0 1 1 10 3Zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z"/></svg><input id="ticket-search" type="search" placeholder="Code du billet, réservation ou nom" aria-label="Chercher un billet" autocomplete="off" /></label></div>
      <div id="bl-found"></div>
      <section class="ctl-section"><h2>Entrées visiteurs par jour</h2><div id="bl-days"></div></section>`;
  if (tab === 'appli') el.innerHTML = '<p class="card empty">Chargement…</p>';
  if (tab === 'parcours')
    el.innerHTML = `<div class="head"><div><h2>Parcours d’un billet ou d’un badge</h2><p class="hint">Tous les passages enregistrés : entrée principale et espaces, avec l’heure, le poste, l’agent et le résultat.</p></div></div>
      <div class="searchrow"><label class="search"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3a7 7 0 0 1 5.6 11.2l5.1 5.1-1.4 1.4-5.1-5.1A7 7 0 1 1 10 3Zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z"/></svg><input id="journey-q" type="search" placeholder="Code du billet ou du badge, n° de réservation ou nom" aria-label="Chercher un billet ou un badge" autocomplete="off" /></label></div>
      <div id="journey-list"><p class="card empty">Tapez un code, un n° de réservation ou un nom.</p></div>`;
  if (tab === 'postes')
    el.innerHTML = `<div class="head"><div><h2>Postes de contrôle</h2><p class="hint">L’entrée principale et les espaces proposés aux agents dans l’appli Espaces. Un poste désactivé disparaît des applis ; ses passages restent dans les parcours.</p></div></div>
      <div id="cp-list"></div>
      <form id="cp-new" class="card cp-new"><label>Nouvel espace <input name="name" maxlength="60" required placeholder="Nom de l’espace" /></label><button class="primary" data-key="cp-add">Ajouter</button></form>`;
}

// ---------- parcours d'un billet ou d'un badge ----------
const RESULT_LABEL = { ok: 'Accepté', seen: 'Déjà passé', used: 'Déjà utilisé', not_checked: 'Pas contrôlé à l’entrée', expired: 'Expiré', not_yet: 'Pas valable ce jour', void: 'Annulé', replaced: 'Badge désactivé', unpaid: 'Non soldée', unknown: 'Inconnu' };
const RESULT_TONE = { ok: 'green', seen: 'orange' };
let journeyTimer = 0;
let journeyQ = '';
async function renderJourney() {
  const q = $('journey-q').value.trim();
  if (q === journeyQ && $('journey-list').dataset.done) return;
  journeyQ = q;
  const box = $('journey-list');
  delete box.dataset.done;
  if (q.length < 2) return fill(box, '<p class="card empty">Tapez un code, un n° de réservation ou un nom.</p>');
  let list;
  try {
    list = await api('journey', { q });
  } catch (e) {
    return fill(box, `<p class="card empty">${esc(e.message)}</p>`);
  }
  if (q !== $('journey-q').value.trim()) return;
  box.dataset.done = '1';
  fill(
    box,
    list.length
      ? list
          .map(
            (j) => `<section class="card journey"><h3>${esc(j.holder || j.code)}</h3><p class="hint">${esc([j.kind === 'exhibitor' ? 'Badge exposant' : 'Billet visiteur', j.code, `réservation ${j.order}`].join(' · '))}${j.status !== 'paid' ? ` · <b>${esc(STATUS[j.status] ?? j.status)}</b>` : ''}</p>
            ${j.passages.length ? `<table><thead><tr><th>Heure</th><th>Poste</th><th>Agent</th><th>Résultat</th></tr></thead><tbody>${j.passages
              .map((p) => `<tr${p.cancelled ? ' class="cancelled"' : ''}><td>${when(p.at)}</td><td>${esc(p.checkpoint)}</td><td>${esc(p.agent ?? '')}</td><td><i class="res ${RESULT_TONE[p.result] ?? 'red'}">${RESULT_LABEL[p.result] ?? esc(p.result)}</i>${p.manual ? ' <small>manuel</small>' : ''}${p.cancelled ? ' <small>annulé</small>' : ''}</td></tr>`)
              .join('')}</tbody></table>` : '<p class="hint">Aucun passage pour l’instant.</p>'}</section>`,
          )
          .join('')
      : '<p class="card empty">Aucun billet ni badge trouvé.</p>',
  );
}
document.addEventListener('input', (e) => {
  if (e.target.id !== 'journey-q') return;
  clearTimeout(journeyTimer);
  journeyTimer = setTimeout(renderJourney, 300);
});

// ---------- postes de contrôle (superadmin) ----------
let postes = null;
async function renderPostes(force) {
  if (!postes || force) postes = await api('allCheckpoints').catch((e) => (toast(e.message), null));
  if (!postes || view.tab !== 'postes') return;
  fill(
    $('cp-list'),
    `<ul class="rows cp-rows">${postes
      .map(
        (c) => `<li data-cp="${esc(c.id)}"><form class="cp-row" data-cp-form="${esc(c.id)}"><input name="name" value="${esc(c.name)}" maxlength="60" aria-label="Nom du poste" required />
        <small>${c.kind === 'main' ? 'Entrée principale' : 'Espace'}</small>
        ${c.kind === 'main' ? '<i class="st valid">Toujours actif</i>' : `<label class="check"><input type="checkbox" name="active"${c.active ? ' checked' : ''} /> Actif</label>`}
        <button class="ghost small" data-key="cp-save-${esc(c.id)}">Enregistrer</button></form></li>`,
      )
      .join('')}</ul>`,
  );
}
document.addEventListener('submit', async (e) => {
  const f = e.target;
  if (f.id !== 'cp-new' && !f.dataset.cpForm) return;
  e.preventDefault();
  const id = f.dataset.cpForm;
  const cur = postes?.find((c) => c.id === id);
  const body = { id, name: f.elements.name.value, kind: cur?.kind ?? 'space', active: cur?.kind === 'main' ? true : f.elements.active ? f.elements.active.checked : true };
  try {
    await api('saveCheckpoint', body);
    toast(id ? 'Poste enregistré.' : 'Espace ajouté.');
    if (!id) f.reset();
    await renderPostes(true);
  } catch (err) {
    toast(err.message);
  }
});

function renderPassages() {
  const e = entries;
  const s = e.stats;
  const issued = e.visitors + e.exhibitors;
  const used = e.visitorsIn + e.exhibitorsIn;
  fill(
    $('ps-kpis'),
    kpiCard({ label: 'Entrées aujourd’hui', value: s.today, tint: 'tint-green' }) +
      kpiCard({ label: 'Visiteurs aujourd’hui', value: s.visitors }) +
      kpiCard({ label: 'Exposants aujourd’hui', value: s.exhibitors }) +
      kpiCard({ label: 'Billets déjà utilisés', value: used, sub: `sur ${plural(issued, 'billet émis', 'billets émis')}`, bar: meter(used, Math.max(issued, 1), 'Billets utilisés') }),
  );
  fill(
    $('ps-list'),
    e.passages.length
      ? `<div class="tablewrap"><table class="grid"><thead><tr><th>Heure</th><th>Titulaire</th><th>Billet</th><th>Code</th><th>Agent</th>${isSuper() ? '<th><span class="sr">Action</span></th>' : ''}</tr></thead><tbody>${e.passages
          .map(
            (t) => `<tr><td>${when(t.usedAt)}</td><td><strong>${esc(t.holder)}</strong><small>Réservation ${esc(t.order)}</small></td><td>${KIND_LABEL(t)}<small>${ticketDay(t)} · billet ${t.seq} sur ${t.count}</small></td>
            <td class="code">${t.code}</td><td>${esc(t.usedBy ?? '—')}</td>${isSuper() ? `<td><button class="plain" data-key="un-${t.code}" data-unscan="${t.code}">Annuler le passage</button></td>` : ''}</tr>`,
          )
          .join('')}</tbody></table></div>${e.passages.length === 100 ? '<p class="hint">Les 100 derniers passages.</p>' : ''}`
      : `<p class="card empty">Aucun billet scanné pour l’instant. Les passages apparaîtront ici dès le premier scan à l’entrée.</p>`,
  );
}

function renderBillets() {
  const e = entries;
  fill(
    $('bl-kpis'),
    kpiCard({ label: 'Billets visiteurs', value: e.visitors, sub: `${e.visitorsIn} déjà utilisés`, tint: 'tint-green' }) +
      kpiCard({ label: 'Badges exposants', value: e.exhibitors, sub: `${e.exhibitorsIn} déjà utilisés` }) +
      kpiCard({ label: 'Billets annulés', value: e.void, sub: 'commande désistée ou non soldée : refusés à l’entrée' }),
  );
  const f = e.found;
  fill(
    $('bl-found'),
    view.ticketQ.trim().length < 3
      ? '<p class="hint">Tapez au moins 3 caractères pour retrouver un billet, par exemple quand un visiteur a perdu son mail.</p>'
      : !f?.length
        ? '<p class="card empty">Aucun billet ne correspond.</p>'
        : `<div class="tablewrap"><table class="grid"><thead><tr><th>Code</th><th>Billet</th><th>Titulaire</th><th>État</th></tr></thead><tbody>${f
            .map((t) => `<tr><td class="code">${t.code}</td><td>${KIND_LABEL(t)}<small>${ticketDay(t)} · billet ${t.seq} sur ${t.count}</small></td><td><strong>${esc(t.holder)}</strong><small>Réservation ${esc(t.order)}</small></td><td>${ticketState(t)}</td></tr>`)
            .join('')}</tbody></table></div>${f.length === 50 ? '<p class="hint">Les 50 premiers résultats : précisez la recherche.</p>' : ''}`,
  );
  fill(
    $('bl-days'),
    e.days.length
      ? `<div class="tablewrap"><table class="grid"><thead><tr><th>Jour</th><th>Adultes</th><th>Enfants</th><th>Total</th><th>Déjà passés</th></tr></thead><tbody>${e.days
          .map((d) => `<tr><td>${d.day ? dayLabel(d.day, true) : '—'}</td><td>${d.adults}</td><td>${d.children}</td><td><b>${d.issued}</b></td><td>${d.used}</td></tr>`)
          .join('')}</tbody></table></div>`
      : '<p class="card empty">Aucune entrée visiteur payée pour l’instant.</p>',
  );
}

let appLink = null;
async function renderAppli() {
  if (!appLink) appLink = await api('appLink').catch((e) => (toast(e.message), null));
  if (!appLink || view.tab !== 'appli') return;
  const local = /localhost|127\.0\.0\.1/.test(appLink.entree.url);
  const qr = (l, name) => `<div class="card app-qr"><h3>${name}</h3><img src="${l.qr}" alt="QR code du lien de l’appli ${name}" /><p class="url">${esc(l.url)}</p><button class="ghost" data-key="copy-link" data-copy="${esc(l.url)}">Copier le lien</button></div>`;
  fill(
    $('appli'),
    `<div class="head"><div><h2>Applis de contrôle</h2><p class="hint">Deux applis à installer sur les téléphones des agents : <b>Entrée principale</b> (billets visiteurs et badges exposants, à l’entrée du salon) et <b>Espaces</b> (contrôle à l’entrée de chaque espace d’exposition).</p></div>
      <a class="primary" href="/controle-entree.html" target="_blank" rel="noopener">Ouvrir l’Entrée principale ici</a></div>
    ${local ? '<p class="warnbox">L’espace admin ne tourne que sur cet ordinateur : les liens ne s’ouvriront pas encore sur un téléphone. Ils marcheront tels quels une fois l’espace admin mis en ligne. D’ici là, scannez depuis cet ordinateur (webcam ou douchette USB).</p>' : ''}
    <div class="app-grid ctl-section">
      <div class="card steps">
        <h3>Installer une appli sur un téléphone</h3>
        <div><strong>Android (Chrome)</strong><ol><li>Scannez le QR code avec l’appareil photo, ou ouvrez le lien.</li><li>Touchez <b>Installer</b> dans le bandeau, ou le menu ⋮ puis <b>Installer l’application</b>.</li><li>L’icône SARA Entrée ou SARA Espaces apparaît sur l’écran d’accueil.</li></ol></div>
        <div><strong>iPhone (Safari)</strong><ol><li>Ouvrez le lien dans Safari.</li><li>Touchez le bouton Partager, puis <b>Sur l’écran d’accueil</b>.</li><li>Touchez <b>Ajouter</b>.</li></ol></div>
        <div><strong>Ordinateur (Edge ou Chrome)</strong><ol><li>Ouvrez l’appli, puis cliquez sur l’icône d’installation dans la barre d’adresse.</li></ol></div>
        <h3>Avant le salon</h3>
        <ul class="steps-list"><li>Chaque agent se connecte avec son propre compte de l’équipe${isSuper() ? ' (à créer dans <button class="link" data-go="team">Équipe</button>)' : ''} : chaque passage garde le nom de l’agent et le poste.</li>
        <li>Dans l’appli Espaces, l’agent choisit son espace au premier lancement ; il peut en changer en haut de l’écran.</li>
        <li>Autorisez l’appareil photo à la première ouverture.</li>
        <li>Fixez la date d’ouverture dans les réglages : un billet d’un autre jour sera refusé.</li></ul>
      </div>
      <div class="app-qrs">${qr(appLink.entree, 'Entrée principale')}${qr(appLink.espaces, 'Espaces')}</div>
    </div>`,
  );
}

$('passages').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-unscan]');
  if (!b || !confirm(`Annuler le passage du billet ${b.dataset.unscan} ? Il pourra être scanné de nouveau.`)) return;
  b.disabled = true;
  try {
    await api('unscan', { code: b.dataset.unscan });
    toast(`Passage annulé : ${b.dataset.unscan} est de nouveau valable.`);
    await loadEntries(true);
    renderPassages();
  } catch (err) {
    toast(err.message);
    b.disabled = false;
  }
});
let searchTimer;
$('billets').addEventListener('input', (e) => {
  if (e.target.id !== 'ticket-search') return;
  view.ticketQ = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    await loadEntries(true);
    if (view.tab === 'billets') renderBillets();
  }, 250);
});
$('appli').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  await navigator.clipboard?.writeText(b.dataset.copy).catch(() => {});
  toast('Lien copié.');
});
