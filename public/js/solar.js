import * as THREE from 'three';
import { textSprite } from './text-sprite.js';
import { getGlowTexture } from './butterfly.js';

// Solar system lesson: the Sun and 8 planets (painted procedurally, lit by the
// Sun so each has a day and a night side) orbiting on a tilted plane that slowly
// turns, so every pyramid face sees the orbits open up. Touch (or pinch-click)
// a planet or the Sun to fly into it: it fills the view with its name and facts.
// Touch again to go back. Sizes and distances are squeezed to fit (not to scale).

const ease = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.max(0, Math.min(1, t));

// ---- Procedural textures (equirectangular, seamless around the planet) ----
function hash3(x, y, z, seed) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + seed * 19.3) * 43758.5453;
  return s - Math.floor(s);
}
function noise3(x, y, z, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  let r = 0;
  for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) for (let dz = 0; dz < 2; dz++) {
    r += hash3(xi + dx, yi + dy, zi + dz, seed) * (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w);
  }
  return r;
}
/** Fractal noise at a point on the unit sphere (so the texture has no seam). */
function fbm(p, freq, seed, oct = 4) {
  let a = 0.5, f = freq, s = 0;
  for (let o = 0; o < oct; o++) {
    s += a * noise3(p[0] * f, p[1] * f, p[2] * f, seed + o);
    a *= 0.5;
    f *= 2;
  }
  return s / 0.9375;
}
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** Paint a W x H equirect texture with fn(point on sphere, latitude -1..1) -> [r,g,b] 0..255. */
function paint(fn, W = 256, H = 128) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const lat = (0.5 - (y + 0.5) / H) * Math.PI;
    for (let x = 0; x < W; x++) {
      const lon = ((x + 0.5) / W) * Math.PI * 2;
      const p = [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
      const [r, g, b] = fn(p, Math.sin(lat), lon);
      const i = (y * W + x) * 4;
      img.data[i] = r;
      img.data[i + 1] = g;
      img.data[i + 2] = b;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** Gas-giant bands: colours chosen by latitude, wobbled by noise. */
function bands(cols, seed, wobble = 0.08, extra) {
  return (p, lat) => {
    const t = lat + wobble * (fbm(p, 3, seed) - 0.5) * 2;
    const k = (Math.sin(t * 9 + seed) * 0.5 + 0.5) * (cols.length - 1);
    const i = Math.min(cols.length - 2, Math.floor(k));
    const c = mix(cols[i], cols[i + 1], k - i);
    return extra ? extra(p, lat, c) : c;
  };
}

const TEXTURES = {
  sun: () => paint((p) => mix([255, 150, 20], [255, 235, 140], fbm(p, 6, 1))),
  mercury: () => paint((p) => {
    const n = fbm(p, 8, 2);
    const crater = fbm(p, 20, 3) > 0.72 ? 0.7 : 1;
    return mix([90, 85, 80], [175, 170, 160], n).map((v) => v * crater);
  }),
  venus: () => paint(bands([[215, 180, 120], [235, 210, 160], [200, 160, 100]], 4, 0.3)),
  earth: () => paint((p, lat) => {
    const land = fbm(p, 2.2, 5, 5);
    const cloud = fbm(p, 4, 6);
    let c = land > 0.53 ? mix([60, 130, 50], [150, 130, 80], (land - 0.53) * 4) : mix([10, 40, 120], [30, 90, 180], land * 1.6);
    if (Math.abs(lat) > 0.9) c = [235, 240, 245]; // ice caps
    if (cloud > 0.62) c = mix(c, [255, 255, 255], (cloud - 0.62) * 3);
    return c;
  }),
  mars: () => paint((p, lat) => {
    const n = fbm(p, 4, 7);
    let c = mix([120, 45, 20], [210, 100, 50], n);
    if (Math.abs(lat) > 0.93) c = [240, 235, 230];
    return c;
  }),
  jupiter: () => paint(bands([[200, 170, 130], [240, 225, 200], [170, 120, 80], [230, 205, 170], [150, 100, 70]], 8, 0.06, (p, lat, c) => {
    // The Great Red Spot.
    const lon = Math.atan2(p[2], p[0]);
    const d = Math.hypot((lon - 1.0) / 0.35, (lat + 0.35) / 0.1);
    return d < 1 ? mix([200, 80, 50], c, d * d) : c;
  })),
  saturn: () => paint(bands([[220, 195, 140], [240, 220, 170], [200, 170, 110], [235, 215, 160]], 9, 0.04)),
  uranus: () => paint(bands([[160, 220, 230], [175, 230, 235], [150, 210, 225]], 10, 0.02)),
  neptune: () => paint(bands([[40, 80, 200], [60, 110, 230], [30, 60, 170]], 11, 0.08)),
  moon: () => paint((p) => mix([110, 110, 110], [190, 190, 185], fbm(p, 6, 12))),
};

/** Planet surface lit by the Sun (world-space), with a soft atmosphere rim. */
function planetMaterial(map, atmo = 0x6fb8ff) {
  return new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { map: { value: map }, uSun: { value: new THREE.Vector3() }, uOpacity: { value: 1 }, uAtmo: { value: new THREE.Color(atmo) }, uAmbient: { value: 0.18 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vPos;
      varying vec3 vViewN;
      varying vec3 vView;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vPos = wp.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 mv = viewMatrix * wp;
        vViewN = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform vec3 uSun;
      uniform float uOpacity;
      uniform vec3 uAtmo;
      uniform float uAmbient;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vPos;
      varying vec3 vViewN;
      varying vec3 vView;
      void main() {
        vec3 base = texture2D(map, vUv).rgb;
        float light = max(dot(normalize(vN), normalize(uSun - vPos)), 0.0);
        float rim = pow(1.0 - max(dot(normalize(vViewN), normalize(vView)), 0.0), 3.0);
        vec3 c = base * (uAmbient + (1.0 - uAmbient) * light) + uAtmo * rim * 0.5;
        gl_FragColor = vec4(c, uOpacity);
      }`,
  });
}

/** Sun: bright surface + additive glow halo. */
function sunMaterial(map) {
  return new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { map: { value: map }, uOpacity: { value: 1 }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vView;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vView;
      void main() {
        vec3 c = texture2D(map, vUv + vec2(uTime * 0.01, 0.0)).rgb * 1.25;
        float limb = pow(max(dot(normalize(vN), normalize(vView)), 0.0), 0.4); // darker edge
        gl_FragColor = vec4(c * (0.55 + 0.45 * limb), uOpacity);
      }`,
  });
}

/** Saturn's rings: bands of ice and rock, radial texture. */
function ringMesh(inner, outer) {
  const geo = new THREE.RingGeometry(inner, outer, 96, 1);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (Math.hypot(pos.getX(i), pos.getY(i)) - inner) / (outer - inner), 0.5);
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 1;
  const ctx = c.getContext('2d');
  for (let x = 0; x < 256; x++) {
    const t = x / 255;
    const gap = t > 0.62 && t < 0.68 ? 0.15 : 1; // the Cassini division
    const a = (0.35 + 0.5 * Math.abs(Math.sin(t * 40) * Math.sin(t * 7))) * gap * (t < 0.05 ? t / 0.05 : 1);
    ctx.fillStyle = `rgba(${220 - t * 40}, ${200 - t * 50}, ${160 - t * 60}, ${a})`;
    ctx.fillRect(x, 0, 1, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  const m = new THREE.Mesh(geo, mat);
  m.rotation.x = -Math.PI / 2;
  return m;
}

// Orbit radius / size are squeezed to fit; periods follow Kepler (r^1.5).
const BODIES = [
  { id: 'mercury', label: 'MERCURY', orbit: 0.45, r: 0.05, tilt: 0.0, atmo: 0x000000,
    facts: ['The closest planet to the Sun', 'A year lasts only 88 Earth days', 'No air to keep heat in: scorching days, freezing nights'] },
  { id: 'venus', label: 'VENUS', orbit: 0.6, r: 0.08, tilt: 3.1, atmo: 0xffe0a0,
    facts: ['The hottest planet: about 465 °C', 'Thick clouds trap the heat', 'Spins the opposite way to most planets'] },
  { id: 'earth', label: 'EARTH', orbit: 0.75, r: 0.085, tilt: 0.41, atmo: 0x6fb8ff, moon: true,
    facts: ['Our home: the only planet known to have life', 'About 71% of its surface is water', 'The Moon goes round it about every 27 days'] },
  { id: 'mars', label: 'MARS', orbit: 0.9, r: 0.065, tilt: 0.44, atmo: 0xffa070,
    facts: ['The red planet: its dust is rusty (iron oxide)', 'Has the biggest volcano in the Solar System', 'Robot rovers are exploring it right now'] },
  { id: 'jupiter', label: 'JUPITER', orbit: 1.1, r: 0.18, tilt: 0.05, atmo: 0xffe8c0,
    facts: ['The biggest planet: 11 Earths would fit across it', 'The Great Red Spot is a storm bigger than Earth', 'A gas giant: no solid ground to stand on'] },
  { id: 'saturn', label: 'SATURN', orbit: 1.32, r: 0.15, tilt: 0.47, atmo: 0xffe8b0, rings: true,
    facts: ['Famous for its rings of ice and rock', 'Light enough to float in a giant bath of water', 'Has more known moons than any other planet'] },
  { id: 'uranus', label: 'URANUS', orbit: 1.5, r: 0.11, tilt: 1.71, atmo: 0xb0f0ff,
    facts: ['An ice giant tipped over on its side', 'Methane gas makes it blue-green', 'One year there lasts 84 Earth years'] },
  { id: 'neptune', label: 'NEPTUNE', orbit: 1.66, r: 0.105, tilt: 0.49, atmo: 0x80a8ff,
    facts: ['The farthest planet from the Sun', 'The fastest winds in the Solar System', 'One year there lasts 165 Earth years'] },
];
const SUN = { id: 'sun', label: 'THE SUN', r: 0.26,
  facts: ['Our star: a huge ball of hot, glowing gas', 'About 109 Earths would fit across it', 'Its light takes about 8 minutes to reach Earth'] };

const SPHERE = new THREE.SphereGeometry(1, 48, 24);

export class SolarSystem {
  constructor({ scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.kind = 'solar';
    this.hue = 40;
    this.size = scale;
    this.home = home.clone().add(new THREE.Vector3(0, -0.4, 0));
    this.object = new THREE.Group();
    this.object.position.copy(this.home);
    this.object.scale.setScalar(scale);
    this.time = seed;
    this.textures = {};
    const tex = (id) => (this.textures[id] ||= TEXTURES[id]());

    // object > precess (turns about the vertical) > tilt (orbit plane tipped) > bodies
    this.precess = new THREE.Group();
    this.tilt = new THREE.Group();
    this.tilt.rotation.x = 0.42;
    this.precess.add(this.tilt);
    this.object.add(this.precess);
    this.mats = []; // every faded material: { mat, kind: 'shader' | 'basic', base }

    // Sun + glow.
    this.sunMat = sunMaterial(tex('sun'));
    this.sun = new THREE.Mesh(SPHERE, this.sunMat);
    this.sun.scale.setScalar(SUN.r);
    this.tilt.add(this.sun);
    this.mats.push({ mat: this.sunMat, kind: 'shader' });
    const glowMat = new THREE.SpriteMaterial({ map: getGlowTexture(), color: 0xffb040, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.9 });
    this.glow = new THREE.Sprite(glowMat);
    this.glow.scale.setScalar(SUN.r * 5);
    this.tilt.add(this.glow);
    this.mats.push({ mat: glowMat, kind: 'basic', base: 0.9 });

    // Planets on their orbits (+ faint orbit rings).
    this.planets = BODIES.map((b, i) => {
      const pivot = new THREE.Group();
      pivot.rotation.y = seed * 3 + i * 2.1;
      const mat = planetMaterial(tex(b.id), b.atmo);
      const mesh = new THREE.Mesh(SPHERE, mat);
      mesh.scale.setScalar(b.r);
      mesh.position.x = b.orbit;
      mesh.rotation.z = b.tilt; // axial tilt
      pivot.add(mesh);
      this.tilt.add(pivot);
      this.mats.push({ mat, kind: 'shader' });
      const ringMat = new THREE.MeshBasicMaterial({ color: 0x5a8cc8, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false });
      const orbit = new THREE.Mesh(new THREE.TorusGeometry(b.orbit, 0.004, 4, 128), ringMat);
      orbit.rotation.x = Math.PI / 2;
      this.tilt.add(orbit);
      this.mats.push({ mat: ringMat, kind: 'basic', base: 0.35 });
      const p = { ...b, pivot, mesh, mat, speed: 0.55 * Math.pow(0.45 / b.orbit, 1.5) };
      if (b.rings) {
        p.ring = ringMesh(1.3, 2.3); // in planet radii (the planet mesh is scaled); tilts with it
        mesh.add(p.ring);
        this.mats.push({ mat: p.ring.material, kind: 'basic', base: 1 });
      }
      if (b.moon) {
        const moonMat = planetMaterial(tex('moon'), 0x000000);
        p.moon = new THREE.Mesh(SPHERE, moonMat);
        p.moon.scale.setScalar(0.025);
        p.moonPivot = new THREE.Group();
        p.moonPivot.position.x = b.orbit;
        p.moonPivot.scale.setScalar(1);
        p.moonPivot.add(p.moon);
        p.moon.position.x = 0.15;
        pivot.add(p.moonPivot);
        this.mats.push({ mat: moonMat, kind: 'shader' });
      }
      return p;
    });

    // Focus view: a big copy of the chosen body, built on demand.
    this.focus = null;
    this.selected = null;

    this.title = textSprite('THE SOLAR SYSTEM', { size: 100, color: '#fff6e0', glow: '#ffa030' });
    this.title.scale.set(2.4, 0.3, 1);
    this.title.position.set(0, 1.78, 0);
    this.fact = textSprite('', { size: 100, lines: 2 });
    this.fact.scale.set(2.6, 0.65, 1);
    this.fact.position.set(0, 1.32, 0);
    this.object.add(this.title, this.fact);
    this.overview = ['Touch a planet to visit it', 'Not to scale: sizes and distances are squeezed to fit', '8 planets orbit the Sun'];
    this.factIndex = -1;
    this.state = 'system'; // system -> toFocus -> focus -> fromFocus -> system
    this.stateT = 0;
  }

  bodyById(id) {
    return id === 'sun' ? { ...SUN, mesh: this.sun } : this.planets.find((p) => p.id === id);
  }

  zoomK() {
    this.object.updateWorldMatrix(true, false);
    return this.object.getWorldScale(new THREE.Vector3()).x / this.size;
  }

  hitZones() {
    const k = this.zoomK();
    if (this.state === 'system') {
      const ws = this.object.getWorldScale(new THREE.Vector3()).x;
      const zones = [];
      this.sun.updateWorldMatrix(true, false);
      const sc = this.sun.getWorldPosition(new THREE.Vector3());
      zones.push({ id: 'sun', a: sc, b: sc, r: SUN.r * ws * 1.1 });
      for (const p of this.planets) {
        p.mesh.updateWorldMatrix(true, false);
        const c = p.mesh.getWorldPosition(new THREE.Vector3());
        zones.push({ id: p.id, a: c, b: c, r: Math.max(0.16 * k, p.r * ws * (p.ring ? 2.4 : 1.6)) });
      }
      return zones;
    }
    if (this.state === 'focus') {
      const c = this.object.localToWorld(new THREE.Vector3(0, 0.1, 0));
      return [{ id: null, a: c.clone().add(new THREE.Vector3(0, 1.4 * k, 0)), b: c.clone().add(new THREE.Vector3(0, -1.2 * k, 0)), r: 1.3 * this.size * k }];
    }
    return [];
  }

  hitZone() {
    const p = this.object.position;
    return { a: p.clone().add(new THREE.Vector3(0, 0.6, 0)), b: p.clone().add(new THREE.Vector3(0, -0.6, 0)), r: 1.0 };
  }

  hitCenter() {
    return this.object.getWorldPosition(new THREE.Vector3());
  }

  /** Build the big focus copy of body `id`, starting where the body is now. */
  makeFocus(id) {
    this.disposeFocus();
    const b = this.bodyById(id);
    const group = new THREE.Group();
    const isSun = id === 'sun';
    const mat = isSun ? sunMaterial(this.textures.sun) : planetMaterial(this.textures[id], b.atmo);
    if (!isSun) mat.uniforms.uAmbient.value = 0.3; // seen from all four sides: keep the night side visible
    const mesh = new THREE.Mesh(SPHERE, mat);
    mesh.rotation.z = b.tilt || 0;
    group.add(mesh);
    const extra = [];
    if (b.ring) {
      const ring = ringMesh(1.3, 2.3);
      mesh.add(ring);
      extra.push(ring.material);
    }
    let moon = null;
    if (b.moon) {
      moon = new THREE.Mesh(SPHERE, planetMaterial(this.textures.moon, 0x000000));
      moon.material.uniforms.uAmbient.value = 0.3;
      moon.scale.setScalar(0.27); // Moon is about 0.27 Earth's size
      group.add(moon);
      extra.push(moon.material);
    }
    let glow = null;
    if (isSun) {
      glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: getGlowTexture(), color: 0xffb040, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      glow.scale.setScalar(4);
      group.add(glow);
      extra.push(glow.material);
    }
    this.object.add(group);
    b.mesh.updateWorldMatrix(true, false);
    const from = this.object.worldToLocal(b.mesh.getWorldPosition(new THREE.Vector3()));
    const startR = b.r;
    const endR = b.ring ? 0.5 : isSun ? 0.85 : 0.9; // rings need room
    this.focus = { id, group, mesh, mat, extra, moon, glow, from, startR, endR, isSun };
  }

  disposeFocus() {
    if (!this.focus) return;
    this.object.remove(this.focus.group);
    this.focus.mat.dispose();
    for (const m of this.focus.extra) m.dispose();
    this.focus = null;
  }

  startle(point, id) {
    if (this.state === 'system' && id) {
      this.selected = id;
      this.makeFocus(id);
      this.title.setText(this.bodyById(id).label);
      this.factIndex = -1;
      [this.state, this.stateT] = ['toFocus', 0];
      return true;
    }
    if (this.state === 'focus') {
      [this.state, this.stateT] = ['fromFocus', 0];
      return true;
    }
    return false;
  }

  resetView() {
    if (this.state === 'focus' || this.state === 'toFocus') [this.state, this.stateT] = ['fromFocus', 0];
  }

  update(dt) {
    this.time += dt;
    this.stateT += dt;
    const spin = this.autoSpin ?? 1; // paused (after a fist turn): the planets stop, easier to touch
    this.object.position.copy(this.home);
    this.object.position.y += 0.03 * Math.sin(this.time * 0.8);
    this.precess.rotation.y += dt * 0.12 * spin;
    this.sun.rotation.y += dt * 0.05;
    this.sunMat.uniforms.uTime.value = this.time;
    this.glow.material.rotation += dt * 0.05;
    for (const p of this.planets) {
      p.pivot.rotation.y += dt * p.speed * spin;
      p.mesh.rotation.y += dt * 0.8;
      if (p.moonPivot) p.moonPivot.rotation.y += dt * 2.2 * spin;
    }
    // The Sun lights the planets (world space).
    this.object.updateWorldMatrix(true, true);
    const sunWorld = this.sun.getWorldPosition(new THREE.Vector3());
    for (const { mat } of this.mats) if (mat.uniforms?.uSun) mat.uniforms.uSun.value.copy(sunWorld);

    // Focus transitions.
    const DUR = 1.3;
    let z = 0;
    if (this.state === 'toFocus') {
      z = ease(clamp01(this.stateT / DUR));
      if (this.stateT >= DUR) [this.state, this.stateT] = ['focus', 0];
    } else if (this.state === 'focus') z = 1;
    else if (this.state === 'fromFocus') {
      z = 1 - ease(clamp01(this.stateT / DUR));
      if (this.stateT >= DUR) {
        this.disposeFocus();
        this.selected = null;
        this.title.setText('THE SOLAR SYSTEM');
        this.factIndex = -1;
        [this.state, this.stateT] = ['system', 0];
      }
    }
    for (const m of this.mats) {
      const o = Math.max(0, 1 - 1.6 * z);
      if (m.kind === 'shader') m.mat.uniforms.uOpacity.value = o;
      else m.mat.opacity = m.base * o;
      m.mat.depthWrite = m.kind === 'shader' && o > 0.98;
    }
    const f = this.focus;
    if (f) {
      const center = new THREE.Vector3(0, 0.15, 0);
      f.group.position.lerpVectors(f.from, center, z);
      const r = f.startR + (f.endR - f.startR) * z;
      f.mesh.scale.setScalar(r);
      f.mesh.rotation.y += dt * 0.35 * spin;
      const o = clamp01(z * 1.5);
      f.mat.uniforms.uOpacity.value = o;
      f.mat.depthWrite = o > 0.98;
      if (f.isSun) f.mat.uniforms.uTime.value = this.time;
      else {
        // Light from the front-right-above so all four views see some daylight.
        f.mat.uniforms.uSun.value.copy(this.object.localToWorld(new THREE.Vector3(6, 3, 4)));
      }
      if (f.moon) {
        const a = this.time * 0.6;
        f.moon.position.set(Math.cos(a) * r * 2.2, 0, Math.sin(a) * r * 2.2);
        f.moon.scale.setScalar(r * 0.27);
        f.moon.material.uniforms.uOpacity.value = o;
        f.moon.material.uniforms.uSun.value.copy(f.mat.uniforms.uSun.value);
      }
      for (const m of f.extra) if (m.isMeshBasicMaterial || m.isSpriteMaterial) m.opacity = o;
      if (f.glow) f.glow.scale.setScalar(r * 2.4); // stays inside the view
    }

    // Labels: title always; facts cycle every 4 s.
    const fade = (s, target) => (s.material.opacity += (target - s.material.opacity) * Math.min(1, dt * 5));
    const steady = this.state === 'system' || this.state === 'focus';
    fade(this.title, steady ? 1 : 0);
    fade(this.fact, steady ? 1 : 0);
    if (steady) {
      const facts = this.state === 'focus' ? this.bodyById(this.selected).facts : this.overview;
      const i = Math.floor(this.stateT / 4) % facts.length;
      if (i !== this.factIndex) {
        this.factIndex = i;
        this.fact.setText(facts[i]);
      }
    }
  }
}
