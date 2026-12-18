import * as THREE from 'three';
import { textSprite } from './text-sprite.js';

// Optical illusions that need a 360° display: each pyramid face is a different
// fixed viewpoint, so the class sees the illusion AND the trick at the same time.
//
//  1. Impossible (Penrose) triangle: three straight bars along three
//     perpendicular directions. The path's two loose ends lie on the same line of
//     sight from the FRONT camera, so from the front it closes into an impossible
//     triangle; from the sides you see the gap.
//  2. Ambiguous solids (after Kokichi Sugihara's ambiguous objects): one solid
//     whose outline is a circle from the front and a triangle from the side,
//     then one that is a square from the front and a circle from the side.
//     Shown first in flat colour (outline only), then shaded and turned.
//
// Each face gets its own caption (only the sprite for that view's camera is
// drawn), so students on different sides disagree and then work it out.
// Phases: illusion (held at the magic angle) -> reveal (turns once) -> next.
// Touch / pinch skips ahead.

const ease = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const FACES = ['front', 'right', 'back', 'left']; // camera at +z, +x, -z, -x

/** Which pyramid face a camera belongs to (cameras sit on the 4 horizontal axes). */
function faceOf(cam) {
  const p = cam.position;
  if (Math.abs(p.z) >= Math.abs(p.x)) return p.z > 0 ? 'front' : 'back';
  return p.x > 0 ? 'right' : 'left';
}

/** Flat-colour <-> shaded material: uShade 0 = pure outline colour, 1 = 3 face tones + rim. */
function illusionMaterial(color) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uShade: { value: 0 },
      uAxes: { value: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)] },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vViewN;
      varying vec3 vView;
      void main() {
        vN = normal; // geometry is baked in the scene group's space
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewN = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uShade;
      uniform vec3 uAxes[3];
      varying vec3 vN;
      varying vec3 vViewN;
      varying vec3 vView;
      void main() {
        vec3 n = normalize(vN);
        // Classic impossible-figure look: one tone per face direction.
        float t = abs(dot(n, uAxes[0])) * 1.0 + abs(dot(n, uAxes[1])) * 0.62 + abs(dot(n, uAxes[2])) * 0.38;
        float rim = pow(1.0 - max(dot(normalize(vViewN), normalize(vView)), 0.0), 2.0);
        vec3 shaded = uColor * (0.25 + 0.75 * t) + vec3(0.4, 0.85, 1.0) * rim * 0.35;
        gl_FragColor = vec4(mix(uColor, shaded, uShade), 1.0);
      }`,
  });
}

/**
 * Penrose triangle in perspective for a camera at `cam` (object-local), centred on
 * `target`. Bars go along u1, u2, u3 (orthonormal), each length L, so the path's
 * end D = A + L(u1+u2+u3) lies on the camera ray through its start A.
 */
function penroseGeometry(cam, target, L = 1.35, t = 0.3, roll = 0) {
  let A = target.clone();
  let basis;
  for (let it = 0; it < 8; it++) {
    const r = A.clone().sub(cam).normalize(); // away from the camera through A
    // Orthonormal u1,u2,u3 with u1+u2+u3 = sqrt(3) r.
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 1, 1).normalize(), r);
    const roll_ = new THREE.Quaternion().setFromAxisAngle(r, roll);
    q.premultiply(roll_);
    basis = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)].map((v) => v.applyQuaternion(q));
    // Put the visible triangle (A, B, C) centred on the target.
    const G = A.clone().add(basis[0].clone().multiplyScalar((2 * L) / 3)).add(basis[1].clone().multiplyScalar(L / 3));
    A.add(target.clone().sub(G));
  }
  const [u1, u2, u3] = basis;
  const B = A.clone().addScaledVector(u1, L);
  const C = B.clone().addScaledVector(u2, L);
  const D = C.clone().addScaledVector(u3, L);
  const geos = [];
  const bar = (P, Q, u) => {
    const g = new THREE.BoxGeometry(1, 1, 1);
    // Box axes: along the bar = u, across = the other two basis vectors.
    const others = basis.filter((b) => b !== u);
    const m = new THREE.Matrix4().makeBasis(u.clone().multiplyScalar(L + t), others[0].clone().multiplyScalar(t), others[1].clone().multiplyScalar(t));
    m.setPosition(P.clone().add(Q).multiplyScalar(0.5));
    g.applyMatrix4(m);
    geos.push(g);
  };
  bar(A, B, u1);
  bar(B, C, u2);
  bar(C, D, u3);
  return { geos, basis };
}

// Ambiguous solids: intersection of a prism with the FRONT outline (extruded
// front-to-back) and a prism with the SIDE outline (extruded side-to-side). For
// outlines whose every horizontal slice is one interval, each slice of the solid
// is a rectangle, so it is built by stacking rectangles.
const OUTLINES = {
  circle: (y) => Math.sqrt(Math.max(0, 1 - y * y)),
  square: () => 1.0,
  triangle: (y) => 0.98 * (1 - y) / 2 * 1.15, // apex at the top
};
function ambiguousGeometry(front, side, size = 1.0, slices = 96) {
  const fw = OUTLINES[front];
  const sw = OUTLINES[side];
  const pos = [];
  const idx = [];
  const ring = [];
  for (let i = 0; i <= slices; i++) {
    const y = -1 + (2 * i) / slices;
    const x = fw(y) * size;
    const z = sw(y) * size;
    const base = pos.length / 3;
    // 4 corners, duplicated per face for crisp normals: we use flat shading via toNonIndexed later.
    pos.push(-x, y * size, -z, x, y * size, -z, x, y * size, z, -x, y * size, z);
    ring.push(base);
  }
  for (let i = 0; i < slices; i++) {
    const a = ring[i];
    const b = ring[i + 1];
    for (let k = 0; k < 4; k++) {
      const k2 = (k + 1) % 4;
      idx.push(a + k, a + k2, b + k2, a + k, b + k2, b + k);
    }
  }
  // Caps.
  const bot = ring[0];
  const top = ring[slices];
  idx.push(bot, bot + 2, bot + 1, bot, bot + 3, bot + 2, top, top + 1, top + 2, top, top + 2, top + 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

const ITEMS = [
  {
    kind: 'penrose',
    color: 0x4fc3ff,
    captions: {
      front: ['AN IMPOSSIBLE TRIANGLE!', 'Every corner joins up... how?'],
      right: ['WAIT... IT IS NOT CLOSED!', 'Ask the person at the front what they see'],
      back: ['CLOSED FROM HERE TOO?', 'Front and back are on the same line of sight. Look from a side!'],
      left: ['IT HAS A GAP!', 'Ask the person at the front what they see'],
    },
    reveal: ['THE PENROSE TRIANGLE', 'Your eye joins the ends because they line up from one spot'],
  },
  {
    kind: 'ambiguous', front: 'circle', side: 'triangle', color: 0xffb340,
    captions: {
      front: ['WHAT SHAPE IS THIS?', 'Looks like a circle...'],
      right: ['WHAT SHAPE IS THIS?', 'Looks like a triangle...'],
      back: ['WHAT SHAPE IS THIS?', 'Looks like a circle...'],
      left: ['WHAT SHAPE IS THIS?', 'Looks like a triangle...'],
    },
    reveal: ['ONE OBJECT, TWO SHAPES', 'Round from the front, triangular from the side'],
  },
  {
    kind: 'ambiguous', front: 'square', side: 'circle', color: 0x7dff9a,
    captions: {
      front: ['WHAT SHAPE IS THIS?', 'A square?'],
      right: ['WHAT SHAPE IS THIS?', 'A circle?'],
      back: ['WHAT SHAPE IS THIS?', 'A square?'],
      left: ['WHAT SHAPE IS THIS?', 'A circle?'],
    },
    reveal: ['A CYLINDER LYING DOWN', 'Your eye guesses 3D from a flat outline'],
  },
];

export class Illusions {
  constructor({ scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.kind = 'illusions';
    this.hue = 200;
    this.size = scale;
    this.home = home.clone().add(new THREE.Vector3(0, -0.2, 0));
    this.object = new THREE.Group();
    this.object.position.copy(this.home);
    this.object.scale.setScalar(scale);
    this.time = seed;
    this.turn = new THREE.Group(); // the reveal spin
    this.object.add(this.turn);
    // Kept clear of the views' inner corners (they overlap near the pyramid tip).
    this.center = new THREE.Vector3(0, 0.05, 0);

    // One caption pair per face; faceCamera() shows only the right one per view.
    this.captions = {};
    for (const f of FACES) {
      const title = textSprite('', { size: 100, color: '#ffffff', glow: '#40c0ff' });
      title.scale.set(2.5, 0.31, 1);
      title.position.set(0, 1.58, 0);
      const sub = textSprite('', { size: 100, lines: 2 });
      sub.scale.set(2.6, 0.65, 1);
      sub.position.set(0, 1.1, 0);
      this.object.add(title, sub);
      this.captions[f] = { title, sub };
    }
    this.index = 0;
    this.mesh = null;
    this.load(0);
  }

  load(i) {
    if (this.mesh) {
      this.turn.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh.material.dispose();
      for (const e of this.edges) {
        this.turn.remove(e);
        e.geometry.dispose();
        e.material.dispose();
      }
    }
    const item = ITEMS[i];
    const mat = illusionMaterial(item.color);
    let geo;
    if (item.kind === 'penrose') {
      // Built for the FRONT camera's actual position (perspective), in this
      // scene's local coordinates.
      const camWorld = new THREE.Vector3(0, 0, 5.5);
      const cam = camWorld.sub(this.home).divideScalar(this.size);
      const { geos, basis } = penroseGeometry(cam, this.center, 1.55, 0.34, Math.PI + Math.PI / 3); // apex up
      geo = mergeGeometries(geos);
      mat.uniforms.uAxes.value = basis;
    } else {
      geo = ambiguousGeometry(item.front, item.side, 0.72);
      geo.translate(this.center.x, this.center.y, this.center.z);
    }
    this.mesh = new THREE.Mesh(geo, mat);
    this.turn.add(this.mesh);
    // Glowing edges (hologram look), shown with the shading.
    const edgeMat = new THREE.LineBasicMaterial({ color: 0xbfefff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.edges = [new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), edgeMat)];
    for (const e of this.edges) this.turn.add(e);
    this.item = item;
    this.turn.rotation.y = 0;
    [this.state, this.stateT] = ['illusion', 0];
    this.setCaptions();
  }

  setCaptions() {
    for (const f of FACES) {
      const [t, s] = this.state === 'illusion' ? this.item.captions[f] : this.item.reveal;
      this.captions[f].title.setText(t);
      this.captions[f].sub.setText(s);
    }
  }

  /** Per view: show only this face's caption. */
  faceCamera(cam) {
    const face = faceOf(cam);
    for (const f of FACES) {
      this.captions[f].title.visible = f === face;
      this.captions[f].sub.visible = f === face;
    }
  }

  hitZone() {
    const p = this.object.position;
    return { a: p.clone().add(new THREE.Vector3(0, 0.9, 0)), b: p.clone().add(new THREE.Vector3(0, -1.3, 0)), r: 1.0 };
  }

  hitCenter() {
    return this.object.getWorldPosition(new THREE.Vector3());
  }

  /** Touch: illusion -> reveal now; reveal -> next illusion. */
  startle() {
    if (this.state === 'illusion') {
      [this.state, this.stateT] = ['reveal', 0];
      this.setCaptions();
    } else this.next();
    return true;
  }

  next() {
    this.index = (this.index + 1) % ITEMS.length;
    this.load(this.index);
  }

  resetView() {
    this.turn.rotation.y = 0;
    [this.state, this.stateT] = ['illusion', 0];
    this.setCaptions();
  }

  update(dt) {
    this.time += dt;
    this.stateT += dt;
    this.object.position.copy(this.home);
    const HOLD = 14;
    const REVEAL = 12;
    let shade = 0;
    if (this.state === 'illusion') {
      this.turn.rotation.y = 0; // held at the magic angle
      if (this.stateT > HOLD) {
        [this.state, this.stateT] = ['reveal', 0];
        this.setCaptions();
      }
    } else if (this.state === 'reveal') {
      shade = clamp01(this.stateT / 1.5);
      // One slow full turn (paused gestures freeze it), then back at the magic angle.
      const u = clamp01((this.stateT - 1.5) / (REVEAL - 3));
      if ((this.autoSpin ?? 1) !== 0) this.turn.rotation.y = ease(u) * Math.PI * 2; // a paused gesture freezes it
      if (this.stateT > REVEAL) this.next();
    }
    // The Penrose figure is always shaded (its tones are part of the illusion);
    // the ambiguous solids start as flat outlines.
    const s = this.item.kind === 'penrose' ? 1 : shade;
    this.mesh.material.uniforms.uShade.value = s;
    for (const e of this.edges) e.material.opacity = (this.item.kind === 'penrose' ? 0.55 : shade * 0.8);
    for (const f of FACES) {
      const fade = (sp) => (sp.material.opacity += (1 - sp.material.opacity) * Math.min(1, dt * 4));
      fade(this.captions[f].title);
      fade(this.captions[f].sub);
    }
  }
}

/** Merge several non-indexed/indexed box geometries into one (positions + normals). */
function mergeGeometries(geos) {
  const parts = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const n = parts.reduce((s, g) => s + g.attributes.position.count, 0);
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}
