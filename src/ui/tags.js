// Étiquettes flottantes des secteurs : un clic rapproche la caméra.
import * as THREE from 'three';
import { SECTORS } from '../venue/site.js';

const V = new THREE.Vector3();

export class Tags {
  constructor(stands, onSector) {
    this.stands = stands;
    this.panel = document.getElementById('panel');
    const root = document.getElementById('tags');
    this.items = Object.values(SECTORS).map((sector) => {
      const el = document.createElement('button');
      el.className = 'off';
      el.innerHTML = `<strong>${sector.short}</strong><small></small>`;
      el.addEventListener('click', () => onSector(sector));
      root.append(el);
      return { sector, el, w: 0, h: 0, point: new THREE.Vector3(sector.rect.x, 8, sector.rect.z) };
    });
    this.refresh();
  }

  refresh() {
    for (const item of this.items) {
      const n = this.stands.filter((s) => s.sector === item.sector.id && s.status === 'free').length;
      item.el.lastChild.textContent = `${n} libre${n > 1 ? 's' : ''}`;
      item.w = 0; // à remesurer
    }
  }

  update(camera, visible) {
    // une étiquette ne passe jamais sous le panneau
    const r = this.panel.getBoundingClientRect();
    const placed = [{ x: r.x, y: r.y, w: r.width, h: r.height }];
    for (const item of this.items) {
      const { el, point } = item;
      if (!item.w) [item.w, item.h] = [el.offsetWidth, el.offsetHeight];
      const { w, h } = item;
      const far = visible && camera.position.distanceTo(point) > (innerWidth <= 760 ? 480 : 260);
      V.copy(point).project(camera);
      // un secteur à demi sorti garde son étiquette entière, collée au bord
      const cx = ((V.x + 1) / 2) * innerWidth;
      const x = Math.min(Math.max(cx - w / 2, 8), innerWidth - w - 8);
      const y = ((1 - V.y) / 2) * innerHeight - h / 2;
      const clash = placed.some((p) => x < p.x + p.w + 4 && p.x < x + w + 4 && y < p.y + p.h + 4 && p.y < y + h + 4);
      const on = far && V.z < 1 && cx > 0 && cx < innerWidth && !clash;
      el.classList.toggle('off', !on);
      if (!on) continue;
      placed.push({ x, y, w, h });
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    }
  }
}
