// Contrôle des entrées : l'agent scanne chaque billet (caméra, douchette ou saisie). Le serveur l'accepte une seule
// fois par jour ; un code déjà passé, annulé, expiré ou inconnu est refusé. Grand verdict coloré (vert, orange, rouge), son et vibration.
import '@fontsource/dosis/latin-700.css';
import '@fontsource/figtree/latin-400.css';
import '@fontsource/figtree/latin-700.css';
import './controle.css';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import { EVENT, TICKETS, dayLabel } from '../src/config.js';

const $ = (id) => document.getElementById(id);
let me = null;
let last = { code: '', at: 0 };
let busy = false;
let scanControls = null;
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
  $('code').focus();
}

function stats(s) {
  if (!s) return;
  $('s-today').textContent = s.today;
  $('s-visitors').textContent = s.visitors;
  $('s-exhibitors').textContent = s.exhibitors;
}

// ---------- verdict ----------
const label = (r) => (r.kind === 'exhibitor' ? 'Badge exposant' : `Entrée ${(TICKETS.find((t) => t.id === r.ticket?.type)?.label ?? r.ticket?.type ?? '').toLowerCase()}`);
const validity = (r) => (r.day ? dayLabel(r.day, true) : 'Tous les jours du salon');
const time = (d) => new Date(d).toLocaleTimeString('fr-FR', { timeZone: 'Africa/Abidjan', hour: '2-digit', minute: '2-digit' }).replace(':', ' h ');
const STATUS = { withdrawn: 'réservation annulée par le client', cancelled: 'réservation annulée', expired: 'réservation expirée', deposit: 'réservation pas encore soldée', confirmed: 'réservation pas encore payée', new: 'commande pas encore payée', contacted: 'réservation pas encore payée' };

function show(tone, verdict, detail, meta = '') {
  const box = $('result');
  box.className = `result ${tone}`;
  box.innerHTML = '';
  for (const [cls, text] of [['verdict', verdict], ['detail', detail], ['meta', meta]]) {
    if (!text) continue;
    const p = document.createElement('p');
    p.className = cls;
    p.textContent = text;
    box.append(p);
  }
  void box.offsetWidth;
  box.classList.add('flash');
}

function render(r) {
  lastOk = '';
  $('undo-row').hidden = true;
  const o = r.order;
  const who = r.member ? `${r.member.first} ${r.member.last} · ${r.member.role} · ${o.company}`
    : o ? `${label(r)} · ${r.kind === 'exhibitor' ? o.company : `${o.first} ${o.last}`.trim()}` : '';
  const meta = r.ticket ? `Billet ${r.ticket.seq} sur ${r.ticket.count} · ${o.code} · ${r.code}` : o ? `${o.code} · ${r.code}` : r.code ?? '';
  const tone = { green: 'ok', orange: 'warn', red: 'bad' }[r.tone] ?? 'bad';
  let detail = who;
  if (r.result === 'used') detail = `Entré à ${time(r.usedAt)}${r.usedBy ? `, contrôlé par ${r.usedBy}` : ''}. ${who}`;
  else if (r.result === 'void') detail = `${STATUS[o?.status] ?? ''}. ${who}`;
  else if (r.result === 'not_yet' && r.ticket) detail = `Billet valable le ${dayLabel(r.ticket.day, true)}. ${who}`;
  else if (r.result === 'unknown') detail = 'Ce code ne correspond à aucun billet du SARA 2027.';
  show(tone, r.label, detail, r.ticket ? `${validity(r.ticket)} · ${meta}` : meta);
  if (r.result === 'ok') {
    lastOk = r.code;
    $('undo-row').hidden = me?.role !== 'super';
  }
  beep(r.result === 'ok');
  stats(r.stats);
}

/** Son court et vibration : aigu si accepté, double grave si refusé. */
let audio;
function beep(ok) {
  try {
    audio ??= new AudioContext();
    const notes = ok ? [[880, 0, 0.14]] : [[220, 0, 0.16], [220, 0.22, 0.16]];
    for (const [f, start, dur] of notes) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = f;
      o.type = ok ? 'sine' : 'square';
      g.gain.setValueAtTime(0.18, audio.currentTime + start);
      g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + start + dur);
      o.connect(g).connect(audio.destination);
      o.start(audio.currentTime + start);
      o.stop(audio.currentTime + start + dur + 0.02);
    }
  } catch {}
  navigator.vibrate?.(ok ? 80 : [120, 80, 120]);
}

async function check(raw) {
  const code = String(raw ?? '').trim();
  if (!code || busy) return;
  // la caméra relit le même code plusieurs fois par seconde : un seul envoi
  if (code === last.code && Date.now() - last.at < 3000) return;
  last = { code, at: Date.now() };
  busy = true;
  try {
    render(await api('scan', { code }));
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
    show('idle', 'Passage annulé', `Le billet ${lastOk} pourra être scanné de nouveau.`);
    lastOk = '';
    $('undo-row').hidden = true;
  } catch (err) {
    show('bad', 'Annulation impossible', err.message);
  }
});

// ---------- caméra ----------
const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE, BarcodeFormat.CODE_128]]]);
const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 150 });

async function startCamera() {
  $('cam-error').textContent = '';
  if (!navigator.mediaDevices?.getUserMedia) {
    $('cam-error').textContent = 'Ce navigateur ne donne pas accès à la caméra ici. Utilisez une douchette ou saisissez le code.';
    return;
  }
  const video = $('video');
  video.hidden = false;
  $('cam-toggle').textContent = 'Arrêter la caméra';
  try {
    scanControls = await reader.decodeFromConstraints({ video: { facingMode: 'environment' } }, video, (result) => {
      if (result) check(result.getText());
    });
  } catch (err) {
    stopCamera();
    $('cam-error').textContent = err?.name === 'NotAllowedError' ? 'Accès à la caméra refusé. Autorisez-le dans le navigateur, puis réessayez.' : 'Aucune caméra disponible. Utilisez une douchette ou saisissez le code.';
  }
}
function stopCamera() {
  scanControls?.stop();
  scanControls = null;
  $('video').hidden = true;
  $('cam-toggle').textContent = 'Scanner avec la caméra';
}
$('cam-toggle').addEventListener('click', () => (scanControls ? stopCamera() : startCamera()));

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
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/controle-sw.js', { scope: '/controle.html' }).catch(() => {});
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
