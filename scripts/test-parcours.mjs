// Test de bout en bout du parcours de réservation et de l'espace admin (Edge sans fenêtre, temps virtuel).
//   npm test   → vérifications en console + captures dans livrables/tests/
import { spawn } from 'node:child_process';
import { build, preview } from 'vite';
import puppeteer from 'puppeteer-core';
import { randomUUID } from 'node:crypto';
import { FAKE_KEY, FAKE_PASSWORD, startFakeCinetPay } from './cinetpay-essai.mjs';
import { startSink } from './messagerie-essai.mjs';
import { startAdmin, startLocal } from './serveur-local.mjs';
import { brailleShapes, fromB32, SIZE as BRAILLE_SIZE } from '../src/braille/braille.js';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'livrables', 'tests');
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));

const VIRTUAL_TIME = `(() => {
  let now = 0;
  const epoch = Date.now();
  performance.now = () => now;
  Date.now = () => epoch + now;
  let rafs = [], rafId = 0;
  window.requestAnimationFrame = (cb) => { rafs.push({ id: ++rafId, cb }); return rafId; };
  window.cancelAnimationFrame = (id) => { rafs = rafs.filter((r) => r.id !== id); };
  const timers = new Map(); let tid = 0;
  const add = (fn, delay, args, every) => {
    const id = ++tid;
    timers.set(id, { at: now + Math.max(0, Number(delay) || 0), fn: typeof fn === 'function' ? fn : () => {}, args, every });
    return id;
  };
  window.setTimeout = (fn, delay, ...args) => add(fn, delay, args, 0);
  window.setInterval = (fn, delay, ...args) => add(fn, delay, args, Math.max(1, Number(delay) || 1));
  window.clearTimeout = window.clearInterval = (id) => timers.delete(id);
  window.__advance = (ms) => {
    const target = now + ms;
    for (;;) {
      let next = null;
      for (const [id, t] of timers) if (t.at <= target && (!next || t.at < next[1].at)) next = [id, t];
      if (!next) break;
      const [id, t] = next;
      now = Math.max(now, t.at);
      if (t.every) t.at = now + t.every; else timers.delete(id);
      try { t.fn(...t.args); } catch (e) { console.error(e); }
    }
    now = target;
    const list = rafs; rafs = [];
    for (const r of list) { try { r.cb(now); } catch (e) { console.error(e); } }
  };
})();`;

let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? '  ok  ' : '  RATÉ'} ${label}${detail !== '' ? ` (${detail})` : ''}`);
  if (!ok) failures++;
};

async function open(browser, url, viewport, reducedMotion = false) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  if (reducedMotion) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.evaluateOnNewDocument(VIRTUAL_TIME);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 2000 && !(await page.evaluate(() => !!window.__sara)); i++) {
    await page.evaluate(() => window.__advance(16));
    await new Promise((r) => setTimeout(r, 15));
  }
  const advance = async (s) => {
    for (let t = 0; t < s; t += 1 / 30) await page.evaluate(() => window.__advance(1000 / 30));
  };
  const fastForward = async (s) => {
    // par pas de 10 s : inutile de dessiner chaque seconde
    for (let left = s; left > 0; left -= 10) await page.evaluate((ms) => window.__advance(ms), Math.min(left, 10) * 1000);
  };
  const shot = (name) => page.screenshot({ path: path.join(OUT, name) });
  const mode = () => page.evaluate(() => window.__sara.director.mode);
  const text = (sel) => page.$eval(sel, (e) => e.textContent);
  /** Position à l'écran d'un stand libre visible du secteur, hors panneaux. */
  const standXY = (sector, skip = []) =>
    page.evaluate(
      ({ sector, skip }) => {
        const q = window.__sara;
        for (const s of q.stands) {
          if (s.sector !== sector || s.status !== 'free' || skip.includes(s.id)) continue;
          const p = s.position.clone().setY(0.2).project(q.camera);
          const x = ((p.x + 1) / 2) * innerWidth;
          const y = ((1 - p.y) / 2) * innerHeight;
          if (document.elementFromPoint(x, y)?.id === 'scene') return { x, y, id: s.id, price: s.price };
        }
        return null;
      },
      { sector, skip },
    );
  return { page, advance, fastForward, shot, mode, text, standXY, errors };
}

/** Ouverture, en temps réel : l'écran de choix en moins de 3 s, même si le serveur ne répond pas. */
async function ouverture(browser) {
  console.log('Ouverture');
  const mute = http.createServer(() => {}).listen(5193); // accepte les demandes, ne répond jamais
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sara-build-'));
  await compile(dir, 'http://localhost:5193');
  const site = await preview({ root: ROOT, logLevel: 'error', build: { outDir: dir }, preview: { port: 5194 } });
  const url = site.resolvedUrls.local[0];
  try {
    for (const [name, viewport] of [
      ['ordinateur', { width: 1440, height: 900 }],
      ['téléphone', { width: 390, height: 844, isMobile: true, hasTouch: true }],
    ]) {
      const ctx = await browser.createBrowserContext();
      const page = await ctx.newPage();
      await page.setViewport(viewport);
      // bonne connexion réelle : les fichiers arrivent peu à peu, pas d'un coup comme en local
      await page.emulateNetworkConditions({ download: (20 * 1024 * 1024) / 8, upload: (5 * 1024 * 1024) / 8, latency: 60 });
      await page.evaluateOnNewDocument(() => {
        const look = () => (document.querySelector('#route[open]') ? (window.__at = performance.now()) : setTimeout(look, 10));
        look();
        addEventListener('playing', (e) => e.target.matches?.('#intro video') && (window.__film = true), true);
      });
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__at, { timeout: 40000, polling: 50 });
      const [at, film] = await page.evaluate(() => [Math.round(window.__at), !!window.__film]);
      check(`${name} : écran de choix en moins de 3 s`, at < 3000, `${at} ms`);
      check(`${name} : logo déjà affiché`, await page.$eval('#route .logo', (e) => !!e.querySelector('svg')));
      check(`${name} : film d’ouverture joué`, film);
      await page.click('[data-route="visit"]');
      check(`${name} : choix pris en compte avant la fin du chargement`, await page.evaluate(() => !document.getElementById('route').open));
      await ctx.close();
    }
  } finally {
    await site.close();
    mute.closeAllConnections();
    mute.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function desktop(browser, url) {
  console.log('Ordinateur');
  const t = await open(browser, url, { width: 1440, height: 900 });
  const { page, advance, shot, text } = t;
  await advance(3);
  check('après l’ouverture : plan général', (await t.mode()) === 'overview');
  check('avant le choix, pas de panneau', await page.$eval('#panel', (e) => getComputedStyle(e).display === 'none'));
  check('la scène 3D a remplacé le film d’ouverture', await page.evaluate(() => !document.getElementById('intro') && !document.getElementById('loader')));
  check('écran de choix exposant / visiteur', await page.$eval('#route', (e) => e.open));
  await shot('03a-choix-parcours.png');
  await page.click('[data-route="visit"]');
  await advance(0.5);
  check('parcours visiteur : onglet Visiter', !(await page.$eval('#route', (e) => e.open)) && (await page.$eval('#tab-visit', (e) => e.getAttribute('aria-selected'))) === 'true');
  check('le panneau apparaît après le choix', await page.$eval('#panel', (e) => getComputedStyle(e).display !== 'none'));
  check('visiteur : onglet Exposer caché', await page.$eval('#tab-expo', (e) => e.hidden));
  check('le choix mène au site des visiteurs', await page.evaluate(() => location.pathname === '/visiteurs'));
  await shot('03-plan-general.png');

  // entrées visiteurs
  await page.click('[data-day="1"]'); // jour 1 choisi par défaut : retiré
  check('aucun jour : ajout impossible', await page.$eval('#entries-add', (e) => e.disabled));
  await page.click('[data-day="3"]');
  for (let i = 0; i < 2; i++) await page.click('[data-type="adulte"][data-step="1"]');
  await page.click('[data-type="enfant"][data-step="1"]');
  check('total des entrées', /3 entrées.*2\s?500/.test(await text('#entries-add')), await text('#entries-add'));
  await page.click('[data-day="4"]');
  check('plusieurs jours : entrées comptées pour chacun', /6 entrées \(3 × 2 jours\).*5\s?000/.test(await text('#entries-add')), await text('#entries-add'));
  await shot('03b-plusieurs-jours.png');
  await page.click('[data-day="4"]');
  await page.click('#entries-add');
  await advance(1);
  check('entrées ajoutées', (await text('#cart-count')) === '3');
  check('pas de champ entreprise pour un visiteur', await page.$eval('#w-company', (e) => e.hidden));
  check('bouton vert « Payer maintenant »', (await text('#cart-checkout')) === 'Payer maintenant' && (await page.$eval('#cart-checkout', (e) => e.classList.contains('btn-paynow'))));
  await page.click('#cart-close');
  await advance(0.5);

  // promenade
  for (const [i, id] of ['entree', 'elevage', 'machines', 'village', 'scene', 'market', 'park'].entries()) {
    await page.click(`[data-place="${id}"]`);
    await advance(3);
    if (!i) check('promenade à hauteur d’yeux', (await t.mode()) === 'seat');
    await shot(`04-promenade-${id}.png`);
    if (!i) {
      // visite guidée : un clic au sol fait avancer
      const before = await page.evaluate(() => window.__sara.director.look.eye.toArray());
      await page.mouse.move(900, 640);
      await advance(0.1);
      check('repère au sol sous le pointeur', await page.evaluate(() => window.__sara.scene.children.some((o) => o.userData.walkMarker && o.visible)));
      await shot('04a-visite-guidee-repere.png');
      await page.mouse.click(900, 640);
      await advance(3);
      const after = await page.evaluate(() => window.__sara.director.look.eye.toArray());
      const moved = Math.hypot(after[0] - before[0], after[2] - before[2]);
      check('un clic au sol fait avancer', moved > 2, `${moved.toFixed(1)} m`);
      await page.keyboard.press('ArrowUp');
      await advance(2);
      const step = await page.evaluate(() => window.__sara.director.look.eye.toArray());
      check('la flèche haut fait avancer', Math.hypot(step[0] - after[0], step[2] - after[2]) > 0.7);
      await shot('04b-visite-guidee.png');
    }
  }
  await page.click('#hud-back');
  await advance(2.5);

  // paiement des entrées
  await page.click('#cart-btn');
  await advance(0.6);
  for (const [id, v] of Object.entries({ first: 'Awa', last: 'Koné', email: 'awa@example.com', tel: '07 07 12 34 56' })) await page.type(`#f-${id}`, v);
  await page.click('#cart-checkout');
  await advance(0.5);
  check('fenêtre de paiement : 5 moyens', (await page.$eval('#pay', (e) => e.open)) && (await page.$$('#pay-methods input')).length === 5);
  check('PAYER grisé tant que rien n’est choisi', await page.$eval('#pay-go', (e) => e.disabled));
  await page.click('.pay-opt:has(input[value="wave"])');
  check('PAYER actif après le choix', await page.$eval('#pay-go', (e) => !e.disabled));
  await shot('04c-paiement.png');
  await page.click('#pay-go');
  await advance(2);
  check('entrées payées', /payées/.test(await text('#checkout-title')) && /Wave/.test(await text('#checkout-info')), await text('#checkout-title'));
  await shot('04d-paiement-fait.png');
  await page.click('#checkout-close');
  await advance(1);

  // changement de profil : exposant
  await page.click('#route-change');
  await advance(0.6);
  check('changer de profil : écran de choix', await page.$eval('#route', (e) => e.open));
  await page.click('[data-route="expo"]');
  await advance(0.6);
  check('exposant : onglet Visiter caché', await page.$eval('#tab-visit', (e) => e.hidden) && (await page.evaluate(() => location.pathname === '/exposants')) && (await page.$eval('#tab-expo', (e) => e.getAttribute('aria-selected'))) === 'true');
  check('8 espaces d’exposition', (await page.$$eval('#spaces [data-space]', (l) => l.map((b) => b.dataset.space).join())) === 'hall,agro,produits,betail,filiere,engins,village,market');
  await shot('04e-exposer-espaces.png');

  // secteur puis stand
  const tags = await page.$$('#tags button:not(.off)');
  check('étiquettes de secteurs visibles', tags.length >= 5, tags.length);
  await page.evaluate(() => document.querySelectorAll('#tags button')[0].click());
  await advance(2.5);
  await shot('05-secteur-hall.png');
  let s = await t.standXY('hall');
  await page.mouse.move(s.x, s.y);
  await advance(0.4);
  check('survol : numéro et prix', (await text('#cursor-label')).startsWith(s.id), await text('#cursor-label'));
  await page.mouse.click(s.x, s.y);
  await advance(2.6);
  await shot('06-presentation.png');
  await advance(4);
  check('arrivée dans le stand', (await t.mode()) === 'seat' && (await text('#sc-id')) === s.id, s.id);
  await shot('07-dans-le-stand.png');
  await page.click('#sc-tour');
  await advance(3.5);
  await shot('08-tour-360.png');
  await page.click('#sc-back');
  await advance(2.5);

  // un deuxième emplacement, au parc à bétail : la sélection s'additionne
  await page.evaluate(() => document.querySelectorAll('#tags button')[4].click());
  await advance(2.5);
  await shot('09-secteur-betail.png');
  const b = await t.standXY('betail');
  await page.mouse.click(b.x, b.y);
  await advance(6);
  await shot('10-betail.png');
  check('sélection multiple', /2 emplacements/.test(await text('#sc-add')), await text('#sc-add'));
  await page.click('#sc-add');
  await advance(1);
  check('panier complet', (await text('#cart-count')) === '2');
  check('minuteur de 10 minutes', /^(10:00|9:5\d)$/.test(await text('#hold-time')), await text('#hold-time'));
  check('champs exposant et animaux', await page.evaluate(() => !document.getElementById('w-company').hidden && !document.getElementById('w-species').hidden));
  await page.evaluate(() => ['first', 'last', 'email', 'tel'].forEach((f) => (document.getElementById(`f-${f}`).value = '')));
  check('bouton « Réserver maintenant » pour un exposant', (await text('#cart-checkout')) === 'Réserver maintenant');
  await page.click('#cart-checkout');
  await advance(0.3);
  check('formulaire vide refusé', (await page.$$('#form-errors li')).length === 6);
  await shot('11-erreurs.png');
  for (const [id, v] of Object.entries({ first: 'Awa', last: 'Koné', company: 'Ferme de démonstration', email: 'awa@example.com', tel: '07 07 12 34 56' })) await page.type(`#f-${id}`, v);
  await page.select('#f-species', 'Bovins');
  await advance(0.3);
  check('erreurs effacées une fois corrigées', await page.$eval('#form-errors', (e) => e.hidden));
  await shot('12-reservation.png');
  await page.click('#cart-checkout');
  await advance(3);
  check('récapitulatif : deux emplacements', (await page.$$('.ticket')).length === 2);
  check('rien à payer, démonstration annoncée', /Démonstration/.test(await text('#checkout')), await text('#checkout-info'));
  await shot('13-confirmation.png');
  await page.click('#checkout-close');
  await advance(3);
  check('emplacements marqués réservés', await page.evaluate((ids) => ids.every((id) => window.__sara.byId.get(id).status === 'sold'), [s.id, b.id]));
  check('panier vidé', (await text('#cart-count')) === '0');

  // meilleur emplacement, puis délai dépassé
  await page.click('#tab-expo');
  await page.click('[data-space="village"]');
  await advance(2.5);
  await shot('14-village.png');
  await page.click('#best-btn');
  await advance(6);
  await shot('15-restauration.png');
  const best = await text('#sc-id');
  check('meilleur emplacement restauration', best.startsWith('V'), best);
  await page.click('#sc-add');
  await t.fastForward(485);
  check('prolongation proposée à 2 min de la fin', await page.$eval('#hold-extend', (e) => !e.hidden));
  await page.click('#hold-extend');
  await t.fastForward(300);
  check('toujours gardé après prolongation', await page.evaluate((id) => window.__sara.byId.get(id).status === 'reserved', best));
  await t.fastForward(130);
  check('libéré au bout du délai', await page.evaluate((id) => window.__sara.byId.get(id).status === 'free', best));
  check('aucune erreur de page', t.errors.length === 0, t.errors.join(' | '));
  await page.close();
}

/** Les deux sites : /visiteurs et /exposants arrivent directement sur leur parcours, sans écran de choix. */
async function sites(browser, url) {
  console.log('Deux sites');
  for (const [path_, route, other] of [['visiteurs', 'visit', 'expo'], ['exposants', 'expo', 'visit']]) {
    const t = await open(browser, `${url}${path_}`, { width: 1280, height: 720 }, true);
    await t.advance(1.5);
    check(`/${path_} : pas d’écran de choix`, !(await t.page.$eval('#route', (e) => e.open)));
    check(`/${path_} : son onglet seul`, (await t.page.$eval(`#tab-${route}`, (e) => !e.hidden && e.getAttribute('aria-selected') === 'true')) && (await t.page.$eval(`#tab-${other}`, (e) => e.hidden)));
    check(`/${path_} : aucune erreur de page`, t.errors.length === 0, t.errors.join(' | '));
    await t.page.close();
  }
}

async function keyboard(browser, url) {
  console.log('Clavier, animations réduites');
  const t = await open(browser, url, { width: 1280, height: 720 }, true);
  const { page, advance, text } = t;
  await advance(1);
  check('arrivée directe au plan général', (await t.mode()) === 'overview');
  check('écran de choix au clavier', await page.$eval('#route', (e) => e.open && e.contains(document.activeElement)));
  await page.keyboard.press('Escape');
  await advance(0.3);
  check('Échap ne contourne pas le choix', await page.$eval('#route', (e) => e.open));
  await page.focus('[data-route="expo"]');
  await page.keyboard.press('Enter');
  await advance(0.3);
  check('le clavier reprend dans le panneau', await page.evaluate(() => document.activeElement.id === 'tab-expo'));
  await page.focus('#plan2d-btn');
  await page.keyboard.press('Enter');
  await advance(0.5);
  check('le plan 2D s’ouvre au clavier', await page.$eval('#plan2d', (e) => e.open));
  await page.type('#p-search', 'h12');
  await page.focus('#p-list button');
  await page.keyboard.press('Enter');
  await advance(0.3);
  await t.shot('20-plan-2d-recherche.png');
  const chosen = await text('#p-choice b');
  await page.click('[data-do="reserve"]');
  await advance(1);
  check('réservation depuis le plan 2D', (await text('#cart-list')).includes(chosen), chosen);
  await t.shot('21-petit-ecran.png');
  await page.click('#plan2d-btn');
  await page.evaluate(() => {
    document.getElementById('p-search').value = '';
    document.getElementById('p-sector').dispatchEvent(new Event('change'));
  });
  await advance(0.3);
  await t.shot('22-plan-2d.png');
  check('aucune erreur de page', t.errors.length === 0, t.errors.join(' | '));
  await page.close();
}

async function mobile(browser, url) {
  console.log('Téléphone');
  const t = await open(browser, url, { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const { page, advance, text } = t;
  await advance(8);
  await t.shot('30a-mobile-choix.png');
  await page.tap('[data-route="expo"]');
  await advance(0.5);
  check('parcours exposant : onglet Exposer', (await page.$eval('#tab-expo', (e) => e.getAttribute('aria-selected'))) === 'true');
  await t.shot('30-mobile.png');
  check('pas de débordement horizontal', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.tap('#tab-expo');
  await advance(0.4);
  await t.shot('31-mobile-exposer.png');
  await page.tap('[data-space="produits"]');
  await page.evaluate(() => document.querySelectorAll('#tags button')[2].click());
  await advance(3);
  await t.shot('32-mobile-secteur.png');
  const s = await t.standXY('produits');
  await page.touchscreen.tap(s.x, s.y);
  await advance(7);
  check('stand choisi au doigt', !!s.id && (await t.mode()) === 'seat', await text('#sc-id'));
  await t.shot('33-mobile-stand.png');
  await page.tap('#sc-add');
  await advance(1);
  await t.shot('34-mobile-panier.png');
  check('panier', (await text('#cart-count')) === '1');
  check('aucune erreur de page', t.errors.length === 0, t.errors.join(' | '));
  await page.close();
}

/** Deux acheteurs reliés au serveur de réservation local. */
async function online(browser) {
  console.log('Avec le serveur');
  const local = await startLocal({ port: 5196, dbPort: 5496 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sara-build-'));
  await compile(dir, local.url);
  const site = await preview({ root: ROOT, logLevel: 'error', build: { outDir: dir }, preview: { port: 5195 } });
  const url = site.resolvedUrls.local[0];
  const view = { width: 1280, height: 800 };
  const until = async (t, fn, arg) => {
    for (let i = 0; i < 300; i++) {
      await t.page.evaluate(() => window.__advance(50));
      if (await t.page.evaluate(fn, arg)) return true;
      await new Promise((r) => setTimeout(r, 20));
    }
    return false;
  };
  const choose = (t, id) => t.page.evaluate((i) => (window.__sara.select(window.__sara.byId.get(i), 0, 0, true), document.getElementById('sc-add').click()), id);
  const count = (n) => [(v) => document.getElementById('cart-count').textContent === v, String(n)];
  const toast = (re) => [(r) => new RegExp(r).test(document.getElementById('toast').textContent), re];
  const status = (id, st) => [([i, v]) => window.__sara.byId.get(i).status === v, [id, st]];
  const book = async (t) => {
    await t.page.evaluate(() => {
      const v = { first: 'Awa', last: 'Test', company: 'Ferme test', email: 'awa@example.com', tel: '0707123456' };
      for (const [k, x] of Object.entries(v)) document.getElementById(`f-${k}`).value = x;
      document.getElementById('cart-checkout').click();
    });
  };
  try {
    const a = await open(browser, url, view, true);
    const b = await open(browser, url, view, true);
    check('tout est libre au départ', await a.page.evaluate(() => window.__sara.stands.every((s) => s.status === 'free')));
    await choose(a, 'H-120');
    check('A réserve H-120', await until(a, ...count(1)));
    await choose(b, 'H-120');
    check('B, qui le voyait encore libre, est refusé', await until(b, ...toast('vient d’être pris')));
    check('B le voit maintenant en cours', await until(b, ...status('H-120', 'held')));
    await a.page.close();
    check('toujours gardé côté serveur', (await local.admin.query('select 1 from holds')).rowCount === 1);

    const c = await open(browser, url, view, true);
    await choose(c, 'H-122');
    await until(c, ...count(1));
    await c.page.reload({ waitUntil: 'domcontentloaded' });
    await until(c, () => !!window.__sara);
    check('page rechargée : la réservation est retrouvée', await until(c, ...count(1)));
    await book(c);
    check('réservation enregistrée sans payer', await until(c, () => document.getElementById('checkout').open));
    const info = await c.text('#checkout-info');
    const { rows } = await local.admin.query(`select code, amount, email from orders where status = 'new'`);
    check('même numéro dans la base', rows.length === 1 && info.includes(rows[0].code), info);
    await b.page.bringToFront();
    check('B revient sur son onglet et voit H-122 réservé', await until(b, ...status('H-122', 'sold')));

    // visiteur : entrées payées en ligne
    const v = await open(browser, url, view, true);
    await until(v, () => document.getElementById('route').open);
    await v.page.evaluate(() => {
      document.querySelector('[data-route="visit"]').click();
      document.querySelector('[data-type="adulte"][data-step="1"]').click();
      document.getElementById('entries-add').click();
      const x = { first: 'Ali', last: 'Visiteur', email: 'ali@example.com', tel: '0707123457' };
      for (const [k, val] of Object.entries(x)) document.getElementById(`f-${k}`).value = val;
      document.getElementById('cart-checkout').click();
      document.querySelector('#pay-methods input[value="orange"]').click();
      document.getElementById('pay-go').click();
    });
    check('visiteur : paiement enregistré', await until(v, () => document.getElementById('checkout').open && /payées/.test(document.getElementById('checkout-title').textContent)));
    const vp = (await local.admin.query(`select status, pay_method from orders where email = 'ali@example.com'`)).rows[0];
    check('commande payée par Orange Money dans la base', vp?.status === 'paid' && vp.pay_method === 'orange', JSON.stringify(vp));
    await v.page.close();

    // exposant confirmé : lien de paiement
    const cid = (await local.admin.query(`select id from orders where email = 'awa@example.com'`)).rows[0].id;
    await local.admin.query(`select set_order_status($1, 'confirmed', null)`, [cid]);
    await local.admin.query(`update admin_settings set payment = '{"bank":{"name":"Banque Test","holder":"SARA 2027","iban":"CI93 CI00 0000 0000 0000 0000 000","bic":"TESTCIAB"},"pispi":{"alias":"sara2027","qr":""}}'`);
    const token = (await local.admin.query('select pay_token from orders where id = $1', [cid])).rows[0].pay_token;
    const p = await browser.newPage();
    await p.setViewport(view);
    await p.goto(`${url}paiement.html?t=${token}`);
    await p.waitForFunction(() => !document.getElementById('content').hidden, { timeout: 8000 }).catch(() => {});
    check('page de paiement : réservation affichée', await p.evaluate(() => /Régler la réservation SARA-/.test(document.getElementById('title').textContent)));
    check('Terminer grisé sans choix', await p.$eval('#finish', (e) => e.disabled));
    await p.click('.opt:has(input[value="virement"])');
    check('virement : coordonnées bancaires', await p.evaluate(() => !document.querySelector('[data-for="virement"]').hidden && /CI93/.test(document.getElementById('bank').textContent)));
    check('Terminer orange une fois choisi', await p.waitForFunction(() => { const e = document.getElementById('finish'); return !e.disabled && getComputedStyle(e).backgroundColor === 'rgb(207, 56, 0)'; }, { timeout: 3000 }).then(() => true, () => false));
    await p.screenshot({ path: path.join(OUT, '35-lien-paiement.png'), fullPage: true });
    await p.click('#finish');
    check('choix enregistré', await p.waitForFunction(() => !!document.querySelector('.done'), { timeout: 8000 }).then(() => true, () => false));
    check('moyen noté dans la base', (await local.admin.query('select pay_method from orders where id = $1', [cid])).rows[0].pay_method === 'virement');
    await p.screenshot({ path: path.join(OUT, '36-lien-paiement-fait.png'), fullPage: true });
    await p.close();

    // formulaire d'équipe : réservation soldée, 2 membres avec photo
    await local.admin.query(`update orders set status = 'paid' where id = $1`, [cid]);
    const team = (await local.admin.query('select code, team_token from orders where id = $1', [cid])).rows[0];
    const photo = path.join(dir, 'photo-test.jpg');
    fs.writeFileSync(photo, await b.page.screenshot({ type: 'jpeg', quality: 80, clip: { x: 0, y: 0, width: 320, height: 400 } }));
    const e = await browser.newPage();
    await e.setViewport({ width: 390, height: 844 });
    const eErrors = [];
    e.on('pageerror', (x) => eErrors.push(x.message));
    await e.goto(`${url}equipe.html?t=${team.team_token}`);
    check('équipe : réservation chargée par le lien', await e.waitForFunction((c) => document.getElementById('summary')?.textContent.includes(c), { timeout: 8000 }, team.code).then(() => true, () => false));
    const fill = async (i, last, first) => {
      if (i > 0) await e.click('#add');
      const m = `.member:nth-of-type(${i + 1})`;
      await e.type(`${m} [name="last"]`, last);
      await e.type(`${m} [name="first"]`, first);
      await e.type(`${m} [name="phone"]`, '0707000001');
      await e.type(`${m} [name="role"]`, 'Commercial');
      const input = await e.$(`${m} input[type="file"][name="choose"]`);
      await input.uploadFile(photo);
      await e.waitForFunction((sel) => !!document.querySelector(`${sel} img.photo[src^="data:image/jpeg"]`), { timeout: 8000 }, m);
    };
    await fill(0, 'Kone', 'Awa');
    await fill(1, 'Yao', 'Koffi');
    for (const width of [390, 320]) {
      await e.setViewport({ width, height: 844 });
      const over = await e.evaluate(() => {
        const t = document.getElementById('summary');
        return { page: document.documentElement.scrollWidth - innerWidth, summary: Math.round(t.getBoundingClientRect().right - t.parentElement.getBoundingClientRect().right) };
      });
      check(`équipe : rien ne dépasse sur un téléphone de ${width} px`, over.page <= 0 && over.summary <= 0, JSON.stringify(over));
    }
    await e.setViewport({ width: 390, height: 844 });
    await e.screenshot({ path: path.join(OUT, '37-equipe.png'), fullPage: true });
    await e.click('#validate');
    check('équipe validée : message affiché', await e.waitForFunction(() => /validée/i.test(document.getElementById('state').textContent), { timeout: 8000 }).then(() => true, () => false));
    check('équipe : 2 membres en base', (await local.admin.query('select count(*)::int n from team_members where order_id = $1 and replaced_at is null', [cid])).rows[0].n === 2);
    await e.screenshot({ path: path.join(OUT, '38-equipe-validee.png'), fullPage: true });
    // sans lien : n° de réservation et e-mail
    await e.goto(`${url}equipe.html`);
    await e.waitForSelector('#find-order', { visible: true, timeout: 8000 });
    await e.type('#find-order', team.code);
    await e.type('#find-contact', 'awa@example.com');
    await e.click('#find-go');
    check('équipe : retrouvée par n° et e-mail', await e.waitForFunction((c) => document.getElementById('summary')?.textContent.includes(c) && document.querySelectorAll('.member').length === 2, { timeout: 8000 }, team.code).then(() => true, () => false));
    check('équipe : aucune erreur de page', eErrors.length === 0, eErrors.join(' | '));
    await e.close();

    await choose(b, 'H-123');
    await until(b, ...count(1));
    await local.stop();
    await book(b);
    check('serveur coupé : message clair', await until(b, ...toast('ne répond pas')));
    check('panier conservé, aucune fausse confirmation', (await b.text('#cart-count')) === '1' && !(await b.page.evaluate(() => document.getElementById('checkout').open)));
    check('bouton de nouveau actif', await b.page.evaluate(() => !document.getElementById('cart-checkout').disabled));
    const bugs = [...b.errors, ...c.errors].filter((e) => !/Failed to load resource/.test(e)); // refus attendus du serveur
    check('aucune erreur de page', bugs.length === 0, bugs.join(' | '));
  } finally {
    await local.stop().catch(() => {});
    await site.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Paiement en ligne : aller-retour par la page de paiement d'un faux CinetPay, visiteur puis exposant. */
async function cinetpay(browser) {
  console.log('Paiement CinetPay');
  const fake = await startFakeCinetPay(5189);
  const siteUrl = 'http://localhost:5188';
  const local = await startLocal({ port: 5190, dbPort: 5490, siteUrl, cinetpay: { apiKey: FAKE_KEY, apiPassword: FAKE_PASSWORD, baseUrl: fake.url } });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sara-build-'));
  await compile(dir, local.url);
  const site = await preview({ root: ROOT, logLevel: 'error', build: { outDir: dir }, preview: { port: 5188, strictPort: true } });
  const view = { width: 1280, height: 800 };
  /** Attend un état de la page, en faisant avancer son horloge virtuelle (rechargements compris). */
  const pump = async (page, fn) => {
    for (let i = 0; i < 600; i++) {
      const ok = await page.evaluate(fn).catch(() => false);
      if (ok) return true;
      await page.evaluate(() => window.__advance?.(50)).catch(() => {});
      await new Promise((r) => setTimeout(r, 25));
    }
    return false;
  };
  const buyEntries = (t, method) =>
    t.page.evaluate((m) => {
      document.querySelector('[data-route="visit"]').click();
      document.querySelector('[data-type="adulte"][data-step="1"]').click();
      document.getElementById('entries-add').click();
      const x = { first: 'Ali', last: 'Visiteur', email: 'ali@example.com', tel: '0707123457' };
      for (const [k, val] of Object.entries(x)) document.getElementById(`f-${k}`).value = val;
      document.getElementById('cart-checkout').click();
      document.querySelector(`#pay-methods input[value="${m}"]`).click();
      document.getElementById('pay-go').click();
    }, method);
  try {
    // visiteur : payé chez CinetPay, de retour sur le site avec ses entrées
    const v = await open(browser, `${siteUrl}/`, view, true);
    await pump(v.page, () => document.getElementById('route').open);
    await buyEntries(v, 'wave');
    check('CinetPay : retour sur le site, entrées payées', await pump(v.page, () => document.getElementById('checkout')?.open && /payées/.test(document.getElementById('checkout-title').textContent)));
    const vp = (await local.admin.query(`select o.status, o.code, t.method, t.status ts from orders o join cinet_payments t on t.order_id = o.id where o.email = 'ali@example.com'`)).rows[0];
    check('CinetPay : commande payée, vérifiée auprès de CinetPay', vp?.status === 'paid' && vp.ts === 'paid' && vp.method === 'wave', JSON.stringify(vp));
    check('CinetPay : référence et moyen affichés', await v.page.evaluate((code) => document.getElementById('checkout-info').textContent.includes(code) && /Wave/.test(document.getElementById('checkout-info').textContent), vp?.code));
    check('CinetPay : adresse nettoyée après le retour', await v.page.evaluate(() => !location.search));
    await v.page.evaluate(() => window.__advance(1500));
    check('CinetPay : les entrées achetées s’affichent', await v.page.evaluate(() => document.querySelectorAll('#tickets .ticket').length === 1 && /entrée adulte/.test(document.getElementById('tickets').textContent)));
    await v.shot('37-cinetpay-entrees-payees.png');
    await v.page.close();

    // visiteur : paiement refusé, le panier revient
    fake.result = 'ko';
    const w = await open(browser, `${siteUrl}/`, view, true);
    await pump(w.page, () => document.getElementById('route').open);
    await buyEntries(w, 'orange');
    check('CinetPay refusé : message clair', await pump(w.page, () => /n’a pas abouti/.test(document.getElementById('toast')?.textContent ?? '')));
    check('CinetPay refusé : entrées de nouveau dans le panier', await pump(w.page, () => document.getElementById('cart-count').textContent === '1'));
    check('CinetPay refusé : rien de payé', (await local.admin.query(`select count(*)::int n from orders where email = 'ali@example.com' and status = 'paid'`)).rows[0].n === 1);
    const bugs = [...v.errors, ...w.errors].filter((e) => !/Failed to load resource/.test(e));
    check('aucune erreur de page', bugs.length === 0, bugs.join(' | '));
    await w.page.close();
    fake.result = 'ok';

    // exposant : pas de paiement en ligne, il paie par Mobile Money PI-SPI
    const code = (await local.admin.query(`select direct_sale(gen_random_uuid(), '{"company":"Agro Test","last":"Yao","email":"yao@example.com","tel":"+2250700000001"}', array['EN-01'], false, 'adminsara') c`)).rows[0].c;
    const ex = (await local.admin.query('select pay_token from orders where code = $1', [code])).rows[0];
    const p = await browser.newPage();
    await p.setViewport(view);
    await p.goto(`${siteUrl}/paiement.html?t=${ex.pay_token}`);
    await p.waitForFunction(() => !document.getElementById('content').hidden, { timeout: 8000 }).catch(() => {});
    check('exposant : pas de paiement CinetPay sur son lien', await p.evaluate(() => !document.querySelector('input[value="cinetpay"]') && !/CinetPay/.test(document.body.textContent)));
    check('exposant : Mobile Money PI-SPI proposé en premier', await p.evaluate(() => document.querySelector('input[name="method"]')?.value === 'pispi'));
    await p.close();
  } finally {
    await local.stop().catch(() => {});
    await fake.close();
    await site.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Espace admin : superadmin, équipe, hors ventes, messagerie, emplacements, commercial, téléphone. */
async function admin(browser) {
  console.log('Espace admin');
  const url = 'http://localhost:5194';
  const local = await startLocal({ port: 5196, dbPort: 5496, adminUrl: url });
  const space = await startAdmin(local, { port: 5194 });
  const sink = await startSink(5193);
  const reserve = async (first, last, company, stands, entries = []) => {
    const session = randomUUID();
    if (stands.length) await local.rpc('hold_stands', { p_session: session, p_ids: stands });
    const { rows } = await local.admin.query('select coalesce(sum(price), 0)::int t from stands where id = any ($1)', [stands]);
    const total = rows[0].t + entries.reduce((n, e) => n + e.qty * 1000, 0);
    const buyer = { first, last, company, species: 'Bovins', email: `${first.toLowerCase()}@example.com`, tel: '+2250707123456' };
    return local.rpc('create_order', { p_session: session, p_order: randomUUID(), p_buyer: buyer, p_stands: stands, p_entries: entries, p_total: total });
  };
  try {
    await reserve('Moussa', 'Traoré', 'Élevage du Nord', ['ME-20']);
    await reserve('Awa', 'Koné', 'Ferme de démonstration', ['H-120', 'H-122']);
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('dialog', (d) => d.accept());
    await page.setViewport({ width: 1440, height: 900 });
    const shot = (name) => page.screenshot({ path: path.join(OUT, name) });
    const until = (fn, ...args) => page.waitForFunction(fn, { timeout: 8000 }, ...args).then(() => true, () => false);
    const toast = (re) => until((r) => new RegExp(r).test(document.getElementById('toast').textContent), re);
    await page.goto(url);
    check('connexion par identifiant', await until(() => !document.getElementById('gate').hidden && !document.querySelector('[name="id"]').closest('label').hidden));
    await shot('40-admin-acces.png');
    await page.type('[name="id"]', 'adminsara');
    await page.type('[name="password"]', 'sara2027');
    await page.click('#gate-form .primary');
    check('superadmin : tableau de bord', await until(() => document.querySelectorAll('#dash .kpi').length >= 4));
    check('bandeau : messagerie à régler', await page.$eval('#banner', (e) => !e.hidden));
    await shot('40b-admin-tableau-de-bord.png');
    await page.click('[data-tab="orders"]');
    check('les réservations s’affichent', await until(() => document.querySelectorAll('[data-order]').length === 2));
    await page.evaluate(() => [...document.querySelectorAll('[data-order]')].find((b) => /Koné/.test(b.textContent)).click());
    check('coordonnées à portée de clic', await page.evaluate(() => !!document.querySelector('a[href^="tel:+225"]') && !!document.querySelector('a[href^="mailto:awa"]')));
    await shot('41-admin-reservations.png');
    await page.click('[data-status="contacted"]');
    check('marquée « Contacté »', await until(() => document.querySelector('[data-status="contacted"]').getAttribute('aria-pressed') === 'true'));
    await page.click('[data-status="confirmed"]');
    check('confirmée : lien de paiement envoyé', await toast('lien de paiement'));
    check('lien de paiement créé', (await local.admin.query(`select 1 from orders where email = 'awa@example.com' and pay_token is not null`)).rowCount === 1);
    await page.click('[data-order]');
    await page.click('[data-status="cancelled"]');
    check('annulée', await toast('annulé'));
    check('ses emplacements sont de nouveau libres', !(await local.rpc('availability', { p_session: null })).sold.includes('ME-20'));
    await reserve('Koffi', 'Yao', 'Coopérative', ['H-124']);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    check('une nouvelle réservation arrive sans recharger', await toast('Koffi'));

    // équipe : un commercial et ses emplacements
    await page.click('[data-tab="team"]');
    await page.click('[data-new]');
    await page.type('#t-name', 'Aya Kouassi');
    await page.type('#t-login', 'aya.kouassi');
    const sector = (await local.admin.query(`select sector from stands where id = 'H-124'`)).rows[0].sector;
    await page.click(`#team [data-space="${sector}"]`);
    for (const id of ['H-120', 'H-122', 'H-124']) await page.$eval(`[data-pick="${id}"]`, (b) => b.click());
    await shot('47-admin-attribution.png');
    await page.click('[data-save]');
    check('commercial créé, mot de passe provisoire affiché', await until(() => /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/.test(document.querySelector('.pwd')?.textContent ?? '')));
    const temp = await page.$eval('.pwd', (e) => e.textContent);
    await shot('47b-admin-equipe.png');
    await page.click('[data-tab="dash"]');
    check('performances de l’équipe', await until(() => /Aya Kouassi/.test(document.getElementById('dash').textContent)));
    await shot('47c-admin-performances.png');

    // hors ventes
    await page.click('[data-tab="direct"]');
    await page.click('#direct [data-space="engins"]');
    await page.click('[data-sell="EN-01"]');
    for (const [k, v] of Object.entries({ company: 'Agro Engins CI', last: 'Diallo', email: 'diallo@example.com', tel: '07 07 00 00 01' })) await page.type(`#sale-form [name="${k}"]`, v);
    await shot('48-admin-hors-vente.png');
    await page.click('#sale-form .primary');
    check('vente directe enregistrée', await toast('Vente'));
    check('hors vente dans la base', (await local.admin.query(`select 1 from orders where channel = 'direct' and status = 'confirmed'`)).rowCount === 1);

    await page.click('[data-tab="settings"]');
    await page.select('#settings [name="provider"]', 'other');
    for (const [k, v] of Object.entries({ email: 'admin@example.com', from: 'sara@example.com', host: 'localhost' })) await page.type(`#settings [name="${k}"]`, v);
    await page.$eval('#settings [name="port"]', (e) => (e.value = '5193'));
    await page.click('[data-form="mail"] button');
    check('messagerie enregistrée', await toast('essai'), await page.$eval('#toast', (e) => e.textContent));
    await page.type('#settings [name="iban"]', 'CI93 CI00 0000 0000');
    await page.click('[data-form="payment"] button.primary');
    check('coordonnées de paiement enregistrées', await toast('Moyens'), await page.$eval('#toast', (e) => e.textContent));
    await local.mailer.flush();
    check('mails en attente envoyés', (await local.admin.query('select 1 from mails where sent_at is null')).rowCount === 0);
    check('lien de paiement reçu par l’exposant', sink.mails.some((m) => m.to === 'awa@example.com' && /paiement\.html/.test(m.raw.replace(/=\r?\n/g, ''))));
    await shot('42-admin-reglages.png');
    await page.click('[data-tab="stands"]');
    await page.type('#stand-search', 'h13');
    await page.click('[data-stand="H-130"]');
    await page.click('[data-block]');
    check('emplacement retiré de la vente', await until(() => document.querySelector('[data-stand="H-130"]').classList.contains('blocked')));
    await page.$eval('#stand-search', (e) => {
      e.value = '';
      e.dispatchEvent(new Event('input'));
    });
    await shot('43-admin-emplacements.png');

    // le commercial se connecte : mot de passe à changer, puis ses seuls emplacements
    await page.click('#logout');
    await until(() => !document.getElementById('gate').hidden);
    await page.type('[name="id"]', 'aya.kouassi');
    await page.type('[name="password"]', temp);
    await page.click('#gate-form .primary');
    check('mot de passe provisoire à remplacer', await until(() => /Choisissez/.test(document.getElementById('gate-title').textContent)));
    await page.type('[name="current"]', temp);
    await page.type('[name="next"]', 'aya-secret-2027');
    await page.click('#gate-form .primary');
    check('commercial : son tableau de bord', await until(() => !document.getElementById('app').hidden && /Mon tableau de bord/.test(document.getElementById('nav').textContent)));
    check('pas d’équipe ni de hors ventes', await page.evaluate(() => !document.querySelector('[data-tab="team"]') && !document.querySelector('[data-tab="direct"]')));
    await page.click('[data-tab="stands"]');
    check('ses 3 emplacements seulement', await until(() => document.querySelectorAll('[data-stand]').length === 3), errors.join(' | ') || (await page.evaluate(() => JSON.stringify([document.getElementById('stand-search').value, [...document.querySelectorAll('[data-stand]')].map((b) => b.dataset.stand), document.getElementById('stand-list').textContent.replace(/\s+/g, ' ').slice(0, 300)]))));
    await page.click('[data-tab="orders"]');
    check('ses réservations seulement', await page.evaluate(() => [...document.querySelectorAll('[data-order]')].every((b) => !/Traoré/.test(b.textContent))));
    await shot('49-admin-commercial.png');
    await page.click('[data-tab="dash"]');
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.reload();
    await until(() => !document.getElementById('app').hidden && !!document.querySelector('[data-tab="orders"]'));
    await page.tap('[data-tab="orders"]');
    await until(() => document.querySelectorAll('[data-order]').length > 0);
    await shot('44-admin-mobile.png');
    await page.tap('[data-order]');
    await shot('45-admin-mobile-detail.png');
    check('pas de débordement horizontal', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const mail = sink.mails.find((m) => m.to === 'awa@example.com' && m.raw.includes('paiement.html')).raw;
    await page.setContent(mail.slice(mail.indexOf('<!doctype'), mail.indexOf('</html>')));
    await shot('46-mail-lien-paiement.png');
    check('aucune erreur de page', errors.length === 0, errors.join(' | '));
    await page.close();
  } finally {
    sink.stop();
    await space.close();
    await local.stop();
  }
}

/** Applis de contrôle : Espaces (billet déjà passé à l'entrée → orange) et Entrée (badge braille lu sur une image). */
async function controle(browser) {
  console.log('Applis de contrôle');
  const url = 'http://localhost:5187';
  const local = await startLocal({ port: 5186, dbPort: 5486, adminUrl: url });
  const space = await startAdmin(local, { port: 5187 });
  try {
    // billet visiteur payé, déjà passé à l'entrée principale
    const v = await local.rpc('create_order', { p_session: randomUUID(), p_order: randomUUID(), p_buyer: { first: 'Ali', last: 'Diallo', email: 'ali@example.com', tel: '+2250707000002' }, p_stands: [], p_entries: [{ day: 1, type: 'adulte', qty: 1 }], p_total: 1000 });
    const vid = (await local.admin.query('select id from orders where code = $1', [v.code ?? v])).rows[0]?.id ?? (await local.admin.query(`select id from orders where email = 'ali@example.com'`)).rows[0].id;
    await local.admin.query(`update orders set status = 'paid' where id = $1`, [vid]);
    const ticket = (await local.admin.query('select code from issue_tickets($1)', [vid])).rows[0].code;
    await local.admin.query(`select scan($1, 'main', 'adminsara', false)`, [ticket]);
    // badge d'un membre d'équipe, réservation soldée
    const es = randomUUID();
    await local.rpc('hold_stands', { p_session: es, p_ids: ['H-120'] });
    await local.rpc('create_order', { p_session: es, p_order: randomUUID(), p_buyer: { first: 'Awa', last: 'Koné', company: 'Agro Plus', species: '', email: 'awa@example.com', tel: '+2250707000003' }, p_stands: ['H-120'], p_entries: [], p_total: (await local.admin.query(`select price from stands where id = 'H-120'`)).rows[0].price });
    const eid = (await local.admin.query(`select id from orders where email = 'awa@example.com'`)).rows[0].id;
    await local.admin.query(`update orders set status = 'paid' where id = $1`, [eid]);
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (x) => errors.push(x.message));
    page.on('console', (m) => m.type() === 'error' && !/401|Failed to load resource/.test(m.text()) && errors.push(m.text()));
    page.on('dialog', (d) => d.accept());
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const photo = await page.screenshot({ type: 'jpeg', quality: 70, clip: { x: 0, y: 0, width: 160, height: 200 } });
    const badge = (await local.admin.query(`insert into team_members (order_id, last_name, first_name, phone, role, photo, badge_code)
      values ($1, 'Koné', 'Awa', '+2250707000003', 'Directrice', $2, badge_code()) returning badge_code`, [eid, photo])).rows[0].badge_code;
    const until = (fn, ...args) => page.waitForFunction(fn, { timeout: 8000 }, ...args).then(() => true, () => false);

    // Espaces : choisir Hall International, billet déjà passé à l'entrée
    await page.goto(`${url}/controle-espaces.html`);
    await until(() => !document.getElementById('gate').hidden);
    await page.type('[name="id"]', 'adminsara');
    await page.type('[name="password"]', 'sara2027');
    await page.click('#login button');
    check('Espaces : choix du poste au premier lancement', await until(() => document.querySelectorAll('#space-pick [data-checkpoint]').length === 8));
    await page.screenshot({ path: path.join(OUT, '60-espaces-choix.png') });
    await page.click('#space-pick [data-checkpoint="hall"]');
    check('Espaces : nom de l’espace en haut', await until(() => /Hall International/.test(document.getElementById('space-name').textContent)));
    check('Espaces : choix gardé', await page.evaluate(() => localStorage.getItem('sara-espace') === 'hall'));
    await page.type('#code', ticket);
    await page.click('#manual button');
    check('Espaces : billet passé à l’entrée → orange « DÉJÀ SCANNÉ »', await until(() => document.getElementById('result').classList.contains('warn') && /DÉJÀ SCANNÉ/.test(document.querySelector('#result .verdict').textContent)));
    check('Espaces : historique des passages', await page.evaluate(() => /Entrée principale/.test(document.getElementById('result').textContent)));
    await page.screenshot({ path: path.join(OUT, '61-espaces-orange.png'), fullPage: true });

    // Entrée principale : image d'un badge braille passée à la fonction de lecture
    await page.goto(`${url}/controle-entree.html`);
    await until(() => !document.getElementById('app').hidden && typeof window.__lireImage === 'function');
    const shapes = brailleShapes(fromB32(badge));
    const read = await page.evaluate(async (sh, size) => {
      const c = document.createElement('canvas');
      c.width = 720;
      c.height = 720;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#c8c8c8';
      ctx.fillRect(0, 0, 720, 720);
      const k = 520 / size;
      const o = 100;
      for (const f of sh.shapes) {
        ctx.fillStyle = f.c;
        ctx.beginPath();
        if (f.t === 'circle') ctx.arc(o + f.x * k, o + f.y * k, f.r * k, 0, Math.PI * 2);
        else ctx.roundRect(o + f.x * k, o + f.y * k, f.w * k, f.h * k, (f.r ?? 0) * k);
        ctx.fill();
      }
      return window.__lireImage(c);
    }, shapes, BRAILLE_SIZE);
    check('Entrée : badge braille lu sur une image', read === true);
    check('Entrée : « BADGE RECONNU », vert', await until(() => document.getElementById('result').classList.contains('ok') && /BADGE RECONNU/.test(document.querySelector('#result .verdict').textContent)));
    check('Entrée : photo du membre', await page.evaluate(() => document.querySelector('#result img.r-photo')?.src.startsWith('data:image/jpeg')));
    check('Entrée : QR redessiné', await page.evaluate(() => { const c = document.querySelector('#result canvas.r-qr'); return !!c && c.width > 0; }));
    check('Entrée : téléphone du membre', await page.evaluate(() => /\+2250707000003/.test(document.querySelector('#result .r-who')?.textContent ?? '')));
    check('Entrée : membre et entreprise', await page.evaluate(() => /Awa/.test(document.getElementById('result').textContent) && /Agro Plus/.test(document.getElementById('result').textContent)));
    await page.screenshot({ path: path.join(OUT, '62-entree-badge.png'), fullPage: true });

    // recherche d'un exposant et passage à la main
    await page.click('#search-open');
    await page.type('#search-q', 'Agro');
    check('recherche : l’équipe et ses photos', await until(() => document.querySelectorAll('#search-results [data-member] img').length === 1));
    await page.click('#search-results [data-member]');
    check('recherche : passage à la main enregistré', await until(() => /DÉJÀ SCANNÉ|BADGE RECONNU/.test(document.querySelector('#result .verdict').textContent)) && (await local.admin.query('select count(*)::int n from scans where manual')).rows[0].n === 1);
    // espace admin : parcours d'un billet, postes, équipe d'une réservation
    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(url);
    await until(() => !document.getElementById('app').hidden && !!document.querySelector('[data-ctrl-toggle]'));
    if (await page.$eval('[data-ctrl-toggle]', (b) => b.getAttribute('aria-expanded') !== 'true')) await page.click('[data-ctrl-toggle]');
    await page.click('[data-tab="parcours"]');
    await until(() => !!document.getElementById('journey-q'));
    await page.type('#journey-q', ticket);
    check('Parcours : le billet et ses passages', await until(() => document.querySelectorAll('#journey-list tbody tr').length >= 2 && /Hall International/.test(document.getElementById('journey-list').textContent) && /Entrée principale/.test(document.getElementById('journey-list').textContent)));
    check('Parcours : résultat coloré', await page.evaluate(() => !!document.querySelector('#journey-list .res.orange') && !!document.querySelector('#journey-list .res.green')));
    await page.screenshot({ path: path.join(OUT, '63-admin-parcours.png') });
    await page.click('[data-tab="postes"]');
    check('Postes : les 9 postes', await until(() => document.querySelectorAll('#postes [data-cp]').length === 9));
    await page.type('#cp-new [name="name"]', 'Pavillon Nord');
    await page.click('#cp-new button');
    check('Postes : ajout d’un espace', await until(() => document.querySelectorAll('#postes [data-cp]').length === 10));
    await page.screenshot({ path: path.join(OUT, '64-admin-postes.png') });
    const agro = (await local.admin.query('select code from orders where id = $1', [eid])).rows[0].code;
    await page.goto(`${url}/#${agro}`);
    check('Fiche : bloc Équipe avec quota et membres', await until(() => /1\/\d+ badges?/.test(document.getElementById('order-detail').textContent) && /Awa Koné/.test(document.getElementById('order-detail').textContent) && !!document.querySelector('[data-teamlink]')));
    await page.click('[data-teamlink]');
    check('Fiche : lien d’équipe renvoyé', await until(() => /lien d’équipe/i.test(document.getElementById('toast').textContent)));
    await page.screenshot({ path: path.join(OUT, '65-admin-equipe.png') });
    check('ancienne adresse : renvoie vers l’Entrée principale', await page.goto(`${url}/controle.html`).then(() => until(() => location.pathname === '/controle-entree.html')));
    check('aucune erreur de page', errors.length === 0, errors.join(' | '));
    await page.close();
  } finally {
    await space.close();
    await local.stop();
  }
}

fs.mkdirSync(OUT, { recursive: true });
// on teste la version compilée, celle des visiteurs ; le mode « test » y laisse seulement window.__sara
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sara-build-'));
const compile = (dir, url) => {
  process.env.VITE_SUPABASE_URL = url; // prioritaire sur le fichier .env
  process.env.VITE_SUPABASE_KEY = 'local';
  return build({ root: ROOT, mode: 'test', logLevel: 'error', build: { outDir: dir, emptyOutDir: true } });
};
await compile(outDir, '');
const server = await preview({ root: ROOT, logLevel: 'error', build: { outDir }, preview: { port: 5199 } });
// sans ces options, Edge recharge la page tout seul après 3 à 4 minutes sur un profil neuf
const QUIET = ['--disable-component-update', '--disable-background-networking', '--disable-extensions', '--disable-sync', '--disable-default-apps'];
// Edge rend la main dès son lancement : on s'y connecte par son port de débogage
const PORT = 9300 + (process.pid % 600);
spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'sara-test-'))}`, '--no-first-run', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio', ...QUIET, 'about:blank'], { stdio: 'ignore' });
let browser = null;
for (let i = 0; i < 40 && !browser; i++) {
  await new Promise((r) => setTimeout(r, 250));
  browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${PORT}`, defaultViewport: null }).catch(() => null);
}
if (!browser) throw new Error('Edge n’a pas démarré');
const only = process.argv[2];
try {
  for (const run of [ouverture, desktop, sites, keyboard, mobile, online, cinetpay, admin, controle]) if (!only || run.name === only) await run(browser, server.resolvedUrls.local[0]);
} finally {
  await browser.close();
  await server.close();
  fs.rmSync(outDir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} vérification(s) en échec` : '\nTout est bon');
process.exit(failures ? 1 : 0);
