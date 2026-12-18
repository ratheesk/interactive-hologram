import * as THREE from 'three';
import { getGlowTexture } from './butterfly.js';

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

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
 * A slowly rotating, colourful Christmas tree (drooping needle branches) with a star on top. Touched: the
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
    this.size = scale * 1.08; // a bit bigger than the other creatures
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

    // Branches: whorls of drooping branches around the trunk, each made of many
    // small "needle" points in varied greens, getting shorter toward the top.
    let seedState = Math.floor(seed * 1000) + 7;
    const rnd = () => ((seedState = (seedState * 16807) % 2147483647) / 2147483647);
    const BASE = -0.72;
    const TOP = 0.85;
    this.topY = TOP;
    const radiusAt = (y) => 0.74 * Math.max(0, (TOP - y) / (TOP - BASE)); // cone silhouette
    const pos = [];
    const col = [];
    const c = new THREE.Color();
    const needle = (x, y, z, light) => {
      pos.push(x, y, z);
      c.setHSL((hue + (rnd() - 0.5) * 22) / 360, 0.7 + rnd() * 0.25, light);
      col.push(c.r, c.g, c.b);
    };
    const tips = [];
    const WHORLS = 11;
    for (let i = 0; i < WHORLS; i++) {
      const f = i / WHORLS;
      const y0 = BASE + (TOP - BASE) * f ** 0.92;
      const count = 4 + Math.round(8 * (1 - f));
      for (let b = 0; b < count; b++) {
        const ang = (b / count) * Math.PI * 2 + i * 0.7 + rnd() * 0.4;
        const L = radiusAt(y0) * (0.85 + 0.3 * rnd()) + 0.06;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const M = Math.round(10 + 26 * L);
        for (let j = 0; j < M; j++) {
          const t = j / (M - 1);
          const rho = t * L;
          const y = y0 + 0.14 * L * t - 0.26 * L * t * t; // rises a little, then droops
          // Needles fan out sideways and a little up/down along the branch.
          for (let n = 0; n < 2; n++) {
            const side = (rnd() - 0.5) * (0.05 + 0.12 * t);
            const lift = (rnd() - 0.5) * (0.03 + 0.06 * t);
            needle(ca * rho - sa * side, y + lift, sa * rho + ca * side, 0.05 + 0.1 * t + rnd() * 0.04);
          }
        }
        tips.push(new THREE.Vector3(ca * L, y0 + 0.14 * L - 0.26 * L - 0.05, sa * L));
      }
    }
    // Inner foliage so the tree looks dense, not see-through.
    for (let i = 0; i < 500; i++) {
      const y = BASE + (TOP - BASE) * rnd() ** 1.1;
      const r = radiusAt(y) * 0.7 * Math.sqrt(rnd());
      const a = rnd() * Math.PI * 2;
      needle(Math.cos(a) * r, y, Math.sin(a) * r, 0.035 + rnd() * 0.04);
    }
    const ng = new THREE.BufferGeometry();
    ng.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    ng.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.needles = new THREE.Points(ng, new THREE.PointsMaterial({ ...additive, size: 0.06, map: getGlowTexture(), vertexColors: true }));
    this.object.add(this.needles);

    // Ornaments: baubles hanging at the ends of some branches.
    this.ornaments = [];
    const pick = tips.filter((_, i) => (i * 7) % 3 !== 0); // about two in three branch tips
    pick.forEach((p, k) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({
        ...additive, map: getGlowTexture(), color: ORNAMENT_COLOURS[k % ORNAMENT_COLOURS.length],
      }));
      s.position.copy(p);
      s.scale.setScalar(0.2);
      this.object.add(s);
      this.ornaments.push({ s, phase: k * 1.3 });
    });

    // Fairy lights: a spiral of small multicoloured points wound up the tree.
    const N = 110;
    const lightPos = new Float32Array(N * 3);
    this.lightBase = [];
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1); // bottom -> top
      const y = BASE + 0.05 + u * (TOP - BASE - 0.1);
      const r = Math.max(0.04, radiusAt(y) * 0.82); // wound through the branches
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
    this.star.position.y = this.topY + 0.1;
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
    this.object.rotation.y += dt * (this.spin * (this.autoSpin ?? 1) + 3.5 * e); // autoSpin 0 = paused by a gesture
    this.object.position.copy(this.home);
    this.object.position.y += 0.03 * Math.sin(this.time * 1.1);

    this.needles.material.color.setScalar(1 + 0.6 * e); // the whole tree brightens on touch

    // Ornaments twinkle (faster and brighter when excited).
    for (const o of this.ornaments) {
      const tw = 0.6 + 0.4 * Math.sin(this.time * (2 + 6 * e) + o.phase);
      o.s.material.opacity = tw;
      o.s.scale.setScalar(0.2 * (0.85 + 0.3 * tw) * (1 + 0.3 * e));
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
