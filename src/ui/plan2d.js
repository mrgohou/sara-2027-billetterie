// Plan 2D : choisir un stand sans la 3D. Le dessin est un raccourci pour la souris,
// la liste en dessous donne le même choix au clavier et au lecteur d'écran.
import { CATEGORIES, formatArea, formatPrice } from '../config.js';
import { SECTORS } from '../venue/site.js';

const $ = (id) => document.getElementById(id);
const norm = (t) => t.toUpperCase().replace(/[^A-Z0-9]/g, '');

export class Plan2D {
  constructor({ stands, onReserve, onView }) {
    this.stands = stands;
    this.chosen = null;
    $('p-sector').innerHTML = Object.values(SECTORS).map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
    $('p-sector').addEventListener('change', () => {
      $('p-search').value = '';
      this._choose(null);
    });
    $('p-search').addEventListener('input', () => this.render());
    for (const id of ['p-map', 'p-list']) {
      $(id).addEventListener('click', (e) => {
        const el = e.target.closest('[data-id]');
        if (el) this._choose(stands.find((s) => s.id === el.dataset.id && s.status === 'free') ?? null);
      });
    }
    $('p-choice').addEventListener('click', (e) => {
      const b = e.target.closest('[data-do]');
      if (!b) return;
      $('plan2d').close();
      (b.dataset.do === 'reserve' ? onReserve : onView)(this.chosen);
    });
    $('plan2d-close').addEventListener('click', () => $('plan2d').close());
    for (const id of ['plan2d-btn', 'skip-2d']) {
      $(id).addEventListener('click', (e) => {
        e.preventDefault();
        this.chosen = null;
        this.render();
        $('plan2d').showModal();
      });
    }
  }

  _choose(stand) {
    this.chosen = stand;
    const focused = document.activeElement?.dataset?.id;
    this.render();
    if (focused) $('p-list').querySelector(`[data-id="${focused}"]`)?.focus();
  }

  render() {
    const q = norm($('p-search').value);
    const list = this.stands.filter((s) => (q ? norm(s.id).includes(q) : s.sector === $('p-sector').value));
    const free = list.filter((s) => s.status === 'free');
    const c = this.chosen;
    $('p-map').hidden = !!q;
    if (!q) {
      const span = (k, size) => Math.max(...list.map((s) => s[k] + s[size] / 2)) - Math.min(...list.map((s) => s[k] - s[size] / 2));
      // un secteur plus haut que large est couché d'un quart de tour pour remplir le cadre
      const turned = span('z', 'd') > span('x', 'w');
      const box = (s) => (turned ? { x: s.z - s.d / 2, y: -s.x - s.w / 2, w: s.d, h: s.w } : { x: s.x - s.w / 2, y: s.z - s.d / 2, w: s.w, h: s.d });
      const boxes = list.map(box);
      const x0 = Math.min(...boxes.map((b) => b.x)) - 1;
      const x1 = Math.max(...boxes.map((b) => b.x + b.w)) + 1;
      const y0 = Math.min(...boxes.map((b) => b.y)) - 1;
      const y1 = Math.max(...boxes.map((b) => b.y + b.h)) + 1;
      const state = (s) => (s === c ? 'on' : s.status === 'free' ? '' : 'sold');
      $('p-map').innerHTML = `<svg viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}">${[...list]
        .sort((a, b) => b.area - a.area)
        .map((s) => [s, box(s)])
        .map(([s, b]) => `<rect data-id="${s.id}" class="${state(s)}" fill="${CATEGORIES[s.cat].color}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}"><title>${s.id}</title></rect>`)
        .join('')}</svg>`;
    }
    $('p-count').textContent = free.length ? `${free.length} libre${free.length > 1 ? 's' : ''}` : 'Aucun emplacement libre';
    $('p-list').innerHTML = free.map((s) => `<li><button type="button" data-id="${s.id}" aria-pressed="${s === c}"><strong>${s.id}</strong><small>${formatArea(s.area)}</small></button></li>`).join('');
    $('p-choice').hidden = !c;
    if (c) $('p-choice').innerHTML = `<span><b>${c.id}</b> · ${formatArea(c.area)} · ${formatPrice(c.price)}</span><button class="btn-ghost" data-do="view">Voir en 3D</button><button class="btn-primary" data-do="reserve">Réserver</button>`;
  }
}
