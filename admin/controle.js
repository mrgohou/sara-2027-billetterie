// Applis de contrôle du SARA 2027, code commun aux deux pages (document.body.dataset.mode) :
//   entree  : Entrée principale. Un billet visiteur passe une fois ; un badge exposant une fois par jour.
//   espaces : contrôle à l'entrée d'un espace d'exposition, choisi au premier lancement (gardé sur le téléphone).
// L'agent lit le billet (QR code, code-barres) ou le badge (braille SARA) à la caméra, à la douchette ou au clavier.
// Grand verdict coloré (vert, orange, rouge), son et vibration, puis le détail et l'historique des passages.
import '@fontsource/dosis/latin-700.css';
import '@fontsource/figtree/latin-400.css';
import '@fontsource/figtree/latin-700.css';
import './controle.css';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import { EVENT, TICKETS, dayLabel, formatArea, formatPrice } from '../src/config.js';
import { SECTORS } from '../src/venue/site.js';
import { brailleDecode, qrMatrix, toB32 } from '../src/braille/braille.js';

const MODE = document.body.dataset.mode === 'espaces' ? 'espaces' : 'entree';
const SPACE_KEY = 'sara-espace';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let me = null;
let checkpoint = MODE === 'entree' ? 'main' : null;
let spaces = [];
let last = { code: '', at: 0 };
let busy = false;
let stream = null;
let lastOk = '';

async function api(action, body = {}) {
  let res;
  let out = {};
  try {
    res = await fetch(`/api/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    out = await res.json();
  } catch {
    throw new Error('Le serveur ne répond pas. Vérifiez la connexion.');
  }
  if (res.status === 401 && action !== 'login') showGate();
  if (!res.ok) throw Object.assign(new Error(out.message ?? 'Action impossible.'), { status: res.status });
  return out;
}

// ---------- connexion ----------
function showGate() {
  stopCamera();
  $('app').hidden = true;
  $('gate').hidden = false;
  $('login').elements.id.focus();
}
$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  e.target.querySelector('.error').textContent = '';
  try {
    me = await api('login', f);
    if (me.temporary) throw new Error('Choisissez d’abord votre mot de passe dans l’espace admin.');
    e.target.reset();
    await showApp();
  } catch (err) {
    e.target.querySelector('.error').textContent = err.message;
  }
});

async function showApp() {
  $('gate').hidden = true;
  $('app').hidden = false;
  $('who').textContent = `Agent : ${me.name}`;
  const s = await api('scanStats').catch(() => null);
  if (s) {
    EVENT.startDate = s.startDate ?? null;
    stats(s.stats);
  }
  if (MODE === 'espaces') await setupSpace();
  else $('code').focus();
}

// ---------- appli Espaces : poste choisi au premier lancement ----------
async function setupSpace() {
  spaces = (await api('checkpoints').catch(() => [])).filter((c) => c.kind === 'space');
  const saved = localStorage.getItem(SPACE_KEY);
  if (spaces.some((c) => c.id === saved)) return useSpace(saved);
  pickSpace();
}
function pickSpace() {
  stopCamera();
  checkpoint = null;
  $('space-list').innerHTML = spaces.map((c) => `<button class="space-btn" data-checkpoint="${esc(c.id)}">${esc(c.name)}</button>`).join('');
  $('space-pick').hidden = false;
  $('space-bar').hidden = true;
  $('work').hidden = true;
}
function useSpace(id) {
  const c = spaces.find((x) => x.id === id);
  if (!c) return pickSpace();
  checkpoint = c.id;
  localStorage.setItem(SPACE_KEY, c.id);
  $('space-name').textContent = c.name;
  $('space-pick').hidden = true;
  $('space-bar').hidden = false;
  $('work').hidden = false;
  idle();
  api('scanStats').then((s) => stats(s.stats), () => {});
  $('code').focus();
}
if (MODE === 'espaces') {
  $('space-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-checkpoint]');
    if (b) useSpace(b.dataset.checkpoint);
  });
  $('space-change').addEventListener('click', pickSpace);
}

function stats(s) {
  if (!s) return;
  if (MODE === 'entree') {
    $('s-today').textContent = s.today;
    $('s-visitors').textContent = s.visitors;
    $('s-exhibitors').textContent = s.exhibitors;
  } else {
    $('s-space').textContent = s.spaces?.[checkpoint] ?? 0;
  }
}

// ---------- verdict ----------
const ticketLabel = (t) => `Entrée ${(TICKETS.find((x) => x.id === t?.type)?.label ?? t?.type ?? '').toLowerCase()}`;
const time = (d) => new Date(d).toLocaleTimeString('fr-FR', { timeZone: 'Africa/Abidjan', hour: '2-digit', minute: '2-digit' }).replace(':', ' h ');
const date = (d) => new Date(d).toLocaleDateString('fr-FR', { timeZone: 'Africa/Abidjan', day: 'numeric', month: 'long', year: 'numeric' });
const STATUS = { paid: 'soldée', deposit: 'acompte versé, pas encore soldée', withdrawn: 'annulée par le client', cancelled: 'annulée', expired: 'expirée', confirmed: 'confirmée, pas encore soldée', new: 'pas encore payée', contacted: 'pas encore payée' };
const RESULT = { ok: 'accepté', seen: 'déjà passé', used: 'refusé : déjà utilisé', not_checked: 'refusé : pas contrôlé à l’entrée', expired: 'refusé : expiré', not_yet: 'refusé : pas valable ce jour', void: 'refusé : annulé', replaced: 'refusé : badge désactivé', unpaid: 'refusé : réservation non soldée', unknown: 'inconnu', cancelled: 'passage annulé' };

function idle() {
  const box = $('result');
  box.className = 'result idle';
  box.innerHTML = '<p class="verdict">Prêt à scanner</p><p class="detail">Présentez le billet ou le badge à la caméra.</p>';
  $('undo-row').hidden = true;
}

function show(tone, verdict, detail) {
  const box = $('result');
  box.className = `result ${tone}`;
  box.innerHTML = `<p class="verdict">${esc(verdict)}</p>${detail ? `<p class="detail">${esc(detail)}</p>` : ''}`;
  void box.offsetWidth;
  box.classList.add('flash');
}

/** QR redessiné à partir du code du badge : modules noirs, cadre turquoise. */
function qrCanvas(code) {
  const m = qrMatrix(code);
  const n = m.length;
  const cell = 5;
  const pad = 4;
  const c = document.createElement('canvas');
  c.className = 'r-qr';
  c.width = c.height = (n + pad * 2) * cell;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#009688';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#fff';
  ctx.fillRect(cell * 1.5, cell * 1.5, c.width - cell * 3, c.height - cell * 3);
  ctx.fillStyle = '#111';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (m[y][x]) ctx.fillRect((x + pad) * cell, (y + pad) * cell, cell, cell);
  return c;
}

function rows(list) {
  return `<dl class="r-rows">${list.filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
}

function render(r) {
  lastOk = '';
  $('undo-row').hidden = true;
  const o = r.order;
  const tone = { green: 'ok', orange: 'warn', red: 'bad' }[r.tone] ?? 'bad';
  const box = $('result');
  box.className = `result ${tone}`;
  let html = `<p class="verdict">${esc(r.label)}</p>`;
  if (r.result === 'used' && r.usedAt) html += `<p class="detail">Entré à ${esc(time(r.usedAt))}${r.usedBy ? `, contrôlé par ${esc(r.usedBy)}` : ''}.</p>`;
  if (r.result === 'unknown') html += `<p class="detail">Ce code ne correspond à aucun billet ni badge du SARA 2027.</p>`;
  if (r.member) {
    const m = r.member;
    html += `<div class="r-who">${m.photo ? `<img class="r-photo" src="${esc(m.photo)}" alt="Photo de ${esc(`${m.first} ${m.last}`)}" />` : ''}
      <div><p class="r-name">${esc(m.first)} ${esc(m.last.toUpperCase())}</p><p>${esc(m.role)}</p>${m.phone ? `<p>${esc(m.phone)}</p>` : ''}<p class="r-company">${esc(o?.company ?? '')}</p></div></div>`;
  }
  const info = document.createElement('div');
  info.className = 'r-info';
  if (o && r.kind === 'exhibitor') {
    const stands = o.stands.map((s) => `${s.id} · ${SECTORS[s.sector]?.short ?? ''} · ${formatArea(Number(s.area))}`).join(' ; ');
    info.innerHTML = rows([
      ['Exposant', o.company],
      ['Réservation de', `${o.first} ${o.last}`.trim()],
      ['Contacts', [o.phone, o.email].filter(Boolean).join(' · ')],
      ['Réservation', o.code],
      ['Stand', stands],
      ['Prix', o.amount != null ? formatPrice(o.amount) : ''],
      ['État', STATUS[o.status] ?? o.status],
    ]);
  } else if (o) {
    info.innerHTML = rows([
      ['Acheteur', `${o.first} ${o.last}`.trim()],
      ['Contacts', [o.phone, o.email].filter(Boolean).join(' · ')],
      ['Commande', `${o.code} · ${date(o.createdAt)}`],
      ['Catégorie', r.ticket ? ticketLabel(r.ticket) : ''],
      ['Jour', r.ticket?.day ? dayLabel(r.ticket.day, true) : ''],
      ['Billet', r.ticket ? `${r.ticket.seq} sur ${r.ticket.count}` : ''],
      ['État', STATUS[o.status] ?? o.status],
    ]);
  }
  box.innerHTML = html;
  if (r.member && r.code) box.append(qrCanvas(r.code));
  if (o) box.append(info);
  if (r.passages?.length) {
    const h = document.createElement('div');
    h.className = 'r-history';
    h.innerHTML = `<p class="r-title">Passages</p><ol>${r.passages
      .map((p) => `<li${p.cancelled ? ' class="cancelled"' : ''}><b>${esc(time(p.at))}</b> ${esc(p.checkpoint)} · ${esc(RESULT[p.result] ?? p.result)}${p.manual ? ' · à la main' : ''}${p.agent ? ` · ${esc(p.agent)}` : ''}</li>`)
      .join('')}</ol>`;
    box.append(h);
  }
  void box.offsetWidth;
  box.classList.add('flash');
  if (r.result === 'ok' && checkpoint === 'main') {
    lastOk = r.code;
    $('undo-row').hidden = me?.role !== 'super';
  }
  beep(r.tone);
  stats(r.stats);
}

/** Son court et vibration : aigu si accepté, deux bips courts si déjà passé, double grave si refusé. */
let audio;
function beep(tone) {
  try {
    audio ??= new AudioContext();
    const notes = tone === 'green' ? [[880, 0, 0.14, 'sine']] : tone === 'orange' ? [[660, 0, 0.07, 'sine'], [660, 0.12, 0.07, 'sine']] : [[220, 0, 0.16, 'square'], [220, 0.22, 0.16, 'square']];
    for (const [f, start, dur, type] of notes) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = f;
      o.type = type;
      g.gain.setValueAtTime(0.18, audio.currentTime + start);
      g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + start + dur);
      o.connect(g).connect(audio.destination);
      o.start(audio.currentTime + start);
      o.stop(audio.currentTime + start + dur + 0.02);
    }
  } catch {}
  navigator.vibrate?.(tone === 'green' ? 80 : tone === 'orange' ? [60, 60, 60] : [120, 80, 120]);
}

async function check(raw) {
  const code = String(raw ?? '').trim();
  if (!code || busy || !checkpoint) return;
  // la caméra relit le même code plusieurs fois par seconde : un seul envoi
  if (code === last.code && Date.now() - last.at < 3000) return;
  last = { code, at: Date.now() };
  busy = true;
  try {
    render(await api('scan', { code, checkpoint }));
  } catch (err) {
    if (err.status !== 401) show('bad', 'Vérification impossible', err.message);
  } finally {
    busy = false;
  }
}

// douchette : elle tape le code puis Entrée dans le champ, qui garde le focus
$('manual').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = $('code').value;
  $('code').value = '';
  last = { code: '', at: 0 };
  await check(v);
  $('code').focus();
});

$('undo').addEventListener('click', async () => {
  if (!lastOk) return;
  try {
    const r = await api('unscan', { code: lastOk });
    stats(r.stats);
    show('idle', 'Passage annulé', `Le code ${lastOk} pourra être scanné de nouveau.`);
    lastOk = '';
    $('undo-row').hidden = true;
  } catch (err) {
    show('bad', 'Annulation impossible', err.message);
  }
});

// ---------- lecture d'une image : braille SARA d'abord, puis QR code et code-barres ----------
const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE, BarcodeFormat.CODE_128]], [DecodeHintType.TRY_HARDER, true]]);
const reader = new BrowserMultiFormatReader(hints);
const work = document.createElement('canvas');
const MAX_SIDE = 720; // le braille se lit bien à cette taille, et l'analyse reste rapide sur téléphone

/** Lit une image (caméra, photo ou test). Envoie le code trouvé au serveur ; vrai si un code a été lu. */
async function lireImage(source) {
  const w0 = source.videoWidth || source.naturalWidth || source.width;
  const h0 = source.videoHeight || source.naturalHeight || source.height;
  if (!w0 || !h0) return false;
  const k = Math.min(1, MAX_SIDE / Math.max(w0, h0));
  const w = Math.round(w0 * k);
  const h = Math.round(h0 * k);
  work.width = w;
  work.height = h;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  const badge = brailleDecode(gray, w, h);
  if (badge) {
    await check(toB32(badge.payload));
    return true;
  }
  try {
    const result = reader.decodeFromCanvas(work);
    await check(result.getText());
    return true;
  } catch {
    return false;
  }
}
window.__lireImage = lireImage;

$('photo-read').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  last = { code: '', at: 0 };
  const img = await createImageBitmap(file).catch(() => null);
  if (!img || !(await lireImage(img))) show('bad', 'Aucun code lu', 'Reprenez la photo de plus près, bien à plat et sans reflet.');
});

// ---------- caméra : une image toutes les 150 ms ----------
async function startCamera() {
  $('cam-error').textContent = '';
  if (!navigator.mediaDevices?.getUserMedia) {
    $('cam-error').textContent = 'Ce navigateur ne donne pas accès à la caméra ici. Utilisez une douchette ou saisissez le code.';
    return;
  }
  const video = $('video');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
  } catch (err) {
    $('cam-error').textContent = err?.name === 'NotAllowedError' ? 'Accès à la caméra refusé. Autorisez-le dans le navigateur, puis réessayez.' : 'Aucune caméra disponible. Utilisez une douchette ou saisissez le code.';
    return;
  }
  video.srcObject = stream;
  video.hidden = false;
  await video.play().catch(() => {});
  $('cam-toggle').textContent = 'Arrêter la caméra';
  const loop = async () => {
    if (!stream) return;
    if (!busy && video.readyState >= 2) await lireImage(video).catch(() => false);
    setTimeout(loop, 150);
  };
  loop();
}
function stopCamera() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  $('video').hidden = true;
  $('video').srcObject = null;
  $('cam-toggle').textContent = 'Scanner avec la caméra';
}
$('cam-toggle').addEventListener('click', () => (stream ? stopCamera() : startCamera()));

// ---------- exposant sans badge lisible : recherche et passage à la main ----------
let searchTimer = 0;
let found = [];
$('search-open').addEventListener('click', () => {
  $('search').hidden = !$('search').hidden;
  if (!$('search').hidden) $('search-q').focus();
});
$('search-q').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(search, 300);
});
async function search() {
  const q = $('search-q').value.trim();
  $('search-results').innerHTML = '';
  if (q.length < 2) return ($('search-msg').textContent = 'Tapez au moins 2 caractères.');
  try {
    found = await api('searchBadges', { q });
    $('search-msg').textContent = found.length ? 'Touchez la personne présente devant vous.' : 'Aucun exposant trouvé.';
    $('search-results').innerHTML = found
      .map((o) => `<div class="s-order"><p class="s-company">${esc(o.company || `${o.first} ${o.last}`)} <small>${esc(o.code)}</small></p>${o.members
        .map((m) => `<button class="s-member" data-member="${esc(m.id)}"><img src="${esc(m.photo)}" alt="" /><span><b>${esc(m.first)} ${esc(m.last)}</b><small>${esc(m.role)}</small></span></button>`)
        .join('')}</div>`)
      .join('');
  } catch (err) {
    $('search-msg').textContent = err.message;
  }
}
$('search-results').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-member]');
  if (!b || !checkpoint) return;
  try {
    render(await api('manualPass', { member: b.dataset.member, checkpoint }));
    $('search').hidden = true;
    $('search-q').value = '';
    $('search-results').innerHTML = '';
    scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    show('bad', 'Passage impossible', err.message);
  }
});

// ---------- démarrage ----------
(async () => {
  try {
    const s = await api('state');
    if (!s.logged || s.me.temporary) return showGate();
    me = s.me;
    await showApp();
  } catch {
    showGate();
  }
})();

// ---------- appli installable ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/controle-sw.js', { scope: location.pathname }).catch(() => {});
let installPrompt = null;
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  $('install-row').hidden = false;
});
$('install').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice.catch(() => null);
  installPrompt = null;
  $('install-row').hidden = true;
});
addEventListener('appinstalled', () => ($('install-row').hidden = true));
// réseau perdu : l'agent le voit tout de suite, au lieu d'attendre un message d'erreur au scan
const netState = () => ($('offline').hidden = navigator.onLine);
addEventListener('online', netState);
addEventListener('offline', netState);
netState();
