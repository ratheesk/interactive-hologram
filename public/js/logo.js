import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';

// The DreamSpace Academy logo (official SVG: https://dreamspace.academy/logo.svg),
// extruded into 3D. The hexagon mark rotates; the "DREAMSPACE ACADEMY" lettering
// sits underneath and always faces each pyramid viewer so it stays readable.
const LOGO_URL = '/logo/dsa.svg';
const MARK_MAX_X = 1100; // in SVG units: shapes left of this are the hexagon mark

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
const ease = (t) => t * t * (3 - 2 * t);

/** Hologram material: brand colour with glowing edges and a moving light sweep. */
function logoMaterial(color) {
  return new THREE.ShaderMaterial({
    ...additive,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uSweep: { value: -10 },
      uOpacity: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vec4 mv = viewMatrix * world;
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uSweep;
      uniform float uOpacity;
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vWorld;
      void main() {
        float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 1.6);
        // Diagonal band of light sweeping across the logo.
        float band = exp(-pow((vWorld.x + vWorld.y * 0.6 - uSweep) * 3.0, 2.0));
        vec3 c = uColor * (0.55 + rim * 0.7) + vec3(1.0) * (rim * 0.12 + band * 0.55);
        gl_FragColor = vec4(c * uOpacity, 1.0);
      }`,
  });
}

/** Random points spread over a set of shape geometries (area-weighted), with colours. */
function samplePoints(items, count) {
  const tris = [];
  let total = 0;
  for (const { geo, color, matrix } of items) {
    const pos = geo.attributes.position;
    const idx = geo.index ? geo.index.array : [...Array(pos.count).keys()];
    for (let i = 0; i < idx.length; i += 3) {
      const a = new THREE.Vector3().fromBufferAttribute(pos, idx[i]).applyMatrix4(matrix);
      const b = new THREE.Vector3().fromBufferAttribute(pos, idx[i + 1]).applyMatrix4(matrix);
      const c = new THREE.Vector3().fromBufferAttribute(pos, idx[i + 2]).applyMatrix4(matrix);
      const area = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
      if (area <= 0) continue;
      total += area;
      tris.push({ a, b, c, area, color, cum: total });
    }
  }
  const out = [];
  for (let k = 0; k < count; k++) {
    const r = Math.random() * total;
    let lo = 0;
    let hi = tris.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tris[mid].cum < r) lo = mid + 1;
      else hi = mid;
    }
    const t = tris[lo];
    let u = Math.random();
    let v = Math.random();
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    const p = t.a.clone().addScaledVector(t.b.clone().sub(t.a), u).addScaledVector(t.c.clone().sub(t.a), v);
    out.push({ p, color: t.color });
  }
  return out;
}

/**
 * Animated DreamSpace Academy logo: assembles from particles, rotates with a
 * light sweep; touched, it bursts into particles and reassembles.
 * Same interface as the other creatures.
 */
export class DSALogo {
  constructor({ scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.kind = 'logo';
    this.hue = 275;
    this.seed = seed;
    this.size = scale;
    this.home = home.clone().add(new THREE.Vector3(0, -0.05, 0));
    this.object = new THREE.Group();
    this.object.position.copy(this.home);
    this.object.scale.setScalar(scale);

    this.mark = new THREE.Group(); // rotating hexagon mark
    this.mark.position.y = 0.5;
    this.text = new THREE.Group(); // lettering, faces each viewer
    this.text.position.y = -0.92;
    this.object.add(this.mark, this.text);
    this.materials = [];

    this.particles = null;
    this.state = 'loading'; // loading -> forming -> idle -> bursting -> forming ...
    this.stateT = 0;
    this.time = seed;
    this.solid = 0;

    new SVGLoader().load(LOGO_URL, (data) => this.build(data), undefined, (e) => console.error('Logo failed to load:', e));
  }

  build(data) {
    // Measure everything unrotated: the mark may already be turning and the
    // lettering may be facing some camera by the time the SVG has loaded.
    const keepYaw = this.mark.rotation.y;
    this.mark.rotation.y = 0;
    this.text.quaternion.identity();
    this.object.updateMatrixWorld(true);
    const markItems = [];
    const textItems = [];
    for (const path of data.paths) {
      const color = path.userData.style.fill;
      const mat = logoMaterial(color);
      this.materials.push(mat);
      for (const shape of SVGLoader.createShapes(path)) {
        // Split the logo: hexagon mark (left) vs lettering (right).
        const xs = shape.getPoints().map((p) => p.x);
        const isMark = Math.max(...xs) < MARK_MAX_X;
        const geo = new THREE.ExtrudeGeometry(shape, { depth: isMark ? 60 : 30, bevelEnabled: false, curveSegments: 1 });
        const mesh = new THREE.Mesh(geo, mat);
        (isMark ? this.mark : this.text).add(mesh);
        (isMark ? markItems : textItems).push({ mesh, geo, color });
      }
    }
    // Fit and centre each part (SVG y points down, so flip it).
    const fit = (group, targetW, targetH) => {
      // Measure the raw meshes (SVG units), independent of where the group sits.
      const box = new THREE.Box3();
      for (const m of group.children) {
        m.geometry.computeBoundingBox();
        box.union(m.geometry.boundingBox);
      }
      const size = box.getSize(new THREE.Vector3());
      const s = Math.min(targetW / size.x, targetH / size.y);
      const c = box.getCenter(new THREE.Vector3());
      for (const m of group.children) {
        m.position.set(-c.x, -c.y, -c.z);
      }
      const inner = new THREE.Group();
      inner.add(...group.children);
      inner.scale.set(s, -s, s);
      group.add(inner);
    };
    fit(this.mark, 1.9, 1.9);
    fit(this.text, 2.45, 0.75);

    // Particle targets sampled over both parts, in object space (still unrotated).
    this.object.updateMatrixWorld(true);
    const inv = this.object.matrixWorld.clone().invert();
    const withMatrix = (items) => items.map(({ mesh, geo, color }) => ({ geo, color, matrix: inv.clone().multiply(mesh.matrixWorld) }));
    const pts = [...samplePoints(withMatrix(markItems), 1100), ...samplePoints(withMatrix(textItems), 500)];
    this.markCount = 1100;
    this.mark.rotation.y = keepYaw;
    this.target = pts.map((q) => q.p);
    const n = pts.length;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const col = new Float32Array(n * 3);
    pts.forEach((q, i) => {
      const c = new THREE.Color(q.color);
      col.set([c.r, c.g, c.b], i * 3);
    });
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const glow = document.createElement('canvas');
    glow.width = glow.height = 64;
    const g = glow.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.4)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    this.particles = new THREE.Points(geo, new THREE.PointsMaterial({
      ...additive, size: 0.07, vertexColors: true, map: new THREE.CanvasTexture(glow), opacity: 1,
    }));
    this.particles.frustumCulled = false;
    this.object.add(this.particles);
    // Swirl start positions + burst directions.
    this.scatter = this.target.map((p, i) => {
      const a = Math.random() * Math.PI * 2;
      const r = 1.2 + Math.random() * 0.6;
      return new THREE.Vector3(Math.cos(a) * r, (Math.random() - 0.5) * 2.6, Math.sin(a) * r);
    });
    this.burstDir = this.target.map(() => new THREE.Vector3().randomDirection().multiplyScalar(0.6 + Math.random() * 0.6));
    this.state = 'forming';
    this.stateT = 0;
  }

  /** Keep the lettering facing whichever pyramid view is being drawn. */
  faceCamera(cam) {
    // Undo any rotation from parents (e.g. the gesture turntable) so the
    // lettering faces this camera in world space.
    const parentQ = this.object.getWorldQuaternion(new THREE.Quaternion()).invert();
    this.text.quaternion.copy(parentQ.multiply(cam.quaternion));
  }

  hitZone() {
    const s = this.size;
    const p = this.object.position;
    return {
      a: p.clone().add(new THREE.Vector3(0, 2.0 * s, 0)),
      b: p.clone().add(new THREE.Vector3(0, -0.9 * s, 0)),
      r: this.state === 'idle' ? 1.0 * s : 0, // can't be touched mid-animation
    };
  }

  hitCenter() {
    return this.object.position.clone();
  }

  /** Touched: burst into particles, then reassemble. */
  startle() {
    if (this.state !== 'idle') return false;
    this.state = 'bursting';
    this.stateT = 0;
    return true;
  }

  update(dt) {
    this.time += dt;
    this.stateT += dt;

    // Idle motion: the mark turns slowly; the whole logo floats gently.
    this.mark.rotation.y += dt * 0.5 * (this.autoSpin ?? 1); // autoSpin 0 = paused by a gesture
    this.object.position.copy(this.home);
    this.object.position.y += 0.04 * Math.sin(this.time * 0.9);
    // Light sweep every ~4 s.
    const sweep = ((this.time * 0.9) % 3.6) * 1.6 - 2.8;
    for (const m of this.materials) m.uniforms.uSweep.value = sweep + this.object.position.x;

    if (!this.particles) return;
    const pos = this.particles.geometry.attributes.position.array;
    const n = this.target.length;
    // Particles live in object space, but the mark rotates: rotate mark targets with it.
    const rot = new THREE.Matrix4().makeRotationY(this.mark.rotation.y);
    const markPos = this.mark.position;
    const tgt = (i) => {
      const t = this.target[i].clone();
      if (i < this.markCount) t.sub(markPos).applyMatrix4(rot).add(markPos);
      return t;
    };

    let pAlpha = 0;
    if (this.state === 'forming') {
      // Swirl in from all around, then the solid logo fades in.
      const k = ease(Math.min(1, this.stateT / 1.8));
      const spin = (1 - k) * 2.5;
      for (let i = 0; i < n; i++) {
        const s = this.scatter[i].clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), spin);
        const p = s.lerp(tgt(i), k);
        pos.set([p.x, p.y, p.z], i * 3);
      }
      this.solid = Math.max(0, (this.stateT - 1.5) / 0.6);
      pAlpha = 1 - Math.max(0, (this.stateT - 1.9) / 0.5);
      if (this.stateT >= 2.4) [this.state, this.stateT, this.solid] = ['idle', 0, 1];
    } else if (this.state === 'bursting') {
      // Explode outward, then fall back into place.
      const out = this.stateT < 0.9 ? ease(this.stateT / 0.9) : 1 - ease(Math.min(1, (this.stateT - 1.4) / 1.4));
      for (let i = 0; i < n; i++) {
        // The lettering sits near the pyramid tip, so it bursts more gently.
        const p = tgt(i).addScaledVector(this.burstDir[i], out * (i < this.markCount ? 0.32 : 0.18));
        pos.set([p.x, p.y, p.z], i * 3);
      }
      this.solid = this.stateT < 0.25 ? 1 - this.stateT / 0.25 : Math.max(0, (this.stateT - 2.5) / 0.4);
      pAlpha = this.stateT < 2.6 ? 1 : 1 - (this.stateT - 2.6) / 0.4;
      if (this.stateT >= 3.0) [this.state, this.stateT, this.solid] = ['idle', 0, 1];
    }
    this.particles.geometry.attributes.position.needsUpdate = true;
    this.particles.material.opacity = Math.max(0, Math.min(1, pAlpha));
    this.particles.visible = this.particles.material.opacity > 0.01;
    const flash = this.state === 'bursting' && this.stateT < 0.3 ? 1.6 : 1;
    for (const m of this.materials) m.uniforms.uOpacity.value = Math.min(1, this.solid) * flash;
  }
}
