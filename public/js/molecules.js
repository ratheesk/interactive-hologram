import * as THREE from 'three';
import { textSprite } from './text-sprite.js';

// Atoms & molecules lesson: molecules assemble from flying atoms (ball-and-stick,
// standard CPK colours, real shapes), show their name and facts, then the next
// one is built. Touch (or pinch-click) an atom to open it into a Bohr model:
// nucleus of protons + neutrons with electrons orbiting in shells. Touch again
// to go back to the molecule.

const ease = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.max(0, Math.min(1, t));

// Elements: CPK colour, display radius (Å), atom-model data and facts.
const ELEMENTS = {
  H: { name: 'HYDROGEN', color: 0xf2f2f2, r: 0.3, protons: 1, neutrons: 0, shells: [1], text: '#111', glow: '#ffffff',
    facts: ['The lightest element, and the most common in the universe', '1 proton, 0 neutrons, 1 electron', 'Has 1 electron to share: makes 1 bond'] },
  C: { name: 'CARBON', color: 0x8c8c8c, r: 0.42, protons: 6, neutrons: 6, shells: [2, 4], text: '#ffffff', glow: '#000000',
    facts: ['Every living thing is built around carbon', '6 protons, 6 neutrons, 6 electrons', 'Electrons: 2 in the first shell, 4 in the second', 'Needs 4 more electrons: makes 4 bonds'] },
  N: { name: 'NITROGEN', color: 0x3050f8, r: 0.4, protons: 7, neutrons: 7, shells: [2, 5], text: '#ffffff', glow: '#000000',
    facts: ['Nitrogen gas is 78% of the air', '7 protons, 7 neutrons, 7 electrons', 'Electrons: 2 in the first shell, 5 in the second', 'Needs 3 more electrons: makes 3 bonds'] },
  O: { name: 'OXYGEN', color: 0xff2a1a, r: 0.4, protons: 8, neutrons: 8, shells: [2, 6], text: '#ffffff', glow: '#000000',
    facts: ['21% of the air: the gas we breathe', '8 protons, 8 neutrons, 8 electrons', 'Electrons: 2 in the first shell, 6 in the second', 'Needs 2 more electrons: makes 2 bonds'] },
};

const D2R = Math.PI / 180;
/** n bonds of length `len` around the downward axis, `polar` degrees from straight down. */
function around(n, len, polar, az0 = 0) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const az = az0 + (i * 2 * Math.PI) / n;
    out.push([len * Math.sin(polar * D2R) * Math.cos(az), -len * Math.cos(polar * D2R), len * Math.sin(polar * D2R) * Math.sin(az)]);
  }
  return out;
}

// Geometry in Å from standard bond lengths and angles.
function benzene() {
  const atoms = [];
  const bonds = [];
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + Math.PI / 6;
    atoms.push(['C', 1.39 * Math.cos(a), 1.39 * Math.sin(a), 0]);
  }
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + Math.PI / 6;
    atoms.push(['H', 2.48 * Math.cos(a), 2.48 * Math.sin(a), 0]);
    bonds.push([i, (i + 1) % 6, i % 2 ? 1 : 2], [i, i + 6, 1]);
  }
  return { atoms, bonds };
}
const MOLECULES = [
  { name: 'Water', formula: 'H₂O',
    atoms: [['O', 0, 0.2, 0], ['H', 0.759, -0.388, 0], ['H', -0.759, -0.388, 0]], bonds: [[0, 1, 1], [0, 2, 1]],
    facts: ['Touch an atom to look inside it', 'Every living thing needs water', 'Bent shape: 104.5° between the two bonds'] },
  { name: 'Carbon dioxide', formula: 'CO₂',
    atoms: [['C', 0, 0, 0], ['O', -1.16, 0, 0], ['O', 1.16, 0, 0]], bonds: [[0, 1, 2], [0, 2, 2]],
    facts: ['Touch an atom to look inside it', 'We breathe it out; plants take it in', 'A straight line: two double bonds O=C=O'] },
  { name: 'Methane', formula: 'CH₄',
    atoms: [['C', 0, 0, 0], ['H', 0, 1.09, 0], ...around(3, 1.09, 180 - 109.47).map((p) => ['H', ...p])],
    bonds: [[0, 1, 1], [0, 2, 1], [0, 3, 1], [0, 4, 1]],
    facts: ['Touch an atom to look inside it', 'Natural gas: burned for cooking and heating', 'Its 4 bonds point to the corners of a tetrahedron'] },
  { name: 'Ammonia', formula: 'NH₃',
    atoms: [['N', 0, 0.3, 0], ...around(3, 1.01, 68.9).map(([x, y, z]) => ['H', x, y + 0.3, z])],
    bonds: [[0, 1, 1], [0, 2, 1], [0, 3, 1]],
    facts: ['Touch an atom to look inside it', 'Used to make fertilisers for farms', 'Shaped like a low pyramid'] },
  { name: 'Oxygen', formula: 'O₂',
    atoms: [['O', -0.605, 0, 0], ['O', 0.605, 0, 0]], bonds: [[0, 1, 2]],
    facts: ['Touch an atom to look inside it', 'The oxygen we breathe', 'Two oxygen atoms joined by a double bond'] },
  { name: 'Nitrogen', formula: 'N₂',
    atoms: [['N', -0.55, 0, 0], ['N', 0.55, 0, 0]], bonds: [[0, 1, 3]],
    facts: ['Touch an atom to look inside it', '78% of the air is nitrogen gas', 'A very strong triple bond holds it together'] },
  { name: 'Benzene', formula: 'C₆H₆', ...benzene(),
    facts: ['Touch an atom to look inside it', 'A flat ring of 6 carbon atoms', 'Made from crude oil; used to make plastics'] },
];

/** Solid ball shading (fixed key light, highlight, rim) so atoms read as 3D on black. */
function ballMaterial(color, glow = 0) {
  return new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: 1 }, uGlow: { value: glow } },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uGlow;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(vView);
        vec3 l = normalize(vec3(0.45, 0.7, 0.55));
        float diff = max(dot(n, l), 0.0);
        float spec = pow(max(dot(n, normalize(l + v)), 0.0), 40.0);
        float rim = pow(1.0 - max(dot(n, v), 0.0), 2.5);
        vec3 c = uColor * (0.3 + 0.7 * diff) + vec3(spec * 0.45) + uColor * rim * 0.7 + vec3(0.35, 0.8, 1.0) * rim * 0.25 + uColor * uGlow;
        gl_FragColor = vec4(c, uOpacity);
      }`,
  });
}

const SPHERE = new THREE.SphereGeometry(1, 32, 16);
const STICK = new THREE.CylinderGeometry(1, 1, 1, 12, 1);

/** Bohr model of an element: nucleus (protons red, neutrons grey) + electron shells. */
function bohrModel(el) {
  const e = ELEMENTS[el];
  const group = new THREE.Group();
  const mats = [];
  const n = e.protons + e.neutrons;
  const rn = 0.13;
  const R = n > 1 ? rn * 1.15 * Math.cbrt(n) : 0;
  const pMat = ballMaterial(0xff4040, 0.1);
  const nMat = ballMaterial(0x9aa6bb, 0.05);
  mats.push(pMat, nMat);
  // Exactly `protons` red and `neutrons` grey, mixed evenly.
  const kinds = [];
  for (let i = 0, pc = 0, nc = 0; i < n; i++) {
    const proton = nc >= e.neutrons || (pc < e.protons && pc <= nc);
    kinds.push(proton);
    if (proton) pc++;
    else nc++;
  }
  // Pack them in a ball (Fibonacci spiral).
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const r = R * Math.cbrt(t);
    const phi = Math.acos(1 - 2 * t);
    const th = Math.PI * (1 + Math.sqrt(5)) * i;
    const m = new THREE.Mesh(SPHERE, kinds[i] ? pMat : nMat);
    m.position.set(r * Math.sin(phi) * Math.cos(th), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(th));
    m.scale.setScalar(rn);
    group.add(m);
  }
  // Shells: a glowing ring each, electrons moving round it.
  const eMat = ballMaterial(0x40e0ff, 0.6);
  mats.push(eMat);
  const shells = [];
  e.shells.forEach((count, s) => {
    const radius = 0.62 + s * 0.5;
    const tilt = new THREE.Group();
    tilt.rotation.set(s === 0 ? 0.35 : -0.5, 0, s === 0 ? 0.2 : -0.3);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x40c8ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
    ringMat.userData.ring = true;
    mats.push(ringMat);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.018, 8, 96), ringMat);
    ring.rotation.x = Math.PI / 2; // lie in the orbit plane (x-z)
    tilt.add(ring);
    const electrons = [];
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(SPHERE, eMat);
      m.scale.setScalar(0.09);
      tilt.add(m);
      electrons.push(m);
    }
    group.add(tilt);
    shells.push({ radius, electrons, speed: 1.6 / (s + 1) });
  });
  // Fit the outer shell to ~1.25 units radius (big in the view).
  const outer = 0.62 + (e.shells.length - 1) * 0.5;
  group.userData = { shells, mats, fit: 1.25 / outer };
  return group;
}

export class Molecules {
  constructor({ scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.kind = 'molecules';
    this.hue = 200;
    this.size = scale;
    this.home = home.clone().add(new THREE.Vector3(0, -0.2, 0));
    this.object = new THREE.Group();
    this.object.position.copy(this.home);
    this.object.scale.setScalar(scale);
    this.time = seed;
    this.spin = new THREE.Group(); // turns slowly
    this.object.add(this.spin);
    this.center = new THREE.Vector3(0, -0.3, 0);

    this.title = textSprite('', { size: 100, color: '#ffffff', glow: '#40c0ff' });
    this.title.scale.set(2.4, 0.3, 1);
    this.title.position.set(0, 1.58, 0);
    this.fact = textSprite('', { size: 100, lines: 2 });
    this.fact.scale.set(2.6, 0.65, 1);
    this.fact.position.set(0, 1.1, 0);
    this.object.add(this.title, this.fact);

    this.index = Math.floor(seed) % MOLECULES.length;
    this.mol = null;
    this.bohr = null;
    this.selected = -1; // atom index opened as a Bohr model
    this.load(this.index);
  }

  /** Build the meshes for molecule i (hidden; the build animation brings them in). */
  load(i) {
    this.disposeMol();
    const def = MOLECULES[i];
    const g = new THREE.Group();
    const c = new THREE.Vector3();
    def.atoms.forEach(([, x, y, z]) => c.add(new THREE.Vector3(x, y, z)));
    c.divideScalar(def.atoms.length);
    let extent = 0;
    const atoms = def.atoms.map(([el, x, y, z], k) => {
      const p = new THREE.Vector3(x, y, z).sub(c);
      extent = Math.max(extent, p.length() + ELEMENTS[el].r);
      const mat = ballMaterial(ELEMENTS[el].color);
      const mesh = new THREE.Mesh(SPHERE, mat);
      mesh.scale.setScalar(ELEMENTS[el].r);
      g.add(mesh);
      const label = textSprite(el, { size: 110, w: 128, h: 128, color: ELEMENTS[el].text, glow: ELEMENTS[el].glow, depthTest: true });
      label.scale.setScalar(ELEMENTS[el].r * 0.9);
      g.add(label);
      // Fly in from outside, one after another.
      const out = p.lengthSq() > 1e-4 ? p.clone().normalize() : new THREE.Vector3(0, 1, 0);
      return { el, p, mesh, mat, label, from: p.clone().add(out.multiplyScalar(3)), delay: k * 0.15 };
    });
    const bondMat = ballMaterial(0xc8d4e8, 0.05);
    const bonds = [];
    for (const [a, b, order] of def.bonds) {
      const pa = atoms[a].p;
      const pb = atoms[b].p;
      const dir = pb.clone().sub(pa);
      const len = dir.length();
      dir.normalize();
      let side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 0, 1));
      if (side.lengthSq() < 1e-4) side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0));
      side.normalize();
      const offs = order === 1 ? [0] : order === 2 ? [-0.11, 0.11] : [-0.15, 0, 0.15];
      for (const o of offs) {
        const m = new THREE.Mesh(STICK, bondMat);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        m.position.copy(pa).addScaledVector(dir, len / 2).addScaledVector(side, o);
        m.userData = { len, mid: m.position.clone() };
        m.scale.set(order === 1 ? 0.09 : 0.06, 0.001, order === 1 ? 0.09 : 0.06);
        g.add(m);
        bonds.push(m);
      }
    }
    const fit = Math.min(1.5, 1.45 / extent); // whole molecule ~2.9 units across
    this.mol = { def, group: g, atoms, bonds, bondMat, fit };
    g.scale.setScalar(fit);
    g.position.copy(this.center);
    this.spin.add(g);
    this.title.setText(`${def.formula}  ${def.name}`);
    this.factIndex = -1;
    this.buildDur = (atoms.length - 1) * 0.15 + 1.0 + 0.6;
    [this.state, this.stateT] = ['build', 0];
  }

  disposeMol() {
    if (!this.mol) return;
    this.spin.remove(this.mol.group);
    for (const a of this.mol.atoms) {
      a.mat.dispose();
      a.label.material.map.dispose();
      a.label.material.dispose();
    }
    this.mol.bondMat.dispose();
    this.mol = null;
  }

  disposeBohr() {
    if (!this.bohr) return;
    this.spin.remove(this.bohr);
    for (const m of this.bohr.userData.mats) m.dispose();
    this.bohr.traverse((o) => o.geometry?.type === 'TorusGeometry' && o.geometry.dispose());
    this.bohr = null;
  }

  /** Put each atom's symbol on the side of the atom facing this view's camera. */
  faceCamera(cam) {
    if (!this.mol) return;
    const g = this.mol.group;
    g.updateWorldMatrix(true, false);
    const camLocal = g.worldToLocal(cam.position.clone());
    for (const a of this.mol.atoms) {
      const pos = a.mesh.position;
      a.label.position.copy(pos).addScaledVector(camLocal.clone().sub(pos).normalize(), ELEMENTS[a.el].r * 1.02);
    }
  }

  /** How much bigger than normal the scene is drawn (gesture zoom). */
  zoomK() {
    this.object.updateWorldMatrix(true, false);
    return this.object.getWorldScale(new THREE.Vector3()).x / this.size;
  }

  hitZones() {
    const k = this.zoomK();
    if (this.mol && (this.state === 'show' || this.state === 'build')) {
      this.mol.group.updateWorldMatrix(true, false);
      const ws = this.mol.group.getWorldScale(new THREE.Vector3()).x;
      return this.mol.atoms.map((a, i) => {
        const c = this.mol.group.localToWorld(a.mesh.position.clone());
        return { id: i, a: c, b: c, r: Math.max(0.18 * k, ELEMENTS[a.el].r * ws * 1.3) };
      });
    }
    if (this.state === 'atom') {
      const c = this.spin.localToWorld(this.center.clone());
      return [{ id: -1, a: c.clone().add(new THREE.Vector3(0, 1.6 * k, 0)), b: c.clone().add(new THREE.Vector3(0, -1.2 * k, 0)), r: 1.3 * this.size * k }];
    }
    return [];
  }

  hitZone() {
    const p = this.object.position;
    return { a: p.clone().add(new THREE.Vector3(0, 1.0, 0)), b: p.clone().add(new THREE.Vector3(0, -1.2, 0)), r: 0.8 };
  }

  hitCenter() {
    return this.object.getWorldPosition(new THREE.Vector3());
  }

  /** Touched atom `id`: open it as a Bohr model; in atom view, go back. */
  startle(point, id) {
    if ((this.state === 'show' || this.state === 'build') && Number.isInteger(id) && id >= 0 && this.mol?.atoms[id]) {
      if (this.state === 'build') this.finishBuild();
      this.selected = id;
      const el = this.mol.atoms[id].el;
      this.disposeBohr();
      this.bohr = bohrModel(el);
      this.bohr.position.copy(this.center);
      this.spin.add(this.bohr);
      this.title.setText(`${ELEMENTS[el].name}  (${el})`);
      this.factIndex = -1;
      [this.state, this.stateT] = ['toAtom', 0];
      return true;
    }
    if (this.state === 'atom') {
      [this.state, this.stateT] = ['fromAtom', 0];
      return true;
    }
    return false;
  }

  /** Back to the whole molecule. */
  resetView() {
    if (this.state === 'atom' || this.state === 'toAtom') [this.state, this.stateT] = ['fromAtom', 0];
  }

  finishBuild() {
    this.stateT = this.buildDur;
    this.layoutBuild(this.buildDur);
    [this.state, this.stateT] = ['show', 0];
  }

  /** Atoms fly in one by one, then the bonds grow (t = seconds into the build). */
  layoutBuild(t, leaving = 0) {
    const m = this.mol;
    const lastAtom = (m.atoms.length - 1) * 0.15 + 1.0;
    for (const a of m.atoms) {
      const u = ease(clamp01((t - a.delay) / 1.0)) * (1 - ease(leaving));
      a.mesh.position.lerpVectors(a.from, a.p, u);
      a.mat.uniforms.uOpacity.value = u;
      a.label.material.opacity = u;
    }
    const b = ease(clamp01((t - lastAtom) / 0.6)) * (1 - ease(leaving));
    for (const s of m.bonds) s.scale.y = Math.max(0.001, s.userData.len * b);
    m.bondMat.uniforms.uOpacity.value = b;
  }

  update(dt) {
    this.time += dt;
    this.stateT += dt;
    this.spin.rotation.y += dt * 0.4 * (this.autoSpin ?? 1);
    this.object.position.copy(this.home);
    this.object.position.y += 0.03 * Math.sin(this.time * 0.8);
    const m = this.mol;
    const SHOW = 14;
    const DUR = 1.2;

    if (this.state === 'build') {
      this.layoutBuild(this.stateT);
      if (this.stateT >= this.buildDur) [this.state, this.stateT] = ['show', 0];
    } else if (this.state === 'show') {
      this.layoutBuild(this.buildDur);
      if (this.stateT > SHOW) [this.state, this.stateT] = ['leave', 0];
    } else if (this.state === 'leave') {
      this.layoutBuild(this.buildDur, clamp01(this.stateT / 1.0));
      if (this.stateT >= 1.0) {
        this.index = (this.index + 1) % MOLECULES.length;
        this.load(this.index);
      }
    }

    // Atom view: zoom the molecule into the chosen atom while it fades, and the
    // Bohr model grows in its place.
    let z = 0;
    if (this.state === 'toAtom') z = ease(clamp01(this.stateT / DUR));
    else if (this.state === 'atom') z = 1;
    else if (this.state === 'fromAtom') z = 1 - ease(clamp01(this.stateT / DUR));
    if (this.state === 'toAtom' && this.stateT >= DUR) [this.state, this.stateT] = ['atom', 0];
    if (this.state === 'fromAtom' && this.stateT >= DUR) {
      this.disposeBohr();
      this.title.setText(`${m.def.formula}  ${m.def.name}`);
      this.factIndex = -1;
      this.selected = -1;
      [this.state, this.stateT] = ['show', 0];
    }
    if (m) {
      const sel = this.selected >= 0 ? m.atoms[this.selected] : null;
      if (sel && z > 0) {
        const sc = m.fit * (1 + 3 * z);
        const start = this.center.clone().addScaledVector(sel.p, m.fit);
        const c = start.lerp(this.center, z);
        m.group.scale.setScalar(sc);
        m.group.position.copy(c).addScaledVector(sel.p, -sc);
        for (const a of m.atoms) {
          a.mat.uniforms.uOpacity.value = Math.max(0, 1 - 2 * z); // gone before they get huge
          a.label.material.opacity = Math.max(0, 1 - 3 * z); // labels go first
        }
        m.bondMat.uniforms.uOpacity.value = Math.max(0, 1 - 2 * z);
      } else {
        m.group.scale.setScalar(m.fit);
        m.group.position.copy(this.center);
      }
    }
    if (this.bohr) {
      const s = (0.3 + 0.7 * z) * this.bohr.userData.fit;
      this.bohr.scale.setScalar(s);
      for (const mat of this.bohr.userData.mats) {
        if (mat.userData.ring) mat.opacity = 0.55 * z;
        else mat.uniforms.uOpacity.value = z;
      }
      for (const sh of this.bohr.userData.shells) {
        sh.electrons.forEach((e, i) => {
          const a = this.time * sh.speed + (i * Math.PI * 2) / sh.electrons.length;
          e.position.set(Math.cos(a) * sh.radius, 0, Math.sin(a) * sh.radius);
        });
      }
    }

    // Faded atoms shouldn't hide each other.
    if (m) for (const a of m.atoms) a.mat.depthWrite = a.mat.uniforms.uOpacity.value > 0.98;

    // Labels: title fades with the scene; facts cycle every 4 s.
    const fade = (s, target) => (s.material.opacity += (target - s.material.opacity) * Math.min(1, dt * 5));
    const visible = this.state === 'show' || this.state === 'atom';
    fade(this.title, visible || this.state === 'build' ? 1 : 0);
    fade(this.fact, visible ? 1 : 0);
    if (visible) {
      const facts = this.state === 'atom' ? ELEMENTS[m.atoms[this.selected].el].facts : m.def.facts;
      const i = Math.floor(this.stateT / 4) % facts.length;
      if (i !== this.factIndex) {
        this.factIndex = i;
        this.fact.setText(facts[i]);
      }
    }
  }
}
