import * as THREE from 'three';

/** Draws a morpho-style right wing (hinge on the left edge) onto a canvas. */
function makeWingTexture(hue) {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  const hsl = (h, s, l, a = 1) => `hsla(${h}, ${s}%, ${l}%, ${a})`;

  const forewing = new Path2D();
  forewing.moveTo(0, 236);
  forewing.bezierCurveTo(60, 120, 250, 30, 490, 40);
  forewing.bezierCurveTo(500, 110, 460, 190, 400, 230);
  forewing.bezierCurveTo(300, 270, 120, 275, 0, 268);
  forewing.closePath();

  const hindwing = new Path2D();
  hindwing.moveTo(0, 262);
  hindwing.bezierCurveTo(140, 250, 320, 270, 360, 340);
  hindwing.bezierCurveTo(390, 420, 300, 500, 190, 495);
  hindwing.bezierCurveTo(90, 490, 30, 400, 0, 290);
  hindwing.closePath();

  for (const shape of [hindwing, forewing]) {
    const grad = ctx.createRadialGradient(20, 256, 10, 20, 256, 500);
    grad.addColorStop(0, hsl(hue, 100, 92));
    grad.addColorStop(0.25, hsl(hue, 100, 70));
    grad.addColorStop(0.6, hsl(hue + 12, 95, 50));
    grad.addColorStop(0.9, hsl(hue + 25, 90, 28));
    grad.addColorStop(1, hsl(hue + 30, 90, 12));
    ctx.fillStyle = grad;
    ctx.fill(shape);

    // Bright rim so the outline reads well as a hologram.
    ctx.save();
    ctx.clip(shape);
    ctx.lineWidth = 10;
    ctx.strokeStyle = hsl(hue, 100, 85, 0.5);
    ctx.stroke(shape);
    ctx.restore();
  }

  // Veins: darker lines radiating from the hinge.
  ctx.strokeStyle = hsl(hue + 20, 80, 15, 0.55);
  ctx.lineWidth = 3;
  const veins = [
    [480, 45], [450, 110], [410, 190], [320, 245],
    [350, 330], [330, 420], [240, 480], [130, 470],
  ];
  for (const [x, y] of veins) {
    ctx.beginPath();
    ctx.moveTo(4, 262);
    ctx.quadraticCurveTo(x * 0.45, (y + 262) / 2 + (y < 262 ? 15 : -15), x, y);
    ctx.stroke();
  }

  // Sparkly spots near the wing edges.
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (const [x, y, r] of [
    [440, 70, 7], [410, 120, 5], [455, 140, 4], [300, 450, 6], [250, 470, 4], [340, 395, 5],
  ]) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let glowTexture;
export function getGlowTexture() {
  if (glowTexture) return glowTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.2, 'rgba(255,255,255,0.6)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.15)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  glowTexture = new THREE.CanvasTexture(c);
  return glowTexture;
}

const additive = (opts) =>
  ({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, ...opts });

/**
 * A glowing butterfly that wanders along a smooth 3D path.
 * The body points along local -Z; wings hinge on the Z axis.
 */
export class Butterfly {
  constructor({ hue = 195, scale = 1, seed = Math.random() * 100 } = {}) {
    this.seed = seed;
    this.hue = hue;
    this.object = new THREE.Group();
    this.object.scale.setScalar(scale);

    const wingTex = makeWingTexture(hue);
    const wingMat = new THREE.MeshBasicMaterial(additive({ map: wingTex }));
    const wingGeo = new THREE.PlaneGeometry(1.15, 1.15);
    wingGeo.translate(0.575, 0, 0); // hinge on the left edge
    wingGeo.rotateX(-Math.PI / 2); // lie flat, forewing toward -Z (head)

    this.rightPivot = new THREE.Object3D();
    this.leftPivot = new THREE.Object3D();
    this.rightPivot.add(new THREE.Mesh(wingGeo, wingMat));
    const leftWing = new THREE.Mesh(wingGeo, wingMat);
    leftWing.scale.x = -1;
    this.leftPivot.add(leftWing);

    const bodyColor = new THREE.Color().setHSL(hue / 360, 1, 0.8);
    const body = new THREE.Mesh(
      new THREE.SphereGeometry(1, 16, 12),
      new THREE.MeshBasicMaterial({ color: bodyColor })
    );
    body.scale.set(0.045, 0.045, 0.32);

    // Antennae
    const antenna = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0.02, 0, -0.3), new THREE.Vector3(0.12, 0.08, -0.62),
      new THREE.Vector3(-0.02, 0, -0.3), new THREE.Vector3(-0.12, 0.08, -0.62),
    ]);
    const antennae = new THREE.LineSegments(antenna, new THREE.LineBasicMaterial({ color: bodyColor }));

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial(additive({
        map: getGlowTexture(),
        color: new THREE.Color().setHSL(hue / 360, 1, 0.5),
        opacity: 0.3,
      }))
    );
    halo.scale.setScalar(1.6);

    this.body = new THREE.Group();
    this.body.add(this.rightPivot, this.leftPivot, body, antennae, halo);
    this.object.add(this.body);

    this.time = seed;
    this.flapPhase = 0;
    this.fleeVelocity = new THREE.Vector3();
    this.excitement = 0; // 0..1, raised by touches
    this.prevPos = new THREE.Vector3();
    this.heading = 0;
  }

  /** Base wandering path (stays within the pyramid's visible volume). */
  pathAt(t) {
    const s = this.seed;
    return new THREE.Vector3(
      0.75 * Math.sin(t * 0.37 + s),
      0.35 * Math.sin(t * 0.71 + s * 1.7) + 0.1,
      0.6 * Math.sin(t * 0.53 + s * 0.6)
    );
  }

  /** Startle the butterfly away from a point in world space. */
  startle(point) {
    const away = this.object.position.clone().sub(point);
    away.y = Math.abs(away.y) + 0.5;
    this.fleeVelocity.add(away.normalize().multiplyScalar(3));
    this.excitement = 1;
  }

  update(dt) {
    this.excitement = Math.max(0, this.excitement - dt * 0.5);
    this.time += dt * (1 + this.excitement * 1.5);

    // Position = wander path + decaying flee offset, pulled back toward the path.
    const target = this.pathAt(this.time);
    this.fleeVelocity.multiplyScalar(Math.exp(-dt * 2.5));
    const pos = this.object.position;
    pos.addScaledVector(this.fleeVelocity, dt);
    pos.lerp(target, 1 - Math.exp(-dt * 1.5));

    // Face the direction of travel (smoothly).
    const vel = pos.clone().sub(this.prevPos);
    this.prevPos.copy(pos);
    if (vel.lengthSq() > 1e-8) {
      const want = Math.atan2(-vel.x, -vel.z);
      let d = want - this.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.heading += d * (1 - Math.exp(-dt * 6));
    }
    this.object.rotation.y = this.heading;

    // Flapping: occasional glides, faster when excited.
    const glide = Math.max(0, Math.sin(this.time * 0.23 + this.seed * 3)) ** 8 * (1 - this.excitement);
    const freq = 5.5 + this.excitement * 6;
    this.flapPhase += dt * freq * (1 - glide * 0.9);
    const amp = 0.95 * (1 - glide * 0.75);
    const flap = 0.3 + amp * Math.sin(this.flapPhase);
    this.rightPivot.rotation.z = flap;
    this.leftPivot.rotation.z = -flap;

    // Body bobs against the wing stroke and pitches nose-up slightly.
    this.body.position.y = -0.06 * Math.sin(this.flapPhase + 0.6);
    this.body.rotation.x = 0.25 + 0.08 * Math.sin(this.flapPhase);
    this.body.rotation.z = 0.15 * Math.sin(this.time * 0.9);
  }
}
