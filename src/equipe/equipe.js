// Formulaire d'équipe exposant (/exposants/equipe) : l'exposant inscrit les personnes présentes sur son stand,
// avec leur photo. Chacune reçoit un badge nominatif dès le solde de la réservation.
// Accès par le lien secret du mail (?t=…), ou par n° de réservation et e-mail / téléphone.
import '@fontsource/dosis/latin-700.css';
import '@fontsource/figtree/latin-400.css';
import '@fontsource/figtree/latin-600.css';
import '../pay.css';
import './equipe.css';
import { formatArea } from '../config.js';
import { SECTORS } from '../venue/site.js';
import { logoSvg } from '../logo.js';
import { photoToJpeg } from './photo.js';

const BASE = import.meta.env.VITE_SUPABASE_URL;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let token = new URLSearchParams(location.search).get('t') ?? '';
let info = null;

document.querySelectorAll('[data-logo]').forEach((el) => (el.innerHTML = logoSvg()));

function state(html) {
  $('state').innerHTML = html;
  $('state').hidden = !html;
}

async function call(action, body) {
  let res;
  let out;
  try {
    res = await fetch(`${BASE}/equipe/api/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    out = await res.json();
  } catch {
    throw new Error('Le serveur ne répond pas. Vérifiez votre connexion et réessayez.');
  }
  if (!res.ok) throw Object.assign(new Error(out.message ?? 'Action impossible. Réessayez.'), { status: res.status });
  return out;
}

/** Téléphone saisi « 07 07 00 00 01 » → « +2250707000001 ». */
function phone(v) {
  const d = v.replace(/[\s.-]/g, '');
  if (/^0\d{9}$/.test(d)) return `+225${d}`;
  if (/^225\d{10}$/.test(d)) return `+${d}`;
  return d;
}

// ---------- membres ----------
function memberBlock(m = {}) {
  const el = document.createElement('section');
  el.className = 'member';
  if (m.id) el.dataset.id = m.id;
  el.innerHTML = `
    <div class="photo-box">
      <img class="photo" alt="Photo du membre" ${m.photo ? `src="${esc(m.photo)}"` : 'hidden'} />
      <span class="no-photo" ${m.photo ? 'hidden' : ''}>Photo</span>
      <label class="pick">Photo<input type="file" name="camera" accept="image/*" capture="user" /></label>
      <label class="pick">Choisir<input type="file" name="choose" accept="image/*" /></label>
    </div>
    <div class="fields">
      <label class="field">Nom<input name="last" autocomplete="off" maxlength="50" value="${esc(m.last)}" /></label>
      <label class="field">Prénoms<input name="first" autocomplete="off" maxlength="50" value="${esc(m.first)}" /></label>
      <label class="field">Téléphone<input name="phone" type="tel" autocomplete="off" placeholder="07 07 00 00 00" value="${esc(m.phone)}" /></label>
      <label class="field">Fonction<input name="role" autocomplete="off" maxlength="60" value="${esc(m.role)}" /></label>
      ${m.badgeSent ? '<small class="sent">Badge envoyé</small>' : ''}
      <button type="button" class="remove">Retirer</button>
    </div>`;
  for (const input of el.querySelectorAll('input[type="file"]')) {
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      $('error').textContent = '';
      try {
        const url = await photoToJpeg(file);
        const img = el.querySelector('img.photo');
        img.src = url;
        img.hidden = false;
        el.querySelector('.no-photo').hidden = true;
      } catch {
        $('error').textContent = 'Photo illisible : reprenez-la avec le bouton Photo.';
      }
      input.value = '';
    });
  }
  el.querySelector('.remove').addEventListener('click', () => {
    el.remove();
    quota();
  });
  return el;
}

function quota() {
  const n = document.querySelectorAll('.member').length;
  $('add').hidden = n >= info.quota;
  $('badges').textContent = `${n} sur ${info.quota}`;
  for (const b of document.querySelectorAll('.remove')) b.hidden = n <= 1;
}

function members() {
  return [...document.querySelectorAll('.member')].map((el) => {
    const v = (name) => el.querySelector(`[name="${name}"]`).value.trim();
    return { id: el.dataset.id, last: v('last'), first: v('first'), phone: phone(v('phone')), role: v('role'), photo: el.querySelector('img.photo').getAttribute('src') ?? '' };
  });
}

// ---------- écran ----------
function render(data) {
  info = data;
  const o = data.order;
  $('find').hidden = true;
  if (!data.open) {
    $('content').hidden = true;
    state('<p class="err">Ce formulaire est fermé : réservation retirée, expirée ou annulée.</p>');
    return;
  }
  state('');
  $('content').hidden = false;
  const paid = o.status === 'paid';
  $('lead').textContent = paid
    ? 'Inscrivez chaque personne présente sur votre stand, avec sa photo. Chacune recevra son badge nominatif par e-mail.'
    : 'Inscrivez chaque personne présente sur votre stand, avec sa photo. Vos badges vous seront envoyés dès le solde de votre réservation.';
  const stands = o.stands.map((s) => `${esc(s.id)} · ${esc(SECTORS[s.sector]?.short ?? '')} · ${formatArea(Number(s.area))}`).join('<br>');
  $('summary').innerHTML = [
    ['N° de réservation', esc(o.code)],
    ['Entreprise', esc(o.company || '—')],
    ['Réservée par', esc(`${o.first} ${o.last}`.trim())],
    ['Stands', stands || '—'],
    ['État', paid ? 'Soldée' : 'En attente du solde'],
    ['Badges', '<span id="badges"></span>'],
  ].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
  const box = $('members');
  box.replaceChildren(...(data.members.length ? data.members : [{}]).map(memberBlock));
  quota();
}

async function open() {
  if (!BASE) return state('<p class="err">Formulaire indisponible : serveur non configuré.</p>');
  if (!token) {
    state('');
    $('find').hidden = false;
    return;
  }
  try {
    render(await call('open', { token }));
  } catch (e) {
    state(`<p class="err">${esc(e.message)}</p>`);
    if (e.status === 404) $('find').hidden = false;
  }
}

$('find').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('find-error').textContent = '';
  $('find-go').disabled = true;
  try {
    const out = await call('find', { order: $('find-order').value, contact: $('find-contact').value });
    token = out.token;
    history.replaceState(null, '', `${location.pathname}?t=${encodeURIComponent(token)}`);
    render(out.info);
  } catch (err) {
    $('find-error').textContent = err.message;
  } finally {
    $('find-go').disabled = false;
  }
});

$('add').addEventListener('click', () => {
  if (document.querySelectorAll('.member').length >= info.quota) return;
  const el = memberBlock();
  $('members').append(el);
  quota();
  el.querySelector('[name="last"]').focus();
});

$('team').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('error').textContent = '';
  const list = members();
  if (list.some((m) => !m.photo)) return ($('error').textContent = 'Ajoutez la photo de chaque membre.');
  $('validate').disabled = true;
  $('validate').textContent = 'Enregistrement…';
  try {
    const out = await call('save', { token, members: list, validate: true });
    render(out);
    state(
      out.order.status === 'paid'
        ? `<p class="done">Votre équipe est validée. Les badges sont envoyés par e-mail à <b>${esc(out.order.email)}</b>.</p>`
        : '<p class="done">Votre équipe est validée. Vos badges vous seront envoyés dès le solde de votre réservation.</p>',
    );
    scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    $('error').textContent = err.message;
  } finally {
    $('validate').disabled = false;
    $('validate').textContent = 'Valider mon équipe';
  }
});

open();
