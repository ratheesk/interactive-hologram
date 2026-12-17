// Laptop-side: webcam hand tracking + calibration against the phone hologram.
//
// Calibration (camera roughly level with the pyramid, seeing the reflection):
//  1. Probe: light up each of the 4 views; the one the webcam sees brightest is
//     the pyramid face pointing at the laptop.
//  2. Markers: flash a 3x3 grid of dots in that view one at a time, find each
//     in the webcam image, and fit an affine map  webcam px <-> hologram image plane.
//  3. Finger (optional, improves depth): hold a fingertip on a glowing target
//     at the hologram centre so we learn how big your hand looks at that distance.
import { HandLandmarker, FilesetResolver } from '/vendor/mediapipe/vision_bundle.mjs';
import * as M from './calib-math.js';
import { connect } from './net.js';

const $ = (id) => document.getElementById(id);
const video = $('cam');
const overlay = $('overlay');
const octx = overlay.getContext('2d');
const grab = document.createElement('canvas');
const gctx = grab.getContext('2d', { willReadFrequently: true });

const STORE = 'holo-tracker-calib';
let calib = JSON.parse(localStorage.getItem(STORE) || 'null');
let display = null;
let busy = false;
let lastMarkers = [];
let fingersOut = [];
let zones = [];
let targetWaiter = null; // resolves with the phone's calibration-dot position // creature touch zones from the phone: { a, b, r, hit } in world units

const PALM = [0, 5, 9, 13, 17];
const TIP = 8;
const TIPS = [4, 8, 12, 16, 20];
const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

function setStatus(text, kind = '') {
  $('status').textContent = text;
  $('status').className = kind;
}

// ---------------------------------------------------------------- network
const ackWaiters = new Map();
let seq = 0;
const net = connect({
  role: 'tracker',
  onStatus: (ok) => {
    $('net').textContent = ok ? 'server connected' : 'server disconnected';
    if (ok) net.send({ type: 'request-info' });
  },
  onMessage: (msg) => {
    if (msg.type === 'display-info') {
      display = msg;
      $('phone').textContent = `phone ${msg.w}×${msg.h}`;
    }
    if (msg.type === 'calib-ack') ackWaiters.get(msg.i)?.();
    if (msg.type === 'zones') zones = msg.list;
    if (msg.type === 'calib-target-pos') targetWaiter?.(msg.pos);
    if (msg.type === 'debug-record') recordDebug(msg.seconds || 15);
  },
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function showDots(pts, r = 0) {
  const i = ++seq;
  const acked = new Promise((resolve, reject) => {
    ackWaiters.set(i, resolve);
    setTimeout(() => reject(new Error('Phone did not respond — is the hologram page open on the phone?')), 3000);
  });
  net.send({ type: 'calib-marker', i, pts, r });
  await acked;
  ackWaiters.delete(i);
  await sleep(200); // camera exposure + pipeline latency
}

// ---------------------------------------------------------------- frames
const nextFrame = () => new Promise((r) => video.requestVideoFrameCallback(() => r()));

async function captureLum(n = 2) {
  const W = video.videoWidth;
  const H = video.videoHeight;
  grab.width = W;
  grab.height = H;
  const acc = new Float32Array(W * H);
  for (let k = 0; k < n; k++) {
    await nextFrame();
    gctx.drawImage(video, 0, 0);
    const d = gctx.getImageData(0, 0, W, H).data;
    for (let i = 0, j = 0; i < acc.length; i++, j += 4) acc[i] += (0.3 * d[j] + 0.59 * d[j + 1] + 0.11 * d[j + 2]) / n;
  }
  return acc;
}

/**
 * Flash dots twice (off/on/off/on) and keep the per-pixel minimum of the two
 * differences, so that motion elsewhere in the room doesn't look like a dot.
 */
async function measure(pts, r) {
  await showDots([]);
  const off1 = await captureLum();
  await showDots(pts, r);
  const on1 = await captureLum();
  await showDots([]);
  const off2 = await captureLum();
  await showDots(pts, r);
  const on2 = await captureLum();
  const diff = new Float32Array(on1.length);
  for (let i = 0; i < diff.length; i++) diff[i] = Math.max(0, Math.min(on1[i] - off1[i], on2[i] - off2[i]));
  return diff;
}

/** Brightest blob in diff (optionally only inside roi = {x0,y0,x1,y1}). */
function findBlob(diff, roi, radius) {
  const W = video.videoWidth;
  const H = video.videoHeight;
  const r = roi || { x0: 0, y0: 0, x1: W, y1: H };
  let best = 0;
  let bi = -1;
  for (let y = r.y0; y < r.y1; y++) {
    for (let x = r.x0; x < r.x1; x++) {
      const v = diff[y * W + x];
      if (v > best) {
        best = v;
        bi = y * W + x;
      }
    }
  }
  if (best < 10) return null;
  const mx = bi % W;
  const my = Math.floor(bi / W);
  const thr = best * 0.35;
  let sw = 0;
  let sx = 0;
  let sy = 0;
  const box = { x0: mx, y0: my, x1: mx, y1: my };
  for (let y = Math.max(0, my - radius); y < Math.min(H, my + radius); y++) {
    for (let x = Math.max(0, mx - radius); x < Math.min(W, mx + radius); x++) {
      const v = diff[y * W + x] - thr;
      if (v <= 0) continue;
      sw += v;
      sx += v * x;
      sy += v * y;
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x);
      box.y0 = Math.min(box.y0, y);
      box.y1 = Math.max(box.y1, y);
    }
  }
  return { x: sx / sw, y: sy / sw, energy: sw, peak: best, box };
}

// ---------------------------------------------------------------- calibration
async function ensureDisplay() {
  if (display) return;
  net.send({ type: 'request-info' });
  await sleep(800);
  if (!display) throw new Error('No phone connected — open the hologram page on the phone first.');
}

async function calibrate() {
  busy = true;
  $('calibrate').disabled = true;
  lastMarkers = [];
  try {
    await ensureDisplay();
    const { viewPx } = M.worldScale(display);

    // 1. Which face of the pyramid is pointing at the camera?
    const probes = [];
    for (const side of Object.keys(M.SIDES)) {
      setStatus(`Looking for the hologram… (${side} view). Keep hands away.`);
      const c = M.viewCenter(display, side);
      const blob = findBlob(await measure([c], viewPx * 0.42), null, Math.round(video.videoWidth / 6));
      probes.push({ side, blob, energy: blob?.energy || 0 });
    }
    probes.sort((a, b) => b.energy - a.energy);
    const best = probes[0];
    if (!best.blob) throw new Error('Could not see the hologram in the webcam. Make sure the camera can see the pyramid and the room is not too bright.');
    const mode = { kind: 'reflect', side: best.side };

    // Search only around the probed region from now on.
    const b = best.blob.box;
    const pad = Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.6 + 10;
    const roi = {
      x0: Math.max(0, Math.floor(b.x0 - pad)), y0: Math.max(0, Math.floor(b.y0 - pad)),
      x1: Math.min(video.videoWidth, Math.ceil(b.x1 + pad)), y1: Math.min(video.videoHeight, Math.ceil(b.y1 + pad)),
    };
    const blobR = Math.max(6, Math.round((b.x1 - b.x0) * 0.25));

    // 2. Individual markers (3x3 grid inside that view).
    const c = M.viewCenter(display, best.side);
    const grid = [];
    for (const gy of [-0.33, 0, 0.33]) for (const gx of [-0.33, 0, 0.33]) grid.push({ x: c.x + gx * viewPx, y: c.y + gy * viewPx });
    const img = [];
    const plane = [];
    for (let k = 0; k < grid.length; k++) {
      setStatus(`Calibrating ${k + 1}/${grid.length} (${best.side} face)… keep still`);
      const blob = findBlob(await measure([grid[k]], viewPx * 0.08), roi, blobR);
      if (!blob) continue;
      img.push({ x: blob.x, y: blob.y });
      plane.push(M.planeCoords(mode, grid[k]));
    }
    lastMarkers = img;
    if (img.length < 6) throw new Error(`Only found ${img.length}/9 calibration dots. Try dimming the room or moving the laptop closer.`);

    const inv = M.fitAffine(img, plane);
    const fwd = M.fitAffine(plane, img);
    const rms = Math.sqrt(plane.reduce((s, p, i) => {
      const q = fwd(p);
      return s + (q.x - img[i].x) ** 2 + (q.y - img[i].y) ** 2;
    }, 0) / img.length);

    calib = { side: best.side, inv: inv.params, fwd: fwd.params, kc: 1, rms, found: img.length, imgW: video.videoWidth };
    localStorage.setItem(STORE, JSON.stringify(calib));
    setStatus(`Calibrated: ${best.side} face, ${img.length}/9 dots, error ${rms.toFixed(1)} px. Now do the finger step.`, 'ok');
  } catch (e) {
    setStatus(e.message, 'err');
  } finally {
    net.send({ type: 'calib-end' });
    busy = false;
    $('calibrate').disabled = false;
  }
}

async function fingerCalibrate() {
  if (!calib) return setStatus('Run the hologram calibration first.', 'err');
  busy = true;
  $('finger').disabled = true;
  const median = (arr) => [...arr].sort((a, b) => a - b)[Math.floor(arr.length / 2)];
  const LABEL = { top: 'the TOP of', left: 'the LEFT side of', right: 'the RIGHT side of' };
  try {
    const v = viewerDir();
    const samples = [];
    for (const where of ['top', 'left', 'right']) {
      const posMsg = new Promise((resolve, reject) => {
        targetWaiter = resolve;
        setTimeout(() => reject(new Error('Phone did not respond — reload the hologram page on the phone.')), 3000);
      });
      net.send({ type: 'calib-target', on: true, where, viewer: { x: v.x, z: v.z } });
      const T = await posMsg;
      for (let s = 3; s > 0; s--) {
        setStatus(`Touch the glowing dot on ${LABEL[where]} the jellyfish (${samples.length + 1}/3)… ${s}`);
        await sleep(1000);
      }
      setStatus(`Hold still on ${LABEL[where]} the jellyfish…`);
      const xs = [];
      const ys = [];
      const ps = [];
      const t0 = performance.now();
      while (performance.now() - t0 < 1500) {
        await nextFrame();
        const h = lastHands[0];
        if (!h) continue;
        xs.push(h.x);
        ys.push(h.y);
        ps.push(h.ppm);
      }
      if (xs.length < 8) throw new Error('Could not see your hand clearly. Keep your whole hand in view and try again.');
      samples.push({ T, tip: { x: median(xs), y: median(ys) }, ppm: median(ps) });
    }

    // 1. Position offset on the hologram plane (where you touch vs where the dot is).
    const { E1, E2 } = M.planeFrame({ kind: 'reflect', side: calib.side });
    const inv = affine(calib.inv);
    let ox = 0;
    let oy = 0;
    for (const s of samples) {
      const Q = M.worldToPhone(display, s.T);
      const pc = inv(s.tip);
      ox += (M.vec.dot(Q, E1) - pc.x) / samples.length;
      oy += (M.vec.dot(Q, E2) - pc.y) / samples.length;
    }
    // 2. Hand-size scale, so the dots' distance from the camera comes out right.
    const { u } = M.worldScale(display);
    const s0 = M.SIDES[calib.side];
    const D0 = focal() / mapScale();
    const kcs = samples.map((s) => {
      const depth = s.T.x * s0[0] + s.T.z * s0[1]; // toward the camera, world units
      return ((D0 - depth * u) * s.ppm) / (focal() * M.CSS_PX_PER_METER);
    });
    calib.kc = median(kcs);
    calib.off = { x: ox, y: oy };
    localStorage.setItem(STORE, JSON.stringify(calib));
    const offPx = Math.hypot(ox, oy) * mapScale();
    setStatus(`Finger calibrated (offset ${offPx.toFixed(0)} px). Try touching the jellyfish!`, 'ok');
  } catch (e) {
    setStatus(e.message, 'err');
  } finally {
    net.send({ type: 'calib-target', on: false });
    busy = false;
    $('finger').disabled = false;
  }
}

// ---------------------------------------------------------------- mapping
const affine = (p) => (q) => ({ x: p[0] * q.x + p[1] * q.y + p[2], y: p[3] * q.x + p[4] * q.y + p[5] });
/** webcam px per CSS px on the hologram plane */
const mapScale = () => Math.sqrt(Math.abs(calib.fwd[0] * calib.fwd[4] - calib.fwd[1] * calib.fwd[3]));
const focal = () => video.videoWidth / 2 / Math.tan((35 * Math.PI) / 180);

function worldToImage(w) {
  const mode = { kind: 'reflect', side: calib.side };
  const { E1, E2 } = M.planeFrame(mode);
  const Q = M.worldToPhone(display, w);
  return affine(calib.fwd)({ x: M.vec.dot(Q, E1), y: M.vec.dot(Q, E2) });
}

/** Fingertip in webcam px + hand scale -> hologram world point and ray. */
function fingerToWorld(tip, ppm) {
  const mode = { kind: 'reflect', side: calib.side };
  const { E1, E2 } = M.planeFrame(mode);
  const pc = affine(calib.inv)(tip);
  pc.x += calib.off?.x || 0;
  pc.y += calib.off?.y || 0;
  const Q = M.vec.add(M.vec.scale(E1, pc.x), M.vec.scale(E2, pc.y));
  const onPlane = M.phoneToWorld(display, Q);
  const { u } = M.worldScale(display);
  const s = M.SIDES[calib.side];
  const n = { x: s[0], y: 0, z: s[1] }; // toward the camera
  const D0 = focal() / mapScale(); // camera distance to the hologram, CSS px
  const D = (calib.kc * focal() * M.CSS_PX_PER_METER) / ppm;
  // Distance toward the camera (world units), estimated from hand size: only good to
  // ~±1-2 cm, while the whole hologram is ~2 cm. A side viewer sees this axis as
  // left/right, so for them we don't use it: the jellyfish sits at the centre, and
  // touches are judged by height plus the camera's accurate axis.
  const sideViewer = ['left', 'right'].includes($('viewer').value);
  const depth = sideViewer ? 0 : (D0 - D) / u;
  const p = { x: onPlane.x + n.x * depth, y: onPlane.y, z: onPlane.z + n.z * depth };

  // Hit-test along the CAMERA's line of sight: that's the one direction we can't
  // measure well, so the phone compares the finger and the jellyfish only in the
  // two directions the camera sees accurately (across its view, and height).
  // For a side viewer those are "in front of/behind the jellyfish" and height.
  const o = { x: p.x + n.x * 20, y: p.y, z: p.z + n.z * 20 };
  return { p, o, d: { x: -n.x, y: 0, z: -n.z }, depth, viewerDepth: depth, sideViewer };
}

/** World direction from the hologram centre toward the person watching. */
function viewerDir() {
  const s = M.SIDES[calib.side]; // toward the camera, in phone (x, y)
  const rel = $('viewer').value;
  const v = {
    same: [s[0], s[1]],
    opposite: [-s[0], -s[1]],
    right: [s[1], -s[0]], // the camera's right, looking at the pyramid
    left: [-s[1], s[0]],
  }[rel];
  return { x: v[0], z: v[1] }; // phone y -> world z
}

// ---------------------------------------------------------------- hands
let hands;
let lastHands = [];
const smooth = [];

async function initHands() {
  const vision = await FilesetResolver.forVisionTasks('/vendor/mediapipe/wasm');
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: '/models/hand_landmarker.task', delegate },
    runningMode: 'VIDEO',
    numHands: 2,
    // Lower than the 0.5 defaults: hands reaching into the pyramid are often
    // partly hidden or seen edge-on, and we'd rather keep tracking them.
    minHandDetectionConfidence: 0.3,
    minHandPresenceConfidence: 0.3,
    minTrackingConfidence: 0.3,
  });
  try {
    hands = await HandLandmarker.createFromOptions(vision, opts('GPU'));
  } catch {
    hands = await HandLandmarker.createFromOptions(vision, opts('CPU'));
  }
}

function rms(points) {
  const mx = points.reduce((s, p) => s + p[0], 0) / points.length;
  const my = points.reduce((s, p) => s + p[1], 0) / points.length;
  return Math.sqrt(points.reduce((s, p) => s + (p[0] - mx) ** 2 + (p[1] - my) ** 2, 0) / points.length);
}

function processHands(res) {
  const W = video.videoWidth;
  const H = video.videoHeight;
  lastHands = res.landmarks.map((lm, i) => {
    const wl = res.worldLandmarks[i];
    const imgSpread = rms(PALM.map((k) => [lm[k].x * W, lm[k].y * H]));
    const worldSpread = rms(PALM.map((k) => [wl[k].x, wl[k].y]));
    // Use whichever fingertip is closest to the hologram (people poke with any finger).
    let tip = TIP;
    if (calib && display) {
      const c = worldToImage({ x: 0, y: 0, z: 0 });
      let best = Infinity;
      for (const k of TIPS) {
        const dd = Math.hypot(lm[k].x * W - c.x, lm[k].y * H - c.y);
        if (dd < best) {
          best = dd;
          tip = k;
        }
      }
    }
    // MediaPipe's tip point sits a little inside the finger: push it out along
    // the last finger bone so it lands on the actual end of the finger.
    const ext = 0.4;
    const raw = {
      x: (lm[tip].x + (lm[tip].x - lm[tip - 1].x) * ext) * W,
      y: (lm[tip].y + (lm[tip].y - lm[tip - 1].y) * ext) * H,
      ppm: imgSpread / worldSpread,
    };
    const prev = smooth[i];
    // Reset smoothing if the chosen fingertip jumped (switched finger).
    if (prev && Math.hypot(prev.x - raw.x, prev.y - raw.y) > 80) smooth[i] = null;
    const s = smooth[i]
      ? { x: prev.x + (raw.x - prev.x) * 0.6, y: prev.y + (raw.y - prev.y) * 0.6, ppm: prev.ppm + (raw.ppm - prev.ppm) * 0.25 }
      : raw;
    smooth[i] = s;
    return { ...s, lm };
  });
  smooth.length = lastHands.length;

  if (!calib || !display || busy) {
    fingersOut = [];
    return;
  }
  const gate = Number($('gate').value);
  fingersOut = lastHands.map((h) => {
    const f = fingerToWorld(h, h.ppm);
    // The hand-size depth gate only applies when depth is estimated at all.
    return { ...f, near: f.sideViewer || Math.abs(f.depth) < gate };
  });
  net.send({ type: 'fingers', list: fingersOut.map(({ p, o, d, near }) => ({ p, o, d, near })) });
}

// ---------------------------------------------------------------- drawing
function draw() {
  const W = overlay.width;
  octx.clearRect(0, 0, W, overlay.height);
  octx.lineWidth = 2;

  if (calib && display) {
    // Outline of the hologram view as the camera sees it, and its centre target.
    const half = Math.tan(((M.HOLO_FOV / 2) * Math.PI) / 180) * M.HOLO_DIST;
    const s = M.SIDES[calib.side];
    // Lateral world direction across the facing view (phone x -> world x, phone y -> world z).
    const corners = [[-half, -half], [half, -half], [half, half], [-half, half]]
      .map(([a, y]) => worldToImage({ x: -s[1] * a, y, z: s[0] * a }));
    octx.strokeStyle = 'rgba(80, 200, 255, 0.8)';
    octx.beginPath();
    corners.forEach((p, i) => (i ? octx.lineTo(p.x, p.y) : octx.moveTo(p.x, p.y)));
    octx.closePath();
    octx.stroke();
    // Touch zones (capsules) of each creature, as the camera sees them.
    const pxPerUnit = M.worldScale(display).u * mapScale();
    octx.lineCap = 'round';
    for (const z of zones) {
      const a = worldToImage(z.a);
      const b = worldToImage(z.b);
      octx.strokeStyle = z.hit ? 'rgba(60, 255, 140, 0.45)' : 'rgba(80, 200, 255, 0.18)';
      octx.lineWidth = 2 * z.r * pxPerUnit;
      octx.beginPath();
      octx.moveTo(a.x, a.y);
      octx.lineTo(b.x, b.y);
      octx.stroke();
    }
    octx.lineWidth = 2;
  }

  octx.fillStyle = '#ff0';
  for (const m of lastMarkers) octx.fillRect(m.x - 2, m.y - 2, 4, 4);

  lastHands.forEach((h, i) => {
    // Hand skeleton, so you can see how well the hand is being detected.
    const W = video.videoWidth;
    const H = video.videoHeight;
    octx.strokeStyle = 'rgba(255,255,255,0.7)';
    octx.lineWidth = 2;
    octx.beginPath();
    for (const [a, b] of BONES) {
      octx.moveTo(h.lm[a].x * W, h.lm[a].y * H);
      octx.lineTo(h.lm[b].x * W, h.lm[b].y * H);
    }
    octx.stroke();
    const f = fingersOut[i];
    octx.strokeStyle = f ? (f.near ? '#3f8' : '#f84') : '#fff';
    octx.lineWidth = 3;
    octx.beginPath();
    octx.arc(h.x, h.y, 12, 0, Math.PI * 2);
    octx.stroke();
    if (f) {
      octx.fillStyle = octx.strokeStyle;
      octx.font = '16px system-ui';
      octx.fillText(`${f.near ? 'in' : 'out'} (${f.viewerDepth.toFixed(1)})`, h.x + 16, h.y - 10);
    }
  });

  $('calibInfo').textContent = calib
    ? `${calib.side} face · ${calib.found}/9 dots · ${calib.rms.toFixed(1)} px error · finger scale ${calib.kc.toFixed(2)}`
    : 'not calibrated';

  // Hands reach in from above, so the hologram needs headroom in the camera image.
  let warn = '';
  if (calib && display) {
    const c = worldToImage({ x: 0, y: 0, z: 0 });
    if (c.y < video.videoHeight * 0.4) {
      warn = 'The hologram is near the TOP of the camera view, so your hand goes out of frame. '
        + 'Tilt the laptop screen back (or lower the phone) until the hologram is in the lower half, then recalibrate.';
    }
  }
  $('framing').textContent = warn;
  $('framing').hidden = !warn;
}

// ---------------------------------------------------------------- debug recording
/**
 * Saves webcam frames (with the tracking overlay) plus tracking data to the
 * server's ./debug folder, so a session can be inspected afterwards.
 */
let recording = false;
async function recordDebug(seconds = 15) {
  if (recording) return;
  recording = true;
  const id = new Date().toISOString().replace(/[:.]/g, '-');
  const comp = document.createElement('canvas');
  comp.width = video.videoWidth;
  comp.height = video.videoHeight;
  const cctx = comp.getContext('2d');
  const log = [];
  const post = (name, body) => fetch(`/debug/save?name=${name}`, { method: 'POST', body });
  const t0 = performance.now();
  let i = 0;
  try {
    while (performance.now() - t0 < seconds * 1000) {
      const left = Math.ceil(seconds - (performance.now() - t0) / 1000);
      setStatus(`● RECORDING (${left}s) — touch the jellyfish now`, 'err');
      cctx.drawImage(video, 0, 0);
      cctx.drawImage(overlay, 0, 0);
      const blob = await new Promise((r) => comp.toBlob(r, 'image/jpeg', 0.75));
      const frame = `${id}-${String(i).padStart(3, '0')}.jpg`;
      log.push({
        frame,
        t: Math.round(performance.now() - t0),
        viewer: $('viewer').value,
        gate: Number($('gate').value),
        hands: lastHands.map((h) => ({ x: Math.round(h.x), y: Math.round(h.y), ppm: Math.round(h.ppm) })),
        fingers: fingersOut.map((f) => ({ p: f.p, depth: f.depth, viewerDepth: f.viewerDepth, near: f.near })),
        zones,
      });
      await post(frame, blob);
      i++;
      await sleep(350);
    }
    await post(`${id}-log.json`, JSON.stringify({ calib, display, log }, null, 1));
    setStatus(`Saved ${i} debug frames (${id}).`, 'ok');
  } catch (e) {
    setStatus(`Debug recording failed: ${e.message}`, 'err');
  } finally {
    recording = false;
  }
}

// ---------------------------------------------------------------- main
async function main() {
  setStatus('Starting webcam…');
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  video.srcObject = stream;
  await video.play();
  overlay.width = video.videoWidth;
  overlay.height = video.videoHeight;

  setStatus('Loading hand tracker…');
  await initHands();
  setStatus(calib ? 'Ready. Re-calibrate if you moved the phone or laptop.' : 'Ready. Place the phone + pyramid where the webcam can see it, then press Calibrate.');

  let lastTime = -1;
  (function loop() {
    if (video.currentTime !== lastTime) {
      lastTime = video.currentTime;
      processHands(hands.detectForVideo(video, performance.now()));
    }
    draw();
    requestAnimationFrame(loop);
  })();
}

$('calibrate').addEventListener('click', calibrate);
$('finger').addEventListener('click', fingerCalibrate);
$('record').addEventListener('click', () => recordDebug(15));
$('gate').addEventListener('input', () => ($('gateVal').textContent = $('gate').value));
$('viewer').value = localStorage.getItem('holo-viewer') || 'opposite';
$('viewer').addEventListener('change', () => localStorage.setItem('holo-viewer', $('viewer').value));
main().catch((e) => setStatus(`Error: ${e.message}`, 'err'));
