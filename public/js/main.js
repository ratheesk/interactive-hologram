import * as THREE from 'three';
import { HologramRenderer } from './hologram.js';
import { getGlowTexture } from './butterfly.js';
import { Jellyfish } from './jellyfish.js';
import { Octopus } from './octopus.js';
import { ChristmasTree } from './tree.js';
import { Heart } from './heart.js';
import { JetEngine } from './engine.js';
import { DSALogo } from './logo.js';
import { Molecules } from './molecules.js';
import { SolarSystem } from './solar.js';
import { Illusions } from './illusions.js';
import { Anatomy } from './anatomy.js';
import { Particles } from './particles.js';
import { connect } from './net.js';

const scene = new THREE.Scene();
const holo = new HologramRenderer(document.getElementById('holo'), scene);
// Before each pyramid view is drawn, let creatures turn text toward that view.
holo.onBeforeView = (cam) => {
  for (const c of creatures) c.faceCamera?.(cam);
  tipFloorToward(cam);
};
const particles = new Particles();
scene.add(particles.object);
const ink = new Particles(500, { size: 0.5, drag: 1.9 }); // octopus ink clouds
scene.add(ink.object);
const snow = new Particles(700, { size: 0.08, drag: 0 }); // Christmas-tree snowfall (no drag: steady fall)
scene.add(snow.object);
let snowTime = 0; // seconds of snowfall left

/** Spawn falling snowflakes across the top of the hologram while it's snowing. */
let snowCarry = 0;
function snowfall(dt) {
  if (snowTime <= 0) return;
  snowTime -= dt;
  snowCarry += dt * 55; // flakes per second
  const p = new THREE.Vector3();
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  for (; snowCarry >= 1; snowCarry--) {
    p.set((Math.random() - 0.5) * 2.3, 1.3, (Math.random() - 0.5) * 2.3);
    v.set((Math.random() - 0.5) * 0.16, -(0.4 + Math.random() * 0.3), (Math.random() - 0.5) * 0.16);
    c.setHSL(0.58, 0.5, 0.82 + Math.random() * 0.18);
    snow.spawn(p, v, c, 6);
  }
}

// ---- Creatures (hover at fixed spots so they're easy to touch) -----------
const KINDS = {
  tree: { make: (o) => new ChristmasTree(o), hues: [130, 140, 120, 150] },
  heart: { make: (o) => new Heart(o), hues: [350, 350, 350, 350] },
  engine: { make: (o) => new JetEngine(o), hues: [195, 195, 195, 195] },
  logo: { make: (o) => new DSALogo(o), hues: [275, 275, 275, 275] },
  anatomy: { make: (o) => new Anatomy(o), hues: [190, 190, 190, 190] },
  molecules: { make: (o) => new Molecules(o), hues: [200, 200, 200, 200] },
  solar: { make: (o) => new SolarSystem(o), hues: [40, 40, 40, 40] },
  illusions: { make: (o) => new Illusions(o), hues: [200, 200, 200, 200] },
  octopus: { make: (o) => new Octopus(o), hues: [290, 330, 260, 20] },
  jellyfish: { make: (o) => new Jellyfish(o), hues: [190, 300, 160, 45] },
};
let kind = KINDS[localStorage.getItem('holo-creature')] ? localStorage.getItem('holo-creature') : 'anatomy';
const HOME_Y = 0.2;
// [x, z] home positions and scale for 1..4 jellyfish
const LAYOUTS = [
  { scale: 1, spots: [[0, 0]] },
  { scale: 0.65, spots: [[-0.85, 0], [0.85, 0]] },
  { scale: 0.55, spots: [[0, -0.8], [-0.8, 0.5], [0.8, 0.5]] },
  { scale: 0.5, spots: [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]] },
];
const creatures = [];
// Turntable the creatures stand on: a fist gesture turns it; auto-rotation can pause.
const turntable = new THREE.Group();
// Zoom group (outermost): scales the scene about a chosen world point.
const zoomer = new THREE.Group();
zoomer.add(turntable);
// Pan group (outermost): ✊✊ slides everything sideways; zoom/turn work inside it.
const panner = new THREE.Group();
panner.add(zoomer);
scene.add(panner);
const panTarget = new THREE.Vector3();
let autoSpin = 1;
const zoomTarget = { s: 1, pos: new THREE.Vector3() }; // zoomer eases toward this

// Glowing checkerboard floor under the scene (fading outwards). It
// turns and zooms with the scene, giving the eye a depth reference so the image
// reads as floating in space (a tip from Pepper's-ghost display guides).
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(1.9, 1.9).rotateX(-Math.PI / 2),
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vP;
      void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vP;
      // Checkerboard floor: straight grid lines converge in perspective, which
      // the eye reads as depth. Lines are anti-aliased (width in screen pixels)
      // so they don't shimmer when seen almost edge-on.
      float line(float v) { float d = abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1e-4); return 1.0 - min(d / 1.8, 1.0); }
      void main() {
        vec2 t = vP / 0.3; // tile size
        float g = max(line(t.x), line(t.y));
        float checker = mod(floor(t.x) + floor(t.y), 2.0) * 0.12; // alternate tiles glow faintly
        float edge = max(abs(vP.x), abs(vP.y));
        float fade = smoothstep(0.95, 0.45, edge);
        gl_FragColor = vec4(vec3(0.3, 0.75, 1.0) * (g * 0.8 + checker) * fade, 1.0);
      }`,
  })
);
// Small and raised: it must fit inside each view (the bottom edge and the inner
// corners, where neighbouring views overlap, would cut a bigger one off).
// Each view's camera looks almost straight across, which would show the floor
// edge-on. So per view, the floor is tipped toward that view's camera (as if
// looking down on it): every face sees the checkerboard recede in perspective.
const floorHolder = new THREE.Group(); // tipped per view (not turned)
floorHolder.position.y = -0.85; // just under the scenes, so they float above it
floorHolder.add(floor);
zoomer.add(floorHolder);
const FLOOR_TIP = 28 * (Math.PI / 180);
function tipFloorToward(cam) {
  const toCam = new THREE.Vector3(cam.position.x, 0, cam.position.z).normalize();
  const normal = new THREE.Vector3(0, Math.cos(FLOOR_TIP), 0).addScaledVector(toCam, Math.sin(FLOOR_TIP));
  floorHolder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
  floor.rotation.y = turntable.rotation.y; // still turns with the model
}
const zoomFocus = new THREE.Vector3(); // the spot last zoomed into (world)

/**
 * ✊ Turn by `delta` about the vertical axis through the zoomed spot, so that
 * spot stays in view (when not zoomed, that's the centre: a plain turn).
 * World point = zoomer.pos + s * R(turn) * x, so turning about the focus f
 * means pos' = f + R(delta) * (pos - f).
 */
function turnBy(delta) {
  turntable.rotation.y += delta;
  const pivot = (v) => v.sub(zoomFocus).applyAxisAngle(THREE.Object3D.DEFAULT_UP, delta).add(zoomFocus);
  pivot(zoomTarget.pos);
  pivot(zoomer.position); // also the eased position, so there's no swing while it catches up
}

/** Zoom by `factor` about world point `p` (that point stays where it is). */
function zoomAt(factor, p) {
  const s = Math.max(1, Math.min(4, zoomTarget.s * factor));
  const k = s / zoomTarget.s;
  if (s <= 1.001) {
    zoomTarget.pos.set(0, 0, 0); // fully out: back to centre
    zoomFocus.set(0, 0, 0);
  } else {
    zoomTarget.pos.sub(p).multiplyScalar(k).add(p);
    zoomFocus.copy(p);
  }
  zoomTarget.s = s;
}
/** ✌✌ / Reset button: zoom, slide and turn back to the start; auto-rotation on. */
function resetView() {
  zoomTarget.s = 1;
  zoomTarget.pos.set(0, 0, 0);
  zoomFocus.set(0, 0, 0);
  panTarget.set(0, 0, 0);
  turntable.rotation.y = 0;
  autoSpin = 1;
  for (const c of creatures) {
    c.autoSpin = autoSpin;
    c.resetView?.(); // e.g. anatomy: back from an organ to the whole body
  }
}

function setCreatureCount(n, force = false) {
  n = Math.max(1, Math.min(LAYOUTS.length, n));
  if (creatures.length === n && !force) return;
  while (creatures.length) turntable.remove(creatures.pop().object);
  const { scale, spots } = LAYOUTS[n - 1];
  spots.forEach(([x, z], i) => {
    const j = KINDS[kind].make({ hue: KINDS[kind].hues[i], scale, home: new THREE.Vector3(x, HOME_Y, z) });
    j.autoSpin = autoSpin;
    creatures.push(j);
    turntable.add(j.object);
  });
}

// ---- Interaction (tap-to-test, control page, and hand tracking) ---------
/**
 * A creature's touch zones. Most have one (hitZone); some, like the anatomy
 * model, have one per part (hitZones) with an id saying which part it is.
 */
function zonesOf(c) {
  if (c.hitZones) return c.hitZones(); // already in world space
  return [{ ...turntableZone(c.hitZone()), id: null }];
}

/** A creature's hitZone() is relative to the turntable: apply its turn and zoom. */
function turntableZone(z) {
  turntable.updateWorldMatrix(true, false);
  const m = turntable.matrixWorld;
  return { a: z.a.clone().applyMatrix4(m), b: z.b.clone().applyMatrix4(m), r: z.r * zoomer.scale.x };
}

/** A fingertip touched the hologram volume at world point p. */
function touch(p) {
  if (!creatures[0].object.visible) return;
  const point = new THREE.Vector3(p.x, p.y, p.z);
  const zoneDist = (z) => new THREE.Line3(z.a, z.b).closestPointToPoint(point, true, new THREE.Vector3()).distanceTo(point) - z.r;
  let best = null;
  for (const c of creatures) {
    for (const z of zonesOf(c)) {
      const d = zoneDist(z);
      if (!best || d < best.d) best = { c, z, d };
    }
  }
  if (!best) return;
  const nearest = best.c;
  const dist = (c) => Math.min(...zonesOf(c).map(zoneDist));
  if (['octopus', 'tree', 'heart', 'engine', 'logo', 'anatomy', 'molecules', 'solar', 'illusions'].includes(nearest.kind)) {
    if (best.d < 0.4) react(nearest, point, best.z.id);
    return;
  }
  particles.burst(point, nearest.hue);
  for (const c of creatures) if (dist(c) < 0.4) c.startle(point);
}

/** A creature's reaction to a touch: the octopus inks and hides, others sparkle. */
function react(c, point, zoneId = null) {
  if (c.kind === 'anatomy' || c.kind === 'molecules' || c.kind === 'solar') {
    c.startle(point, zoneId); // which organ was touched
    return;
  }
  if (c.kind === 'logo') {
    c.startle(point);
    return;
  }
  if (c.kind === 'engine') {
    c.startle(point);
    return;
  }
  if (c.kind === 'heart') {
    c.startle(point);
    return;
  }
  if (c.kind === 'tree') {
    c.startle(point);
    snowTime = Math.max(snowTime, 5); // let it snow!
    return;
  }
  if (c.kind === 'octopus') {
    if (c.startle(point)) ink.ink(c.inkPoint(), c.hue - 5);
    return;
  }
  particles.burst(point, c.hue);
  c.startle(point);
}

/** A creature was hit by a finger at `point`. */
function hit(c, point, zoneId = null) {
  if (calibrating) return; // don't react while the user is touching calibration dots
  react(c, point, zoneId);
}

/**
 * Closest approach between a ray (o, unit d) and a segment a-b.
 * Returns the distance and the point on the ray, found by sampling the segment.
 */
function rayToSegment(o, d, a, b) {
  let best = { dist: Infinity, point: null };
  const q = new THREE.Vector3();
  for (let i = 0; i <= 16; i++) {
    q.lerpVectors(a, b, i / 16);
    const onRay = o.clone().addScaledVector(d, q.clone().sub(o).dot(d));
    const dist = onRay.distanceTo(q);
    if (dist < best.dist) best = { dist, point: onRay };
  }
  return best;
}

// ---- Settings (persisted on this device) ---------------------------------
const STORE = 'holo-settings';
Object.assign(holo.settings, JSON.parse(localStorage.getItem(STORE) || '{}'), { guides: false });
let count = Number(localStorage.getItem('holo-count')) || 1;
setCreatureCount(count);

const panel = document.getElementById('panel');
const inputs = panel.querySelectorAll('[data-setting]');
function syncInputs() {
  for (const el of inputs) {
    const key = el.dataset.setting;
    if (el.type === 'checkbox') el.checked = holo.settings[key];
    else el.value = holo.settings[key];
  }
  document.getElementById('count').value = count;
}
let sendInfo = () => {};
function applySettings() {
  holo.layout();
  sendInfo();
  localStorage.setItem(STORE, JSON.stringify(holo.settings));
  localStorage.setItem('holo-count', count);
}
for (const el of inputs) {
  el.addEventListener('input', () => {
    holo.settings[el.dataset.setting] = el.type === 'checkbox' ? el.checked : Number(el.value);
    applySettings();
  });
}
const kindSel = document.getElementById('kind');
kindSel.value = kind;
kindSel.addEventListener('change', () => {
  kind = kindSel.value;
  localStorage.setItem('holo-creature', kind);
  setCreatureCount(count, true);
});
document.getElementById('count').addEventListener('input', (e) => {
  count = Number(e.target.value);
  setCreatureCount(count);
  applySettings();
});
syncInputs();
holo.layout();

// Panel shows guides while open; hides itself so it doesn't show in the pyramid.
const gear = document.getElementById('gear');
function openPanel(open) {
  panel.hidden = !open;
  holo.settings.guides = open;
  holo.layout();
}
gear.addEventListener('click', (e) => {
  e.stopPropagation();
  openPanel(panel.hidden);
});
document.getElementById('close').addEventListener('click', () => openPanel(false));
document.getElementById('fullscreen').addEventListener('click', async () => {
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch {
    /* iOS Safari: use "Add to Home Screen" instead */
  }
  openPanel(false);
});

// Fade the gear icon out after a few seconds of no input.
let idleTimer;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => panel.hidden && document.body.classList.add('idle'), 3000);
}
['pointerdown', 'pointermove'].forEach((ev) => window.addEventListener(ev, wake));
wake();

// Tap anywhere on the hologram = test touch on a random jellyfish.
document.getElementById('holo').addEventListener('pointerdown', () => {
  if (!panel.hidden) return;
  const b = creatures[Math.floor(Math.random() * creatures.length)];
  const p = b.hitCenter();
  touch({ x: p.x + (Math.random() - 0.5) * 0.4, y: p.y, z: p.z + (Math.random() - 0.5) * 0.4 });
});

// Keep the screen awake where supported (needs HTTPS or localhost).
navigator.wakeLock?.request('screen').catch(() => {});

// ---- Fingers from the laptop hand tracker --------------------------------
// Each finger is a ray from the webcam through the fingertip (world coords), plus
// an estimated fingertip point. The ray is accurate; the depth along it is rough,
// so hits are tested against the ray and `near` gates out hands far from the pyramid.
const cursors = [0, 1].map(() => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: getGlowTexture(), color: 0xaaf0ff, transparent: true,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  s.scale.setScalar(0.5);
  s.visible = false;
  scene.add(s);
  return s;
});
let fingers = [];
let fingersAt = 0;
const lastHit = new Map(); // creature -> time

function handleFingers(list) {
  fingers = list;
  fingersAt = performance.now();
}

function updateFingers() {
  if (performance.now() - fingersAt > 400) fingers = [];
  cursors.forEach((c, i) => {
    const f = fingers[i];
    c.visible = !!f?.near;
    if (c.visible) c.position.lerp(new THREE.Vector3(f.p.x, f.p.y, f.p.z), 0.5);
  });
  const now = performance.now();
  for (const c of creatures) {
    let inside = null;
    let insideZone = null;
    let bestRatio = Infinity; // pick the zone the finger is most centred in
    for (const z of zonesOf(c)) {
      for (const f of fingers) {
        if (!f.near) continue;
        let dist;
        let point;
        if (f.exact) {
          // Two cameras: a real 3D fingertip, so test the point itself.
          point = new THREE.Vector3(f.p.x, f.p.y, f.p.z);
          dist = new THREE.Line3(z.a, z.b).closestPointToPoint(point, true, new THREE.Vector3()).distanceTo(point);
        } else {
          // One camera: the fingertip is only known along a ray.
          const o = new THREE.Vector3(f.o.x, f.o.y, f.o.z);
          const d = new THREE.Vector3(f.d.x, f.d.y, f.d.z).normalize();
          ({ dist, point } = rayToSegment(o, d, z.a, z.b));
        }
        if (dist < z.r && dist / z.r < bestRatio) {
          bestRatio = dist / z.r;
          inside = point;
          insideZone = z;
        }
      }
    }
    // Require the finger to stay inside briefly, so one jittery frame isn't a touch.
    if (!inside) {
      insideSince.delete(c);
      continue;
    }
    if (!insideSince.has(c)) insideSince.set(c, now);
    if (now - insideSince.get(c) >= 80 && now - (lastHit.get(c) || 0) > 600) {
      lastHit.set(c, now);
      hit(c, inside, insideZone?.id ?? null);
    }
  }
}
const insideSince = new Map(); // creature -> time the finger entered its zone

// ---- Gesture pointer (mid-air control from the laptop tracker) ------------
// A glowing ring that follows the user's pointing finger; a pinch clicks.
const pointer = new THREE.Sprite(new THREE.SpriteMaterial({
  map: (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.strokeStyle = '#ffffff';
    g.lineWidth = 10;
    g.shadowColor = '#7fe8ff';
    g.shadowBlur = 16;
    g.beginPath();
    g.arc(64, 64, 40, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(64, 64, 8, 0, Math.PI * 2);
    g.fill();
    return new THREE.CanvasTexture(c);
  })(),
  color: 0x9ff0ff, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, opacity: 0,
}));
pointer.renderOrder = 10;
pointer.scale.setScalar(0.4);
scene.add(pointer);
let pointerMsg = { on: false };
let pointerAt = 0;

function handlePointer(msg) {
  pointerMsg = msg;
  pointerAt = performance.now();
  if (msg.on && msg.p) pointer.position.lerp(new THREE.Vector3(msg.p.x, msg.p.y, msg.p.z), 0.6);
}

function updatePointer(dt) {
  const show = pointerMsg.on && performance.now() - pointerAt < 600;
  const target = show ? 1 : 0;
  pointer.material.opacity += (target - pointer.material.opacity) * Math.min(1, dt * 8);
  const size = pointerMsg.pinch ? 0.28 : 0.4;
  pointer.scale.setScalar(pointer.scale.x + (size - pointer.scale.x) * Math.min(1, dt * 12));
  pointer.material.color.set(pointerMsg.pinch ? 0xffdd55 : 0x9ff0ff);
}

/** A pinch click along the viewer's line of sight: hit whatever's under the pointer. */
function handleClick(msg) {
  if (calibrating) return;
  const p = new THREE.Vector3(msg.p.x, msg.p.y, msg.p.z);
  particles.burst(p, 195, 26); // ripple where you clicked
  const o = new THREE.Vector3(msg.o.x, msg.o.y, msg.o.z);
  const d = new THREE.Vector3(msg.d.x, msg.d.y, msg.d.z).normalize();
  let best = null;
  for (const c of creatures) {
    for (const z of zonesOf(c)) {
      const { dist, point } = rayToSegment(o, d, z.a, z.b);
      if (dist < z.r && (!best || dist / z.r < best.ratio)) best = { c, z, point, ratio: dist / z.r };
    }
  }
  if (best) react(best.c, best.point, best.z.id);
}

// ---- Calibration mode (driven by the laptop tracker) ---------------------
const calibEl = document.getElementById('calib');
// Finger-calibration target: one virtual pyramid shaped and oriented exactly like
// the physical plastic pyramid (point down, square top, 45° sides parallel to the
// real ones), but smaller so there's a gap between them. Its top corners sit just
// inside the real pyramid's opening, where a fingertip can reach them, and line up
// visually with the real edges. One point at a time lights up to be touched.
const CAL_APEX_Y = 0; // world y of the inner pyramid's point
const CAL_TOP_Y = 1.1; // world y of its square top
const CAL_HALF = CAL_TOP_Y - CAL_APEX_Y; // 45° sides: half-width = height
const target = new THREE.Group();
const targetMark = new THREE.Group();
{
  const c = (x, z) => new THREE.Vector3(x * CAL_HALF, CAL_TOP_Y, z * CAL_HALF);
  const top = [c(-1, -1), c(1, -1), c(1, 1), c(-1, 1)];
  const apex = new THREE.Vector3(0, CAL_APEX_Y, 0);
  const pts = [];
  for (let i = 0; i < 4; i++) pts.push(top[i], top[(i + 1) % 4], top[i], apex);
  target.add(new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: 0x66ddff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending }),
  ));
  // Faint corner dots so all touch points are visible at once.
  for (const p of top) {
    const d = new THREE.Sprite(new THREE.SpriteMaterial({
      map: getGlowTexture(), color: 0x3388aa, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    d.scale.setScalar(0.2);
    d.position.copy(p);
    target.add(d);
  }
  // The point to touch right now: bright pulsing spark.
  const spark = new THREE.Sprite(new THREE.SpriteMaterial({
    map: getGlowTexture(), color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  spark.scale.setScalar(0.35);
  targetMark.add(spark);
  target.add(targetMark);
}
target.visible = false;
scene.add(target);

/** Show white dots at the given screen points (CSS px from centre) on black. */
function calibMarker(msg) {
  calibEl.hidden = false;
  const cx = window.innerWidth / 2;
  const cy = window.innerHeight / 2;
  calibEl.replaceChildren(...msg.pts.map((p) => {
    const d = document.createElement('div');
    d.className = 'calib-dot';
    Object.assign(d.style, {
      left: `${cx + p.x - msg.r}px`, top: `${cy + p.y - msg.r}px`, width: `${2 * msg.r}px`, height: `${2 * msg.r}px`,
      background: msg.color || '#fff', // the tracker picks the colour that stands out most
    });
    return d;
  }));
  // Ack once the dots have actually been painted.
  requestAnimationFrame(() => requestAnimationFrame(() => net.send({ type: 'calib-ack', i: msg.i })));
}

/**
 * Finger calibration: show the inner pyramid and light up one point on it —
 * the middle of its top's left or right edge (as the viewer sees them), the
 * centre of the top, or its bottom point. `viewer` is the world direction {x, z}
 * from the hologram toward the person watching. Replies with the point's
 * world position. The jellyfish are hidden meanwhile.
 */
let calibrating = false;
function calibTarget(msg) {
  calibEl.hidden = true;
  calibrating = !!msg.on;
  target.visible = calibrating;
  for (const c of creatures) c.object.visible = !calibrating;
  if (!calibrating) return;
  const front = new THREE.Vector3(msg.viewer?.x ?? 0, 0, msg.viewer?.z ?? 1);
  const right = new THREE.Vector3(front.z, 0, -front.x); // viewer's right
  // Only points the viewer can tell apart: a Pepper's-ghost face shows a flat
  // image, so points differing only in depth (e.g. front vs back corners) look
  // identical. These all lie in the plane facing the viewer.
  const pos = new THREE.Vector3(0, CAL_TOP_Y, 0);
  if (msg.where === 'left') pos.addScaledVector(right, -CAL_HALF);
  if (msg.where === 'right') pos.addScaledVector(right, CAL_HALF);
  if (msg.where === 'apex') pos.y = CAL_APEX_Y;
  targetMark.position.copy(pos);
  net.send({ type: 'calib-target-pos', where: msg.where, pos: { x: pos.x, y: pos.y, z: pos.z } });
}

function calibEnd() {
  calibEl.hidden = true;
  calibTarget({ on: false });
}

// ---- Network: events from the laptop (control page / hand tracker) -------
const statusDot = document.getElementById('status');
function displayInfo() {
  return {
    type: 'display-info', w: window.innerWidth, h: window.innerHeight,
    size: holo.settings.size, gap: holo.settings.gap,
  };
}
// `?preview` = offline preview: never joins the network, so it can't answer
// calibration or overwrite the real phone's screen info on the tracker.
const preview = new URLSearchParams(location.search).has('preview');
// Offline preview only: expose the scene for automated screenshots.
if (preview) window.holoDebug = { creatures };
const net = preview ? { send() {} } : connect({
  role: 'display',
  onStatus: (ok) => {
    statusDot.classList.toggle('ok', ok);
    if (ok) net.send(displayInfo());
  },
  onMessage: (msg) => {
    if (msg.type === 'touch') touch(msg);
    if (msg.type === 'fingers') handleFingers(msg.list);
    if (msg.type === 'pointer') handlePointer(msg);
    if (msg.type === 'click') handleClick(msg);
    if (msg.type === 'rotate') turnBy(msg.delta); // ✊ grab & turn (about the zoomed spot)
    if (msg.type === 'reset') resetView();
    if (msg.type === 'pan' && !calibrating) {
      // ✊✊ slide sideways (kept within the view).
      panTarget.x = Math.max(-1.6, Math.min(1.6, panTarget.x + msg.d.x));
      panTarget.z = Math.max(-1.6, Math.min(1.6, panTarget.z + msg.d.z));
    }
    if (msg.type === 'zoom' && !calibrating) {
      // Zoom about the pointed spot, in the pan group's coordinates.
      zoomAt(msg.factor, new THREE.Vector3(msg.p.x, msg.p.y, msg.p.z).sub(panner.position)); // left ✊/✌ + right pinch
      particles.burst(new THREE.Vector3(msg.p.x, msg.p.y, msg.p.z), msg.factor > 1 ? 150 : 30, 20);
    }
    if (msg.type === 'spin') {
      // Pause (after letting go) or resume (✌) the creatures' own rotation.
      autoSpin = msg.auto ? 1 : 0;
      for (const c of creatures) c.autoSpin = autoSpin;
    }
    if (msg.type === 'request-info') net.send(displayInfo());
    if (msg.type === 'calib-marker') calibMarker(msg);
    if (msg.type === 'calib-target') calibTarget(msg);
    if (msg.type === 'calib-end') calibEnd();
    if (msg.type === 'count') {
      count = msg.count;
      setCreatureCount(count);
      syncInputs();
      applySettings();
    }
  },
});
sendInfo = () => net.send(displayInfo());
// `?preview&calib` shows the finger-calibration pyramid (for checking how it looks).
if (preview && new URLSearchParams(location.search).has('calib')) calibTarget({ on: true, where: 'left' });

// Share touch zones with the tracker so it can draw them over the webcam view.
const v3 = (v) => ({ x: v.x, y: v.y, z: v.z });
setInterval(() => {
  const now = performance.now();
  net.send({
    type: 'zones',
    list: creatures.map((c) => {
      const z = turntableZone(c.hitZone());
      return { a: v3(z.a), b: v3(z.b), r: z.r, hit: now - (lastHit.get(c) || 0) < 500 };
    }),
  });
}, 200);
window.addEventListener('resize', () => sendInfo());

// ---- Loop ----------------------------------------------------------------
const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  for (const b of creatures) b.update(dt);
  floor.visible = holo.settings.floor !== false;
  const ez = Math.min(1, dt * 6);
  zoomer.scale.setScalar(zoomer.scale.x + (zoomTarget.s - zoomer.scale.x) * ez);
  zoomer.position.lerp(zoomTarget.pos, ez);
  panner.position.lerp(panTarget, Math.min(1, dt * 12));
  updateFingers();
  updatePointer(dt);
  if (target.visible) targetMark.scale.setScalar(0.8 + 0.35 * Math.sin(clock.elapsedTime * 6));
  particles.update(dt);
  ink.update(dt);
  snowfall(dt);
  snow.update(dt);
  holo.render();
  requestAnimationFrame(frame);
}
frame();
