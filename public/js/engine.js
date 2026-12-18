import * as THREE from 'three';
import { getGlowTexture } from './butterfly.js';
import { Particles } from './particles.js';

// An original, procedurally built turbofan jet engine (no external model).
// Axis along x; the fan/intake faces +x, the exhaust points to -x.

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

/** Holographic metal: edges glow brighter than faces. */
function metal(color, strength = 1) {
  return new THREE.ShaderMaterial({
    ...additive,
    side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uStrength: { value: strength } },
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
      uniform float uStrength;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 1.8);
        vec3 c = uColor * (0.12 + rim * 0.85) * uStrength + vec3(1.0) * rim * 0.08 * uStrength;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

/** Floating label (billboard) drawn on a canvas. */
function label(text) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  // Largest font that fits the label, so short words like "Fan" aren't tiny.
  let px = 120;
  do {
    ctx.font = `bold ${px}px system-ui, sans-serif`;
    px -= 4;
  } while (ctx.measureText(text).width > 470 && px > 40);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = '#00d0ff';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#e8fbff';
  ctx.fillText(text, 256, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false, opacity: 0 }));
  s.scale.set(0.9, 0.225, 1);
  s.renderOrder = 4;
  return s;
}

/** Disc of n blades around the x axis (a rotor stage). */
function rotor({ n, rHub, rTip, chord, pitch = 0.5, color, thickness = 0.012 }) {
  const g = new THREE.Group();
  const mat = metal(color);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(rHub, rHub, chord * 0.9, 24), mat);
  hub.rotation.z = Math.PI / 2;
  g.add(hub);
  const span = rTip - rHub;
  const bladeGeo = new THREE.BoxGeometry(thickness, span, chord);
  bladeGeo.translate(0, rHub + span / 2, 0);
  for (let i = 0; i < n; i++) {
    const b = new THREE.Mesh(bladeGeo, mat);
    b.rotation.x = (i / n) * Math.PI * 2; // around the axis
    b.rotateY(pitch); // blade twist/pitch
    g.add(b);
  }
  return g;
}

/** Open surface of revolution around the x axis from (x, r) points. */
function shell(points, color, strength) {
  const geo = new THREE.LatheGeometry(points.map(([x, r]) => new THREE.Vector2(r, x)), 48);
  geo.rotateZ(-Math.PI / 2); // lathe axis (y) -> x axis
  return new THREE.Mesh(geo, metal(color, strength));
}

const ease = (t) => t * t * (3 - 2 * t);
const COOL = 0x55d8ff;
const HOT = 0xff8a3a;

/**
 * Running turbofan. Touched: exploded view — the casing lifts off, the stages
 * slide apart along the shaft with labels, then it reassembles.
 * Same interface as the other creatures.
 */
export class JetEngine {
  constructor({ scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.kind = 'engine';
    this.hue = 195;
    this.seed = seed;
    this.home = home.clone().add(new THREE.Vector3(0, -0.1, 0));
    this.size = scale;
    this.object = new THREE.Group();
    this.object.position.copy(this.home);
    this.base = 0.95 * scale; // overall display scale
    this.object.scale.setScalar(this.base);
    this.spinner = new THREE.Group(); // engine body; yaws slowly
    this.object.add(this.spinner);

    // Parts: { group, explode: offset when exploded, label }
    this.parts = [];
    const part = (name, explode, labelAt) => {
      const g = new THREE.Group();
      this.spinner.add(g);
      const p = { g, explode: new THREE.Vector3(...explode), rotors: [], mats: [] };
      if (name) {
        // One big caption at a time under the engine (labelAt kept for reference).
        p.label = label(name);
        p.label.position.set(0, -1.45, 0);
        p.label.scale.set(3.3, 0.83, 1);
        this.object.add(p.label);
      }
      this.parts.push(p);
      return p;
    };

    // Fan + spinner (front).
    const fan = part('Fan', [1.15, 0, 0], [0, 0.85, 0]);
    const fanRotor = rotor({ n: 18, rHub: 0.13, rTip: 0.56, chord: 0.17, pitch: 0.7, color: COOL });
    fanRotor.position.x = 1.08;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.26, 24), metal(COOL, 1.2));
    cone.rotation.z = -Math.PI / 2;
    cone.position.x = 1.3;
    fan.g.add(fanRotor, cone);
    fan.rotors.push({ r: fanRotor, speed: 9 });

    // Low-pressure compressor.
    const lpc = part('Compressor', [0.62, 0, 0], [0.65, 0.72, 0]);
    [0.78, 0.68, 0.58].forEach((x, i) => {
      const r = rotor({ n: 22, rHub: 0.14, rTip: 0.33 - i * 0.02, chord: 0.06, color: COOL });
      r.position.x = x;
      lpc.g.add(r);
      lpc.rotors.push({ r, speed: 9 });
    });

    // High-pressure compressor.
    const hpc = part(null, [0.28, 0, 0]);
    [0.44, 0.36, 0.28, 0.2, 0.12].forEach((x, i) => {
      const r = rotor({ n: 26, rHub: 0.14, rTip: 0.27 - i * 0.017, chord: 0.045, color: 0x7fe6ff });
      r.position.x = x;
      hpc.g.add(r);
      hpc.rotors.push({ r, speed: 16 });
    });

    // Combustor: hot ring with flickering flames.
    const comb = part('Combustor', [0, 0, 0], [-0.04, 0.62, 0]);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.06, 12, 40), metal(HOT, 1.1));
    ring.rotation.y = Math.PI / 2;
    ring.position.x = -0.04;
    comb.g.add(ring);
    this.flames = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const f = new THREE.Sprite(new THREE.SpriteMaterial({ ...additive, map: getGlowTexture(), color: i % 2 ? 0xff6a1a : 0xffc040 }));
      f.position.set(-0.04, Math.cos(a) * 0.22, Math.sin(a) * 0.22);
      f.scale.setScalar(0.16);
      comb.g.add(f);
      this.flames.push({ f, phase: i * 1.7 });
    }

    // High-pressure turbine (hot) and low-pressure turbine.
    const turb = part('Turbine', [-0.42, 0, 0], [-0.42, 0.66, 0]);
    [-0.2, -0.29].forEach((x) => {
      const r = rotor({ n: 30, rHub: 0.15, rTip: 0.3, chord: 0.05, pitch: -0.6, color: HOT });
      r.position.x = x;
      turb.g.add(r);
      turb.rotors.push({ r, speed: 16 });
    });
    [-0.42, -0.52, -0.62].forEach((x, i) => {
      const r = rotor({ n: 32, rHub: 0.15, rTip: 0.34 + i * 0.03, chord: 0.055, pitch: -0.6, color: 0xffb070 });
      r.position.x = x;
      turb.g.add(r);
      turb.rotors.push({ r, speed: 9 });
    });

    // Exhaust nozzle + tail cone.
    const noz = part('Nozzle', [-0.95, 0, 0], [-0.95, 0.6, 0]);
    noz.g.add(shell([[-0.7, 0.44], [-0.9, 0.4], [-1.1, 0.33], [-1.18, 0.31]], COOL, 0.9));
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.42, 24, 1, true), metal(HOT, 0.9));
    tail.rotation.z = Math.PI / 2;
    tail.position.x = -0.92;
    noz.g.add(tail);
    this.nozzleTip = new THREE.Vector3(-1.18, 0, 0);
    this.nozzlePart = noz;

    // Casings: nacelle (outer) + core casing; lift up and away when exploded.
    const casing = part('Casing', [0.1, 1.25, 0], [0.4, 0.95, 0]);
    casing.g.add(shell([[1.32, 0.6], [1.22, 0.64], [0.9, 0.65], [0.3, 0.63], [-0.15, 0.58], [-0.4, 0.52]], COOL, 0.55));
    const lip = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.03, 10, 48), metal(COOL, 1.2));
    lip.rotation.y = Math.PI / 2;
    lip.position.x = 1.32;
    casing.g.add(lip);
    casing.g.add(shell([[0.85, 0.36], [0.4, 0.3], [0.0, 0.3], [-0.35, 0.38], [-0.7, 0.44]], 0x3aa8d8, 0.35));

    // Remember each part's materials so the guided tour can light a stage up.
    for (const p of this.parts) {
      p.g.traverse((o) => {
        if (o.isMesh && o.material.uniforms?.uStrength && !p.mats.includes(o.material)) {
          o.material.baseStrength = o.material.uniforms.uStrength.value;
          p.mats.push(o.material);
        }
      });
    }

    // Shaft (stays in the middle).
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.4, 12), metal(0xbfefff, 1));
    shaft.rotation.z = Math.PI / 2;
    shaft.position.x = 0.1;
    this.spinner.add(shaft);

    // Exhaust plume (in engine space, so it streams straight out the back).
    this.exhaust = new Particles(260, { size: 0.12, drag: 0.6, edge: Infinity });
    this.spinner.add(this.exhaust.object);
    this.exhaustCarry = 0;

    this.time = seed;
    this.state = 'running'; // running -> opening -> open -> closing -> running
    this.stateT = 0;
    this.open = 0; // 0 = assembled, 1 = fully exploded
  }

  hitZone() {
    const s = this.size;
    const p = this.object.position;
    return {
      a: p.clone().add(new THREE.Vector3(0, 2.0 * s, 0)),
      b: p.clone().add(new THREE.Vector3(0, -0.9 * s, 0)),
      r: this.state === 'running' ? 1.0 * s : 0, // can't be touched mid-explode
    };
  }

  hitCenter() {
    return this.object.position.clone();
  }

  /** Touched: explode the engine to show its stages. */
  startle() {
    if (this.state !== 'running') return false;
    this.state = 'opening';
    this.stateT = 0;
    // Turn to a 45° angle (between two pyramid faces) so all four sides see a
    // clear, diagonal exploded view instead of two of them looking end-on.
    const q = Math.PI / 2;
    this.yawFrom = this.yaw;
    this.yawTo = Math.round((this.yaw - q / 2) / q) * q + q / 2;
    return true;
  }

  update(dt) {
    this.time += dt;
    this.stateT += dt;
    const DUR = { opening: 1.4, open: 7.2, closing: 1.4 };
    if (this.state === 'opening') {
      this.open = ease(Math.min(1, this.stateT / DUR.opening));
      if (this.stateT >= DUR.opening) [this.state, this.stateT] = ['open', 0];
    } else if (this.state === 'open') {
      this.open = 1;
      if (this.stateT >= DUR.open) [this.state, this.stateT] = ['closing', 0];
    } else if (this.state === 'closing') {
      this.open = 1 - ease(Math.min(1, this.stateT / DUR.closing));
      if (this.stateT >= DUR.closing) [this.state, this.stateT, this.open] = ['running', 0, 0];
    }
    const o = this.open;

    // Shrink while exploded so the spread-out parts still fit in the views.
    this.object.scale.setScalar(this.base * (1 - 0.38 * o));
    this.object.position.copy(this.home);
    this.object.position.y += 0.03 * Math.sin(this.time * 0.8);

    // Slow yaw so every pyramid side sees the side and the intake; it pauses
    // while exploded so the stages and labels are easy to read.
    if (this.state === 'running') this.yaw = (this.yaw ?? 0) + dt * 0.35 * (this.autoSpin ?? 1); // autoSpin 0 = paused by a gesture
    else if (this.state === 'opening') this.yaw = this.yawFrom + (this.yawTo - this.yawFrom) * o;
    this.spinner.rotation.y = this.yaw;

    // Guided tour while exploded: name one stage at a time (front to back) and
    // light it up.
    const named = this.parts.filter((p) => p.label);
    const step = this.state === 'open' ? Math.min(named.length - 1, Math.floor(this.stateT / (DUR.open / named.length))) : -1;

    for (const p of this.parts) {
      p.g.position.copy(p.explode).multiplyScalar(o);
      const active = step >= 0 && named[step] === p;
      if (p.label) p.label.material.opacity += ((active ? 1 : 0) - p.label.material.opacity) * Math.min(1, dt * 10);
      const glow = active ? 2.2 : 1;
      for (const m of p.mats) m.uniforms.uStrength.value += (m.baseStrength * glow - m.uniforms.uStrength.value) * Math.min(1, dt * 8);
      for (const { r, speed } of p.rotors) r.rotation.x += dt * speed * (1 - 0.7 * o);
    }

    // Flames flicker; exhaust streams out (calmer when exploded).
    for (const { f, phase } of this.flames) {
      const k = 0.7 + 0.3 * Math.sin(this.time * 23 + phase) * Math.sin(this.time * 7 + phase * 2);
      f.scale.setScalar(0.16 * k);
      f.material.opacity = 0.6 + 0.4 * k;
    }
    this.exhaustCarry += dt * 70 * (1 - 0.8 * o);
    const p0 = this.nozzleTip.clone();
    p0.x += this.nozzlePart.g.position.x; // follows the nozzle when exploded
    const v = new THREE.Vector3();
    const c = new THREE.Color();
    for (; this.exhaustCarry >= 1; this.exhaustCarry--) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.22;
      v.set(-(1.3 + Math.random() * 0.6), Math.cos(a) * r * 0.6, Math.sin(a) * r * 0.6);
      c.setHSL(0.55 + Math.random() * 0.08, 1, 0.35 + Math.random() * 0.2);
      this.exhaust.spawn(new THREE.Vector3(p0.x, Math.cos(a) * r, Math.sin(a) * r), v, c, 0.55 + Math.random() * 0.3);
    }
    this.exhaust.update(dt);
  }
}
