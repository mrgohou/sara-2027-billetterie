// Les emplacements vendus : sols colorés par catégorie (ce sont eux qu'on touche), cloisons, bandeaux,
// numéros au sol, et colonnes de lumière sur la sélection.
import * as THREE from 'three';
import { BRAND, CATEGORIES, LIMITS } from '../config.js';
import { QUALITY } from '../quality.js';
import { Boxes, canvasTexture, paint, scatter } from './kit.js';
import { drawLogo } from '../logo.js';
import { cow } from './stage.js';

const SIDE = { S: [0, 1], N: [0, -1], E: [1, 0], W: [-1, 0] };
const SIDES_BACK = { S: 'N', N: 'S', E: 'W', W: 'E' };
const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const P = new THREE.Vector3();
const S = new THREE.Vector3();
const C = new THREE.Color();
const GREY = new THREE.Color('#8d949c');
const CARPET = new THREE.Color('#c9c7c1');
const STRAW = new THREE.Color('#c2a368');
const LIGHT = new THREE.Color('#ffffff');

export class StandSystem {
  constructor(scene, stands) {
    this.stands = stands;
    this.selected = new Set();
    this.filter = null;
    this.hovered = -1;
    this.colors = Object.fromEntries(Object.values(CATEGORIES).map((c) => [c.id, new THREE.Color(c.color)]));
    this.pickColor = new THREE.Color(BRAND.pick);

    const geo = new THREE.BoxGeometry(1, 1, 1);
    this.floors = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.9 }), stands.length);
    stands.forEach((s, i) => {
      // les stands en L débordent sous leur voisin « bis » : on les pose un peu plus bas
      const y = stands.some((o) => o !== s && o.area < s.area && Math.abs(o.x - s.x) < (s.w - o.w) / 2 + 0.2 && Math.abs(o.z - s.z) < (s.d - o.d) / 2 + 0.2) ? 0.06 : 0.1;
      s.floorY = y + 0.06;
      this.floors.setMatrixAt(i, M.compose(P.set(s.x, y, s.z), Q.identity(), S.set(s.w - 0.12, 0.12, s.d - 0.12)));
    });
    this.floors.receiveShadow = true;
    scene.add(this.floors);

    this._buildWalls(scene);
    this._buildPanels(scene);
    this._buildNumbers(scene);
    this._buildBeams(scene);
    this.poster = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 0.5),
      new THREE.MeshStandardMaterial({
        roughness: 0.8,
        map: canvasTexture(1024, 512, (g, w, h) => {
          g.fillStyle = BRAND.green;
          g.fillRect(0, 0, w, h);
          g.fillStyle = '#fff';
          g.fillRect(22, 22, w - 44, h - 44);
          drawLogo(g, 70, 96, 320, '#4a5446');
          g.fillStyle = BRAND.ink;
          g.font = '700 104px Dosis, sans-serif';
          g.fillText('Votre', 520, 235);
          g.fillText('marque ici', 520, 345);
        }),
      }),
    );
    this.poster.visible = false;
    scene.add(this.poster);
    this.refresh();
  }

  _buildWalls(scene) {
    const b = new Boxes();
    const counters = new Boxes();
    for (const s of this.stands) {
      const pen = s.cat === 'betail';
      const side = (id, h, y, t, color) => {
        const [dx, dz] = SIDE[id];
        b.add(dx ? t : s.w - 0.12, h, dz ? t : s.d - 0.12, color, s.x + (dx * (s.w - t - 0.12)) / 2, y, s.z + (dz * (s.d - t - 0.12)) / 2);
      };
      if (s.cat === 'engins') {
        // parcelle en plein air : quatre bornes aux coins, rien qui cache la machine
        for (const [kx, kz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
          b.add(0.16, 0.7, 0.16, '#ffffff', s.x + kx * (s.w / 2 - 0.1), 0.1, s.z + kz * (s.d / 2 - 0.1));
          b.add(0.17, 0.14, 0.17, CATEGORIES.engins.color, s.x + kx * (s.w / 2 - 0.1), 0.62, s.z + kz * (s.d / 2 - 0.1));
        }
        continue;
      }
      if (pen) {
        for (const id of Object.keys(SIDE)) {
          side(id, 0.18, 0.95, 0.05, '#b98e78');
          side(id, 0.18, 0.6, 0.05, '#a97c66');
          side(id, 0.18, 0.25, 0.05, '#c39b84');
        }
        continue;
      }
      for (const id of s.walls) side(id, 2.4, 0.1, 0.07, '#f4f3ef');
      side(s.front, 0.3, 2.34, 0.1, '#ffffff');
      side(s.front, 0.07, 2.27, 0.12, CATEGORIES[s.cat].color);
      // rampe de spots au-dessus du fond
      if (s.walls.includes(SIDES_BACK[s.front])) side(SIDES_BACK[s.front], 0.05, 2.5, 0.2, '#fffbe8');
      for (const k of [-1, 1]) {
        const px = SIDE[s.front][0] ? SIDE[s.front][0] : k;
        const pz = SIDE[s.front][1] ? SIDE[s.front][1] : k;
        b.add(0.08, 2.4, 0.08, '#dcd9d0', s.x + px * (s.w / 2 - 0.1), 0.1, s.z + pz * (s.d / 2 - 0.1));
      }
      // comptoir d'accueil, décalé sur un côté pour laisser le passage
      const [dx, dz] = SIDE[s.front];
      const w = Math.min(1.3, (dx ? s.d : s.w) * 0.4);
      const off = (dx ? s.d : s.w) / 2 - w / 2 - 0.35;
      const cx = s.x + dx * (s.w / 2 - 0.6) + (dz ? off : 0);
      const cz = s.z + dz * (s.d / 2 - 0.6) + (dx ? off : 0);
      s.counter = [counters.list.length, counters.list.length + 1];
      counters.add(dx ? 0.46 : w, 0.85, dx ? w : 0.46, CATEGORIES[s.cat].color, cx, 0.1, cz).add(dx ? 0.6 : w + 0.12, 0.06, dx ? w + 0.12 : 0.6, '#ffffff', cx, 0.95, cz);
    }
    b.build(scene, { cast: QUALITY.shadows });
    this.counters = counters.build(scene, { cast: QUALITY.shadows });
    const pens = this.stands.filter((s) => s.cat === 'betail' && s.status !== 'free');
    this.simpleAnimals = [];
    if (pens.length) this.simpleAnimals.push(scatter(scene, cow('#b9814f', '#80502b'), paint(), pens.map((s) => ({ x: s.x, z: s.z, y: 0.1, ry: s.index, s: Math.min(1, Math.min(s.w, s.d) / 2.6) }))));
  }

  /** Habillage imprimé des cloisons : six décors de filières, dans une seule texture. */
  _buildPanels(scene) {
    const THEMES = [
      ['Cacao', '#5a2d16', '#f0a52a', '#8d4a20'],
      ['Anacarde', '#8a3b12', '#ffd27a', '#c8591b'],
      ['Riz', '#2f6b2a', '#f6e7a8', '#7fb03c'],
      ['Fruits', '#a3260f', '#ffc65c', '#e8590c'],
      ['Hévéa', '#12463a', '#cfe8b0', '#2c7a56'],
      ['Café', '#3b1f14', '#e9c79a', '#7a4527'],
    ];
    const W = QUALITY.tier === 'high' ? 1024 : 512;
    const H = W / 2;
    const map = canvasTexture(W * 2, H * 3, (g) => {
      THEMES.forEach(([name, dark, sky, mid], i) => {
        g.save();
        g.translate((i % 2) * W, Math.floor(i / 2) * H);
        g.beginPath();
        g.rect(0, 0, W, H);
        g.clip();
        const grad = g.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0, sky);
        grad.addColorStop(0.75, '#fff6e0');
        g.fillStyle = grad;
        g.fillRect(0, 0, W, H);
        g.fillStyle = '#ffffffb0';
        g.beginPath();
        g.arc(W * 0.78, H * 0.42, H * 0.17, 0, 7);
        g.fill();
        // collines, puis rangs de culture qui fuient vers l'horizon
        for (const [c, y, a] of [[mid, 0.56, 0.07], [dark, 0.68, 0.05]]) {
          g.fillStyle = c;
          g.beginPath();
          g.moveTo(0, H);
          for (let x = 0; x <= W; x += 8) g.lineTo(x, H * (y + a * Math.sin((x / W) * 5 + i * 1.7 + y * 9)));
          g.lineTo(W, H);
          g.fill();
        }
        g.strokeStyle = mid;
        g.lineWidth = W / 110;
        for (let k = -14; k <= 14; k++) {
          g.beginPath();
          g.moveTo(W * 0.5 + k * W * 0.022, H * 0.74);
          g.lineTo(W * 0.5 + k * W * 0.09, H);
          g.stroke();
        }
        g.fillStyle = dark;
        g.font = `700 ${H * 0.25}px Dosis, sans-serif`;
        g.fillText(name, W * 0.06, H * 0.32);
        g.restore();
      });
    });
    const pos = [];
    const nor = [];
    const uv = [];
    const index = [];
    for (const s of this.stands) {
      const back = SIDES_BACK[s.front];
      if (s.cat === 'betail' || s.cat === 'engins' || s.sector === 'market' || !s.walls.includes(back)) continue;
      const [dx, dz] = SIDE[back];
      const len = (dx ? s.d : s.w) - 0.3;
      const n = Math.max(1, Math.round(len / 4.2)); // un décor tous les 4 m environ
      const t = s.index % 6;
      for (let k = 0; k < n; k++) {
        const w = len / n;
        const o = -len / 2 + (k + 0.5) * w;
        // vers la droite quand on regarde le fond depuis l'allée
        const rx = -dz;
        const rz = dx;
        const cx = s.x + dx * (s.w / 2 - 0.15) + rx * o;
        const cz = s.z + dz * (s.d / 2 - 0.15) + rz * o;
        const b = pos.length / 3;
        // l'image est rognée pour garder ses proportions
        const crop = Math.min(1, w / 2.15 / 2);
        for (const [i, j] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
          pos.push(cx + (rx * i * w) / 2, 0.2 + j * 2.1, cz + (rz * i * w) / 2);
          nor.push(-dx, 0, -dz);
          uv.push(((t % 2) + (i < 0 ? 0.004 : crop * 0.996)) / 2, 1 - (Math.floor(t / 2) + (j ? 0.004 : 0.996)) / 3);
        }
        index.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map, roughness: 0.9, side: THREE.DoubleSide })));
  }

  /** Tous les numéros dans une seule texture, posés à plat et lisibles depuis l'entrée. */
  _buildNumbers(scene) {
    const cols = 16;
    const rows = Math.ceil(this.stands.length / cols);
    const W = QUALITY.tier === 'high' ? 4096 : 2048;
    const cw = W / cols;
    const ch = cw / 2.6;
    const map = canvasTexture(W, Math.ceil(rows * ch), (g) => {
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#fff';
      this.stands.forEach((s, i) => {
        g.font = `700 ${ch * 0.86}px Dosis, sans-serif`;
        const k = Math.min(1, (cw * 0.94) / g.measureText(s.id).width);
        g.font = `700 ${ch * 0.86 * k}px Dosis, sans-serif`;
        g.fillText(s.id, ((i % cols) + 0.5) * cw, (Math.floor(i / cols) + 0.54) * ch);
      });
    });
    const pos = [];
    const uv = [];
    const index = [];
    this.stands.forEach((s, i) => {
      const w = Math.min(s.w * 0.86, s.d * 1.7, 5) / 2;
      const d = w / 2.6;
      const y = s.floorY + 0.02;
      pos.push(s.x - w, y, s.z + d, s.x + w, y, s.z + d, s.x + w, y, s.z - d, s.x - w, y, s.z - d);
      const u = (i % cols) / cols;
      const v = 1 - Math.floor(i / cols) / rows;
      uv.push(u, v - 1 / rows, u + 1 / cols, v - 1 / rows, u + 1 / cols, v, u, v);
      index.push(...[0, 1, 2, 0, 2, 3].map((k) => k + i * 4));
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    const mesh = (this.numbers = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map, color: '#17210f', transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })));
    mesh.renderOrder = 1;
    scene.add(mesh);
  }

  _buildBeams(scene) {
    this.beamUniforms = { uTime: { value: 0 }, uAlpha: { value: 0.75 }, uColor: { value: this.pickColor } };
    const material = new THREE.ShaderMaterial({
      uniforms: this.beamUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: 'varying float vY; void main(){ vY = position.y + 0.5; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying float vY; uniform float uTime; uniform vec3 uColor; uniform float uAlpha; void main(){ float wave = 0.82 + 0.18 * sin(vY * 24.0 - uTime * 4.0); gl_FragColor = vec4(uColor, pow(1.0 - vY, 1.5) * uAlpha * wave); }',
    });
    this.beams = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.7071, 0.7071, 1, 4, 1, true).rotateY(Math.PI / 4), material, LIMITS.stands * 2);
    this.beams.count = 0;
    this.beams.frustumCulled = false;
    this.beams.renderOrder = 2;
    scene.add(this.beams);
  }

  /** Emplacements mis en avant : sélection en cours et réservation. */
  setSelected(list) {
    this.selected = new Set(list.map((s) => s.index));
    this.beams.count = Math.min(list.length, LIMITS.stands * 2);
    list.slice(0, this.beams.count).forEach((s, i) => this.beams.setMatrixAt(i, M.compose(P.set(s.x, 7, s.z), Q.identity(), S.set(s.w, 14, s.d))));
    this.beams.instanceMatrix.needsUpdate = true;
    this.refresh();
  }

  /** `match(stand)` : les autres emplacements s'estompent. null = tout afficher. */
  setFilter(match) {
    this.filter = match;
    this.refresh();
  }

  /** Vue à hauteur d'yeux : sols réalistes et numéros discrets. */
  setInside(v) {
    if (v === this.inside) return;
    this.inside = v;
    this.numbers.material.opacity = v ? 0.3 : 1;
    this.refresh();
  }

  setHover(i) {
    if (i === this.hovered) return;
    this.hovered = i;
    this.refresh();
  }

  refresh() {
    this.stands.forEach((s, i) => {
      if (this.selected.has(i)) C.copy(this.pickColor);
      else if (s.status === 'free') C.copy(this.colors[s.cat]);
      else if (s.status === 'held') C.copy(this.colors[s.cat]).lerp(GREY, 0.72);
      else C.copy(GREY);
      if (this.filter && !this.selected.has(i) && !this.filter(s)) C.lerp(GREY, 0.8).multiplyScalar(0.62);
      // au sol, le visiteur marche sur une moquette claire ; les couleurs servent au plan
      if (this.inside && s.cat !== 'engins') C.lerp(s.cat === 'betail' ? STRAW : CARPET, this.selected.has(i) ? 0.45 : 0.95);
      if (i === this.hovered) C.lerp(LIGHT, 0.45);
      this.floors.setColorAt(i, C);
    });
    this.floors.instanceColor.needsUpdate = true;
  }

  pick(raycaster) {
    return raycaster.intersectObject(this.floors)[0]?.instanceId ?? -1;
  }

  /** Habille le fond du stand choisi d'une affiche, pour se projeter. null : la retire. */
  dress(s) {
    const back = s && SIDES_BACK[s.front];
    this.poster.visible = !!s && s.cat !== 'betail' && s.cat !== 'engins' && s.walls.includes(back);
    if (!this.poster.visible) return;
    const [dx, dz] = SIDE[back];
    const w = Math.min((dx ? s.d : s.w) - 0.5, 3.4);
    this.poster.scale.setScalar(w);
    this.poster.position.set(s.x + dx * (s.w / 2 - 0.2), 1.4, s.z + dz * (s.d / 2 - 0.2));
    this.poster.rotation.y = Math.atan2(-dx, -dz);
  }

  update(time, mode) {
    this.beamUniforms.uTime.value = time;
    this.beamUniforms.uAlpha.value += ((mode === 'flying' ? 0.16 : 0.75) - this.beamUniforms.uAlpha.value) * 0.12;
    this.beams.visible = mode !== 'seat';
  }
}
