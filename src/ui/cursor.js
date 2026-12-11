// Curseur personnalisé + effets 2D au clic (une fleur du SARA s'ouvre et lâche ses pétales).
import { BRAND } from '../config.js';

const PALETTE = [BRAND.red, BRAND.amber, BRAND.green, BRAND.magenta, BRAND.blue, BRAND.orange];

export class Cursor {
  constructor(sceneCanvas) {
    this.dot = document.getElementById('cursor-dot');
    this.ring = document.getElementById('cursor-ring');
    this.label = document.getElementById('cursor-label');
    this.canvas = document.getElementById('fx2d');
    this.ctx = this.canvas.getContext('2d');
    this.coarse = matchMedia('(pointer: coarse)').matches;
    this.pos = { x: innerWidth / 2, y: innerHeight / 2 };
    this.ringPos = { ...this.pos };
    this.state = 'default';
    this.ripples = [];
    this.parts = [];
    this.inside = false;

    window.addEventListener('pointermove', (e) => {
      this.pos.x = e.clientX;
      this.pos.y = e.clientY;
    });
    sceneCanvas.addEventListener('pointerenter', () => this._setInside(true));
    sceneCanvas.addEventListener('pointerleave', () => this._setInside(false));
    window.addEventListener('pointerdown', () => this.ring.classList.add('press'));
    window.addEventListener('pointerup', () => this.ring.classList.remove('press'));
    this.resize();
  }

  _setInside(v) {
    this.inside = v && !this.coarse;
    document.body.classList.toggle('cursor-active', this.inside);
  }

  resize() {
    const dpr = Math.min(devicePixelRatio, 2);
    this.canvas.width = innerWidth * dpr;
    this.canvas.height = innerHeight * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** 'default' | 'stand' | 'sold' | 'drag' */
  setState(state, text = '') {
    if (state !== this.state) {
      this.ring.dataset.state = state;
      this.state = state;
    }
    if (this.label.textContent !== text) this.label.textContent = text;
  }

  deny() {
    this.ring.classList.remove('shake');
    void this.ring.offsetWidth;
    this.ring.classList.add('shake');
  }

  burst(x, y) {
    const now = performance.now();
    [BRAND.pick, BRAND.amber].forEach((color, i) => {
      this.ripples.push({ x, y, color, born: now + i * 70, life: 700 + i * 120, max: 70 + i * 34, width: 5 - i });
    });
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 220 + Math.random() * 520;
      this.parts.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 12,
        size: 4 + Math.random() * 8,
        color: PALETTE[i % PALETTE.length],
        life: 0.5 + Math.random() * 0.5,
        age: 0,
      });
    }
  }

  update(dt) {
    if (this.inside) {
      this.ringPos.x += (this.pos.x - this.ringPos.x) * Math.min(1, dt * 16);
      this.ringPos.y += (this.pos.y - this.ringPos.y) * Math.min(1, dt * 16);
      this.dot.style.transform = `translate3d(${this.pos.x}px, ${this.pos.y}px, 0)`;
      this.ring.style.transform = `translate3d(${this.ringPos.x}px, ${this.ringPos.y}px, 0)`;
    }

    const ctx = this.ctx;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    if (!this.ripples.length && !this.parts.length) return;
    const now = performance.now();
    ctx.save();
    this.ripples = this.ripples.filter((r) => {
      const t = (now - r.born) / r.life;
      if (t < 0) return true;
      if (t >= 1) return false;
      const e = 1 - Math.pow(1 - t, 3);
      ctx.globalAlpha = 1 - t;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.width * (1 - t) + 0.5;
      ctx.beginPath();
      ctx.arc(r.x, r.y, 8 + e * r.max, 0, Math.PI * 2);
      ctx.stroke();
      return true;
    });
    this.parts = this.parts.filter((p) => {
      p.age += dt;
      if (p.age >= p.life) return false;
      p.vx *= 0.9;
      p.vy = p.vy * 0.9 + 260 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      ctx.globalAlpha = 1 - p.age / p.life;
      ctx.fillStyle = p.color;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.beginPath();
      ctx.moveTo(-p.size, 0);
      ctx.quadraticCurveTo(0, -p.size * 0.9, p.size, 0);
      ctx.quadraticCurveTo(0, p.size * 0.9, -p.size, 0);
      ctx.fill();
      ctx.restore();
      return true;
    });
    ctx.restore();
  }
}
