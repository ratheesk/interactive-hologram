import * as THREE from 'three';
import { Heart } from './heart.js';

// Anatomy lesson: a glowing "x-ray" human with organs inside. Touch (or
// pinch-click) an organ to zoom in and show only that organ with facts; touch
// again to zoom back out. First organ: the heart (NIH 3D model, via heart.js).

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
const ease = (t) => t * t * (3 - 2 * t);

/** X-ray glass: faint faces, glowing silhouette edges. */
function xray(color) {
  return new THREE.ShaderMaterial({
    ...additive,
    side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.2);
        gl_FragColor = vec4(uColor * (0.05 + rim * 0.75) * uOpacity, 1.0);
      }`,
  });
}

/** Text billboard (sprite) drawn on a canvas; long text wraps onto two lines. */
function textSprite(text, { size = 64, color = '#e8fbff', glow = '#00d0ff', w = 1024, h = 128, lines = 1 } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h * lines;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false, opacity: 0 }));
  s.renderOrder = 5;
  s.setText = (str) => {
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    // Split into up to `lines` lines at the space nearest the middle.
    let rows = [str];
    if (lines > 1 && str.length > 18) {
      const mid = str.length / 2;
      let cut = -1;
      for (let i = 0; i < str.length; i++) if (str[i] === ' ' && (cut < 0 || Math.abs(i - mid) < Math.abs(cut - mid))) cut = i;
      if (cut > 0) rows = [str.slice(0, cut), str.slice(cut + 1)];
    }
    let px = size;
    const widest = () => Math.max(...rows.map((r) => ctx.measureText(r).width));
    do {
      ctx.font = `bold ${px}px system-ui, sans-serif`;
      px -= 2;
    } while (widest() > w * 0.94 && px > 16);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = glow;
    ctx.shadowBlur = 16;
    ctx.fillStyle = color;
    const y0 = c.height / 2 - ((rows.length - 1) * h) / 2;
    rows.forEach((r, i) => ctx.fillText(r, w / 2, y0 + i * h));
    t.needsUpdate = true;
  };
  s.setText(text);
  return s;
}

/** Stylised human figure (about 3 units tall, facing +z). */
function buildBody(mat) {
  const body = new THREE.Group();
  const add = (geo, x, y, z = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.z = rz;
    m.scale.set(sx, sy, sz);
    body.add(m);
  };
  // Head + neck.
  add(new THREE.SphereGeometry(0.24, 24, 18), 0, 1.3, 0, 0, 0.9, 1.1, 0.95);
  add(new THREE.CylinderGeometry(0.08, 0.09, 0.2, 16), 0, 1.02);
  // Torso (lathe: hips -> waist -> chest -> shoulders), flattened front-to-back.
  const torso = new THREE.LatheGeometry([
    [0.02, -0.22], [0.34, -0.2], [0.33, 0.0], [0.28, 0.2], [0.36, 0.5], [0.4, 0.72], [0.36, 0.86], [0.12, 0.95],
  ].map(([r, y]) => new THREE.Vector2(r, y)), 32);
  add(torso, 0, 0, 0, 0, 1, 1, 0.58);
  // Arms (upper + fore) and hands.
  for (const sx of [-1, 1]) {
    add(new THREE.CapsuleGeometry(0.075, 0.48, 6, 12), sx * 0.47, 0.52, 0, sx * 0.13);
    add(new THREE.CapsuleGeometry(0.06, 0.46, 6, 12), sx * 0.55, -0.08, 0, sx * 0.05);
    add(new THREE.SphereGeometry(0.075, 12, 10), sx * 0.57, -0.42, 0, 0, 0.8, 1.2, 0.6);
    // Legs (thigh + shin) and feet.
    add(new THREE.CapsuleGeometry(0.11, 0.58, 6, 12), sx * 0.17, -0.62, 0, sx * 0.02);
    add(new THREE.CapsuleGeometry(0.08, 0.56, 6, 12), sx * 0.19, -1.3, 0);
    add(new THREE.SphereGeometry(0.08, 12, 10), sx * 0.19, -1.68, 0.07, 0, 0.9, 0.5, 1.6);
  }
  return body;
}

export class Anatomy {
  constructor({ scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.kind = 'anatomy';
    this.hue = 190;
    this.seed = seed;
    this.size = scale;
    this.home = home.clone().add(new THREE.Vector3(0, -0.15, 0));
    this.object = new THREE.Group();
    this.object.position.copy(this.home);
    this.object.scale.setScalar(scale * 0.92);
    this.time = seed;

    // The figure (rotates in body view).
    this.figure = new THREE.Group();
    this.object.add(this.figure);
    this.bodyMat = xray(0x4fd8ff);
    this.body = buildBody(this.bodyMat);
    this.figure.add(this.body);

    // Heart, inside the chest on the person's left (+x when facing +z).
    this.chest = new THREE.Vector3(0.08, 0.55, 0.06);
    this.heart = new Heart({ scale: 1, home: this.chest });
    this.heart.home.copy(this.chest); // Heart adds a small offset by default; place it exactly
    this.figure.add(this.heart.object);
    this.heart.autoSpin = 0;

    // Pulsing ring inviting a touch, around the heart in body view.
    const ringTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d');
      g.strokeStyle = '#ff6a88';
      g.lineWidth = 7;
      g.shadowColor = '#ff3355';
      g.shadowBlur = 14;
      g.beginPath();
      g.arc(64, 64, 44, 0, Math.PI * 2);
      g.stroke();
      return new THREE.CanvasTexture(c);
    })();
    this.ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTex, ...additive }));
    this.ring.position.copy(this.chest);
    this.figure.add(this.ring);

    // Labels: a hint in body view; title + rotating facts in organ view.
    this.hint = textSprite('Touch the heart', { size: 100 });
    this.hint.scale.set(2.3, 0.29, 1);
    this.hint.position.set(0, 1.68, 0); // above the head (free space)
    this.title = textSprite('HEART', { size: 96, color: '#ffe3ea', glow: '#ff3355' });
    this.title.scale.set(2.2, 0.28, 1);
    this.title.position.set(0, 1.55, 0);
    this.fact = textSprite('', { size: 100, lines: 2 });
    // Text goes near the OUTER edge of each view (top of the hologram): the inner
    // corners of the four pyramid views overlap, so anything there gets covered.
    this.fact.scale.set(2.6, 0.65, 1);
    this.fact.position.set(0, 1.0, 0);
    this.object.add(this.hint, this.title, this.fact);
    this.facts = [
      'Pumps about 5 litres of blood every minute',
      'Beats around 100,000 times a day',
      'Four chambers: 2 atria and 2 ventricles',
      'About the size of your fist',
      'Blue vessels: veins · Red: arteries',
    ];
    this.factIndex = -1;

    this.state = 'body'; // body -> zoomIn -> organ -> zoomOut -> body
    this.stateT = 0;
    this.zoom = 0; // 0 = whole body, 1 = heart only
  }

  /** Where the heart is right now, in world space. */
  heartWorld() {
    return this.heart.object.getWorldPosition(new THREE.Vector3());
  }

  /**
   * Touch zone: only the heart in body view (so touching elsewhere does nothing);
   * the whole organ in organ view (touch anywhere on it to go back).
   */
  hitZone() {
    const p = this.heartWorld();
    const up = new THREE.Vector3(0, 1, 0);
    if (this.state === 'body') {
      const r = 0.3 * this.size;
      return { a: p.clone().addScaledVector(up, 0.12), b: p.clone().addScaledVector(up, -0.12), r };
    }
    if (this.state === 'organ') {
      return { a: p.clone().addScaledVector(up, 2.0), b: p.clone().addScaledVector(up, -1.0), r: 1.2 * this.size };
    }
    return { a: p, b: p, r: 0 }; // mid-zoom: not touchable
  }

  hitCenter() {
    return this.heartWorld();
  }

  /** Touched: zoom into the heart, or back out to the body. */
  startle() {
    if (this.state === 'body') [this.state, this.stateT] = ['zoomIn', 0];
    else if (this.state === 'organ') [this.state, this.stateT] = ['zoomOut', 0];
    else return false;
    return true;
  }

  update(dt) {
    this.time += dt;
    this.stateT += dt;
    const DUR = 1.4;
    if (this.state === 'zoomIn') {
      this.zoom = ease(Math.min(1, this.stateT / DUR));
      if (this.stateT >= DUR) [this.state, this.stateT, this.zoom] = ['organ', 0, 1];
    } else if (this.state === 'zoomOut') {
      this.zoom = 1 - ease(Math.min(1, this.stateT / DUR));
      if (this.stateT >= DUR) [this.state, this.stateT, this.zoom] = ['body', 0, 0];
    }
    const z = this.zoom;

    // Body view: the figure turns slowly. Zooming: face front, then the body grows
    // around the heart and fades away while the heart takes the centre.
    const spin = this.autoSpin ?? 1;
    if (this.state === 'body') this.figure.rotation.y += dt * 0.35 * spin;
    else this.figure.rotation.y *= Math.max(0, 1 - dt * 3); // turn to face front
    const bodyScale = 1 + 2.2 * z;
    this.body.scale.setScalar(bodyScale);
    // Keep the chest point fixed while the body grows (zoom toward the heart).
    this.body.position.copy(this.chest).multiplyScalar(1 - bodyScale);
    this.bodyMat.uniforms.uOpacity.value = 1 - z;
    this.object.position.copy(this.home);
    this.object.position.y += 0.03 * Math.sin(this.time * 0.8);

    // Heart: small in the chest -> large in the centre.
    this.heart.autoSpin = this.state === 'organ' ? spin : 0;
    this.heart.home.lerpVectors(this.chest, new THREE.Vector3(0, -0.45, 0), z);
    this.heart.update(dt);
    this.heart.object.scale.setScalar(0.16 + 0.6 * z);
    this.heart.glow.material.opacity *= 0.4 + 0.6 * z;

    // Touch ring pulses in body view only.
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 3);
    this.ring.material.opacity = (1 - z) * (0.5 + 0.5 * pulse);
    this.ring.scale.setScalar(0.55 + 0.12 * pulse);

    // Labels.
    const fade = (s, target) => (s.material.opacity += (target - s.material.opacity) * Math.min(1, dt * 6));
    fade(this.hint, this.state === 'body' ? 1 : 0);
    fade(this.title, this.state === 'organ' ? 1 : 0);
    fade(this.fact, this.state === 'organ' ? 1 : 0);
    if (this.state === 'organ') {
      const i = Math.floor(this.stateT / 3.5) % this.facts.length;
      if (i !== this.factIndex) {
        this.factIndex = i;
        this.fact.setText(this.facts[i]);
      }
    } else this.factIndex = -1;
  }
}
