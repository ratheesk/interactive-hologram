import * as THREE from 'three';
import { getGlowTexture } from './butterfly.js';

// Each view shows about ±1.73 world units at the centre plane (less toward the
// camera, due to perspective), so particles fade out from 1.15 to 1.45.
const EDGE = 1.45;
const EDGE_FADE = 0.3;

/**
 * Pool of glowing points for the sparkle bursts spawned on touch.
 * Fading is done by darkening vertex colours (additive blending => black = invisible).
 */
export class Particles {
  constructor(count = 600, { size = 0.12, drag = 1.8, edge = EDGE } = {}) {
    this.dragRate = drag;
    this.edge = edge; // fade-out distance from the centre (Infinity = never)
    this.count = count;
    this.pos = new Float32Array(count * 3);
    this.col = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count); // remaining seconds
    this.maxLife = new Float32Array(count);
    this.base = Array.from({ length: count }, () => new THREE.Color());
    this.next = 0;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.object = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        size,
        map: getGlowTexture(),
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.object.frustumCulled = false;
  }

  spawn(p, v, color, life) {
    const i = this.next;
    this.next = (this.next + 1) % this.count;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.base[i].copy(color);
    this.life[i] = this.maxLife[i] = life;
  }

  /** Radial burst of sparkles at a point. */
  burst(point, hue = 195, n = 90) {
    const v = new THREE.Vector3();
    const c = new THREE.Color();
    for (let k = 0; k < n; k++) {
      v.randomDirection().multiplyScalar(0.4 + Math.random() * 1.0);
      c.setHSL((hue + (Math.random() - 0.5) * 40) / 360, 1, 0.5 + Math.random() * 0.3);
      this.spawn(point, v, c, 0.8 + Math.random() * 0.9);
    }
  }

  /**
   * Octopus ink: a soft purple cloud that puffs out, drifts and slowly fades.
   * (Additive glow, so "dark" ink is shown as deep purple light.)
   */
  ink(point, hue = 285, n = 85) {
    const v = new THREE.Vector3();
    const c = new THREE.Color();
    for (let k = 0; k < n; k++) {
      v.randomDirection().multiplyScalar(0.35 + Math.random() * 1.2);
      v.y = v.y * 0.6 - 0.15; // billow out and a little downward, like a squirt
      c.setHSL((hue + (Math.random() - 0.5) * 30) / 360, 0.85, 0.1 + Math.random() * 0.16);
      this.spawn(point, v, c, 1.8 + Math.random() * 1.6);
    }
  }

  update(dt) {
    const drag = Math.exp(-dt * this.dragRate);
    for (let i = 0; i < this.count; i++) {
      if (this.life[i] <= 0) {
        this.col[i * 3] = this.col[i * 3 + 1] = this.col[i * 3 + 2] = 0;
        continue;
      }
      this.life[i] -= dt;
      const j = i * 3;
      this.vel[j] *= drag;
      this.vel[j + 1] *= drag;
      this.vel[j + 2] *= drag;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      // Fade in quickly, fade out over the remaining life.
      const t = this.life[i] / this.maxLife[i];
      // Also fade out near the edge of the visible volume, so sparkles never
      // get visibly cut off by the edge of a pyramid view.
      const reach = Math.max(Math.abs(this.pos[j]), Math.abs(this.pos[j + 1]), Math.abs(this.pos[j + 2]));
      const edge = Math.min(1, Math.max(0, (this.edge - reach) / EDGE_FADE));
      const a = Math.min(1, (1 - t) * 8) * Math.min(1, t * 2.5) * edge;
      const b = this.base[i];
      this.col[j] = b.r * a;
      this.col[j + 1] = b.g * a;
      this.col[j + 2] = b.b * a;
    }
    this.object.geometry.attributes.position.needsUpdate = true;
    this.object.geometry.attributes.color.needsUpdate = true;
  }
}
