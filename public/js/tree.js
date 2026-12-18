import * as THREE from 'three';
import { getGlowTexture } from './butterfly.js';

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

/** Glowing-rim shader for the green tiers (edges brighter, like the other creatures). */
function tierMaterial(color) {
  return new THREE.ShaderMaterial({
    ...additive,
    side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uFlash: { value: 0 } },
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
      uniform float uFlash;
      varying vec3 vNormal;
      varying vec3 vView;
      varying float vY;
      void main() {
        float rim = pow(1.0 - abs(dot(vNormal, vView)), 1.8);
        float needles = 0.8 + 0.2 * sin(vY * 60.0); // fine horizontal texture
        vec3 c = uColor * (0.1 + rim * 0.65) * needles + vec3(1.0) * rim * 0.06 * (1.0 + uFlash * 2.0);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

/** Golden five-pointed star with a glow, drawn on a canvas (used as a billboard). */
let starTexture;
function getStarTexture() {
  if (starTexture) return starTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const glow = ctx.createRadialGradient(64, 64, 8, 64, 64, 64);
  glow.addColorStop(0, 'rgba(255, 240, 160, 0.9)');
  glow.addColorStop(0.4, 'rgba(255, 210, 80, 0.35)');
  glow.addColorStop(1, 'rgba(255, 200, 60, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 128);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 17 : 42;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    ctx[i ? 'lineTo' : 'moveTo'](64 + r * Math.cos(a), 66 + r * Math.sin(a));
  }
  ctx.closePath();
  const fill = ctx.createLinearGradient(0, 20, 0, 110);
  fill.addColorStop(0, '#fff7c2');
  fill.addColorStop(1, '#ffb800');
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = '#fff3a0';
  ctx.lineWidth = 3;
  ctx.stroke();
  starTexture = new THREE.CanvasTexture(c);
  starTexture.colorSpace = THREE.SRGBColorSpace;
  return starTexture;
}

const ORNAMENT_COLOURS = [0xff3355, 0xffcc33, 0x3399ff, 0xff66cc, 0xffffff, 0xaa66ff, 0x33ffaa];
const ease = (t) => t * t * (3 - 2 * t);

/**
 * A slowly rotating, colourful Christmas tree with a star on top. Touched: the
 * tree spins faster, the star flashes and the lights sparkle; main.js makes it
 * snow. Same interface as the other creatures (object, hue, home, update,
 * startle, hitZone).
 */
export class ChristmasTree {
  constructor({ hue = 130, scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.kind = 'tree';
    this.hue = hue;
    this.seed = seed;
    this.home = home.clone();
    this.size = scale * 1.2; // a bit bigger than the other creatures
    this.object = new THREE.Group();
    this.object.scale.setScalar(this.size);
    this.object.position.copy(home);

    // Trunk.
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.12, 0.3, 12),
      new THREE.MeshBasicMaterial({ ...additive, color: 0x7a3d12 }),
    );
    trunk.position.y = -0.85;
    this.object.add(trunk);

    // Three tiers (open cones), each slightly tilted inward for a fuller look.
    const green = new THREE.Color().setHSL(hue / 360, 0.9, 0.38);
    this.tiers = [];
    const TIERS = [
      { y: -0.72, r: 0.78, h: 0.85 },
      { y: -0.3, r: 0.6, h: 0.75 },
      { y: 0.1, r: 0.42, h: 0.68 },
    ];
    for (const t of TIERS) {
      const geo = new THREE.ConeGeometry(t.r, t.h, 40, 1, true);
      geo.translate(0, t.h / 2, 0); // base at y = 0
      const m = new THREE.Mesh(geo, tierMaterial(green));
      m.position.y = t.y;
      this.object.add(m);
      this.tiers.push({ mesh: m, ...t });
    }
    this.topY = TIERS[2].y + TIERS[2].h; // tip of the top tier

    // Ornaments: glowing baubles on the tier surfaces.
    const surface = (tier, f, a) => {
      // f = 0 at the base, 1 at the tip of that tier; slightly outside the cone.
      const r = tier.r * (1 - f) * 1.04;
      return new THREE.Vector3(Math.cos(a) * r, tier.y + f * tier.h, Math.sin(a) * r);
    };
    this.ornaments = [];
    let k = 0;
    for (const tier of TIERS) {
      const n = Math.round(14 * tier.r);
      for (let i = 0; i < n; i++, k++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({
          ...additive, map: getGlowTexture(), color: ORNAMENT_COLOURS[k % ORNAMENT_COLOURS.length],
        }));
        s.position.copy(surface(tier, 0.12 + 0.55 * ((i * 0.37) % 1), (i / n) * Math.PI * 2 + k * 0.9));
        s.scale.setScalar(0.24);
        this.object.add(s);
        this.ornaments.push({ s, phase: k * 1.3 });
      }
    }

    // Fairy lights: a spiral of small multicoloured points wound up the tree.
    const N = 110;
    const lightPos = new Float32Array(N * 3);
    this.lightBase = [];
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1); // bottom -> top
      const y = -0.7 + u * (this.topY + 0.65);
      const r = Math.max(0.04, 0.8 * (1 - u) * (1 - 0.25 * ((u * 3) % 1))); // follows the tiers
      const a = u * Math.PI * 2 * 4.5;
      lightPos.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3);
      this.lightBase.push(new THREE.Color(ORNAMENT_COLOURS[i % ORNAMENT_COLOURS.length]));
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(lightPos, 3));
    lg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    this.lights = new THREE.Points(lg, new THREE.PointsMaterial({ ...additive, size: 0.13, map: getGlowTexture(), vertexColors: true }));
    this.object.add(this.lights);

    // Star on top: a billboard, so every pyramid side sees it face-on.
    this.star = new THREE.Sprite(new THREE.SpriteMaterial({ map: getStarTexture(), transparent: true, depthWrite: false }));
    this.star.position.y = this.topY + 0.12;
    this.star.scale.setScalar(0.55);
    this.star.renderOrder = 3;
    this.object.add(this.star);

    this.time = seed;
    this.spin = 0.5; // radians per second
    this.excite = 0; // 1 right after a touch, fades out
  }

  /** Touch zone (reaches up through the pyramid opening, where a fingertip stops). */
  hitZone() {
    const s = this.size;
    const p = this.object.position;
    return {
      a: p.clone().add(new THREE.Vector3(0, 2.0 * s, 0)),
      b: p.clone().add(new THREE.Vector3(0, -0.9 * s, 0)),
      r: 0.85 * s,
    };
  }

  hitCenter() {
    return this.object.position.clone();
  }

  /** Touched: spin faster, flash the star, sparkle. (main.js starts the snow.) */
  startle() {
    this.excite = 1;
    return true;
  }

  update(dt) {
    this.time += dt;
    this.excite = Math.max(0, this.excite - dt * 0.35);
    const e = ease(this.excite);

    // Rotation: steady, with a joyful whirl after a touch.
    this.object.rotation.y += dt * (this.spin + 3.5 * e);
    this.object.position.copy(this.home);
    this.object.position.y += 0.03 * Math.sin(this.time * 1.1);

    for (const t of this.tiers) t.mesh.material.uniforms.uFlash.value = e;

    // Ornaments twinkle (faster and brighter when excited).
    for (const o of this.ornaments) {
      const tw = 0.6 + 0.4 * Math.sin(this.time * (2 + 6 * e) + o.phase);
      o.s.material.opacity = tw;
      o.s.scale.setScalar(0.24 * (0.85 + 0.3 * tw) * (1 + 0.3 * e));
    }

    // Fairy lights: a chasing twinkle running up the spiral.
    const col = this.lights.geometry.attributes.color.array;
    const speed = 3 + 10 * e;
    for (let i = 0; i < this.lightBase.length; i++) {
      const b = this.lightBase[i];
      const w = 0.35 + 0.65 * Math.max(0, Math.sin(this.time * speed - i * 0.45)) ** 2;
      col[i * 3] = b.r * w;
      col[i * 3 + 1] = b.g * w;
      col[i * 3 + 2] = b.b * w;
    }
    this.lights.geometry.attributes.color.needsUpdate = true;

    // Star: gentle pulse, big flash on touch.
    const pulse = 1 + 0.06 * Math.sin(this.time * 2.4) + 0.45 * e;
    this.star.scale.setScalar(0.55 * pulse);
  }
}
