import * as THREE from 'three';
import { getGlowTexture } from './butterfly.js';

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

/** Glowing rim shader: edges of the bell glow brighter than its face (works from all 4 cameras). */
function bellMaterial(color, strength) {
  return new THREE.ShaderMaterial({
    ...additive,
    side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uStrength: { value: strength }, uFlash: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vView;
      varying float vY;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        vY = position.y;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uStrength;
      uniform float uFlash;
      varying vec3 vNormal;
      varying vec3 vView;
      varying float vY;
      void main() {
        float rim = pow(1.0 - abs(dot(vNormal, vView)), 2.2);
        float bands = 0.85 + 0.15 * sin(vY * 40.0);      // subtle ribbing
        float a = (0.12 + rim * 0.9) * bands * uStrength;
        vec3 c = uColor * a + vec3(1.0) * rim * 0.25 * (uStrength + uFlash);
        gl_FragColor = vec4(c * (1.0 + uFlash * 1.5), 1.0);
      }`,
  });
}

/** Bell profile (radius, height) from the rim up to the top, for a LatheGeometry. */
function bellProfile(radius, height, inner = 0) {
  const pts = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24; // 0 = rim, 1 = top
    const r = radius * Math.sin((1 - t) * Math.PI * 0.5) ** 0.8 * (1 + 0.08 * Math.sin(t * Math.PI));
    const y = height * Math.sin(t * Math.PI * 0.5) - inner;
    pts.push(new THREE.Vector2(Math.max(r, 0.001), y));
  }
  // Slight inward lip at the rim.
  pts.unshift(new THREE.Vector2(radius * 0.92, -0.06));
  return pts;
}

/** A chain of glowing points (reads much thicker than a 1px WebGL line). */
function strand(n, color, size) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  const colors = new Float32Array(n * 3);
  const c = new THREE.Color(color);
  for (let i = 0; i < n; i++) {
    const fade = 1 - (i / n) * 0.85; // dimmer toward the tips
    colors.set([c.r * fade, c.g * fade, c.b * fade], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ ...additive, size, map: getGlowTexture(), vertexColors: true }));
  pts.frustumCulled = false;
  return pts;
}

/**
 * A jellyfish that hovers at a fixed height: the bell pulses, tentacles and
 * oral arms wave below it. Same interface as Butterfly (object, hue, update, startle).
 */
export class Jellyfish {
  constructor({ hue = 190, scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.hue = hue;
    this.seed = seed;
    this.home = home.clone();
    this.object = new THREE.Group();
    this.object.scale.setScalar(scale);
    this.object.position.copy(home);

    const col = new THREE.Color().setHSL(hue / 360, 1, 0.55);
    const coreCol = new THREE.Color().setHSL(((hue + 30) % 360) / 360, 1, 0.7);

    // Bell (outer glow + inner core).
    this.bell = new THREE.Group();
    this.outer = new THREE.Mesh(new THREE.LatheGeometry(bellProfile(1.05, 0.75), 48), bellMaterial(col, 1));
    this.inner = new THREE.Mesh(new THREE.LatheGeometry(bellProfile(0.5, 0.42), 32), bellMaterial(coreCol, 0.9));
    this.inner.position.y = 0.05;
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ ...additive, map: getGlowTexture(), color: col, opacity: 0.35 }));
    halo.scale.setScalar(2.1);
    halo.position.y = 0.3;
    this.halo = halo;
    this.bell.add(this.outer, this.inner, halo);
    this.object.add(this.bell);

    // Tentacles around the rim, and frilly oral arms in the middle.
    this.SEG = 28;
    this.tentacles = [];
    const nT = 12;
    for (let i = 0; i < nT; i++) {
      const a = (i / nT) * Math.PI * 2;
      const s = strand(this.SEG, col, 0.09);
      this.tentacles.push({ pts: s, angle: a, len: 1.1 + 0.25 * Math.sin(i * 2.3), phase: i * 1.7, rim: 0.97 });
      this.object.add(s);
    }
    this.arms = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      const s = strand(this.SEG, coreCol, 0.18);
      this.arms.push({ pts: s, angle: a, len: 0.95, phase: i * 2.1, rim: 0.16, arm: true });
      this.object.add(s);
    }

    this.time = seed;
    this.pulsePhase = 0;
    this.pulseRate = 0.6; // pulses per second
    this.flash = 0;
    this.excite = 0;
    this.kick = new THREE.Vector3(); // displacement from home after a touch
    this.kickVel = new THREE.Vector3();
  }

  /** Middle of the bell. */
  hitCenter() {
    return this.object.position.clone().add(new THREE.Vector3(0, 0.3 * this.object.scale.y, 0));
  }

  /**
   * Touch zone: a vertical capsule from just above the bell down through the
   * tentacles (segment a -> b, radius r), so poking the top, the bell or the
   * tentacles all count.
   */
  hitZone() {
    const s = this.object.scale.y;
    const p = this.object.position;
    // A fingertip can't get down inside the plastic pyramid to the jellyfish; it
    // stops around the pyramid's opening, just above. So the zone reaches up
    // through the opening: touching the air right above the jellyfish counts.
    return {
      a: p.clone().add(new THREE.Vector3(0, 2.0 * s, 0)),
      b: p.clone().add(new THREE.Vector3(0, -0.9 * s, 0)),
      r: 0.85 * s,
    };
  }

  /** Touched at `point`: hard contraction, flash, and a jolt away from the finger. */
  startle(point) {
    this.flash = 1;
    this.excite = 1;
    this.pulsePhase = 0; // start a contraction now
    const away = this.object.position.clone().sub(point);
    away.y = 0;
    if (away.lengthSq() < 1e-4) away.set(Math.random() - 0.5, 0, Math.random() - 0.5);
    this.kickVel.add(away.normalize().multiplyScalar(1.6)).add(new THREE.Vector3(0, 0.35, 0));
  }

  update(dt) {
    this.time += dt;
    this.flash = Math.max(0, this.flash - dt * 1.8);
    this.excite = Math.max(0, this.excite - dt * 0.4);

    // Pulse: quick contraction, slow relaxation.
    this.pulsePhase = (this.pulsePhase + dt * this.pulseRate * (1 + this.excite * 1.5)) % 1;
    const ph = this.pulsePhase;
    const contract = ph < 0.25 ? Math.sin((ph / 0.25) * Math.PI * 0.5) : Math.cos(((ph - 0.25) / 0.75) * Math.PI * 0.5) ** 2;
    const squeeze = 0.17 * contract * (1 + this.excite * 0.6);
    this.bell.scale.set(1 - squeeze, 1 + squeeze * 0.7, 1 - squeeze);
    for (const m of [this.outer, this.inner]) m.material.uniforms.uFlash.value = this.flash;
    this.halo.material.opacity = 0.3 + contract * 0.12 + this.flash * 0.5;

    // Hover at a fixed height: small bob synced to the pulse, plus the touch jolt springing back.
    this.kickVel.addScaledVector(this.kick, -dt * 6); // spring
    this.kickVel.multiplyScalar(Math.exp(-dt * 2.2)); // damping
    this.kick.addScaledVector(this.kickVel, dt);
    const bob = 0.07 * Math.sin(ph * Math.PI * 2 - 1.2);
    const sway = new THREE.Vector3(0.06 * Math.sin(this.time * 0.4 + this.seed), 0, 0.06 * Math.cos(this.time * 0.33 + this.seed));
    this.object.position.copy(this.home).add(sway).add(this.kick);
    this.object.position.y += bob;
    this.object.rotation.y += dt * 0.25 * (this.autoSpin ?? 1); // autoSpin 0 = paused by a gesture
    this.object.rotation.z = 0.05 * Math.sin(this.time * 0.5) + this.kickVel.x * 0.08;
    this.object.rotation.x = 0.05 * Math.cos(this.time * 0.45) - this.kickVel.z * 0.08;

    // Tentacles: hang from the (pulsing) rim; waves travel down, flaring on contraction.
    const rimScale = 1 - squeeze;
    const flare = contract * 0.25 + this.excite * 0.35;
    const strands = [...this.tentacles, ...this.arms];
    for (const s of strands) {
      const arr = s.pts.geometry.attributes.position.array;
      const ca = Math.cos(s.angle);
      const sa = Math.sin(s.angle);
      for (let j = 0; j < this.SEG; j++) {
        const t = j / (this.SEG - 1);
        const wave = Math.sin(this.time * 2.2 - t * 6 + s.phase) * (0.06 + 0.22 * t) * (1 + this.excite);
        const curl = Math.cos(this.time * 1.7 - t * 4 + s.phase * 0.7) * 0.12 * t;
        const r = s.rim * rimScale + t * flare * (s.arm ? 0.3 : 0.6) + wave;
        const y = -0.04 - t * s.len * (1 - flare * 0.15);
        arr[j * 3] = ca * r - sa * curl;
        arr[j * 3 + 1] = y;
        arr[j * 3 + 2] = sa * r + ca * curl;
      }
      s.pts.geometry.attributes.position.needsUpdate = true;
    }
  }
}
