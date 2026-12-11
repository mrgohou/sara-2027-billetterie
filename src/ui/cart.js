// Réservation en cours : emplacements gardés et entrées visiteurs.
import { TICKETS } from '../config.js';

export class Cart {
  constructor() {
    this.stands = new Map();
    this.entries = new Map(); // « 3|adulte » → quantité
    this.listeners = new Set();
  }

  onChange(fn) {
    this.listeners.add(fn);
  }

  _emit() {
    for (const fn of this.listeners) fn(this);
  }

  has(stand) {
    return this.stands.has(stand.id);
  }

  /** Bloque des emplacements ; tout ou rien, comme le fera le serveur. */
  addStands(list) {
    if (list.some((s) => s.status !== 'free')) return false;
    for (const s of list) {
      s.status = 'reserved';
      this.stands.set(s.id, s);
    }
    this._emit();
    return true;
  }

  addEntries(day, counts) {
    for (const [type, n] of Object.entries(counts)) {
      if (n) this.entries.set(`${day}|${type}`, (this.entries.get(`${day}|${type}`) ?? 0) + n);
    }
    this._emit();
  }

  remove(key) {
    const stand = this.stands.get(key);
    if (stand) stand.status = 'free';
    this.stands.delete(key);
    this.entries.delete(key);
    this._emit();
  }

  /** Délai dépassé : les emplacements redeviennent libres, les entrées (non limitées) restent. */
  releaseStands() {
    for (const s of this.stands.values()) s.status = 'free';
    this.stands.clear();
    this._emit();
  }

  get standList() {
    return [...this.stands.values()];
  }

  get entryList() {
    return [...this.entries].map(([key, qty]) => {
      const [day, id] = key.split('|');
      const type = TICKETS.find((t) => t.id === id);
      return { key, day: Number(day), type, qty, price: type.price * qty };
    });
  }

  get entryCount() {
    return [...this.entries.values()].reduce((a, b) => a + b, 0);
  }

  get count() {
    return this.stands.size + this.entryCount;
  }

  get total() {
    return [...this.standList, ...this.entryList].reduce((sum, x) => sum + x.price, 0);
  }

  /** Réservation transmise : les emplacements passent en « réservé » et le panier se vide. */
  checkout() {
    const order = { stands: this.standList, entries: this.entryList, total: this.total };
    for (const s of order.stands) s.status = 'sold';
    this.stands.clear();
    this.entries.clear();
    this._emit();
    return order;
  }
}
