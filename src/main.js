// Point d'entrée : assemble le salon, les stands, la caméra, les effets et l'interface.
// Polices embarquées : aucun appel extérieur, le site fonctionne hors ligne.
import '@fontsource/dosis/latin-600.css';
import '@fontsource/dosis/latin-700.css';
import '@fontsource/figtree/latin-400.css';
import '@fontsource/figtree/latin-600.css';
import './styles.css';
import * as THREE from 'three';
import gsap from 'gsap';
import { LIMITS, TICKETS, applyCatalog, formatArea, formatPrice } from './config.js';
import { SECTORS, SITE } from './venue/site.js';
import { buildStands, bestStand } from './venue/stands.js';
import { createStage } from './scene/stage.js';
import { StandSystem } from './scene/stands3d.js';
import { installModels } from './scene/models.js';
import { PostFX } from './scene/postfx.js';
import { Director } from './camera/director.js';
import { Cursor } from './ui/cursor.js';
import { UI, routeFromPath } from './ui/ui.js';
import { Cart } from './ui/cart.js';
import { Sound } from './ui/sound.js';
import { Plan2D } from './ui/plan2d.js';
import { Tags } from './ui/tags.js';
import { QUALITY } from './quality.js';
import * as api from './net/api.js';

const TMP_V = new THREE.Vector3();
const TMP_O = new THREE.Vector3();
/** Repère au sol de la visite guidée : anneau blanc et disque léger. */
function walkMarker() {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.56, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4 }),
  );
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(0.42, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4 }),
  );
  ring.add(disc);
  ring.renderOrder = disc.renderOrder = 5;
  ring.userData.walkMarker = disc.userData.walkMarker = true;
  ring.visible = false;
  return ring;
}
const nextFrame = () => new Promise((r) => setTimeout(r, 16));
/** Entre deux étapes longues : la page respire, et l'écran de choix passe d'abord si le film est près de finir. */
async function breathe() {
  await nextFrame();
  if (performance.now() > 1500) await window.__intro.ended;
  await nextFrame();
}
const HOLD_MS = 10 * 60 * 1000; // emplacements gardés 10 min
const EXTEND_MS = 5 * 60 * 1000; // + 5 min, une seule fois
const REFRESH_MS = 15 * 1000; // disponibilités relues sur le serveur
const ERRORS = {
  stand_unavailable: 'Un de ces emplacements vient d’être pris. Choisissez-en un autre.',
  too_many_stands: `${LIMITS.stands} emplacements maximum par commande.`,
  hold_expired: 'Délai dépassé : vos emplacements ne sont plus gardés. Choisissez-les de nouveau.',
  price_changed: 'Les tarifs viennent de changer. Rechargez la page pour voir les nouveaux prix.',
  invalid_buyer: 'Vérifiez vos coordonnées, puis réessayez.',
  network: 'Le serveur ne répond pas. Vérifiez votre connexion, puis réessayez.',
  already_paid: 'Cette commande est déjà payée.',
  payment_refused: 'CinetPay n’a pas pu ouvrir le paiement. Vous n’avez pas été débité. Réessayez.',
  payment_network: 'CinetPay ne répond pas. Vous n’avez pas été débité. Réessayez dans un instant.',
  payment_auth: 'Le paiement en ligne est momentanément indisponible. Vous n’avez pas été débité.',
};
const errorText = (e) => ERRORS[e.message] ?? 'La réservation n’a pas abouti. Réessayez dans un instant.';

async function boot() {
  const canvas = document.getElementById('scene');
  const cart = new Cart();
  const sound = new Sound();
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  // dates et tarifs de l'espace admin ; serveur muet : valeurs de départ, et la réservation sera refusée proprement
  // tout est demandé d'un coup, pendant que la scène se construit
  const server = api.ONLINE ? { catalog: api.catalog().catch(() => null), states: Promise.all([api.availability(), api.myHold()]) } : null;
  server?.states.catch(() => {}); // l'échec est traité plus bas
  // les enseignes sont dessinées avec ces polices
  await Promise.all(['600 20px Dosis', '700 20px Dosis', '400 16px Figtree'].map((f) => document.fonts.load(f))).catch(() => {});
  await window.__intro.started;
  const stage = await createStage(canvas, breathe);
  const { renderer, scene, camera } = stage;
  const prices = await server?.catalog;
  if (prices) applyCatalog(prices);
  const { stands, byId } = buildStands();

  let current = []; // emplacements choisis, pas encore réservés (chaque clic en ajoute)
  let anchor = null; // celui dont on montre la vue
  let cinematicDone = false;
  let holdUntil = 0;
  let extended = false;
  let busy = false; // une demande au serveur est en cours
  let orderId = null; // même numéro si l'acheteur renvoie la même commande

  const ui = new UI({
    onEntries: (days, counts) => {
      if (busy || !days.length) return false;
      const n = Object.values(counts).reduce((a, b) => a + b, 0) * days.length;
      if (cart.entryCount + n > LIMITS.entries) {
        ui.toast(`${LIMITS.entries} entrées maximum par commande.`);
        return false;
      }
      for (const day of days) cart.addEntries(day, counts);
      sound.confirm();
      ui.toggleDrawer(true);
      return true;
    },
    onFilter: (fly) => {
      system.setFilter(ui.match);
      ui.updateAvailability(stands);
      if (fly && ui.space) toSector(SECTORS[ui.space]);
      else if (fly) backToOverview(true);
    },
    onBest: () => {
      const best = bestStand(stands, (s) => (ui.match ? ui.match(s) : s.cat === 'exposant'));
      if (best) select(best, innerWidth / 2, innerHeight / 2, true);
      else ui.toast('Aucun emplacement libre avec ces critères. Essayez une autre surface.');
    },
    onVisit: (place) => {
      if (director.mode === 'intro') director.skip();
      ui.toggleDrawer(false);
      if (!motion.matches) sound.whoosh(2.2);
      director.visit(place, motion.matches);
    },
    onReserve: () => reserve(),
    onRemove: (key) => {
      if (busy) return; // commande en cours d'envoi
      // en cas d'échec, le serveur libère l'emplacement à la fin du délai
      if (api.ONLINE && cart.stands.has(key)) api.release([key]).catch(() => {});
      cart.remove(key);
      if (!cart.standList.length) ui.setHold(null);
      if (anchor?.id === key) clearAll();
    },
    onExtend: async () => {
      if (extended) return;
      if (api.ONLINE) {
        const h = await ask(api.extend);
        if (h?.ids.length) startHold(h);
        return;
      }
      extended = true;
      holdUntil += EXTEND_MS;
      ui.setHold(holdUntil, false);
    },
    onHoldExpired: () => {
      if (busy) return; // le serveur tranchera
      dropHold();
      ui.toast('Délai dépassé : vos emplacements sont de nouveau libres. Vous pouvez les reprendre.', 6500);
    },
    onBook: async (buyer) => {
      if (!cart.count || busy) return;
      let booked = null; // sans serveur : démonstration, rien n'est transmis
      if (api.ONLINE) {
        orderId ??= crypto.randomUUID();
        ui.setSending(true);
        booked = await ask(() => api.order(orderId, buyer, cart), (e) => e.message === 'hold_expired' && dropHold());
        ui.setSending(false);
        if (!booked) return;
      }
      const order = cart.checkout();
      ui.setHold(null);
      sound.confirm();
      clearAll();
      ui.showBooked(order, buyer, booked);
    },
    /**
     * Entrées seules : la commande est créée puis payée sur la page CinetPay, qui ramène l'acheteur ici
     * (voir resumePayment). Sans compte CinetPay, le serveur l'enregistre aussitôt ; sans serveur, simulation.
     */
    onPay: async (buyer, method) => {
      if (!cart.count || busy || cart.standList.length) return;
      ui.setPaying(true);
      let booked = null;
      if (api.ONLINE) {
        orderId ??= crypto.randomUUID();
        booked = await ask(async () => {
          await api.order(orderId, buyer, cart);
          return api.payStart({ session: api.sessionId(), order: orderId, method });
        });
        if (!booked) return ui.setPaying(false, 'Le paiement n’a pas abouti. Vous n’avez pas été débité. Réessayez.');
        if (booked.url) {
          // départ vers CinetPay : l'achat est gardé dans l'onglet pour l'afficher au retour
          try {
            sessionStorage.setItem('sara-cinetpay', JSON.stringify({ id: booked.id, buyer, method, entries: cart.entryList.map((e) => ({ day: e.day, type: e.type.id, qty: e.qty })) }));
          } catch {}
          ui.setPaying(true, '', 'Ouverture de CinetPay…');
          location.assign(booked.url);
          return;
        }
      } else await new Promise((r) => setTimeout(r, 900)); // simulation
      const order = cart.checkout();
      sound.confirm();
      clearAll();
      ui.showBooked(order, buyer, booked, method);
    },
    onRoute: (route) => {
      if (route === 'visit' && (current.length || anchor)) clearAll();
      ui.updateAvailability(stands);
    },
    onRouteChange: () => {
      if (cart.count) return ui.toast('Videz d’abord votre réservation pour changer de profil.', 5000);
      clearAll();
      ui.changeRoute();
    },
    onBack: () => backToOverview(),
    onClear: () => clearAll(),
    onTour: () => director.tour360(),
    onMute: () => sound.toggle(),
  });
  ui.setSound(sound.enabled);

  /** Demande au serveur, une à la fois. En cas d'échec, prévient l'acheteur et renvoie undefined. */
  async function ask(request, onError) {
    if (busy) return undefined;
    busy = true;
    try {
      return await request();
    } catch (e) {
      onError?.(e);
      ui.toast(errorText(e), 6000);
      return undefined;
    } finally {
      busy = false;
    }
  }

  /** Applique l'état du serveur aux emplacements. Renvoie vrai si quelque chose a changé. */
  function applyStates({ sold, held }) {
    const state = new Map([...held.map((id) => [id, 'held']), ...sold.map((id) => [id, 'sold'])]);
    let changed = false;
    for (const s of stands) {
      const next = state.get(s.id) ?? 'free';
      if (cart.has(s) || s.status === next) continue;
      s.status = next;
      changed = true;
    }
    return changed;
  }

  let restored = null;
  if (api.ONLINE) {
    for (const s of stands) s.status = 'free'; // pas de disponibilités simulées
    try {
      const [states, mine] = await server.states;
      applyStates(states);
      restored = mine.ids.length ? mine : null; // page rechargée pendant une réservation
    } catch (e) {
      ui.toast(errorText(e), 8000);
    }
  }
  ui.updateAvailability(stands);

  ui.loading(0.35, `Installation de ${stands.length} stands…`);
  await breathe();
  const system = new StandSystem(scene, stands);
  await breathe();
  const post = new PostFX(renderer, scene, camera);
  const director = new Director(camera, canvas, post);
  director.onInside = (v) => {
    stage.setInside(v);
    system.setInside(v);
  };
  const cursor = new Cursor(canvas);
  const tags = new Tags(stands, (sector) => toSector(sector));
  new Plan2D({
    stands,
    onView: (s) => select(s, innerWidth / 2, innerHeight / 2, true),
    onReserve: (s) => {
      select(s, innerWidth / 2, innerHeight / 2, true);
      reserve();
    },
  });
  ui.loading(0.6, 'Arrivée des animaux…');
  renderer.shadowMap.needsUpdate = true;
  await breathe();
  let updateModels = null;
  const modelsReady = installModels(stage, system, (objects) => post.prepare(objects, camera, scene)).then(
    (update) => (updateModels = update),
    (e) => console.warn('Modèles 3D indisponibles, formes simples conservées', e),
  );

  // ---------- sélection ----------
  const raycaster = new THREE.Raycaster();
  const marker = walkMarker();
  scene.add(marker);
  const ndc = new THREE.Vector2();
  let needsPick = false;
  let down = null;
  const setNdc = (e) => ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  const highlight = () => system.setSelected([...new Set([...current, ...cart.standList])]);

  let hoverGround = { t: 0, p: null };
  function pick() {
    const mode = director.mode;
    const walking = !!director.look.walk;
    if (!walking) marker.visible = false;
    if ((mode !== 'overview' && mode !== 'seat') || director.look.dragging) {
      system.setHover(-1);
      cursor.setState('default');
      return -1;
    }
    raycaster.setFromCamera(ndc, camera);
    let i = system.pick(raycaster);
    if (mode === 'seat' && stands[i] === anchor) i = -1; // on est dedans
    system.setHover(i);
    const s = stands[i];
    if (!s && mode === 'seat') {
      // visite guidée : le sol visé s'éclaire, un clic y emmène
      // le rayon sur toute la scène coûte quelques ms : au plus ~12 fois par seconde au survol
      const now = performance.now();
      if (!walking && now - hoverGround.t > 80) hoverGround = { t: now, p: groundTarget() };
      else if (!walking) needsPick = true; // reprise à l'image suivante
      const p = walking ? null : hoverGround.p;
      if (p) showMarker(p);
      cursor.setState(p ? 'walk' : 'default', p ? 'Avancer ici' : '');
    } else if (!s) cursor.setState('default');
    else if (current.includes(s)) cursor.setState('stand', `${s.id} · retirer`);
    else if (cart.has(s)) cursor.setState('sold', `${s.id} · dans votre réservation`);
    else if (s.status === 'sold') cursor.setState('sold', `${s.id} · réservé`);
    else if (s.status === 'held') cursor.setState('sold', `${s.id} · en cours de réservation`);
    else cursor.setState('stand', `${s.id} · ${formatArea(s.area)} · ${formatPrice(s.price)}`);
    return i;
  }

  let lastPointer = 'mouse';
  canvas.addEventListener('pointerdown', (e) => (lastPointer = e.pointerType));
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return; // pas de survol au doigt
    setNdc(e);
    needsPick = true;
  });
  canvas.addEventListener('pointerleave', () => {
    system.setHover(-1);
    if (!director.look.walk) marker.visible = false;
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (director.mode === 'intro' || director.mode === 'flying') {
      director.skip(); // un toucher achève l'animation en cours
      down = null;
      return;
    }
    down = e.button === 0 && e.isPrimary ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
  });
  canvas.addEventListener('pointercancel', () => (down = null));
  canvas.addEventListener('pointerup', (e) => {
    if (!down || e.button !== 0 || !e.isPrimary) return;
    const tap = Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 6 && performance.now() - down.t <= 500;
    down = null;
    if (!tap) return;
    director.look.dragging = false;
    setNdc(e);
    // visiteur : les stands ne se réservent pas, un clic fait avancer
    const s = ui.route === 'visit' ? null : stands[pick()];
    if (e.pointerType === 'touch') system.setHover(-1);
    if (!s) {
      if (director.mode === 'seat') walkTo(groundTarget());
      return;
    }
    if (current.includes(s)) removeFromSelection(s);
    else if (cart.has(s)) ui.toggleDrawer(true);
    else if (s.status !== 'free') {
      cursor.deny();
      ui.toast(`${s.id} n’est plus disponible.`, 2500);
    } else select(s, e.clientX, e.clientY);
  });

  // ---------- visite guidée ----------
  const shown = (o) => {
    for (; o; o = o.parent) if (!o.visible) return false;
    return true;
  };
  const solid = (h) => h.object.isMesh && !h.object.userData.walkMarker && shown(h.object) && !(h.object.material?.transparent && h.object.material.opacity < 0.35);
  const hitNormal = new THREE.Vector3();
  const bounds = { x0: SITE.ground.x - SITE.ground.w / 2 + 2, x1: SITE.ground.x + SITE.ground.w / 2 - 2, z0: SITE.ground.z - SITE.ground.d / 2 + 2, z1: SITE.ground.z + SITE.ground.d / 2 - 2 };

  /** Point du sol visé par le rayon courant ; devant l'obstacle si l'on vise un mur, un stand ou une personne. */
  function groundTarget() {
    raycaster.far = 90;
    const h = raycaster.intersectObject(scene, true).find(solid);
    raycaster.far = Infinity;
    if (!h) return null;
    const p = h.point.clone();
    hitNormal.copy(h.face?.normal ?? THREE.Object3D.DEFAULT_UP).transformDirection(h.object.matrixWorld);
    if (hitNormal.y < 0.6 || p.y > 0.7) {
      const back = TMP_V.subVectors(camera.position, p).setY(0);
      if (back.length() < 1.6) return null;
      p.addScaledVector(back.normalize(), 1.1);
      p.y = 0;
    }
    p.x = THREE.MathUtils.clamp(p.x, bounds.x0, bounds.x1);
    p.z = THREE.MathUtils.clamp(p.z, bounds.z0, bounds.z1);
    return Math.hypot(p.x - director.look.eye.x, p.z - director.look.eye.z) < 0.8 ? null : p;
  }

  function showMarker(p) {
    marker.position.set(p.x, Math.max(0, p.y) + 0.04, p.z);
    marker.visible = true;
  }

  function walkTo(p) {
    if (!p || !director.walkTo(p, motion.matches)) return;
    showMarker(p);
    sound.click();
    gsap.fromTo(marker.scale, { x: 1.6, y: 1.6, z: 1.6 }, { x: 1, y: 1, z: 1, duration: 0.35, ease: 'back.out(2)' });
    if (motion.matches) marker.visible = false;
  }

  /** Pas en avant (ou en arrière) au clavier, arrêté devant les obstacles. */
  function step(dir) {
    const L = director.look;
    const fwd = TMP_V.set(-Math.sin(L.yaw) * dir, 0, -Math.cos(L.yaw) * dir);
    raycaster.set(TMP_O.copy(L.eye).setY(1), fwd);
    raycaster.camera = camera;
    raycaster.far = 5;
    const h = raycaster.intersectObject(scene, true).find(solid);
    raycaster.far = Infinity;
    const len = h ? h.distance - 1.1 : 4;
    if (len < 0.8) return cursor.deny();
    director.walkTo(TMP_O.copy(L.eye).addScaledVector(fwd, len), motion.matches);
  }

  /** Ajoute un emplacement à la sélection et y emmène la caméra. `replace` : repart de zéro. */
  function select(s, x, y, replace = false) {
    const next = replace ? [s] : [...current, s];
    if (next.length + cart.standList.length > LIMITS.stands) {
      cursor.deny();
      ui.toast(`${LIMITS.stands} emplacements maximum par commande.`);
      return;
    }
    if (director.mode === 'intro') director.skip();
    current = next;
    anchor = s;
    sound.click();
    if (!motion.matches) {
      cursor.burst(x, y);
      gsap.fromTo(post.params, { flash: 1 }, { flash: 0, duration: 0.6 });
    }
    highlight();
    system.dress(s);
    system.setHover(-1);
    ui.toggleDrawer(false);
    ui.showStand(current, anchor, false);
    const style = motion.matches ? 'cut' : cinematicDone ? 'quick' : 'cinematic';
    cinematicDone = true;
    if (style !== 'cut') sound.whoosh(style === 'cinematic' ? 4.4 : 3);
    director.flyToStand(s, style);
  }

  function removeFromSelection(s) {
    current = current.filter((o) => o !== s);
    sound.click();
    if (!current.length) return clearAll();
    if (anchor === s) anchor = current.at(-1);
    highlight();
    ui.showStand(current, anchor, false);
  }

  function startHold({ seconds, extended: used }) {
    holdUntil = performance.now() + seconds * 1000;
    extended = used;
    ui.setHold(holdUntil, !used);
  }

  function dropHold() {
    cart.releaseStands();
    ui.setHold(null);
    clearAll();
  }

  async function reserve() {
    if (!current.length || busy) return;
    const list = current;
    let h = { seconds: HOLD_MS / 1000, extended: false };
    if (api.ONLINE) {
      h = await ask(() => api.hold(list.map((s) => s.id)));
      if (!h) return refresh();
    }
    if (!cart.addStands(list)) {
      ui.toast(ERRORS.stand_unavailable);
      return;
    }
    current = current.filter((s) => !list.includes(s)); // l'acheteur a pu en ajouter pendant la demande
    startHold(h);
    if (anchor) ui.showStand(current.length ? current : list, anchor, !current.length);
    sound.confirm();
    ui.toggleDrawer(true);
  }

  /** Retour au choix, sauf si des emplacements attendent d'être réservés. */
  function leaveStand() {
    if (current.length) return;
    anchor = null;
    system.dress(null);
    ui.hideStand();
  }

  function clearAll() {
    current = [];
    anchor = null;
    highlight();
    system.dress(null);
    ui.hideStand();
    if (director.mode === 'seat' || director.mode === 'flying') backToOverview();
  }

  function backToOverview(force = false) {
    if (director.mode === 'intro' || (director.mode === 'overview' && !force)) return;
    leaveStand();
    if (!motion.matches) sound.whoosh(1.9);
    director.backToOverview(motion.matches);
  }

  function toSector(sector) {
    if (director.mode === 'intro') director.skip();
    leaveStand();
    ui.showTab('expo');
    if (!motion.matches) sound.whoosh(1.9);
    director.flyToSector(sector.rect, sector.dir, motion.matches);
  }

  let routeAsked = false;
  director.onMode((mode) => {
    ui.setMode(mode, !anchor);
    needsPick = true;
    if (mode !== 'seat') marker.visible = false;
  });
  director.startAtOverview();
  // fin du film d'ouverture (index.html) : exposant ou visiteur ? Le panneau n'apparaît qu'après ce choix.
  // Il n'attend pas la 3D : réserver est possible tout de suite.
  window.__intro.ended.then(() => {
    routeAsked = window.__intro.taken = true;
    const route = routeFromPath(location.pathname);
    if (route) ui.applyRoute(route, false);
    else if (window.__intro.choice) ui.chooseRoute(window.__intro.choice);
    else ui.askRoute();
  });
  addEventListener('popstate', () => {
    if (routeAsked) ui.followPath();
  });

  function showStates() {
    ui.updateAvailability(stands);
    tags.refresh();
    highlight();
  }
  cart.onChange(() => {
    orderId = null;
    ui.renderCart(cart);
    showStates();
  });
  ui.renderCart(cart);

  /** Relit les disponibilités ; un emplacement choisi mais pris entre-temps est retiré. */
  async function refresh() {
    if (busy) return;
    const states = await api.availability().catch(() => null); // nouvel essai au prochain passage
    if (!states || busy || !applyStates(states)) return;
    showStates();
    for (const s of current.filter((o) => o.status !== 'free')) {
      removeFromSelection(s);
      ui.toast(`${s.id} vient d’être pris par un autre exposant.`);
    }
  }
  if (restored) {
    cart.addStands(restored.ids.map((id) => byId.get(id)));
    startHold(restored);
  }
  if (api.ONLINE) {
    const poll = () => document.hidden || refresh();
    setInterval(poll, REFRESH_MS);
    document.addEventListener('visibilitychange', poll); // retour sur l'onglet
  }

  window.addEventListener('keydown', (e) => {
    if (director.mode === 'intro' && !['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(e.key)) director.skip();
    // visite guidée au clavier : flèches haut/bas pour avancer, gauche/droite pour tourner
    if (director.mode === 'seat' && (e.target === document.body || e.target === canvas) && !document.querySelector('dialog[open]')) {
      const turn = { ArrowLeft: 0.05, ArrowRight: -0.05 }[e.key];
      if (turn) director.look.vy = turn;
      if (e.key === 'ArrowUp') step(1);
      if (e.key === 'ArrowDown') step(-1);
      if (turn || e.key === 'ArrowUp' || e.key === 'ArrowDown') return e.preventDefault();
    }
    if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (ui.drawerOpen()) ui.toggleDrawer(false);
    else if (director.mode === 'overview' && current.length) clearAll();
    else backToOverview();
  });

  // ---------- résolution adaptative ----------
  function applyResolution() {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    post.setSize(innerWidth, innerHeight);
  }
  window.addEventListener('resize', () => {
    applyResolution();
    cursor.resize();
  });
  const perf = { sum: 0, n: 0, good: 0, dpr: renderer.getPixelRatio() };
  const maxDpr = Math.min(devicePixelRatio, QUALITY.maxDpr);
  function adaptResolution(ms) {
    if (document.hidden || ms > 1000) return; // onglet masqué : non représentatif
    perf.sum += ms;
    perf.n++;
    if (perf.sum < 1000) return;
    const avg = perf.sum / perf.n;
    perf.sum = perf.n = 0;
    let next = perf.dpr;
    if (avg > 25) {
      next = Math.max(QUALITY.minDpr, perf.dpr - (avg > 45 ? 0.5 : 0.25));
      perf.good = 0;
    } else if (avg < 18 && ++perf.good >= 3) {
      next = Math.min(maxDpr, perf.dpr + 0.25);
      perf.good = 0;
    }
    if (next !== perf.dpr) {
      perf.dpr = next;
      renderer.setPixelRatio(next);
      applyResolution();
    }
  }

  stage.setInside(true); // les halls aussi : pas d'attente en y entrant
  const shadersReady = post.prepare(scene, camera);
  stage.setInside(false);
  await shadersReady;
  await post.rehearse(scene, camera);

  if (import.meta.env.DEV || import.meta.env.MODE === 'test') window.__sara = { modelsReady, stands, byId, system, director, ui, cart, select, renderer, scene, camera };

  // ---------- cadrage ----------
  const panel = document.getElementById('panel');
  const shift = { x: 0, y: 0 };
  /** Centre l'image dans la partie de l'écran que le panneau laisse libre. */
  function frameCamera(dt) {
    const sheet = innerWidth <= 760; // sur téléphone, le panneau est en bas
    const k = shift.ready ? 1 - Math.exp(-dt * 7) : 1;
    shift.ready = true;
    shift.x += ((sheet ? 0 : -(panel.offsetLeft + panel.offsetWidth) / 2) - shift.x) * k;
    shift.y += ((sheet ? panel.offsetHeight / 2 : 0) - shift.y) * k;
    // plan proche adapté à l'altitude : pas de scintillement des sols vus de loin
    camera.near = THREE.MathUtils.clamp(camera.position.y * 0.04, 0.1, 30);
    camera.setViewOffset(innerWidth, innerHeight, shift.x, shift.y, innerWidth, innerHeight);
  }

  // ---------- boucle ----------
  let active = performance.now();
  for (const type of ['pointermove', 'pointerdown', 'wheel', 'keydown', 'resize']) window.addEventListener(type, () => (active = performance.now()), { passive: true });
  const lastEye = new THREE.Vector3();
  const lastTurn = new THREE.Quaternion();
  let skipped = 0;
  let wasWalking = false;
  let last = performance.now();
  let time = 0;
  function frame(now) {
    const ms = now - last;
    const dt = Math.min(0.05, Math.max(0, ms / 1000));
    last = now;
    // une caméra en mouvement n'est jamais au repos
    if (camera.position.distanceToSquared(lastEye) > 1e-6 || camera.quaternion.angleTo(lastTurn) > 1e-4) active = now;
    lastEye.copy(camera.position);
    lastTurn.copy(camera.quaternion);
    const resting = now - active > 2500 && (director.mode === 'overview' || director.mode === 'seat');
    if (!resting) adaptResolution(ms);
    time += dt;
    director.update(dt);
    frameCamera(dt);
    if (needsPick) {
      needsPick = false;
      pick();
    }
    system.update(time, director.mode);
    if (marker.visible) marker.material.opacity = 0.75 + Math.sin(time * 5) * 0.2;
    // arrivée : au doigt le repère s'efface, à la souris il suit de nouveau le pointeur
    if (wasWalking && !director.look.walk) {
      marker.visible = false;
      needsPick = lastPointer !== 'touch';
    }
    wasWalking = !!director.look.walk;
    updateModels?.(camera.position);
    tags.update(camera, director.mode === 'overview');
    stage.tick(time);
    cursor.update(dt);
    // 20 images/s au repos, 5 après vingt secondes sans activité
    skipped = resting && skipped < (now - active > 20000 ? 11 : 2) ? skipped + 1 : 0;
    if (!skipped) post.render(dt, time);
    schedule(frame);
  }
  // rAF, avec repli setTimeout s'il est suspendu (vue masquée) ; jamais les deux à la fois
  function schedule(fn) {
    let fired = false;
    let timer = 0;
    const run = (now) => {
      if (fired) return;
      fired = true;
      clearTimeout(timer);
      fn(now ?? performance.now());
    };
    requestAnimationFrame(run);
    timer = setTimeout(() => run(performance.now()), document.hidden ? 1000 : 400);
  }
  ui.loading(1, 'Prêt');
  frame(performance.now()); // première image dessinée avant de retirer l'image d'ouverture
  ui.showScene();

  const back = new URLSearchParams(location.search).get('cinetpay');
  if (back) resumePayment(back);

  /** Retour de CinetPay : l'état est vérifié par le serveur, puis les entrées s'affichent (ou le panier revient). */
  async function resumePayment(id) {
    history.replaceState(null, '', location.pathname);
    let saved = null;
    try {
      saved = JSON.parse(sessionStorage.getItem('sara-cinetpay'));
    } catch {}
    if (saved?.id !== id) saved = null;
    ui.toast('Vérification de votre paiement…', 4000);
    let state = null;
    // CinetPay peut mettre quelques secondes à confirmer : jusqu'à une minute d'attente
    for (let i = 0; i < 12; i++) {
      state = await api.payCheck(id).catch(() => null);
      if (state && state.status !== 'pending') break;
      await new Promise((r) => setTimeout(r, 5000));
    }
    const entries = (saved?.entries ?? []).map((e) => {
      const type = TICKETS.find((t) => t.id === e.type);
      return type && { key: `${e.day}|${e.type}`, day: e.day, type, qty: e.qty, price: type.price * e.qty };
    }).filter(Boolean);
    if (state?.status === 'paid' || state?.status === 'orphan') {
      try {
        sessionStorage.removeItem('sara-cinetpay');
      } catch {}
      sound.confirm();
      const buyer = saved?.buyer ?? { first: '', email: '' };
      ui.showBooked({ stands: [], entries, total: state.amount }, buyer, { code: state.code, mail: state.mail && !!saved }, saved?.method ?? state.method ?? 'card');
      return;
    }
    if (state?.status === 'failed') {
      try {
        sessionStorage.removeItem('sara-cinetpay');
      } catch {}
      for (const e of entries) cart.addEntries(e.day, { [e.type.id]: e.qty });
      ui.toast('Le paiement n’a pas abouti. Vous n’avez pas été débité. Vos entrées sont de nouveau dans votre panier.', 8000);
      return;
    }
    ui.toast(`Paiement en attente de confirmation${state?.code ? ` (référence ${state.code})` : ''}. Vous recevrez vos entrées par e-mail dès sa validation.`, 10000);
  }
}

boot();
