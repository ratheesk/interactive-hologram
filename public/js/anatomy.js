import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Anatomy lesson: the human body (real anatomical data) as an x-ray hologram with
// every organ in place. Touch (or pinch-click) an organ to zoom in and show only
// that organ with its name and facts; touch again to zoom back out.
//
// Data: BodyParts3D, © The Database Center for Life Science, CC BY 4.0
// (https://dbarchive.biosciencedbc.jp/en/bodyparts3d/), simplified by
// scripts/build-anatomy.mjs into /anatomy/anatomy.glb.
const MODEL_URL = '/anatomy/anatomy.glb';

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
const ease = (t) => t * t * (3 - 2 * t);

// Touchable organs: label + short facts (simple, well-established figures).
const ORGANS = {
  brain: { label: 'BRAIN', facts: ['Controls everything you think and do', 'About 86 billion nerve cells', 'Uses about 20% of your energy'] },
  heart: { label: 'HEART', facts: ['Pumps about 5 litres of blood a minute', 'Beats around 100,000 times a day', 'Four chambers: 2 atria, 2 ventricles'] },
  lungs: { label: 'LUNGS', facts: ['Bring oxygen into your blood', 'You breathe about 20,000 times a day', 'The right lung has 3 lobes, the left 2'] },
  trachea: { label: 'TRACHEA', facts: ['The windpipe: carries air to the lungs', 'Held open by rings of cartilage'] },
  esophagus: { label: 'OESOPHAGUS', facts: ['Carries food from mouth to stomach', 'Muscles push food down in waves'] },
  liver: { label: 'LIVER', facts: ['Your largest internal organ', 'Cleans the blood and makes bile', 'Can regrow damaged parts'] },
  gallbladder: { label: 'GALLBLADDER', facts: ['Stores bile made by the liver', 'Bile helps digest fats'] },
  stomach: { label: 'STOMACH', facts: ['Mixes food with acid and enzymes', 'Can stretch to hold about 1.5 litres'] },
  pancreas: { label: 'PANCREAS', facts: ['Makes insulin to control blood sugar', 'Also makes digestive enzymes'] },
  small_intestine: { label: 'SMALL INTESTINE', facts: ['About 6 metres long', 'Absorbs most nutrients from food'] },
  large_intestine: { label: 'LARGE INTESTINE', facts: ['Absorbs water from digested food', 'About 1.5 metres long'] },
  kidneys: { label: 'KIDNEYS', facts: ['Filter waste from the blood', 'Make urine', 'Each is about the size of a fist'] },
  bladder: { label: 'BLADDER', facts: ['Stores urine', 'Holds about 400-600 ml'] },
};

/** Glowing hologram material in an organ's colour (rim brighter than faces). */
function organMaterial(color, base = 0.12, rimAmt = 0.9) {
  return new THREE.ShaderMaterial({
    ...additive,
    side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: 1 }, uPulse: { value: 0 } },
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
      uniform float uPulse;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 1.8);
        vec3 c = uColor * (${base.toFixed(3)} + rim * ${rimAmt.toFixed(3)}) * (1.0 + uPulse) + vec3(1.0) * rim * 0.08;
        gl_FragColor = vec4(c * uOpacity, 1.0);
      }`,
  });
}

/** Text billboard (sprite) drawn on a canvas; long text wraps onto two lines. */
function textSprite(text, { size = 100, color = '#e8fbff', glow = '#00d0ff', w = 1024, h = 128, lines = 1 } = {}) {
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

/**
 * Centre and radius of the bulk of a mesh (2nd-98th percentile on each axis),
 * so a few stray bits (e.g. vessels leaving an organ) don't make it look huge.
 */
function robustBounds(geometry) {
  const a = geometry.attributes.position.array;
  const lo = [];
  const hi = [];
  for (let k = 0; k < 3; k++) {
    const v = [];
    for (let i = k; i < a.length; i += 3) v.push(a[i]);
    v.sort((m, n) => m - n);
    lo.push(v[Math.floor(v.length * 0.02)]);
    hi.push(v[Math.floor(v.length * 0.98)]);
  }
  const center = new THREE.Vector3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2);
  const radius = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
  return { center, radius };
}

// Body view frames the upper body (pelvis to top of head, in metres) — where the
// organs are — so they're big enough to touch.
const FRAME_BOTTOM = 0.74;
const FRAME_TOP = 1.66;
const FRAME_HEIGHT_UNITS = 3.0;

export class Anatomy {
  constructor({ scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.kind = 'anatomy';
    this.hue = 190;
    this.seed = seed;
    this.size = scale;
    this.home = home.clone().add(new THREE.Vector3(0, -0.2, 0));
    this.object = new THREE.Group();
    this.object.position.copy(this.home);
    this.object.scale.setScalar(scale);
    this.time = seed;

    this.figure = new THREE.Group(); // turns slowly
    this.object.add(this.figure);
    this.body = new THREE.Group(); // anatomy in metres, scaled/positioned for zooming
    this.figure.add(this.body);
    this.S0 = FRAME_HEIGHT_UNITS / (FRAME_TOP - FRAME_BOTTOM);
    this.P0 = new THREE.Vector3(0, -((FRAME_TOP + FRAME_BOTTOM) / 2) * this.S0, 0);
    this.body.scale.setScalar(this.S0);
    this.body.position.copy(this.P0);
    this.parts = {}; // id -> { mesh, mat, center (body coords, m), radius (m) }

    new GLTFLoader().load(MODEL_URL, (gltf) => {
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        const id = o.name;
        if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
        o.geometry.computeBoundingSphere();
        const color = o.material?.color ? o.material.color.clone() : new THREE.Color(1, 1, 1);
        // Skin and skeleton are context: dim. Organs glow.
        // Many overlapping glowing surfaces add up to white, so keep them subtle.
        const mat = id === 'skin' ? organMaterial(color, 0.0, 0.3)
          : id === 'skeleton' ? organMaterial(color, 0.0, 0.16)
          : id === 'brain' ? organMaterial(color, 0.02, 0.3) // many overlapping folds
          : organMaterial(color, 0.05, 0.55);
        o.material = mat;
        this.parts[id] = { mesh: o, mat, ...robustBounds(o.geometry) };
      });
      this.body.add(gltf.scene);
    }, undefined, (e) => console.error('Anatomy model failed to load:', e));

    // Labels near the OUTER edge of each view (top): the inner corners of the four
    // pyramid views overlap and would cover them.
    this.hint = textSprite('Touch an organ', { size: 100 });
    this.hint.scale.set(2.0, 0.25, 1);
    this.hint.position.set(0, 1.72, 0);
    this.title = textSprite('', { size: 100, color: '#fff2f5', glow: '#ff5577' });
    this.title.scale.set(2.4, 0.3, 1);
    this.title.position.set(0, 1.58, 0);
    this.fact = textSprite('', { size: 100, lines: 2 });
    this.fact.scale.set(2.6, 0.65, 1);
    this.fact.position.set(0, 1.08, 0);
    this.object.add(this.hint, this.title, this.fact);
    this.factIndex = -1;

    this.state = 'body'; // body -> zoomIn -> organ -> zoomOut -> body
    this.stateT = 0;
    this.zoom = 0;
    this.selected = null;
  }

  /** World position of an organ's centre. */
  organWorld(id) {
    const p = this.parts[id];
    return p.mesh.localToWorld(p.center.clone());
  }

  /**
   * Touch zones: one per organ in body view (small organs get a minimum size so
   * they can still be hit); in organ view, the whole organ (touch it to go back).
   */
  hitZones() {
    // Zones are in world space, so they include any outside zoom (gesture zoom):
    // k = how much bigger than normal the model is drawn right now.
    this.object.updateWorldMatrix(true, false);
    const k = this.object.getWorldScale(new THREE.Vector3()).x / this.size;
    if (this.state === 'body') {
      const zones = [];
      for (const id of Object.keys(ORGANS)) {
        if (!this.parts[id]) continue;
        const c = this.organWorld(id);
        const r = k * Math.max(0.16, this.parts[id].radius * this.S0 * this.size * 0.75);
        zones.push({ id, a: c, b: c, r });
      }
      return zones;
    }
    if (this.state === 'organ') {
      const c = this.organWorld(this.selected);
      return [{ id: this.selected, a: c.clone().add(new THREE.Vector3(0, 1.8 * k, 0)), b: c.clone().add(new THREE.Vector3(0, -1.0 * k, 0)), r: 1.2 * this.size * k }];
    }
    return [];
  }

  /** Single zone (for the tracker's overlay): the whole framed body. */
  hitZone() {
    const p = this.object.position;
    return { a: p.clone().add(new THREE.Vector3(0, 1.2, 0)), b: p.clone().add(new THREE.Vector3(0, -1.2, 0)), r: this.state === 'body' ? 0.6 : 0 };
  }

  hitCenter() {
    return this.object.getWorldPosition(new THREE.Vector3());
  }

  /** Reset: back from an organ to the whole body. */
  resetView() {
    if (this.state === 'organ' || this.state === 'zoomIn') [this.state, this.stateT] = ['zoomOut', 0];
  }

  /** Touched organ `id`: zoom into it; in organ view, zoom back out. */
  startle(point, id) {
    if (this.state === 'body' && id && this.parts[id]) {
      this.selected = id;
      [this.state, this.stateT] = ['zoomIn', 0];
      this.title.setText(ORGANS[id].label);
      this.factIndex = -1;
      return true;
    }
    if (this.state === 'organ') {
      [this.state, this.stateT] = ['zoomOut', 0];
      return true;
    }
    return false;
  }

  update(dt) {
    this.time += dt;
    this.stateT += dt;
    const DUR = 1.5;
    if (this.state === 'zoomIn') {
      this.zoom = ease(Math.min(1, this.stateT / DUR));
      if (this.stateT >= DUR) [this.state, this.stateT, this.zoom] = ['organ', 0, 1];
    } else if (this.state === 'zoomOut') {
      this.zoom = 1 - ease(Math.min(1, this.stateT / DUR));
      if (this.stateT >= DUR) [this.state, this.stateT, this.zoom, this.selected] = ['body', 0, 0, null];
    }
    const z = this.zoom;
    const spin = this.autoSpin ?? 1;
    this.figure.rotation.y += dt * (this.state === 'organ' ? 0.5 : 0.3) * spin;
    this.object.position.copy(this.home);
    this.object.position.y += 0.03 * Math.sin(this.time * 0.8);

    // Zoom: scale the body up around the selected organ and bring the organ to
    // the centre, while everything else fades away.
    const sel = this.selected && this.parts[this.selected];
    if (sel) {
      const fitScale = 1.9 / (2 * sel.radius); // organ ~1.9 units across
      const scale = this.S0 + (Math.max(this.S0, fitScale) - this.S0) * z;
      const start = sel.center.clone().multiplyScalar(this.S0).add(this.P0);
      const end = new THREE.Vector3(0, -0.35, 0);
      const c = start.lerp(end, z);
      this.body.scale.setScalar(scale);
      this.body.position.copy(c).sub(sel.center.clone().multiplyScalar(scale));
    } else {
      this.body.scale.setScalar(this.S0);
      this.body.position.copy(this.P0);
    }

    // Life: heartbeat and breathing glow; fade everything but the selected organ.
    const beat = Math.max(0, Math.sin(this.time * 7.2)) ** 8;
    const breath = 0.5 + 0.5 * Math.sin(this.time * 1.4);
    for (const [id, p] of Object.entries(this.parts)) {
      const keep = id === this.selected;
      p.mat.uniforms.uOpacity.value = keep ? 1 + 0.7 * z : 1 - z; // selected organ brightens
      p.mat.uniforms.uPulse.value = id === 'heart' ? beat * 0.8 : id === 'lungs' ? breath * 0.35 : 0;
    }

    // Labels.
    const fade = (s, target) => (s.material.opacity += (target - s.material.opacity) * Math.min(1, dt * 6));
    fade(this.hint, this.state === 'body' ? 1 : 0);
    fade(this.title, this.state === 'organ' ? 1 : 0);
    fade(this.fact, this.state === 'organ' ? 1 : 0);
    if (this.state === 'organ') {
      const facts = ORGANS[this.selected].facts;
      const i = Math.floor(this.stateT / 3.5) % facts.length;
      if (i !== this.factIndex) {
        this.factIndex = i;
        this.fact.setText(facts[i]);
      }
    }
  }
}
