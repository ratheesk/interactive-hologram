import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { textSprite } from './text-sprite.js';
import { getGlowTexture } from './butterfly.js';

// Dinosaurs: animated low-poly models by Quaternius (CC0, public/dinosaurs/).
// A dinosaur charges through a landscape: it runs on the spot while the ground,
// trees, rocks and ferns rush past and dust kicks up from its feet. Every few
// seconds (and whenever it's touched or pinched) it rears up and breathes fire
// from its mouth (just for fun: the facts say real dinosaurs couldn't!). Every
// ~20 s the next species takes over. The whole scene slowly turns, so each
// pyramid face sees it from a different side.

const ease = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.max(0, Math.min(1, t));

const SPECIES = [
  { file: 'Trex', name: 'TYRANNOSAURUS REX',
    facts: ['A huge meat-eater, about 12 metres long', 'Lived about 68 to 66 million years ago', 'Its biggest teeth were as long as bananas'] },
  { file: 'Triceratops', name: 'TRICERATOPS',
    facts: ['Three horns and a big bony frill', 'A plant-eater, about 9 metres long', 'Lived alongside T. rex, about 68 to 66 million years ago'] },
  { file: 'Stegosaurus', name: 'STEGOSAURUS',
    facts: ['Bony plates on its back, spikes on its tail', 'Lived about 155 to 150 million years ago', 'T. rex lived closer in time to us than to Stegosaurus!'] },
  { file: 'Velociraptor', name: 'VELOCIRAPTOR',
    facts: ['About the size of a turkey', 'It had feathers', 'Lived about 75 to 71 million years ago'] },
  { file: 'Apatosaurus', name: 'APATOSAURUS',
    facts: ['A long-necked plant-eater, over 20 metres long', 'As heavy as about three elephants', 'Lived about 152 to 151 million years ago'] },
  { file: 'Parasaurolophus', name: 'PARASAUROLOPHUS',
    facts: ['Its hollow head crest may have made trumpet-like calls', 'A plant-eater, about 9 metres long', 'Lived about 77 to 73 million years ago'] },
];
const FIRE_FACT = 'Just for fun: real dinosaurs could not breathe fire!';

const FLOOR_Y = -0.85; // ground level (kept clear of the views' inner corners)
const FIT_LENGTH = 2.3; // nose-to-tail, scene units
const FIT_HEIGHT = 1.7;
const TRACK = 3.2; // length of the scrolling ground (along the run direction)
const RUN_SPEED = 1.8; // scene units per second the world rushes past

// ---- Particles (fire, smoke, dust) ----------------------------------------
class Particles {
  constructor(max) {
    this.max = max;
    this.p = new Float32Array(max * 3);
    this.v = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.age = new Float32Array(max).fill(1e9);
    this.kind = new Uint8Array(max); // 0 fire, 1 dust
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(new Float32Array(max * 3), 3);
    this.colAttr = new THREE.BufferAttribute(new Float32Array(max * 3), 3);
    this.sizeAttr = new THREE.BufferAttribute(new Float32Array(max), 1);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('color', this.colAttr);
    geo.setAttribute('size', this.sizeAttr);
    this.points = new THREE.Points(geo, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { map: { value: getGlowTexture() }, uScale: { value: 300 } },
      vertexShader: /* glsl */ `
        attribute float size;
        attribute vec3 color;
        varying vec3 vColor;
        uniform float uScale;
        void main() {
          vColor = color;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * uScale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        varying vec3 vColor;
        void main() { gl_FragColor = vec4(vColor, 1.0) * texture2D(map, gl_PointCoord); }`,
    }));
    this.points.frustumCulled = false;
    this.next = 0;
  }

  emit(pos, vel, life, kind) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.p.set([pos.x, pos.y, pos.z], i * 3);
    this.v.set([vel.x, vel.y, vel.z], i * 3);
    this.life[i] = life;
    this.age[i] = 0;
    this.kind[i] = kind;
  }

  /** Fire glows yellow -> orange -> red -> dim smoke as it ages; dust is a soft tan puff. */
  update(dt, wind) {
    const P = this.posAttr.array;
    const C = this.colAttr.array;
    const S = this.sizeAttr.array;
    for (let i = 0; i < this.max; i++) {
      const a = (this.age[i] += dt);
      const t = a / this.life[i];
      if (t >= 1) {
        S[i] = 0;
        continue;
      }
      const k = i * 3;
      if (this.kind[i] === 0) {
        this.v[k + 1] += dt * 0.3; // hot air rises (gently, so the jet stays a jet)
        for (let j = 0; j < 3; j++) this.v[k + j] *= 1 - dt * 1.6;
      } else {
        this.v[k + 1] += dt * 0.15;
      }
      this.p[k] += this.v[k] * dt;
      this.p[k + 1] += this.v[k + 1] * dt;
      this.p[k + 2] += (this.v[k + 2] + wind) * dt; // left behind as the world rushes past
      P[k] = this.p[k];
      P[k + 1] = this.p[k + 1];
      P[k + 2] = this.p[k + 2];
      let r, g, b, s;
      if (this.kind[i] === 0) {
        const fade = 1 - t;
        if (t < 0.25) [r, g, b] = [1, 0.9 - t, 0.45 - t * 1.6];
        else if (t < 0.6) [r, g, b] = [1, 0.65 - (t - 0.25) * 1.3, 0.05];
        else [r, g, b] = [0.5, 0.22, 0.12];
        r *= fade; g *= fade; b *= fade;
        s = 0.18 + t * 0.55;
      } else {
        const f = (1 - t) * 0.35;
        [r, g, b] = [0.75 * f, 0.6 * f, 0.42 * f];
        s = 0.12 + t * 0.35;
      }
      C[k] = r;
      C[k + 1] = g;
      C[k + 2] = b;
      S[i] = s;
    }
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
  }
}

// ---- Landscape -------------------------------------------------------------
/** Scrolling ground strip: earth with tiles and pebbles, faded at its ends. */
function groundMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uScroll: { value: 0 }, uOpacity: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uScroll;
      uniform float uOpacity;
      varying vec2 vP;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float line(float v) { float d = abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1e-4); return 1.0 - min(d / 1.5, 1.0); }
      void main() {
        vec2 q = vec2(vP.x, vP.y + uScroll);
        vec2 cell = floor(q * 6.0);
        float n = hash(cell);
        vec3 c = mix(vec3(0.22, 0.16, 0.09), vec3(0.32, 0.25, 0.13), n);
        c = mix(c, vec3(0.18, 0.3, 0.12), step(0.8, hash(cell + 7.0))); // grass tufts
        c += vec3(0.25, 0.55, 0.3) * max(line(q.x * 2.5), line(q.y * 2.5)) * 0.35; // glowing grid: speed lines
        float fade = smoothstep(${(TRACK / 2).toFixed(2)}, ${(TRACK / 2 - 0.7).toFixed(2)}, abs(vP.y)) * smoothstep(0.9, 0.6, abs(vP.x));
        gl_FragColor = vec4(c * 1.4, fade * uOpacity);
      }`,
  });
}

/**
 * Glowing dinosaur skin: lit colour, a strong inner glow, and a bright neon
 * outline (rim light) in its own colour, so it reads as a hologram creature.
 */
function glowMaterial(color) {
  const mat = new THREE.MeshLambertMaterial({ color, emissive: color.clone().multiplyScalar(0.35), transparent: true });
  // Neon outline in the skin's own hue, at full saturation and brightness.
  const hsl = color.getHSL({});
  const rimColor = new THREE.Color().setHSL(hsl.h, Math.max(0.75, hsl.s), 0.55).multiplyScalar(1.5);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRim = { value: rimColor };
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `uniform vec3 uRim;
void main() {`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float rimF = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.2);
        totalEmissiveRadiance += uRim * rimF * 1.3;`);
  };
  return mat;
}

function lambert(color, emissive = 0.25) {
  const c = new THREE.Color(color);
  return new THREE.MeshLambertMaterial({ color: c, emissive: c.clone().multiplyScalar(emissive), transparent: true });
}

/** A low-poly tree, rock or fern for the roadside. */
function makeProp(type) {
  const g = new THREE.Group();
  if (type === 'tree') {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.045, 0.35, 6), lambert(0x6b4a2b));
    trunk.position.y = 0.175;
    const top = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.55, 7), lambert(0x2f8a3a));
    top.position.y = 0.55;
    const top2 = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.4, 7), lambert(0x3aa548));
    top2.position.y = 0.78;
    g.add(trunk, top, top2);
  } else if (type === 'rock') {
    const r = new THREE.Mesh(new THREE.DodecahedronGeometry(0.1 + Math.random() * 0.06, 0), lambert(0x8a8478, 0.3));
    r.position.y = 0.06;
    r.scale.y = 0.7;
    r.rotation.set(Math.random(), Math.random(), 0);
    g.add(r);
  } else {
    // Fern: a few leaning blades.
    for (let i = 0; i < 6; i++) {
      const blade = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.32, 4), lambert(0x5fbf4a, 0.35));
      blade.position.y = 0.14;
      blade.rotation.set(0.5, (i / 6) * Math.PI * 2, 0, 'YXZ');
      g.add(blade);
    }
  }
  return g;
}

export class Dinosaurs {
  constructor({ scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.kind = 'dinosaurs';
    this.hue = 30;
    this.size = scale;
    this.home = home.clone().add(new THREE.Vector3(0, -0.2, 0)); // same framing as the other scenes
    this.object = new THREE.Group();
    this.object.position.copy(this.home);
    this.object.scale.setScalar(scale);
    this.time = seed;
    this.turn = new THREE.Group(); // the whole scene slowly turns
    this.object.add(this.turn);

    // The models use lit materials; the rest of the hologram doesn't use lights,
    // so this scene brings its own.
    this.object.add(new THREE.HemisphereLight(0xdff6ff, 0x30281c, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(2, 4, 3);
    this.object.add(sun);

    // Landscape rushing past.
    this.groundMat = groundMaterial();
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(1.8, TRACK).rotateX(-Math.PI / 2), this.groundMat);
    ground.position.y = FLOOR_Y;
    ground.renderOrder = -1;
    this.turn.add(ground);
    this.props = [];
    const types = ['tree', 'rock', 'fern', 'tree', 'fern', 'rock', 'tree', 'fern'];
    types.forEach((type, i) => {
      const prop = makeProp(type);
      const side = i % 2 ? 1 : -1;
      prop.position.set(side * (0.62 + Math.random() * 0.22), FLOOR_Y, -TRACK / 2 + (i + 0.5) * (TRACK / types.length));
      prop.scale.setScalar(0.8 + Math.random() * 0.5);
      this.turn.add(prop);
      this.props.push(prop);
    });
    this.scroll = 0;
    this.speed = 0; // eases to RUN_SPEED while running

    this.fx = new Particles(700);
    this.turn.add(this.fx.points);

    this.title = textSprite('', { size: 100, color: '#fff4d8', glow: '#ff9a30' });
    this.title.scale.set(2.5, 0.31, 1);
    this.title.position.set(0, 1.55, 0);
    this.fact = textSprite('', { size: 100, lines: 2 });
    this.fact.scale.set(2.6, 0.65, 1);
    this.fact.position.set(0, 1.08, 0);
    this.object.add(this.title, this.fact);

    this.cache = {};
    this.index = Math.floor(seed) % SPECIES.length;
    this.dino = null;
    this.state = 'loading';
    this.stateT = 0;
    this.factIndex = -1;
    this.factT = 0;
    this.fireT = 0; // > 0 while breathing fire
    this.nextFire = 3;
    this.toldFire = false;
    this.show(this.index);
  }

  /** Load (once) and prepare a species' model. */
  load(i) {
    const sp = SPECIES[i];
    this.cache[sp.file] ||= new FBXLoader().loadAsync(`/dinosaurs/${sp.file}.fbx`).then((model) => {
      model.traverse((o) => {
        if (!o.isMesh) return;
        o.frustumCulled = false; // skinned: the bind-pose bounds don't follow the animation
        // Brighter, glowing materials so they read in the pyramid.
        o.material = [].concat(o.material).map((m) => glowMaterial(m.color.clone().convertLinearToSRGB().multiplyScalar(1.8)));
        if (o.material.length === 1) o.material = o.material[0];
      });
      // Fit nose-to-tail and height; feet on the ground; centred.
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const s = Math.min(FIT_LENGTH / Math.max(size.x, size.z), FIT_HEIGHT / size.y);
      model.scale.setScalar(s);
      model.position.set(-((box.min.x + box.max.x) / 2) * s, FLOOR_Y - box.min.y * s, -((box.min.z + box.max.z) / 2) * s);
      let head = null;
      let snout = null;
      model.traverse((o) => {
        if (o.isBone && o.name === 'Head') head = o;
        if (o.isBone && o.name === 'Head_end') snout = o;
      });
      const mixer = new THREE.AnimationMixer(model);
      const clip = (k) => model.animations.find((a) => a.name.endsWith(`_${k}`));
      return { model, mixer, clip, head, snout };
    });
    return this.cache[sp.file];
  }

  async show(i) {
    const d = await this.load(i);
    if (this.dino) this.turn.remove(this.dino.model);
    this.turn.add(d.model);
    d.mixer.stopAllAction();
    d.action = null;
    this.dino = { ...d, sp: SPECIES[i] };
    this.play('Walk');
    this.title.setText(SPECIES[i].name);
    this.factIndex = -1;
    this.factT = 99;
    [this.state, this.stateT] = ['enter', 0];
  }

  /** Cross-fade to an animation (`once` = play one time, then hold). */
  play(name, { once = false, fade = 0.3 } = {}) {
    const d = this.dino;
    const clip = d.clip(name);
    if (!clip) return;
    const next = d.mixer.clipAction(clip);
    next.reset();
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = once;
    if (d.action && d.action !== next) d.action.crossFadeTo(next, fade, false);
    next.play();
    d.action = next;
  }

  setOpacity(o) {
    this.dino?.model.traverse((m) => {
      if (m.isMesh) for (const mat of [].concat(m.material)) {
        mat.opacity = o;
        mat.depthWrite = o > 0.98;
      }
    });
  }

  hitZone() {
    const p = this.object.position;
    const s = this.size;
    return { a: p.clone().add(new THREE.Vector3(0, 0.7 * s, 0)), b: p.clone().add(new THREE.Vector3(0, -0.8 * s, 0)), r: this.state === 'run' ? 0.95 * s : 0 };
  }

  hitCenter() {
    return this.object.getWorldPosition(new THREE.Vector3());
  }

  /** Touched: rear up and breathe fire. */
  startle() {
    if (this.state !== 'run' || this.fireT > 0) return false;
    this.breatheFire();
    return true;
  }

  breatheFire() {
    this.play('Attack', { once: true, fade: 0.15 });
    this.fireT = 1.6;
    this.nextFire = 5 + Math.random() * 3;
    if (!this.toldFire) {
      this.toldFire = true;
      this.fact.setText(FIRE_FACT);
      this.factT = 0;
    }
  }

  resetView() {
    this.turn.rotation.y = 0;
  }

  /** Mouth position and direction in the turn group's space. */
  mouth() {
    const d = this.dino;
    if (!d.head || !d.snout) return null;
    this.turn.updateWorldMatrix(true, true);
    const a = this.turn.worldToLocal(d.head.getWorldPosition(new THREE.Vector3()));
    const b = this.turn.worldToLocal(d.snout.getWorldPosition(new THREE.Vector3()));
    return { pos: b, dir: b.clone().sub(a).normalize() };
  }

  update(dt) {
    this.time += dt;
    this.stateT += dt;
    this.object.position.copy(this.home);
    this.turn.rotation.y += dt * 0.25 * (this.autoSpin ?? 1);
    const d = this.dino;
    const fade = (s, target, k = 5) => (s.material.opacity += (target - s.material.opacity) * Math.min(1, dt * k));

    // The world rushes past at the running speed.
    const running = this.state === 'run';
    const target = running ? (this.fireT > 0 ? RUN_SPEED * 0.35 : RUN_SPEED) : this.state === 'enter' ? RUN_SPEED * 0.4 : 0;
    this.speed += (target - this.speed) * Math.min(1, dt * 3);
    this.scroll += this.speed * dt;
    this.groundMat.uniforms.uScroll.value = this.scroll;
    for (const p of this.props) {
      p.position.z -= this.speed * dt;
      if (p.position.z < -TRACK / 2) p.position.z += TRACK;
      // Fade in/out at the ends of the track so nothing pops.
      const edge = clamp01((TRACK / 2 - Math.abs(p.position.z)) / 0.5);
      p.traverse((m) => m.isMesh && (m.material.opacity = edge));
    }

    if (d) {
      d.mixer.update(dt);
      if (this.state === 'enter') {
        this.setOpacity(clamp01(this.stateT / 0.8));
        if (this.stateT > 1.2) {
          this.play('Run', { fade: 0.4 });
          [this.state, this.stateT] = ['run', 0];
        }
      } else if (this.state === 'run') {
        // Fire breath now and then; back to running when done.
        this.nextFire -= dt;
        if (this.fireT <= 0 && this.nextFire <= 0) this.breatheFire();
        if (this.fireT > 0) {
          this.fireT -= dt;
          if (this.fireT <= 0) this.play('Run', { fade: 0.3 });
        }
        if (this.stateT > 20 && this.fireT <= 0) [this.state, this.stateT] = ['leave', 0];
      } else if (this.state === 'leave') {
        this.setOpacity(1 - clamp01(this.stateT / 0.8));
        if (this.stateT > 0.8) {
          this.index = (this.index + 1) % SPECIES.length;
          this.state = 'loading';
          this.show(this.index);
        }
      }

      // Fire from the mouth (after the head has reared back, ~0.25 s in).
      if (this.fireT > 0 && this.fireT < 1.35) {
        const m = this.mouth();
        if (m) {
          for (let k = 0; k < 9; k++) {
            const spread = new THREE.Vector3((Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.35);
            const vel = m.dir.clone().add(spread).normalize().multiplyScalar(1.5 + Math.random() * 0.6);
            this.fx.emit(m.pos, vel, 0.55 + Math.random() * 0.3, 0);
          }
        }
      }
      // Dust kicked up behind the running feet.
      if (running && Math.random() < dt * 30) {
        const x = (Math.random() - 0.5) * 0.35;
        this.fx.emit(new THREE.Vector3(x, FLOOR_Y + 0.03, -0.3 - Math.random() * 0.4), new THREE.Vector3(x * 0.5, 0.15 + Math.random() * 0.2, -0.3), 0.9, 1);
      }
    }
    this.fx.update(dt, -this.speed);

    // Labels: name always; facts rotate every 5 s.
    const visible = this.state === 'run' || this.state === 'enter';
    fade(this.title, visible ? 1 : 0);
    fade(this.fact, this.state === 'run' ? 1 : 0);
    if (d && this.state === 'run') {
      this.factT += dt;
      if (this.factT > 5) {
        this.factT = 0;
        this.factIndex = (this.factIndex + 1) % d.sp.facts.length;
        this.fact.setText(d.sp.facts[this.factIndex]);
      }
    }
  }
}
