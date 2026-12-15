// Réalisateur caméra : intro, plan général, vol vers un secteur ou un stand (présentation puis entrée),
// vue 360° à hauteur d'yeux, retour au plan général.
import * as THREE from 'three';
import gsap from 'gsap';
import { MapControls } from 'three/addons/controls/MapControls.js';

const MAX_DISTANCE = 440;
const UP = new THREE.Vector3(0, 1, 0);
const TMP = new THREE.Vector3();
const EULER = new THREE.Euler(0, 0, 0, 'YXZ');
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const lerp = THREE.MathUtils.lerp;
const smooth = (a, b, t) => THREE.MathUtils.smoothstep(t, a, b);

function anglesTo(from, to) {
  const d = TMP.subVectors(to, from).normalize();
  return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)) };
}

export class Director {
  constructor(camera, dom, post) {
    this.camera = camera;
    this.dom = dom;
    this.post = post;
    this.mode = 'intro';
    this.listeners = new Set();
    this.time = 0;
    this.tl = null;

    const c = (this.controls = new MapControls(camera, dom));
    c.enableDamping = true;
    c.dampingFactor = 0.06;
    c.zoomToCursor = true;
    c.minDistance = 16;
    c.maxDistance = MAX_DISTANCE;
    c.minPolarAngle = 0.05;
    c.maxPolarAngle = 1.36;
    c.rotateSpeed = 0.55;
    c.zoomSpeed = 0.9;
    c.enabled = false;

    this.look = { yaw: 0, pitch: 0, vy: 0, vp: 0, dragging: false, x: 0, y: 0, eye: new THREE.Vector3(), tour: null, walk: null };
    this._bindLook();
  }

  onMode(fn) {
    this.listeners.add(fn);
  }

  _setMode(mode) {
    this.mode = mode;
    for (const fn of this.listeners) fn(mode);
  }

  overviewPose() {
    const a = this.camera.aspect;
    // en portrait : plus haut et plus vertical, pour que tout le site tienne en largeur
    if (a < 0.8) return { pos: new THREE.Vector3(0, 450 / a, 120 / a), target: new THREE.Vector3(0, 0, 0) };
    const k = Math.max(1.02, 1.7 / a);
    return { pos: new THREE.Vector3(2, 276 * k, 318 * k), target: new THREE.Vector3(2, 0, 14) };
  }

  _setAngles(yaw, pitch) {
    this.camera.rotation.set(pitch, yaw, 0, 'YXZ');
  }

  _currentAngles() {
    EULER.setFromQuaternion(this.camera.quaternion, 'YXZ');
    return { yaw: EULER.y, pitch: EULER.x };
  }

  _fov(to, duration, ease, at, tl) {
    tl.to(this.camera, { fov: to, duration, ease, onUpdate: () => this.camera.updateProjectionMatrix() }, at);
  }

  _start() {
    this.tl?.kill();
    this.look.tour?.kill();
    this.look.walk?.kill();
    this.look.walk = null;
    this.look.dragging = false;
    // un vol interrompu ne doit pas laisser d'aberration ou de flou figés
    gsap.killTweensOf(this.post.params, 'aberration,zoomBlur');
    this.post.params.aberration = 0.0004;
    this.post.params.zoomBlur = 0;
    this.controls.enabled = false;
    this.onInside?.(false);
    this._setMode('flying');
  }

  /**
   * Plan d'ouverture : rase-mottes devant le portique d'entrée puis montée en plan général.
   * Les visiteurs en voient le film (src/intro), prêt avant la 3D ; il se refait avec `node scripts/intro/filmer.mjs`.
   */
  playIntro() {
    const cam = this.camera;
    const end = this.overviewPose();
    const curve = new THREE.CatmullRomCurve3(
      [new THREE.Vector3(-6.5, 2, 166), new THREE.Vector3(-6.5, 3.2, 150), new THREE.Vector3(-6.5, 9, 118), new THREE.Vector3(14, 62, 138), end.pos],
      false,
      'centripetal',
    );
    const gate = new THREE.Vector3(-6.5, 24, 60);
    const look = new THREE.Vector3();
    const p = { t: 0 };
    cam.fov = 46;
    cam.updateProjectionMatrix();
    this._setMode('intro');
    return new Promise((resolve) => {
      const tl = (this.tl = gsap.timeline({ onComplete: () => (this._enterOverview(end), resolve()) }));
      tl.to(p, {
        t: 1,
        duration: 6,
        ease: 'power2.inOut',
        onUpdate: () => {
          cam.position.copy(curve.getPoint(p.t));
          look.lerpVectors(gate, end.target, smooth(0.1, 0.85, p.t));
          cam.lookAt(look);
        },
      });
      this._fov(40, 6, 'power2.inOut', 0, tl);
      tl.to(this.post.params, { zoomBlur: 0.45, duration: 2.6, ease: 'power2.in' }, 0.4);
      tl.to(this.post.params, { zoomBlur: 0, duration: 2.4, ease: 'power2.out' }, 3);
    });
  }

  /** Arrivée directe en plan général (visites suivantes, ou « réduire les animations »). */
  startAtOverview(pose = this.overviewPose()) {
    this.camera.fov = 40;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(pose.pos);
    this.camera.lookAt(pose.target);
    this._enterOverview(pose);
  }

  /** Termine immédiatement l'intro ou le vol en cours (un toucher suffit pour passer). */
  skip() {
    if ((this.mode === 'intro' || this.mode === 'flying') && this.tl) this.tl.progress(1);
  }

  _enterOverview(pose) {
    this.controls.target.copy(pose.target);
    // en portrait, la pose est plus lointaine : la distance max doit l'inclure (sinon saut)
    this.controls.maxDistance = Math.max(MAX_DISTANCE, pose.pos.distanceTo(pose.target) * 1.05);
    this.controls.enabled = true;
    this.controls.update();
    this._setMode('overview');
  }

  /**
   * Va jusqu'au stand selon `style`, en trois temps : approche, présentation en 3D (la caméra
   * tourne autour, de face puis par l'arrière), puis entrée dans le stand et vue sur l'allée.
   * - 'cinematic' : grand vol (première sélection) ;
   * - 'quick'     : même séquence, resserrée (emplacements ajoutés ensuite) ;
   * - 'cut'       : coupe franche (préférence « réduire les animations »).
   */
  flyToStand(seat, style = 'cinematic') {
    if (style === 'cut') return this._cutToStand(seat);
    const long = style === 'cinematic';
    this._start();
    const cam = this.camera;
    const focus = seat.position.clone().add(new THREE.Vector3(0, 1.2, 0));
    const fwd = seat.forward.clone().setY(0).normalize();
    const side = new THREE.Vector3().crossVectors(fwd, UP).normalize();
    const ahead = seat.target;
    const eye = seat.eye.clone();

    // orbite autour du stand : φ = 0 devant la place (dos au terrain), φ = π derrière
    const orbit = (phi, r, h, out = new THREE.Vector3()) =>
      out.copy(seat.position).addScaledVector(fwd, Math.cos(phi) * r).addScaledVector(side, Math.sin(phi) * r).add(TMP.set(0, h, 0));
    const R0 = seat.radius + (long ? 3 : 1.5);
    const R1 = seat.radius;
    const H0 = 4.4;
    const H1 = 6.4; // au-dessus des cloisons voisines
    const phi0 = 0.35;
    const phi1 = Math.PI - 0.12;
    const showStart = orbit(phi0, R0, H0);

    // 1. approche en arc jusqu'au point de présentation
    const start = cam.position.clone();
    const dist = start.distanceTo(showStart);
    const apex = start.clone().lerp(showStart, 0.55);
    apex.y = Math.max(start.y, showStart.y) + Math.min(long ? 12 : 6, dist * 0.08);
    const arc = new THREE.CatmullRomCurve3([start, apex, showStart], false, 'centripetal');
    const a0 = this._currentAngles();
    const a1 = anglesTo(showStart, focus);
    const dy1 = wrap(a1.yaw - a0.yaw);
    const d1 = dist < 1 ? 0.01 : THREE.MathUtils.clamp(dist / (long ? 90 : 130), long ? 1.2 : 0.7, long ? 2.2 : 1.4);

    // 2. présentation : tour du siège en gardant la place au centre de l'image
    const d2 = long ? 2.3 : 1.5;
    const pos = new THREE.Vector3();
    const showEnd = orbit(phi1, R1, H1);
    const aEnd = anglesTo(showEnd, focus);

    // 3. entrée dans la place, regard vers l'allée
    const aSeat = anglesTo(eye, ahead);
    const d3 = long ? 1.15 : 0.85;
    const mid = showEnd.clone().lerp(eye, 0.5).add(TMP.set(0, 1, 0));
    const dive = new THREE.CatmullRomCurve3([showEnd, mid, eye], false, 'centripetal');

    // angle de cap le long de l'orbite, déroulé à l'avance (aucun saut, même si on passe l'animation)
    const orbitAt = (t, out) => orbit(lerp(phi0, phi1, t), lerp(R0, R1, t), lerp(H0, H1, smooth(0.2, 1, t)), out);
    const N = 48;
    const yaws = [a0.yaw + dy1];
    for (let i = 1, prev = a1.yaw; i <= N; i++) {
      const y = anglesTo(orbitAt(i / N, pos), focus).yaw;
      yaws.push(yaws[i - 1] + wrap(y - prev));
      prev = y;
    }
    const yawAt = (t) => {
      const f = t * N;
      const i = Math.min(N - 1, Math.floor(f));
      return lerp(yaws[i], yaws[i + 1], f - i);
    };
    const yawShow = yaws[N];
    const finalYaw = yawShow + wrap(aSeat.yaw - aEnd.yaw);

    const p = { t: 0 };
    const o = { t: 0 };
    const q = { t: 0 };
    return new Promise((resolve) => {
      const tl = (this.tl = gsap.timeline({ onComplete: () => (this._enterSeat(eye, finalYaw, aSeat.pitch), resolve()) }));
      tl.to(p, {
        t: 1,
        duration: d1,
        ease: 'power3.inOut',
        onUpdate: () => {
          cam.position.copy(arc.getPoint(p.t));
          const k = smooth(0, 0.85, p.t);
          this._setAngles(a0.yaw + dy1 * k, lerp(a0.pitch, a1.pitch, k));
        },
      });
      this._fov(long ? 34 : 38, d1, 'power2.inOut', 0, tl);
      if (long) {
        tl.to(this.post.params, { zoomBlur: 0.75, duration: d1 * 0.5, ease: 'power2.in' }, 0);
        tl.to(this.post.params, { zoomBlur: 0, duration: d1 * 0.5, ease: 'power2.out' }, d1 * 0.5);
      }

      tl.to(o, {
        t: 1,
        duration: d2,
        ease: 'sine.inOut',
        onUpdate: () => {
          orbitAt(o.t, pos);
          cam.position.copy(pos);
          this._setAngles(yawAt(o.t), anglesTo(pos, focus).pitch);
        },
      }, d1);
      this._fov(long ? 40 : 42, d2, 'sine.inOut', d1, tl);

      const t3 = d1 + d2;
      tl.to(q, {
        t: 1,
        duration: d3,
        ease: 'power3.inOut',
        onUpdate: () => {
          cam.position.copy(dive.getPoint(q.t));
          if (q.t > 0.75) this.onInside?.(true);
          const k = smooth(0.1, 0.9, q.t);
          this._setAngles(lerp(yawShow, finalYaw, k), lerp(aEnd.pitch, aSeat.pitch, k));
        },
      }, t3);
      this._fov(62, d3, 'power3.inOut', t3, tl);
      tl.to(this.post.params, { aberration: 0.003, zoomBlur: 0.45, duration: d3 * 0.45, ease: 'power2.in' }, t3);
      tl.to(this.post.params, { aberration: 0.0004, zoomBlur: 0, duration: d3 * 0.55, ease: 'power2.out' }, t3 + d3 * 0.45);
    });
  }

  _seatView(seat) {
    const eye = seat.eye.clone();
    const a = anglesTo(eye, seat.target);
    return { eye, yaw: a.yaw, pitch: a.pitch };
  }

  _cutToStand(seat) {
    this._start();
    const v = this._seatView(seat);
    this.camera.fov = 62;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(v.eye);
    this._setAngles(v.yaw, v.pitch);
    this._enterSeat(v.eye, v.yaw, v.pitch);
    return Promise.resolve();
  }

  _enterSeat(eye, yaw, pitch) {
    this.onInside?.(true);
    this.look.eye.copy(eye);
    this.look.yaw = yaw;
    this.look.pitch = pitch;
    this.look.vy = this.look.vp = 0;
    this._setMode('seat');
  }

  /** Tour automatique à 360° depuis la place. */
  tour360() {
    if (this.mode !== 'seat') return;
    this.look.tour?.kill();
    this.look.tour = gsap.to(this.look, { yaw: this.look.yaw - Math.PI * 2, duration: 7, ease: 'power1.inOut' });
  }

  /**
   * Visite guidée : marche jusqu'au point du sol choisi, en se tournant vers lui.
   * Renvoie false si l'on est déjà sur place.
   */
  walkTo(point, cut = false) {
    if (this.mode !== 'seat') return false;
    const L = this.look;
    const from = L.eye.clone();
    const to = new THREE.Vector3(point.x, from.y, point.z);
    const dist = from.distanceTo(to);
    if (dist < 0.8) return false;
    L.tour?.kill();
    L.walk?.kill();
    L.vy = L.vp = 0;
    const yaw0 = L.yaw;
    const yaw1 = yaw0 + wrap(anglesTo(from, to).yaw - yaw0);
    const pitch0 = L.pitch;
    const pitch1 = THREE.MathUtils.clamp(pitch0, -0.22, 0.12); // regard vers l'horizon en marchant
    if (cut) {
      L.eye.copy(to);
      L.yaw = yaw1;
      L.pitch = pitch1;
      return true;
    }
    const p = { t: 0 };
    const duration = THREE.MathUtils.clamp(0.55 + dist / 11, 0.7, 2.6);
    L.walk = gsap.to(p, {
      t: 1,
      duration,
      ease: 'power2.inOut',
      onUpdate: () => {
        L.eye.lerpVectors(from, to, p.t);
        if (L.dragging) return; // l'utilisateur reprend la main sur le regard
        const k = smooth(0, 0.45, p.t);
        L.yaw = lerp(yaw0, yaw1, k);
        L.pitch = lerp(pitch0, pitch1, k);
      },
      onComplete: () => (L.walk = null),
    });
    if (dist > 12) {
      gsap.killTweensOf(this.post.params, 'zoomBlur');
      gsap.to(this.post.params, { zoomBlur: 0.22, duration: duration * 0.4, ease: 'power2.in', yoyo: true, repeat: 1 });
    }
    return true;
  }

  /** Cadre un secteur du plan ; on reste libre de se déplacer et de choisir. `dir` : côté d'où l'on regarde. */
  flyToSector(rect, dir, cut = false) {
    const a = this.camera.aspect;
    const size = Math.max(rect.d * (a < 0.8 ? 2 : 1.25), rect.w / Math.min(1.5, a * 0.9)) + 16;
    const n = Math.hypot(dir[0], dir[1]);
    const target = new THREE.Vector3(rect.x, 0, rect.z);
    const pos = target.clone().add(TMP.set((dir[0] / n) * size * 0.72, size * 1.02, (dir[1] / n) * size * 0.72));
    return this.backToOverview(cut, { pos, target });
  }

  /** Promenade : se pose à hauteur d'yeux en un lieu du salon. */
  visit(place, cut = false) {
    const eye = new THREE.Vector3(place.eye[0], 1.7, place.eye[1]);
    const a1 = { ...anglesTo(eye, new THREE.Vector3(place.look[0], 4, place.look[1])) };
    this._start();
    const cam = this.camera;
    const land = () => this._enterSeat(eye, a1.yaw, a1.pitch);
    if (cut) {
      cam.fov = 62;
      cam.updateProjectionMatrix();
      land();
      return Promise.resolve();
    }
    const start = cam.position.clone();
    const back = new THREE.Vector3(Math.sin(a1.yaw), 0, Math.cos(a1.yaw));
    const curve = new THREE.CatmullRomCurve3([start, eye.clone().addScaledVector(back, 16).setY(12), eye], false, 'centripetal');
    const a0 = this._currentAngles();
    const dy = wrap(a1.yaw - a0.yaw);
    a1.yaw = a0.yaw + dy;
    const p = { t: 0 };
    return new Promise((resolve) => {
      const tl = (this.tl = gsap.timeline({ onComplete: () => (land(), resolve()) }));
      tl.to(p, {
        t: 1,
        duration: 2.4,
        ease: 'power3.inOut',
        onUpdate: () => {
          cam.position.copy(curve.getPoint(p.t));
          const k = smooth(0.1, 0.95, p.t);
          this._setAngles(a0.yaw + dy * k, lerp(a0.pitch, a1.pitch, k));
        },
      });
      this._fov(62, 2.4, 'power2.inOut', 0, tl);
    });
  }

  backToOverview(cut = false, pose = this.overviewPose()) {
    if (cut) {
      this._start();
      this.startAtOverview(pose);
      return Promise.resolve();
    }
    this._start();
    const cam = this.camera;
    const start = cam.position.clone();
    const apex = start.clone().lerp(pose.pos, 0.35);
    apex.y += 10;
    const curve = new THREE.CatmullRomCurve3([start, apex, pose.pos], false, 'centripetal');
    const a0 = this._currentAngles();
    const a1 = anglesTo(pose.pos, pose.target);
    const dy = wrap(a1.yaw - a0.yaw);
    const p = { t: 0 };
    return new Promise((resolve) => {
      const tl = (this.tl = gsap.timeline({ onComplete: () => (this._enterOverview(pose), resolve()) }));
      tl.to(p, {
        t: 1,
        duration: 1.9,
        ease: 'power3.inOut',
        onUpdate: () => {
          cam.position.copy(curve.getPoint(p.t));
          const k = smooth(0.05, 0.95, p.t);
          this._setAngles(a0.yaw + dy * k, lerp(a0.pitch, a1.pitch, k));
        },
      });
      this._fov(40, 1.9, 'power2.inOut', 0, tl);
      tl.to(this.post.params, { zoomBlur: 0.8, duration: 0.9, ease: 'power2.in' }, 0);
      tl.to(this.post.params, { zoomBlur: 0, duration: 1.0, ease: 'power2.out' }, 0.9);
    });
  }

  _bindLook() {
    const L = this.look;
    // doigts posés : un doigt = regarder autour, deux doigts = pincer pour zoomer
    const touches = new Map();
    let pinch = null;
    const spread = () => {
      const [a, b] = [...touches.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    this.dom.addEventListener('pointerdown', (e) => {
      if (this.mode !== 'seat') return;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      L.tour?.kill();
      L.vy = L.vp = 0;
      if (touches.size === 2) {
        L.dragging = false;
        pinch = { dist: spread(), fov: this.camera.fov };
        return;
      }
      L.dragging = true;
      L.x = e.clientX;
      L.y = e.clientY;
    });
    const lift = (e) => {
      touches.delete(e.pointerId);
      if (touches.size < 2) pinch = null;
    };
    window.addEventListener('pointerup', lift);
    window.addEventListener('pointercancel', lift);
    window.addEventListener('pointermove', (e) => {
      if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && touches.size === 2) {
        this.camera.fov = THREE.MathUtils.clamp((pinch.fov * pinch.dist) / Math.max(1, spread()), 28, 75);
        this.camera.updateProjectionMatrix();
        return;
      }
      if (!L.dragging) return;
      const k = 0.0045 * (this.camera.fov / 60);
      const dx = (e.clientX - L.x) * k;
      const dy = (e.clientY - L.y) * k;
      L.x = e.clientX;
      L.y = e.clientY;
      L.yaw += dx;
      L.pitch += dy;
      L.vy = dx;
      L.vp = dy;
    });
    const release = () => (L.dragging = false);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('blur', release);
    this.dom.addEventListener(
      'wheel',
      (e) => {
        if (this.mode !== 'seat') return;
        this.camera.fov = THREE.MathUtils.clamp(this.camera.fov + e.deltaY * 0.03, 28, 75);
        this.camera.updateProjectionMatrix();
      },
      { passive: true },
    );
  }

  update(dt) {
    this.time += dt;
    if (this.mode === 'overview') {
      this.controls.update(dt);
      const t = this.controls.target;
      t.x = THREE.MathUtils.clamp(t.x, -185, 185);
      t.z = THREE.MathUtils.clamp(t.z, -165, 240);
    } else if (this.mode === 'seat') {
      const L = this.look;
      if (!L.dragging) {
        L.yaw += L.vy;
        L.pitch += L.vp;
        L.vy *= 0.9;
        L.vp *= 0.9;
      }
      L.pitch = THREE.MathUtils.clamp(L.pitch, -1.05, 0.65);
      const t = this.time;
      this.camera.position.copy(L.eye).add(TMP.set(Math.sin(t * 0.5) * 0.012, Math.sin(t * 0.8) * 0.01, 0));
      this._setAngles(L.yaw, L.pitch + Math.sin(t * 0.7) * 0.003);
    }
  }
}
