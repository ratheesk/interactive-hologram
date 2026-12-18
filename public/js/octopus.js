import * as THREE from 'three';
import { getGlowTexture } from './butterfly.js';

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

/** Glowing-rim shader (edges brighter than the face), like the jellyfish bell. */
function mantleMaterial(color, strength) {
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
        float rim = pow(1.0 - abs(dot(vNormal, vView)), 2.0);
        float spots = 0.85 + 0.15 * sin(vY * 28.0) * sin(vY * 9.0 + 1.3); // mottled skin
        float a = (0.16 + rim * 0.85) * spots * uStrength;
        vec3 c = uColor * a + vec3(1.0) * rim * 0.2 * (uStrength + uFlash);
        gl_FragColor = vec4(c * (1.0 + uFlash * 1.5), 1.0);
      }`,
  });
}

/** Mantle (head) profile from the bottom opening up over the rounded top. */
function mantleProfile() {
  const pts = [];
  for (let i = 0; i <= 28; i++) {
    const t = i / 28; // 0 = bottom, 1 = top
    const a = t * Math.PI;
    const r = 0.52 * Math.sin(a) ** 0.9 * (0.75 + 0.35 * t) + 0.18 * (1 - t) ** 3;
    pts.push(new THREE.Vector2(Math.max(r, 0.001), 1.15 * (1 - Math.cos(a)) / 2));
  }
  return pts;
}

const ease = (t) => t * t * (3 - 2 * t); // smoothstep

/** Octopus eye: glowing amber iris with a dark horizontal slit pupil and a highlight. */
let eyeTexture;
function getEyeTexture() {
  if (eyeTexture) return eyeTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  // Soft outer glow.
  const glow = ctx.createRadialGradient(64, 64, 30, 64, 64, 64);
  glow.addColorStop(0, 'rgba(255, 220, 140, 0.55)');
  glow.addColorStop(1, 'rgba(255, 200, 120, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 128);
  // Iris.
  const iris = ctx.createRadialGradient(64, 64, 6, 64, 64, 36);
  iris.addColorStop(0, '#fff6c8');
  iris.addColorStop(0.55, '#ffc24a');
  iris.addColorStop(1, '#d46a1a');
  ctx.fillStyle = iris;
  ctx.beginPath();
  ctx.arc(64, 64, 36, 0, Math.PI * 2);
  ctx.fill();
  // Horizontal slit pupil (rounded bar).
  ctx.fillStyle = '#05010a';
  ctx.beginPath();
  ctx.ellipse(64, 66, 27, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  // Highlight.
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.beginPath();
  ctx.arc(52, 50, 6, 0, Math.PI * 2);
  ctx.fill();
  eyeTexture = new THREE.CanvasTexture(c);
  eyeTexture.colorSpace = THREE.SRGBColorSpace;
  return eyeTexture;
}

/**
 * An octopus that hovers in the pyramid. Touched: it squirts purple ink, pulls
 * in its arms and sinks down inside the pyramid, stays hidden a few seconds,
 * then comes back out. While hiding it can't be touched, so touches never stack.
 * Same interface as Jellyfish (object, hue, home, update, startle, hitZone).
 */
export class Octopus {
  constructor({ hue = 290, scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.kind = 'octopus';
    this.hue = hue;
    this.seed = seed;
    this.home = home.clone();
    this.object = new THREE.Group();
    this.object.scale.setScalar(scale);
    this.object.position.copy(home);
    this.size = scale;

    const col = new THREE.Color().setHSL(hue / 360, 0.95, 0.55);
    const armCol = new THREE.Color().setHSL(((hue + 15) % 360) / 360, 0.9, 0.6);

    // Body: mantle + inner glow + eyes. Lifted so the arms hang below the origin.
    this.body = new THREE.Group();
    this.body.position.y = 0.05;
    this.mantle = new THREE.Mesh(new THREE.LatheGeometry(mantleProfile(), 40), mantleMaterial(col, 1));
    this.mantle.position.y = 0.05;
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ ...additive, map: getGlowTexture(), color: col, opacity: 0.35 }));
    this.glow.scale.setScalar(1.9);
    this.glow.position.y = 0.55;
    // Eyes on either side of the lower mantle, slightly forward. Normal (not
    // additive) blending so the dark slit pupils actually show.
    this.eyes = [-1, 1].map((sx) => {
      const e = new THREE.Sprite(new THREE.SpriteMaterial({ map: getEyeTexture(), transparent: true, depthWrite: false }));
      e.scale.setScalar(0.42);
      e.position.set(sx * 0.33, 0.38, 0.32);
      e.renderOrder = 2; // draw over the glowing mantle
      return e;
    });
    this.nextBlink = 2 + Math.random() * 3;
    this.body.add(this.mantle, this.glow, ...this.eyes);
    this.object.add(this.body);

    // Eight arms: chains of glowing points, brighter at the base.
    this.SEG = 30;
    this.arms = [];
    for (let i = 0; i < 8; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.SEG * 3), 3));
      const colors = new Float32Array(this.SEG * 3);
      for (let j = 0; j < this.SEG; j++) {
        const f = 1 - (j / this.SEG) * 0.75;
        colors.set([armCol.r * f, armCol.g * f, armCol.b * f], j * 3);
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ ...additive, size: 0.14, map: getGlowTexture(), vertexColors: true }));
      pts.frustumCulled = false;
      this.arms.push({ pts, angle: (i / 8) * Math.PI * 2 + 0.2, phase: i * 0.9 + seed, len: 1.15 + 0.12 * Math.sin(i * 1.7) });
      this.object.add(pts);
    }

    this.time = seed;
    this.state = 'idle'; // idle -> inking -> hidden -> emerging -> idle
    this.stateT = 0;
    this.hide = 0; // 0 = out, 1 = fully hidden
    this.flash = 0;
    this.dart = new THREE.Vector3(); // small jet away from the finger when inking
  }

  /** Where the ink comes out (just under the body). */
  inkPoint() {
    return this.object.position.clone().add(new THREE.Vector3(0, 0.15 * this.size, 0));
  }

  /** Touch zone; empty while hiding so touches can't stack up. */
  hitZone() {
    const s = this.size;
    const p = this.object.position;
    // Reaches up through the plastic pyramid's opening, where a fingertip stops.
    return {
      a: p.clone().add(new THREE.Vector3(0, 2.0 * s, 0)),
      b: p.clone().add(new THREE.Vector3(0, -0.9 * s, 0)),
      r: this.state === 'idle' ? 0.85 * s : 0,
    };
  }

  hitCenter() {
    return this.object.position.clone().add(new THREE.Vector3(0, 0.5 * this.size, 0));
  }

  /** Touched: ink + retreat. Returns false if it's already hiding. */
  startle(point) {
    if (this.state !== 'idle') return false;
    this.state = 'inking';
    this.stateT = 0;
    this.flash = 1;
    const away = this.object.position.clone().sub(point);
    away.y = 0;
    if (away.lengthSq() < 1e-4) away.set(Math.random() - 0.5, 0, Math.random() - 0.5);
    this.dart.copy(away.normalize().multiplyScalar(0.35 * this.size));
    return true;
  }

  update(dt) {
    this.time += dt;
    this.stateT += dt;
    this.flash = Math.max(0, this.flash - dt * 2.5);

    // Hide/emerge timeline.
    const DUR = { inking: 0.7, hidden: 2.8, emerging: 1.6 };
    if (this.state === 'inking') {
      this.hide = ease(Math.min(1, this.stateT / DUR.inking));
      if (this.stateT >= DUR.inking) [this.state, this.stateT] = ['hidden', 0];
    } else if (this.state === 'hidden') {
      this.hide = 1;
      if (this.stateT >= DUR.hidden) [this.state, this.stateT] = ['emerging', 0];
    } else if (this.state === 'emerging') {
      this.hide = 1 - ease(Math.min(1, this.stateT / DUR.emerging));
      if (this.stateT >= DUR.emerging) [this.state, this.stateT, this.hide] = ['idle', 0, 0];
    }
    const h = this.hide;

    // Body: breathes when out; shrinks, dims and sinks into the pyramid when hiding.
    const breathe = 1 + 0.05 * Math.sin(this.time * 2.1) * (1 - h);
    const shrink = 1 - 0.72 * h;
    this.body.scale.set(breathe * shrink, (1 / breathe) * shrink * (1 + 0.15 * h), breathe * shrink);
    this.mantle.material.uniforms.uStrength.value = 1 - 0.8 * h;
    this.mantle.material.uniforms.uFlash.value = this.flash;
    this.glow.material.opacity = (0.35 + 0.4 * this.flash) * (1 - 0.8 * h);
    // Eyes: occasional blink (squash vertically), wide open when startled, fade when hiding.
    this.nextBlink -= dt;
    if (this.nextBlink < -0.16) this.nextBlink = 2 + Math.random() * 4;
    const blink = this.nextBlink < 0 ? Math.abs(Math.sin((this.nextBlink / 0.16) * Math.PI)) * 0.9 : 0;
    const wide = 1 + 0.35 * this.flash;
    for (const e of this.eyes) {
      e.scale.set(0.42 * wide, 0.42 * wide * (1 - blink), 1);
      e.material.opacity = 1 - h;
    }

    const bob = 0.06 * Math.sin(this.time * 1.3) * (1 - h);
    const sink = -1.1 * h; // down inside the pyramid
    const dartAmt = this.state === 'inking' ? Math.sin(Math.min(1, this.stateT / DUR.inking) * Math.PI) : 0;
    this.object.position.copy(this.home).addScaledVector(this.dart, dartAmt);
    this.object.position.y += bob + sink * this.size;
    this.object.rotation.y += dt * 0.3 * (1 - h);
    this.object.rotation.z = 0.06 * Math.sin(this.time * 0.7);

    // Arms: hang down and outward, curl up at the tips, wave; pulled in when hiding.
    for (const arm of this.arms) {
      const arr = arm.pts.geometry.attributes.position.array;
      const ca = Math.cos(arm.angle);
      const sa = Math.sin(arm.angle);
      const L = arm.len * (1 - 0.85 * h);
      const curl = 2.2 + 1.2 * Math.sin(this.time * 0.8 + arm.phase) + 2.5 * h; // tighter when hiding
      let rho = 0.22 * (1 - 0.6 * h);
      let y = 0.08;
      const step = L / this.SEG;
      for (let j = 0; j < this.SEG; j++) {
        const t = j / (this.SEG - 1);
        // Direction in the arm's vertical plane: starts down-and-out, curls up.
        const theta = -1.25 + curl * t * t + 0.25 * Math.sin(this.time * 1.6 - t * 5 + arm.phase) * (1 - h);
        rho += Math.cos(theta) * step;
        y += Math.sin(theta) * step;
        const side = 0.12 * t * Math.sin(this.time * 1.2 - t * 4 + arm.phase) * (1 - h);
        arr[j * 3] = ca * rho - sa * side;
        arr[j * 3 + 1] = y;
        arr[j * 3 + 2] = sa * rho + ca * side;
      }
      arm.pts.geometry.attributes.position.needsUpdate = true;
      arm.pts.material.opacity = 1 - 0.75 * h;
    }
  }
}
