import * as THREE from 'three';
import { textSprite } from './text-sprite.js';

// A friendly sheet ghost, fitting for a Pepper's *ghost* display: glowing,
// slightly see-through, with a rippling hem, waving arms, blinking eyes and
// rosy cheeks. Touch it and it shouts "BOO!", vanishes like the original stage
// illusion, then reappears somewhere else a moment later.

const ease = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.max(0, Math.min(1, t));

/** Ghost sheet: bright core, blue-white rim, hem ripple done in the vertex shader. */
function sheetMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 }, uTint: { value: new THREE.Color(0xdff4ff) } },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vN;
      varying vec3 vView;
      varying float vY;
      void main() {
        vec3 p = position;
        // Hem ripple: the lower sheet waves round the ghost.
        float a = atan(p.z, p.x);
        float low = smoothstep(-0.45, -0.95, p.y);
        p.y += low * 0.09 * sin(a * 7.0 + uTime * 3.0);
        p.xz *= 1.0 + low * 0.06 * sin(a * 7.0 + uTime * 3.0 + 1.3);
        vY = p.y;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTint;
      uniform float uOpacity;
      varying vec3 vN;
      varying vec3 vView;
      varying float vY;
      void main() {
        float facing = abs(dot(normalize(vN), normalize(vView)));
        float rim = pow(1.0 - facing, 2.0);
        vec3 c = uTint * (0.55 + 0.45 * facing) + vec3(0.35, 0.75, 1.0) * rim * 0.9;
        // Fades towards the hem, like thin cloth.
        float a = (0.78 + 0.22 * rim) * mix(0.55, 1.0, smoothstep(-0.95, -0.3, vY));
        gl_FragColor = vec4(c, a * uOpacity);
      }`,
  });
}

export class Ghost {
  constructor({ scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.kind = 'ghost';
    this.hue = 200;
    this.seed = seed;
    this.size = scale * 1.3; // a big friendly ghost
    this.home = home.clone();
    this.object = new THREE.Group();
    this.object.position.copy(this.home);
    this.object.scale.setScalar(this.size);
    this.time = seed;

    this.body = new THREE.Group(); // bobs, sways and turns
    this.object.add(this.body);

    // Sheet: a lathe from the hem up over the round head.
    const profile = [
      [0.66, -0.95], [0.62, -0.7], [0.56, -0.35], [0.53, 0.0], [0.5, 0.3],
      [0.44, 0.55], [0.34, 0.75], [0.2, 0.88], [0.0, 0.93],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    this.mat = sheetMaterial();
    const sheet = new THREE.Mesh(new THREE.LatheGeometry(new THREE.SplineCurve(profile).getPoints(40), 64), this.mat);
    this.body.add(sheet);

    // Face (on the +z side). Dark features read as holes in a Pepper's ghost,
    // which suits a ghost; the cheeks glow pink.
    const dark = new THREE.MeshBasicMaterial({ color: 0x0a0a14, transparent: true });
    const blush = new THREE.MeshBasicMaterial({ color: 0xff7aa8, transparent: true, opacity: 0.6, depthWrite: false });
    this.faceMats = [dark, blush];
    const blob = new THREE.SphereGeometry(1, 20, 14);
    this.eyes = [-1, 1].map((s) => {
      const e = new THREE.Mesh(blob, dark);
      e.position.set(s * 0.15, 0.4, 0.465);
      e.scale.set(0.065, 0.095, 0.03);
      this.body.add(e);
      return e;
    });
    for (const s of [-1, 1]) {
      const c = new THREE.Mesh(blob, blush);
      c.position.set(s * 0.27, 0.26, 0.45);
      c.scale.set(0.07, 0.04, 0.02);
      c.rotation.y = s * 0.5;
      this.body.add(c);
    }
    this.mouth = new THREE.Mesh(blob, dark);
    this.mouth.position.set(0, 0.22, 0.49);
    this.mouth.scale.set(0.05, 0.04, 0.02);
    this.body.add(this.mouth);

    // Little arms that wave.
    this.arms = [-1, 1].map((s) => {
      const pivot = new THREE.Group();
      pivot.position.set(s * 0.5, 0.02, 0.05);
      const arm = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), this.mat);
      arm.scale.set(0.2, 0.09, 0.09);
      arm.position.x = s * 0.14;
      pivot.add(arm);
      this.body.add(pivot);
      return { pivot, s };
    });

    this.boo = textSprite('BOO!', { size: 120, color: '#ffffff', glow: '#7fd0ff' });
    this.boo.scale.set(1.6, 0.2, 1);
    this.boo.position.set(0, 1.2, 0);
    this.object.add(this.boo);

    this.state = 'float'; // float -> boo -> gone -> appear -> float
    this.stateT = 0;
    this.offset = new THREE.Vector3(); // where it reappears
    this.nextBlink = 2 + Math.random() * 3;
  }

  hitZone() {
    const p = this.object.position;
    const s = this.size;
    const r = this.state === 'float' ? 0.6 * s : 0;
    return { a: p.clone().add(new THREE.Vector3(0, 0.85 * s, 0)), b: p.clone().add(new THREE.Vector3(0, -0.8 * s, 0)), r };
  }

  hitCenter() {
    return this.object.getWorldPosition(new THREE.Vector3());
  }

  /** Touched: BOO! then vanish and reappear elsewhere. */
  startle() {
    if (this.state !== 'float') return false;
    [this.state, this.stateT] = ['boo', 0];
    return true;
  }

  setOpacity(o) {
    this.mat.uniforms.uOpacity.value = o;
    this.faceMats[0].opacity = o;
    this.faceMats[1].opacity = 0.6 * o;
  }

  update(dt) {
    this.time += dt;
    this.stateT += dt;
    const t = this.time;
    this.mat.uniforms.uTime.value = t;
    const spin = this.autoSpin ?? 1;
    this.body.rotation.y += dt * 0.5 * spin;
    this.body.rotation.z = 0.06 * Math.sin(t * 1.1);
    this.body.position.y = 0.08 * Math.sin(t * 1.6);
    for (const { pivot, s } of this.arms) pivot.rotation.z = s * (0.35 + 0.35 * Math.sin(t * 3 + s));

    // Blink.
    this.nextBlink -= dt;
    const blink = this.nextBlink < 0.12 ? 0.15 : 1;
    if (this.nextBlink < 0) this.nextBlink = 2 + Math.random() * 4;
    for (const e of this.eyes) e.scale.y = 0.095 * blink;

    let o = 1;
    let mouthOpen = 0;
    if (this.state === 'boo') {
      // Puff up with a big open mouth, then shoot up and vanish.
      const u = this.stateT;
      mouthOpen = clamp01(u / 0.15);
      const swell = 1 + 0.15 * Math.sin(clamp01(u / 0.5) * Math.PI);
      this.body.scale.setScalar(swell);
      this.boo.material.opacity = clamp01(u / 0.1);
      this.boo.scale.set(1.6 * (0.6 + 0.4 * clamp01(u / 0.25)), 0.2 * (0.6 + 0.4 * clamp01(u / 0.25)), 1);
      if (u > 0.7) {
        const v = ease(clamp01((u - 0.7) / 0.5));
        o = 1 - v;
        this.body.position.y += v * 0.6;
        this.boo.material.opacity = 1 - v;
      }
      if (u > 1.2) {
        [this.state, this.stateT] = ['gone', 0];
        // Somewhere else next time (kept inside the view).
        const a = Math.random() * Math.PI * 2;
        this.offset.set(Math.cos(a) * 0.45, (Math.random() - 0.5) * 0.3, Math.sin(a) * 0.45);
      }
    } else if (this.state === 'gone') {
      o = 0;
      this.body.scale.setScalar(1);
      if (this.stateT > 1.8) [this.state, this.stateT] = ['appear', 0];
    } else if (this.state === 'appear') {
      o = ease(clamp01(this.stateT / 0.8));
      if (this.stateT > 0.8) [this.state, this.stateT] = ['float', 0];
    } else {
      this.boo.material.opacity = Math.max(0, this.boo.material.opacity - dt * 3);
    }
    this.object.position.copy(this.home).add(this.offset.clone().multiplyScalar(this.size));
    this.setOpacity(o);
    this.mouth.scale.set(0.05 + 0.05 * mouthOpen, 0.04 + 0.09 * mouthOpen, 0.02);
  }
}
