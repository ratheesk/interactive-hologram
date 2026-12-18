import * as THREE from 'three';
import { Butterfly, getGlowTexture } from './butterfly.js';

// Butterfly garden: six glowing butterflies in different colours flutter around
// a little flower garden. Now and then one lands on a flower and slowly opens
// and closes its wings, then flies off again. Touch (or pinch) a butterfly and
// it startles away (with sparkles, from main.js).

const HUES = [200, 320, 30, 55, 275, 140];

/** A glowing flower on a stem; `top` is where a butterfly lands. */
function makeFlower(hue, height) {
  const g = new THREE.Group();
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, height, 6), new THREE.MeshBasicMaterial({ color: 0x2f9a45 }));
  stem.position.y = height / 2;
  g.add(stem);
  const leaf = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6), new THREE.MeshBasicMaterial({ color: 0x3fb455 }));
  leaf.scale.set(0.09, 0.012, 0.035);
  leaf.position.set(0.06, height * 0.4, 0);
  leaf.rotation.z = 0.5;
  g.add(leaf);
  const head = new THREE.Group();
  head.position.y = height;
  head.rotation.x = -0.35; // tilted toward the viewer a little
  const petalMat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setHSL(hue / 360, 0.85, 0.62) });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const petal = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), petalMat);
    petal.scale.set(0.085, 0.018, 0.04);
    petal.position.set(Math.cos(a) * 0.08, 0, Math.sin(a) * 0.08);
    petal.rotation.y = -a;
    head.add(petal);
  }
  const centre = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffd84a }));
  head.add(centre);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: getGlowTexture(), color: new THREE.Color().setHSL(hue / 360, 1, 0.5), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
  glow.scale.setScalar(0.45);
  head.add(glow);
  g.add(head);
  return { group: g, head };
}

export class Butterflies {
  constructor({ scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.kind = 'butterflies';
    this.hue = 300;
    this.size = scale * 1.6; // the butterflies' flight paths are small: fill the view
    this.home = home.clone().add(new THREE.Vector3(0, -0.1, 0));
    this.object = new THREE.Group();
    this.object.position.copy(this.home);
    this.object.scale.setScalar(this.size);
    this.time = seed;
    this.garden = new THREE.Group(); // slowly turns
    this.object.add(this.garden);

    // Flowers in the middle, below the butterflies' flight space.
    this.flowers = [
      [320, 0.55, -0.35, 0.1], [55, 0.7, 0.05, -0.2], [200, 0.5, 0.38, 0.15], [30, 0.62, -0.05, 0.35],
    ].map(([hue, h, x, z]) => {
      const f = makeFlower(hue, h);
      f.group.position.set(x, -0.72, z); // stems clear of the views' inner corners
      this.garden.add(f.group);
      return f;
    });

    this.flock = HUES.map((hue, i) => {
      const b = new Butterfly({ hue, scale: 0.36, seed: seed + i * 13.7 });
      this.garden.add(b.object);
      return { b, landing: null, landT: 0, nextLand: 4 + Math.random() * 8 };
    });
  }

  /** One touch zone per butterfly (world space). */
  hitZones() {
    this.object.updateWorldMatrix(true, true);
    const k = this.object.getWorldScale(new THREE.Vector3()).x;
    return this.flock.map(({ b }, i) => {
      const c = b.object.getWorldPosition(new THREE.Vector3());
      return { id: i, a: c, b: c, r: 0.22 * k };
    });
  }

  hitZone() {
    const p = this.object.position;
    return { a: p.clone().add(new THREE.Vector3(0, 0.6, 0)), b: p.clone().add(new THREE.Vector3(0, -0.6, 0)), r: 1.0 };
  }

  hitCenter() {
    return this.object.getWorldPosition(new THREE.Vector3());
  }

  /** Startle the butterflies near the touch (in the garden's coordinates). */
  startle(point) {
    const local = this.garden.worldToLocal(point.clone());
    let any = false;
    for (const f of this.flock) {
      if (f.b.object.position.distanceTo(local) < 0.6) {
        f.landing = null;
        f.nextLand = 6 + Math.random() * 6;
        f.b.startle(local);
        any = true;
      }
    }
    return any;
  }

  update(dt) {
    this.time += dt;
    this.object.position.copy(this.home);
    this.garden.rotation.y += dt * 0.15 * (this.autoSpin ?? 1);
    for (const f of this.flock) {
      const { b } = f;
      if (!f.landing) {
        b.update(dt);
        f.nextLand -= dt;
        // Land on a flower nobody is on.
        if (f.nextLand < 0) {
          const free = this.flowers.filter((fl) => !this.flock.some((o) => o.landing === fl));
          if (free.length) {
            f.landing = free[Math.floor(Math.random() * free.length)];
            f.landT = 0;
          } else f.nextLand = 3;
        }
        continue;
      }
      // Landing: glide to the flower, then rest with slow wing beats.
      f.landT += dt;
      const top = this.garden.worldToLocal(f.landing.head.getWorldPosition(new THREE.Vector3())).add(new THREE.Vector3(0, 0.05, 0));
      const pos = b.object.position;
      pos.lerp(top, 1 - Math.exp(-dt * (f.landT < 1.5 ? 2.5 : 8)));
      const resting = f.landT > 1.5;
      const beat = resting ? 0.15 + 0.75 * Math.abs(Math.sin(f.landT * 1.3)) : 0.3 + 0.9 * Math.sin(f.landT * 14);
      b.rightPivot.rotation.z = beat;
      b.leftPivot.rotation.z = -beat;
      b.body.rotation.x = resting ? 0 : 0.25;
      b.prevPos.copy(pos); // so it flies off smoothly
      if (f.landT > 6) {
        f.landing = null;
        f.nextLand = 6 + Math.random() * 8;
        b.fleeVelocity.set((Math.random() - 0.5) * 2, 2, (Math.random() - 0.5) * 2);
      }
    }
  }
}
