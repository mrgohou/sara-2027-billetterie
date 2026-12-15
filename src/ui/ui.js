// Interface : panneau « Visiter / Exposer » qui devient la fiche du stand, réservation avec minuteur
// et formulaire, puis récapitulatif de la demande envoyée.
import gsap from 'gsap';
import { BRAND, CATEGORIES, EVENT, LIMITS, SPECIES, TICKETS, dayLabel, eventDates, formatArea, formatPrice } from '../config.js';
import { PLACES, SECTORS } from '../venue/site.js';
import { IS_TOUCH } from '../quality.js';
import { logoSvg } from '../logo.js';
import { ONLINE } from '../net/api.js';

const $ = (id) => document.getElementById(id);
const plural = (n, word, many = `${word}s`) => `${n} ${n > 1 ? many : word}`;
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const EMAIL_FIXES = { 'gmial.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gamil.com': 'gmail.com', 'hotmial.com': 'hotmail.com', 'yahooo.fr': 'yahoo.fr', 'outlok.com': 'outlook.com' };
const FIELDS = ['first', 'last', 'company', 'species', 'email', 'tel'];
const REQUIRED = {
  first: 'Indiquez votre prénom.',
  last: 'Indiquez votre nom.',
  company: 'Indiquez votre entreprise ou exploitation.',
  species: 'Choisissez les animaux présentés.',
  email: 'Indiquez votre e-mail.',
  tel: 'Indiquez votre téléphone.',
};
/** Catégorie (et tarif au m²) des emplacements de chaque espace. */
const SECTOR_CAT = { hall: 'exposant', agro: 'exposant', produits: 'exposant', betail: 'betail', filiere: 'exposant', engins: 'engins', village: 'resto', market: 'exposant' };
const PAY_LABELS = { orange: 'Orange Money', wave: 'Wave', mtn: 'MTN MoMo', moov: 'Moov Money', card: 'carte bancaire' };
const AREAS = [
  { id: 'all', label: 'Toutes', match: () => true },
  { id: 's', label: 'Jusqu’à 9 m²', match: (a) => a <= 9.5 },
  { id: 'm', label: '10 à 20 m²', match: (a) => a > 9.5 && a <= 20 },
  { id: 'l', label: 'Plus de 20 m²', match: (a) => a > 20 },
];

/** Adresse de chaque site. */
export const ROUTE_PATHS = { visit: '/visiteurs', expo: '/exposants' };

/** Parcours imposé par l'adresse : /visiteurs → visit, /exposants → expo, sinon null (accueil). */
export function routeFromPath(pathname) {
  const m = /^\/(visiteurs|exposants)\/?$/.exec(pathname);
  return m ? (m[1] === 'visiteurs' ? 'visit' : 'expo') : null;
}

/** Change l'adresse sans recharger. Fichier hors ligne : le navigateur le refuse, l'adresse reste la même. */
function goTo(path) {
  if (location.protocol !== 'file:') history.pushState(null, '', path);
}

export class UI {
  constructor(handlers) {
    this.h = handlers;
    this.days = new Set([1]); // jours de visite choisis, plusieurs possibles
    this.counts = Object.fromEntries(TICKETS.map((t) => [t.id, 0]));
    this.space = null; // espace d'exposition choisi dans « Exposer »
    this.route = null; // 'visit' ou 'expo', choisi une fois sur l'écran d'accueil
    this.area = AREAS[0];
    this.reserved = false;

    document.querySelectorAll('[data-logo]:empty').forEach((el) => (el.innerHTML = logoSvg()));
    for (const el of document.querySelectorAll('[data-verb]')) {
      const verb = IS_TOUCH ? 'touchez' : 'cliquez';
      el.textContent = el.textContent[0] === el.textContent[0].toUpperCase() ? verb[0].toUpperCase() + verb.slice(1) : verb;
    }
    $('ev-place').textContent = EVENT.place;
    $('ev-dates').textContent = eventDates();
    $('provisional').hidden = !EVENT.provisional;

    this._buildVisit();
    this._buildExpo();
    this._bindTabs();
    this._bindForm();
    this._bindPay();
    $('route-change').addEventListener('click', () => this.h.onRouteChange());

    $('sc-add').addEventListener('click', () => (this.reserved ? this.toggleDrawer(true) : this.h.onReserve()));
    $('sc-close').addEventListener('click', () => this.h.onClear());
    for (const id of ['sc-back', 'hud-back']) $(id).addEventListener('click', () => this.h.onBack());
    $('sc-tour').addEventListener('click', () => this.h.onTour());
    $('cart-btn').addEventListener('click', () => this.toggleDrawer(!this.drawerOpen()));
    $('cart-close').addEventListener('click', () => this.toggleDrawer(false));
    $('hold-extend').addEventListener('click', () => this.h.onExtend());
    $('cart-list').addEventListener('click', (e) => {
      const b = e.target.closest('[data-remove]');
      if (!b) return;
      this.h.onRemove(b.dataset.remove);
      ($('cart-list').querySelector('[data-remove]') ?? $('cart-close')).focus({ preventScroll: true });
    });
    $('checkout-close').addEventListener('click', () => $('checkout').close());
    $('mute-btn').addEventListener('click', () => this.setSound(this.h.onMute()));
  }

  setSound(on) {
    $('mute-btn').setAttribute('aria-pressed', String(!on));
    $('mute-waves').style.opacity = on ? 1 : 0.15;
  }

  // ---------- chargement et messages ----------
  loading(progress, text) {
    $('wait').classList.add('on');
    $('wait-bar').style.transform = `scaleX(${progress})`;
    $('wait-text').textContent = text;
  }

  /** La scène 3D est dessinée : elle remplace l'image d'ouverture, en fondu. */
  showScene() {
    $('wait').remove();
    const el = $('intro');
    el.classList.add('gone');
    setTimeout(() => el.remove(), 600);
  }

  toast(message, ms = 4200) {
    const el = $('toast');
    el.textContent = message;
    el.hidden = false;
    gsap.fromTo(el, { y: -10, opacity: 0 }, { y: 0, opacity: 1, duration: 0.3 });
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => gsap.to(el, { opacity: 0, duration: 0.3, onComplete: () => (el.hidden = true) }), ms);
  }

  // ---------- onglets ----------
  _bindTabs() {
    const tabs = [$('tab-visit'), $('tab-expo')];
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => this.showTab(i ? 'expo' : 'visit'));
      tab.addEventListener('keydown', (e) => {
        if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || tabs[1 - i].disabled) return;
        tabs[1 - i].focus();
        tabs[1 - i].click();
      });
    });
  }

  showTab(name) {
    if (this.route && name !== this.route) return; // l'autre parcours est fermé
    for (const id of ['visit', 'expo']) {
      const on = id === name;
      $(`tab-${id}`).setAttribute('aria-selected', String(on));
      $(`tab-${id}`).tabIndex = on ? 0 : -1;
      $(`pane-${id}`).hidden = !on;
    }
    $('panel').scrollTop = 0;
  }

  // ---------- visiter ----------
  _buildVisit() {
    $('days').innerHTML = Array.from({ length: EVENT.days }, (_, i) => `<button type="button" data-day="${i + 1}" aria-pressed="${i === 0}">${dayLabel(i + 1)}</button>`).join('');
    // plusieurs jours : chaque clic ajoute ou retire le jour ; les entrées choisies valent pour chacun
    $('days').addEventListener('click', (e) => {
      const b = e.target.closest('[data-day]');
      if (!b) return;
      const d = Number(b.dataset.day);
      if (this.days.has(d)) this.days.delete(d);
      else this.days.add(d);
      this._refreshDays();
    });
    $('days-all').addEventListener('click', () => {
      const all = this.days.size === EVENT.days;
      this.days = new Set(all ? [] : Array.from({ length: EVENT.days }, (_, i) => i + 1));
      this._refreshDays();
    });
    $('steppers').innerHTML = TICKETS.map(
      (t) => `<div class="stepper" role="group" aria-label="Entrées ${t.label}">
        <span><strong>${t.label}</strong><small>${t.desc} · ${formatPrice(t.price)}</small></span>
        <button type="button" class="icon-btn" data-type="${t.id}" data-step="-1" aria-label="Une entrée ${t.label} de moins">−</button>
        <output id="n-${t.id}" aria-live="polite">0</output>
        <button type="button" class="icon-btn" data-type="${t.id}" data-step="1" aria-label="Une entrée ${t.label} de plus">+</button>
      </div>`,
    ).join('');
    $('steppers').addEventListener('click', (e) => {
      const b = e.target.closest('[data-step]');
      if (!b) return;
      this.counts[b.dataset.type] += Number(b.dataset.step);
      this._refreshEntries();
    });
    $('entries-add').addEventListener('click', () => {
      if (!this.h.onEntries([...this.days].sort((a, b) => a - b), { ...this.counts })) return;
      for (const t of TICKETS) this.counts[t.id] = 0;
      this._refreshEntries();
    });
    $('places').innerHTML = PLACES.map((p) => `<button type="button" data-place="${p.id}">${p.name}</button>`).join('');
    $('places').addEventListener('click', (e) => {
      const b = e.target.closest('[data-place]');
      if (b) this.h.onVisit(PLACES.find((p) => p.id === b.dataset.place));
    });
    this._refreshDays();
  }

  _refreshDays() {
    for (const o of $('days').children) o.setAttribute('aria-pressed', String(this.days.has(Number(o.dataset.day))));
    $('days-all').textContent = this.days.size === EVENT.days ? 'Aucun jour' : 'Tous les jours';
    $('days-hint').textContent = this.days.size ? `${plural(this.days.size, 'jour choisi', 'jours choisis')} : les entrées valent pour chacun.` : 'Choisissez au moins un jour.';
    this._refreshEntries();
  }

  _refreshEntries() {
    let n = 0;
    let total = 0;
    for (const t of TICKETS) {
      n += this.counts[t.id];
      total += this.counts[t.id] * t.price;
      $(`n-${t.id}`).textContent = this.counts[t.id];
    }
    for (const b of $('steppers').querySelectorAll('[data-step]')) b.disabled = b.dataset.step === '1' ? n >= LIMITS.entries : !this.counts[b.dataset.type];
    const days = this.days.size;
    $('entries-add').disabled = !n || !days;
    $('entries-add').textContent = !days ? 'Choisissez un jour' : !n ? 'Choisissez vos entrées' : days > 1 ? `Réserver ${plural(n * days, 'entrée')} (${n} × ${days} jours) · ${formatPrice(total * days)}` : `Réserver ${plural(n, 'entrée')} · ${formatPrice(total)}`;
  }

  // ---------- exposer ----------
  _buildExpo() {
    $('spaces').innerHTML = Object.values(SECTORS)
      .map((sec) => {
        const c = CATEGORIES[SECTOR_CAT[sec.id]];
        return `<li><button type="button" class="cat" data-space="${sec.id}" aria-pressed="false" style="--cat:${c.color}">
          <i class="chip"></i><span><strong>${sec.short}</strong><small data-free="${sec.id}"></small></span>
          <span class="price"><b>${c.rate.toLocaleString('fr-FR')}</b><small>FCFA/m²</small></span>
        </button></li>`;
      })
      .join('');
    $('spaces').addEventListener('click', (e) => {
      const b = e.target.closest('[data-space]');
      if (!b) return;
      this.space = this.space === b.dataset.space ? null : b.dataset.space;
      for (const o of $('spaces').querySelectorAll('[data-space]')) o.setAttribute('aria-pressed', String(o.dataset.space === this.space));
      this.h.onFilter(true);
    });
    $('areas').innerHTML = AREAS.map((a, i) => `<button type="button" data-area="${a.id}" aria-pressed="${i === 0}">${a.label}</button>`).join('');
    $('areas').addEventListener('click', (e) => {
      const b = e.target.closest('[data-area]');
      if (!b) return;
      this.area = AREAS.find((a) => a.id === b.dataset.area);
      for (const o of $('areas').children) o.setAttribute('aria-pressed', String(o === b));
      this.h.onFilter(false);
    });
    $('best-btn').addEventListener('click', () => this.h.onBest());
    $('f-species').innerHTML = `<option value="">Choisissez</option>${SPECIES.map((s) => `<option>${s}</option>`).join('')}`;
  }

  /** Filtre courant, ou null si tout est affiché. */
  get match() {
    if (!this.space && this.area.id === 'all') return null;
    return (s) => (!this.space || s.sector === this.space) && this.area.match(s.area);
  }

  updateAvailability(stands) {
    for (const el of document.querySelectorAll('[data-free]')) {
      el.textContent = plural(stands.filter((s) => s.sector === el.dataset.free && s.status === 'free' && this.area.match(s.area)).length, 'libre');
    }
  }

  // ---------- fiche du stand ----------
  showStand(list, anchor, reserved) {
    const c = CATEGORIES[anchor.cat];
    const total = list.reduce((sum, s) => sum + s.price, 0);
    $('sc-cat').textContent = c.label;
    $('sc-cat').style.setProperty('--cat', c.color);
    $('sc-id').textContent = anchor.id;
    $('sc-area').textContent = formatArea(anchor.area);
    $('sc-sector').textContent = `${SECTORS[anchor.sector].name}${anchor.corner && anchor.cat === 'exposant' ? ', stand d’angle' : ''}`;
    const others = list.filter((s) => s !== anchor);
    $('sc-more').textContent = `Avec ${others.map((s) => s.id).join(', ')}`;
    $('sc-more').hidden = !others.length;
    $('sc-price').textContent = formatPrice(total);
    $('sc-unit').textContent = `${others.length ? plural(list.length, 'emplacement') : `${c.rate.toLocaleString('fr-FR')} FCFA/m²`}${EVENT.provisional ? ', tarif provisoire' : ''}`;
    this.reserved = reserved;
    const what = { betail: 'cet emplacement', engins: 'cette parcelle' }[c.id] ?? 'ce stand';
    $('sc-add').textContent = reserved ? 'Finaliser ma réservation' : list.length > 1 ? `Réserver les ${list.length} emplacements` : `Réserver ${what}`;
    this._morph('stand');
  }

  hideStand() {
    this._morph('home');
  }

  _morph(view) {
    const panel = $('panel');
    if (panel.dataset.view === view) return;
    panel.dataset.view = view;
    const h0 = panel.offsetHeight;
    $('home-view').hidden = view !== 'home';
    $('stand-view').hidden = view !== 'stand';
    panel.scrollTop = 0;
    const h1 = panel.offsetHeight;
    gsap.fromTo(panel, { height: h0 }, { height: h1, duration: 0.4, ease: 'expo.out', clearProps: 'height' });
    gsap.fromTo($(`${view}-view`).children, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.35, stagger: 0.03, ease: 'power3.out', clearProps: 'opacity,transform' });
  }

  /** Écran d'accueil : exposant ou visiteur. Demandé à chaque chargement de la page ; le panneau apparaît ensuite. */
  askRoute() {
    const dialog = $('route');
    if (!this.routeBound) {
      this.routeBound = true;
      dialog.addEventListener('click', (e) => {
        const b = e.target.closest('[data-route]');
        if (!b) return;
        e.preventDefault(); // lien vers le site du parcours : on y passe sans recharger le salon
        dialog.close();
        this.chooseRoute(b.dataset.route);
      });
    }
    if (!dialog.open) dialog.showModal(); // déjà ouvert par l'ouverture (index.html) ; entrée animée en CSS
  }

  /** Profil choisi sur l'écran d'accueil : on passe à son adresse. */
  chooseRoute(route) {
    goTo(ROUTE_PATHS[route]);
    this.applyRoute(route, true);
  }

  /** Ouvre un seul parcours : visiteur (entrées, promenade) ou exposant (stands). L'onglet de l'autre parcours est caché. */
  applyRoute(route, animate) {
    this.route = route;
    document.body.dataset.route = route;
    for (const id of ['visit', 'expo']) $(`tab-${id}`).hidden = id !== route;
    this.showTab(route);
    this.h.onRoute?.(route);
    if (animate) gsap.fromTo($('panel'), { opacity: 0, x: -24 }, { opacity: 1, x: 0, duration: 0.5, ease: 'expo.out', clearProps: 'opacity,transform', delay: 0.1 });
    $(`tab-${route}`).focus({ preventScroll: true });
  }

  /** Retour arrière du navigateur entre l'accueil et les deux sites : suit l'adresse. */
  followPath() {
    const route = routeFromPath(location.pathname);
    if (route) {
      if ($('route').open) $('route').close();
      this.applyRoute(route, false);
    } else {
      this.route = null;
      delete document.body.dataset.route;
      this.askRoute();
    }
  }

  /** « Changer de profil » : revient à l'écran d'accueil. */
  changeRoute() {
    this.route = null;
    goTo('/');
    delete document.body.dataset.route;
    this.askRoute();
  }

  setMode(mode, visiting) {
    $('hud').classList.toggle('hidden', mode !== 'seat');
    $('hud-hint').textContent = IS_TOUCH ? 'Touchez le sol pour avancer' : 'Cliquez au sol pour avancer, glissez pour regarder';
    document.body.classList.toggle('visiting', mode === 'seat' && visiting);
  }

  // ---------- réservation ----------
  renderCart(cart) {
    $('cart-count').textContent = cart.count;
    const row = (key, color, title, sub, price) => `<li style="--cat:${color}"><i class="chip"></i><span><strong>${title}</strong><small>${sub}</small></span><b>${formatPrice(price)}</b>
      <button class="icon-btn" data-remove="${key}" aria-label="Retirer ${title}">✕</button></li>`;
    $('cart-list').innerHTML =
      cart.entryList.map((e) => row(e.key, BRAND.blue, plural(e.qty, `entrée ${e.type.label.toLowerCase()}`, `entrées ${e.type.label.toLowerCase()}`), dayLabel(e.day, true), e.price)).join('') +
      cart.standList.map((s) => row(s.id, CATEGORIES[s.cat].color, `${CATEGORIES[s.cat].label} ${s.id}`, `${SECTORS[s.sector].short} · ${formatArea(s.area)}`, s.price)).join('');
    $('cart-empty').hidden = cart.count > 0;
    $('buyer-form').hidden = cart.count === 0;
    $('w-company').hidden = !cart.standList.length;
    $('w-species').hidden = !cart.standList.some((s) => s.cat === 'betail');
    $('cart-total').textContent = formatPrice(cart.total);
    this.payNow = cart.count > 0 && !cart.standList.length; // entrées seules : payées en ligne
    this.total = cart.total;
    this.setSending(false);
    $('demo-note').textContent = this.payNow
      ? 'Paiement sécurisé : Orange Money, Wave, MTN MoMo, Moov Money ou carte bancaire.'
      : ONLINE
        ? 'Aucun paiement maintenant. Notre équipe vous recontacte par e-mail ou par téléphone.'
        : 'Démonstration sans serveur : rien n’est envoyé.';
    this._summary(false);
  }

  /** Minuteur de blocage. `expiresAt` : horloge performance, null pour l'arrêter. */
  setHold(expiresAt, canExtend) {
    clearInterval(this.holdTimer);
    const announced = new Set();
    const box = $('hold');
    box.hidden = !expiresAt;
    if (!expiresAt) return;
    const tick = () => {
      const s = Math.max(0, Math.ceil((expiresAt - performance.now()) / 1000));
      $('hold-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      box.classList.toggle('warn', s <= 120);
      $('hold-extend').hidden = !(s <= 120 && canExtend);
      // annonces vocales espacées, jamais chaque seconde
      for (const mark of [300, 120, 30]) {
        if (s <= mark && s > mark - 5 && !announced.has(mark)) {
          announced.add(mark);
          $('hold-sr').textContent = `Il reste ${mark >= 60 ? `${mark / 60} minutes` : `${mark} secondes`} pour finaliser votre réservation.`;
        }
      }
      if (!s) {
        clearInterval(this.holdTimer);
        this.h.onHoldExpired();
      }
    };
    this.holdTimer = setInterval(tick, 1000);
    tick();
  }

  setSending(on) {
    $('cart-checkout').disabled = on;
    $('cart-checkout').classList.toggle('btn-paynow', !!this.payNow);
    $('cart-checkout').textContent = on ? 'Envoi de votre réservation…' : this.payNow ? 'Payer maintenant' : 'Réserver maintenant';
  }

  // ---------- paiement des entrées ----------
  _bindPay() {
    const go = $('pay-go');
    $('pay-methods').addEventListener('change', () => {
      go.disabled = false;
      $('pay-error').textContent = '';
    });
    $('pay-close').addEventListener('click', () => $('pay').close());
    go.addEventListener('click', () => {
      const method = $('pay-methods').querySelector('input:checked')?.value;
      if (method) this.h.onPay(this.buyer, method);
    });
  }

  /** Fenêtre de paiement, après le formulaire. */
  openPay(buyer) {
    this.buyer = buyer;
    $('pay-total').textContent = formatPrice(this.total);
    $('pay-error').textContent = '';
    this.setPaying(false);
    $('pay').showModal();
    ($('pay-methods').querySelector('input:checked') ?? $('pay-methods').querySelector('input')).focus();
  }

  setPaying(on, error = '', label = 'Paiement en cours…') {
    const go = $('pay-go');
    go.disabled = on || !$('pay-methods').querySelector('input:checked');
    go.textContent = on ? label : 'PAYER';
    $('pay-close').disabled = on;
    $('pay-error').textContent = error;
  }

  closePay() {
    if ($('pay').open) $('pay').close();
  }

  toggleDrawer(open) {
    const el = $('cart-drawer');
    if (open === this.drawerOpen()) return;
    gsap.killTweensOf(el);
    this.open = open;
    if (open) {
      this.lastFocus = document.activeElement;
      el.classList.remove('hidden');
      gsap.fromTo(el, { x: 50, opacity: 0 }, { x: 0, opacity: 1, duration: 0.4, ease: 'expo.out' });
      el.scrollTop = 0;
      ($('buyer-form').hidden || IS_TOUCH ? $('cart-close') : $('f-first')).focus({ preventScroll: true });
    } else {
      gsap.to(el, { x: 50, opacity: 0, duration: 0.22, onComplete: () => el.classList.add('hidden') });
      this.lastFocus?.focus?.({ preventScroll: true });
    }
  }

  drawerOpen() {
    return !!this.open;
  }

  // ---------- formulaire ----------
  _bindForm() {
    for (const f of FIELDS) {
      const input = $(`f-${f}`);
      input.addEventListener('change', () => (this._validate(f), this._summary(false)));
      input.addEventListener('input', () => input.getAttribute('aria-invalid') === 'true' && (this._validate(f), this._summary(false)));
    }
    $('buyer-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const bad = this._active().filter((f) => !this._validate(f));
      this._summary(bad.length > 0);
      if (bad.length) return $('form-errors').focus();
      const buyer = Object.fromEntries(FIELDS.map((f) => [f, f === 'tel' ? normalizePhone($('f-tel').value) : $(`f-${f}`).value.trim()]));
      if (this.payNow) this.openPay(buyer);
      else this.h.onBook(buyer);
    });
    $('form-errors').addEventListener('click', (e) => {
      const a = e.target.closest('a');
      if (!a) return;
      e.preventDefault();
      $(a.hash.slice(1)).focus();
    });
  }

  /** Champs demandés pour cette réservation (entreprise et animaux seulement si nécessaire). */
  _active() {
    return FIELDS.filter((f) => !$(`w-${f}`)?.hidden);
  }

  _summary(show) {
    const box = $('form-errors');
    if (!show && box.hidden) return;
    const bad = this._active().filter((f) => $(`f-${f}`).getAttribute('aria-invalid') === 'true');
    box.hidden = !bad.length;
    box.innerHTML = `<b>À compléter</b><ul>${bad.map((f) => `<li><a href="#f-${f}">${$(`e-${f}`).textContent}</a></li>`).join('')}</ul>`;
  }

  _validate(f) {
    const input = $(`f-${f}`);
    const err = $(`e-${f}`);
    const v = input.value.trim();
    let msg = v ? '' : REQUIRED[f];
    if (v && f === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) msg = 'E-mail incomplet. Exemple : prenom@gmail.com';
    if (v && f === 'tel' && !normalizePhone(v)) msg = 'Téléphone à vérifier. Exemple : 07 07 12 34 56 ou +33 6 12 34 56 78';
    err.textContent = msg;
    input.setAttribute('aria-invalid', String(!!msg));
    input.setAttribute('aria-describedby', err.id);
    const fix = f === 'email' && !msg && EMAIL_FIXES[v.split('@')[1].toLowerCase()];
    if (fix) {
      const fixed = `${v.split('@')[0]}@${fix}`;
      err.innerHTML = `Vouliez-vous dire <button type="button" class="link-btn">${esc(fixed)}</button> ?`;
      err.querySelector('button').addEventListener('click', () => ((input.value = fixed), this._validate(f)));
    }
    return !msg;
  }

  // ---------- demande envoyée ----------
  /** `booked` : { code, mail } renvoyé par le serveur, ou null en démonstration. */
  showBooked(order, buyer, booked, paid) {
    this.toggleDrawer(false);
    this.closePay();
    const line = (color, title, sub, price) => `<article class="ticket" style="--cat:${color}"><div><strong>${title}</strong><span>${sub}</span></div><div class="stub"><b>${formatPrice(price)}</b></div></article>`;
    if (paid) {
      $('checkout-title').textContent = `Merci ${buyer.first}, vos entrées sont payées`;
      $('checkout-info').textContent = booked
        ? `Référence ${booked.code}, payée par ${PAY_LABELS[paid]}. Présentez-la à l’entrée du salon.${booked.mail ? ` Vos entrées sont envoyées à ${buyer.email}.` : ''}`
        : `Démonstration avec ${PAY_LABELS[paid]} : aucun montant n’a été débité, rien n’a été transmis.`;
    } else {
      $('checkout-title').textContent = booked ? `Merci ${buyer.first}, votre réservation est enregistrée` : 'Démonstration : rien n’a été transmis';
      $('checkout-info').textContent = booked
        ? `Référence ${booked.code}. Vous n’avez rien à payer maintenant : notre équipe vous recontacte par e-mail ou au ${buyer.tel}. Après votre accord, vous recevrez un lien de paiement.${booked.mail ? ` Une confirmation est envoyée à ${buyer.email}.` : ''}`
        : 'Ce fichier fonctionne sans serveur. Pour réserver, utilisez le site en ligne.';
    }
    $('tickets').innerHTML =
      order.stands.map((s) => line(CATEGORIES[s.cat].color, `${CATEGORIES[s.cat].label} ${s.id}`, `${SECTORS[s.sector].name} · ${formatArea(s.area)}`, s.price)).join('') +
      order.entries.map((e) => line(BRAND.blue, plural(e.qty, `entrée ${e.type.label.toLowerCase()}`, `entrées ${e.type.label.toLowerCase()}`), dayLabel(e.day, true), e.price)).join('');
    $('checkout').showModal();
    $('checkout').scrollTop = 0;
    gsap.from('.ticket', { x: -24, opacity: 0, duration: 0.45, stagger: 0.05, ease: 'power3.out' });
  }
}

/** « 07 07 12 34 56 » (Côte d'Ivoire), « +33 6… », « 0033 6… » → format international, ou ''. */
function normalizePhone(raw) {
  let d = raw.replace(/[\s.\-()]/g, '');
  if (d.startsWith('00')) d = `+${d.slice(2)}`;
  if (/^(01|05|07|2\d)\d{8}$/.test(d)) return `+225${d}`;
  return /^\+\d{8,15}$/.test(d) ? d : '';
}
