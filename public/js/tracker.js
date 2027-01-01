// Laptop-side: webcam hand tracking + calibration against the phone hologram.
// Supports one or two cameras.
//
// Calibration (each camera roughly level with the pyramid, seeing a reflection):
//  1. Probe: light up each of the 4 views; the one a camera sees brightest is
//     the pyramid face pointing at that camera.
//  2. Markers: flash a 3x3 grid of dots in that view one at a time, find each
//     in the camera image, and fit an affine map  camera px <-> hologram image plane.
//  3. Finger: touch 3 glowing dots on the jellyfish to correct for where the
//     tracked fingertip sits relative to where you actually touch.
//
// Tracking: each camera turns the fingertip into a line through the hologram
// (accurate across its view and in height, unknown along its line of sight).
// With two cameras ~90° apart the lines cross at the fingertip's 3D position.
// With one camera we fall back to a hit test along its line of sight.
import { HandLandmarker, FilesetResolver } from '/vendor/mediapipe/vision_bundle.mjs';
import * as M from './calib-math.js';
import { connect } from './net.js';
import { GestureController } from './gestures.js';

const $ = (id) => document.getElementById(id);

// ---- Camera-feed HUD (same look as the HOLO//TRACK console) ----
const HUD_FONT = "'Chakra Petch', 'Bahnschrift', 'Segoe UI', sans-serif";
const HUD_MONO = "'IBM Plex Mono', 'Cascadia Mono', Consolas, monospace";
const HUD = { green: '#46f5a0', cyan: '#3fe0ff', amber: '#ffb547', yellow: '#ffd84a', ink: '#d4ecf5', muted: '#7f9cab' };
/**
 * A console-style chip on a camera feed: dark glass panel with a notched
 * corner, a coloured accent bar, an optional small tag, then the text.
 * (x, y) is the top-left corner, or the top-centre with align 'center'.
 */
function hudChip(ctx, text, x, y, { size = 28, color = HUD.cyan, tag = '', mono = false, align = 'left' } = {}) {
  ctx.save();
  const h = Math.round(size * 1.7);
  const pad = Math.round(size * 0.6);
  const bar = Math.max(3, Math.round(size * 0.14));
  const cut = Math.round(size * 0.45);
  ctx.font = `500 ${Math.round(size * 0.62)}px ${HUD_MONO}`;
  const tagW = tag ? ctx.measureText(tag).width + pad * 0.8 : 0;
  ctx.font = `${mono ? 500 : 600} ${size}px ${mono ? HUD_MONO : HUD_FONT}`;
  const tw = ctx.measureText(text).width;
  const w = bar + pad + tagW + tw + pad;
  const x0 = align === 'center' ? x - w / 2 : x;
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x0 + w - cut, y);
  ctx.lineTo(x0 + w, y + cut);
  ctx.lineTo(x0 + w, y + h);
  ctx.lineTo(x0, y + h);
  ctx.closePath();
  ctx.fillStyle = 'rgba(3, 10, 15, 0.8)';
  ctx.fill();
  ctx.globalAlpha = 0.55;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = color;
  ctx.fillRect(x0, y, bar, h);
  ctx.textBaseline = 'middle';
  let tx = x0 + bar + pad;
  if (tag) {
    ctx.font = `500 ${Math.round(size * 0.62)}px ${HUD_MONO}`;
    ctx.fillStyle = HUD.muted;
    ctx.fillText(tag, tx, y + h / 2 + 1);
    tx += tagW;
  }
  ctx.font = `${mono ? 500 : 600} ${size}px ${mono ? HUD_MONO : HUD_FONT}`;
  ctx.shadowColor = color;
  ctx.shadowBlur = size * 0.4;
  ctx.fillStyle = color;
  ctx.fillText(text, tx, y + h / 2 + 1);
  ctx.restore();
  return h;
}
const grab = document.createElement('canvas');
const gctx = grab.getContext('2d', { willReadFrequently: true });

const OLD_STORE = 'holo-tracker-calib'; // single-camera calibration from earlier versions
const MAX_CAMS = 3;
const MAX_FIT_PX = 15; // calibrations with a larger fit error are rejected
const PICK_STORE = 'holo-camera-picks'; // labels of the cameras to use
const MODE_STORE = 'holo-camera-modes'; // label -> 'auto' | 'side' | 'overhead'
const camModes = () => JSON.parse(localStorage.getItem(MODE_STORE) || '{}');
const PALM = [0, 5, 9, 13, 17];
const TIPS = [4, 8, 12, 16, 20];
const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

let display = null;
/** CSS px per metre on the hologram screen: sent by a big screen, else a phone's. */
const pxPerMeter = () => display?.pxPerMeter || M.CSS_PX_PER_METER;
let busy = false;
let zones = []; // creature touch zones from the phone: { a, b, r, hit } in world units
let targetWaiter = null; // resolves with the phone's calibration-dot position
let cams = [];
let fused = null; // latest fused 3D fingertip, or null
let fingersOut = []; // what was last sent to the phone
// Per-axis correction of the fused 3D fingertip, learned in finger calibration.
let fuseCorr = JSON.parse(localStorage.getItem('holo-fuse-corr') || 'null');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (arr) => [...arr].sort((a, b) => a - b)[Math.floor(arr.length / 2)];
const affine = (p) => (q) => ({ x: p[0] * q.x + p[1] * q.y + p[2], y: p[3] * q.x + p[4] * q.y + p[5] });

function setStatus(text, kind = '') {
  $('status').textContent = text;
  $('status').className = kind;
}

function rms(points) {
  const mx = points.reduce((s, p) => s + p[0], 0) / points.length;
  const my = points.reduce((s, p) => s + p[1], 0) / points.length;
  return Math.sqrt(points.reduce((s, p) => s + (p[0] - mx) ** 2 + (p[1] - my) ** 2, 0) / points.length);
}

// ---------------------------------------------------------------- one camera
class Cam {
  constructor(index, device) {
    this.index = index;
    this.deviceId = device.deviceId;
    this.label = device.label || `Camera ${index + 1}`;
    this.storeKey = `holo-calib:${this.label}`;
    this.calib = JSON.parse(localStorage.getItem(this.storeKey) || 'null');
    if (!this.calib && index === 0) this.calib = JSON.parse(localStorage.getItem(OLD_STORE) || 'null');

    this.wrap = document.createElement('div');
    this.wrap.className = 'camwrap';
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.overlay = document.createElement('canvas');
    this.octx = this.overlay.getContext('2d');
    this.tag = document.createElement('div');
    this.tag.className = 'camtag';
    this.wrap.append(this.video, this.overlay, this.tag);
    $('cams').append(this.wrap);

    this.hands = null;
    this.lastHands = [];
    this.smooth = [];
    this.markers = [];
    this.single = []; // single-camera finger estimates (fallback)
    this.lastTime = -1;
  }

  async start() {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: this.deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
    this.video.srcObject = stream;
    await this.video.play();
    this.overlay.width = this.video.videoWidth;
    this.overlay.height = this.video.videoHeight;
  }

  save() {
    localStorage.setItem(this.storeKey, JSON.stringify(this.calib));
  }

  clearCalib() {
    this.calib = null;
    localStorage.removeItem(this.storeKey);
  }

  get W() {
    return this.video.videoWidth;
  }

  get H() {
    return this.video.videoHeight;
  }

  nextFrame() {
    return new Promise((r) => this.video.requestVideoFrameCallback(() => r()));
  }

  /** Average of n frames as RGB floats (3 per pixel). */
  async captureRGB(n = 2) {
    const { W, H } = this;
    grab.width = W;
    grab.height = H;
    const acc = new Float32Array(W * H * 3);
    for (let k = 0; k < n; k++) {
      await this.nextFrame();
      gctx.drawImage(this.video, 0, 0);
      const d = gctx.getImageData(0, 0, W, H).data;
      for (let i = 0, j = 0; i < acc.length; i += 3, j += 4) {
        acc[i] += d[j] / n;
        acc[i + 1] += d[j + 1] / n;
        acc[i + 2] += d[j + 2] / n;
      }
    }
    return acc;
  }

  /** Brightest blob in diff (optionally only inside roi = {x0,y0,x1,y1}). */
  findBlob(diff, roi, radius) {
    const { W, H } = this;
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

  // ---- mapping (needs this.calib and display)
  get frame() {
    return M.planeFrame({ kind: 'reflect', side: this.calib.side });
  }

  /** Unit world direction from the hologram toward this camera (horizontal). */
  get toward() {
    const s = M.SIDES[this.calib.side];
    return { x: s[0], y: 0, z: s[1] };
  }

  /** camera px per CSS px on the hologram plane */
  mapScale() {
    const f = this.calib.fwd;
    return Math.sqrt(Math.abs(f[0] * f[4] - f[1] * f[3]));
  }

  focal() {
    return this.W / 2 / Math.tan((35 * Math.PI) / 180);
  }

  /** Overhead camera: looks down at the phone screen instead of at a reflection. */
  get isTop() {
    return this.calib?.mode === 'top';
  }

  /** Camera px per phone CSS px (at the hologram for side cameras, at the screen for overhead). */
  pxPerCss() {
    if (!this.isTop) return this.mapScale();
    const a = M.applyH(this.calib.H, { x: 0, y: 0 });
    const b = M.applyH(this.calib.H, { x: 20, y: 0 });
    return Math.hypot(b.x - a.x, b.y - a.y) / 20;
  }

  worldToImage(w) {
    const Q = M.worldToPhone(display, w);
    if (this.isTop) return M.projectCam(this.calib.cam, M.phoneToCam(this.calib.cam, Q));
    const { E1, E2 } = this.frame;
    return affine(this.calib.fwd)({ x: M.vec.dot(Q, E1), y: M.vec.dot(Q, E2) });
  }

  /**
   * Overhead camera: where the fingertip's line of sight meets the screen (phone
   * px), plus the camera's position. A finger at height h sits on the line from
   * that screen point up to the camera, h / cameraHeight of the way along.
   */
  topRay(tip, withOffset = true) {
    const S = M.applyH(this.calib.Hinv, tip);
    if (withOffset) {
      S.x += this.calib.off?.x || 0;
      S.y += this.calib.off?.y || 0;
    }
    return { S, C: this.calib.C };
  }

  /** Overhead camera: fingertip world point, given its height above the screen (world y). */
  topPointAt(tip, worldY, withOffset = true) {
    const { S, C } = this.topRay(tip, withOffset);
    const { u, originHeight } = M.worldScale(display);
    const h = worldY * u + originHeight; // CSS px above the screen
    const k = h / -C[2];
    return M.phoneToWorld(display, [S.x + (C[0] - S.x) * k, S.y + (C[1] - S.y) * k, -h]);
  }

  /** Fingertip px -> point on the hologram's centre plane (world) for this camera. */
  tipToPlane(tip) {
    const { E1, E2 } = this.frame;
    const pc = affine(this.calib.inv)(tip);
    pc.x += this.calib.off?.x || 0;
    pc.y += this.calib.off?.y || 0;
    return M.phoneToWorld(display, M.vec.add(M.vec.scale(E1, pc.x), M.vec.scale(E2, pc.y)));
  }

  /** Single-camera estimate: point (depth from hand size) + ray along the camera axis. */
  singleEstimate(h) {
    if (this.isTop) {
      // Overhead alone: we know the line of sight exactly, not the height.
      const { S, C } = this.topRay(h);
      const o = M.phoneToWorld(display, C);
      const s = M.phoneToWorld(display, [S.x, S.y, 0]);
      const d = M.vec.unit([s.x - o.x, s.y - o.y, s.z - o.z]);
      return { p: this.topPointAt(h, 0), o, d: { x: d[0], y: d[1], z: d[2] }, depth: 0, near: true };
    }
    const onPlane = this.tipToPlane(h);
    const n = this.toward;
    const { u } = M.worldScale(display);
    const D0 = this.focal() / this.mapScale();
    const D = ((this.calib.kc || 1) * this.focal() * pxPerMeter()) / h.ppm;
    // Hand-size depth is only good to ~±1-2 cm (the hologram is ~2 cm). A side
    // viewer sees this axis as left/right, so for them it isn't used.
    const sideViewer = ['left', 'right'].includes($('viewer').value);
    const depth = sideViewer ? 0 : (D0 - D) / u;
    const p = { x: onPlane.x + n.x * depth, y: onPlane.y, z: onPlane.z + n.z * depth };
    const o = { x: p.x + n.x * 20, y: p.y, z: p.z + n.z * 20 };
    // Depth along this camera's line of sight is only a rough hand-size guess,
    // and it's a direction the viewer can't see in the hologram anyway (for a
    // viewer opposite/beside the camera it's their depth; for a side viewer it's
    // their left/right, which we can't measure). So it never blocks a touch.
    const near = true;
    return { p, o, d: { x: -n.x, y: 0, z: -n.z }, depth, near };
  }

  /**
   * The image hand detection runs on. A camera that sees the bright phone screen
   * often turns its exposure down until hands are nearly black, so dark frames
   * are brightened (up to 3x) for MediaPipe only; calibration uses the raw video.
   */
  detectionImage() {
    if (!this.det) {
      this.det = document.createElement('canvas');
      this.detCtx = this.det.getContext('2d');
      this.meter = document.createElement('canvas');
      this.meter.width = 32;
      this.meter.height = 18;
      this.meterCtx = this.meter.getContext('2d', { willReadFrequently: true });
      this.boost = 1;
      this.frameNo = 0;
    }
    // Re-measure average brightness about once a second (tiny downscaled copy).
    if (this.frameNo++ % 15 === 0) {
      this.meterCtx.drawImage(this.video, 0, 0, 32, 18);
      const d = this.meterCtx.getImageData(0, 0, 32, 18).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
      const mean = sum / (d.length / 4);
      this.boost = Math.min(3, Math.max(1, 105 / Math.max(mean, 1)));
    }
    if (this.boost < 1.15) return this.video;
    if (this.det.width !== this.W) {
      this.det.width = this.W;
      this.det.height = this.H;
    }
    this.detCtx.filter = `brightness(${this.boost.toFixed(2)}) contrast(1.15)`;
    this.detCtx.drawImage(this.video, 0, 0);
    return this.det;
  }

  /** Run hand detection on the newest frame. */
  detect() {
    if (!this.hands || this.video.currentTime === this.lastTime) return;
    this.lastTime = this.video.currentTime;
    const res = this.hands.detectForVideo(this.detectionImage(), performance.now());
    const { W, H } = this;
    const center = this.calib && display ? this.worldToImage({ x: 0, y: 0, z: 0 }) : null;
    this.lastHands = res.landmarks.map((lm, i) => {
      const wl = res.worldLandmarks[i];
      const imgSpread = rms(PALM.map((k) => [lm[k].x * W, lm[k].y * H]));
      const worldSpread = rms(PALM.map((k) => [wl[k].x, wl[k].y]));
      // Use whichever fingertip is closest to the hologram (people poke with any finger).
      let tip = 8;
      let dist = Infinity;
      if (center) {
        for (const k of TIPS) {
          const dd = Math.hypot(lm[k].x * W - center.x, lm[k].y * H - center.y);
          if (dd < dist) {
            dist = dd;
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
      const prev = this.smooth[i];
      const jumped = prev && Math.hypot(prev.x - raw.x, prev.y - raw.y) > 80; // switched finger
      const s = prev && !jumped
        ? { x: prev.x + (raw.x - prev.x) * 0.6, y: prev.y + (raw.y - prev.y) * 0.6, ppm: prev.ppm + (raw.ppm - prev.ppm) * 0.25 }
        : raw;
      this.smooth[i] = s;
      // All five fingertips (extended the same way), for matching the SAME finger
      // across cameras.
      const tips = {};
      for (const k of TIPS) {
        tips[k] = { x: (lm[k].x + (lm[k].x - lm[k - 1].x) * ext) * W, y: (lm[k].y + (lm[k].y - lm[k - 1].y) * ext) * H };
      }
      // Handedness: MediaPipe's label matches the person's real hand with this
      // camera feed (checked live: swapping it labelled the right hand "left").
      const hd = (res.handedness || res.handednesses || [])[i]?.[0];
      const rawRight = hd ? (hd.categoryName === 'Right' ? hd.score : 1 - hd.score) : 0.5; // P(person's right hand)
      return { ...s, lm, wl, dist, tips, rawRight };
    });
    this.smooth.length = this.lastHands.length;
    this.updateSides();
  }

  /**
   * Smooth left/right over time: each hand is matched to the nearest hand from
   * the previous frame (by wrist position) and its right-hand probability is
   * averaged, so one uncertain frame doesn't flip the label.
   */
  updateSides() {
    const prev = this.sideTracks || [];
    const next = [];
    for (const h of this.lastHands) {
      const w = h.lm[0];
      let match = null;
      let bestD = 0.15; // in normalised image units
      for (const t of prev) {
        const d = Math.hypot(t.x - w.x, t.y - w.y);
        if (d < bestD && !next.includes(t)) {
          bestD = d;
          match = t;
        }
      }
      const p = match ? match.p + (h.rawRight - match.p) * 0.25 : h.rawRight;
      const t = { x: w.x, y: w.y, p };
      next.push(t);
      h.side = p >= 0.5 ? 'right' : 'left';
      h.sideConfidence = Math.abs(p - 0.5) * 2;
    }
    this.sideTracks = next;
  }

  /** The hand whose chosen fingertip is closest to the hologram. */
  bestHand() {
    let best = null;
    for (const h of this.lastHands) if (!best || h.dist < best.dist) best = h;
    return best;
  }

  draw() {
    const { octx, W, H } = this;
    octx.clearRect(0, 0, W, H);
    octx.lineWidth = 2;
    const c = this.calib;
    if (c && display) {
      // Outline: the phone screen (overhead) or the hologram view (side camera).
      let corners;
      if (this.isTop) {
        const hw = display.w / 2;
        const hh = display.h / 2;
        corners = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => M.applyH(c.H, { x, y }));
      } else {
        const half = Math.tan(((M.HOLO_FOV / 2) * Math.PI) / 180) * M.HOLO_DIST;
        const s = M.SIDES[c.side];
        corners = [[-half, -half], [half, -half], [half, half], [-half, half]]
          .map(([a, y]) => this.worldToImage({ x: -s[1] * a, y, z: s[0] * a }));
      }
      octx.strokeStyle = 'rgba(80, 200, 255, 0.8)';
      octx.beginPath();
      corners.forEach((p, i) => (i ? octx.lineTo(p.x, p.y) : octx.moveTo(p.x, p.y)));
      octx.closePath();
      octx.stroke();
      // Touch zones (capsules) of each creature.
      const pxPerUnit = M.worldScale(display).u * this.pxPerCss();
      octx.lineCap = 'round';
      for (const z of zones) {
        const a = this.worldToImage(z.a);
        const b = this.worldToImage(z.b);
        octx.strokeStyle = z.hit ? 'rgba(60, 255, 140, 0.45)' : 'rgba(80, 200, 255, 0.18)';
        octx.lineWidth = 2 * z.r * pxPerUnit;
        octx.beginPath();
        octx.moveTo(a.x, a.y);
        octx.lineTo(b.x, b.y);
        octx.stroke();
      }
      // Fused 3D fingertip, projected into this camera.
      if (fused) {
        const f = this.worldToImage(fused.p);
        octx.fillStyle = '#ff3fd8';
        octx.beginPath();
        octx.arc(f.x, f.y, 6, 0, Math.PI * 2);
        octx.fill();
      }
    }
    octx.fillStyle = '#ff0';
    for (const m of this.markers) octx.fillRect(m.x - 2, m.y - 2, 4, 4);

    const best = this.bestHand();
    for (const h of this.lastHands) {
      // Right hand green, left hand orange (skeleton + label at the wrist).
      const sideCol = h.side === 'right' ? '120,255,170' : '255,170,80';
      octx.strokeStyle = `rgba(${sideCol},0.85)`;
      octx.lineWidth = 3;
      octx.beginPath();
      for (const [a, b] of BONES) {
        octx.moveTo(h.lm[a].x * W, h.lm[a].y * H);
        octx.lineTo(h.lm[b].x * W, h.lm[b].y * H);
      }
      octx.stroke();
      octx.strokeStyle = h === best ? (fused ? '#ff3fd8' : '#3f8') : '#fff';
      octx.lineWidth = 3;
      octx.beginPath();
      octx.arc(h.x, h.y, 12, 0, Math.PI * 2);
      octx.stroke();
      const wx = h.lm[0].x * W;
      const wy = h.lm[0].y * H + 16;
      hudChip(octx, h.side === 'right' ? 'RIGHT' : 'LEFT', wx, wy, { size: 22, tag: 'HAND', color: h.side === 'right' ? HUD.green : HUD.amber, align: 'center' });
    }

    const boost = this.boost > 1.15 ? ` · brightened ×${this.boost.toFixed(1)} for hands` : '';
    this.tag.textContent = (c
      ? `${this.label} · ${this.isTop ? 'overhead' : `${c.side} face`} · ${c.found} dots · ${c.rms.toFixed(1)} px`
      : `${this.label} · not calibrated`) + boost;
  }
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

async function showDots(pts, r = 0, color = '#fff') {
  const i = ++seq;
  const acked = new Promise((resolve, reject) => {
    ackWaiters.set(i, resolve);
    setTimeout(() => reject(new Error('Phone did not respond — is the hologram page open on the phone?')), 3000);
  });
  net.send({ type: 'calib-marker', i, pts, r, color });
  await acked;
  ackWaiters.delete(i);
  await sleep(200); // camera exposure + pipeline latency
}

// Calibration dot colours to try. Against a bright/white background a white dot
// barely changes the image, so we measure which colour stands out most.
const COLOURS = [
  { name: 'white', css: '#ffffff', rgb: [1, 1, 1] },
  { name: 'green', css: '#00ff00', rgb: [0, 1, 0] },
  { name: 'blue', css: '#0000ff', rgb: [0, 0, 1] },
  { name: 'red', css: '#ff0000', rgb: [1, 0, 0] },
  { name: 'magenta', css: '#ff00ff', rgb: [1, 0, 1] },
  { name: 'cyan', css: '#00ffff', rgb: [0, 1, 1] },
];
const unit3 = (v) => {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
};

/**
 * Flash dots twice (off/on/off/on), capturing every camera. Per pixel, the colour
 * change is projected onto that camera's expected dot colour (a matched filter, so
 * changes in other colours — lighting, people moving — are ignored), and the
 * minimum of the two flashes is kept so one-off motion doesn't look like a dot.
 * Returns, per camera, { diff, on, off } (on/off = first flash, RGB).
 */
async function measure(list, pts, r, colour = COLOURS[0], weights = null) {
  const shots = [];
  for (const on of [false, true, false, true]) {
    await showDots(on ? pts : [], r, colour.css);
    shots.push(await Promise.all(list.map((c) => c.captureRGB())));
  }
  return list.map((c, k) => {
    const [off1, on1, off2, on2] = shots.map((s) => s[k]);
    const [w0, w1, w2] = unit3(weights?.[k] || colour.rgb);
    const diff = new Float32Array(on1.length / 3);
    for (let i = 0, j = 0; i < diff.length; i++, j += 3) {
      const a = w0 * (on1[j] - off1[j]) + w1 * (on1[j + 1] - off1[j + 1]) + w2 * (on1[j + 2] - off1[j + 2]);
      const b = w0 * (on2[j] - off2[j]) + w1 * (on2[j + 1] - off2[j + 1]) + w2 * (on2[j + 2] - off2[j + 2]);
      diff[i] = Math.max(0, Math.min(a, b));
    }
    return { diff, on: on1, off: off1 };
  });
}

/** RMS of a diff image (sampled) — the noise floor for signal-to-noise. */
function noiseLevel(diff) {
  let s = 0;
  let n = 0;
  for (let i = 0; i < diff.length; i += 7) {
    s += diff[i] * diff[i];
    n++;
  }
  return Math.sqrt(s / n) + 0.5;
}

/** Average colour change (on - off) in a small window around a point. */
function responseAt(cam, m, x, y) {
  const v = [0, 0, 0];
  let n = 0;
  for (let yy = Math.round(y) - 2; yy <= Math.round(y) + 2; yy++) {
    for (let xx = Math.round(x) - 2; xx <= Math.round(x) + 2; xx++) {
      if (xx < 0 || yy < 0 || xx >= cam.W || yy >= cam.H) continue;
      const j = (yy * cam.W + xx) * 3;
      for (let c = 0; c < 3; c++) v[c] += m.on[j + c] - m.off[j + c];
      n++;
    }
  }
  return v.map((x0) => x0 / Math.max(1, n));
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
  for (const c of cams) c.markers = [];
  const report = [];
  try {
    await ensureDisplay();
    const { viewPx } = M.worldScale(display);

    // 1. Which face of the pyramid is pointing at each camera?
    //    Try white first; any camera that saw nothing (e.g. bright background)
    //    gets another go with green, then blue.
    const probes = cams.map(() => []);
    for (const colour of COLOURS.slice(0, 3)) {
      const todo = cams.filter((c, k) => !probes[k].some((p) => p.blob));
      if (!todo.length) break;
      for (const side of Object.keys(M.SIDES)) {
        setStatus(`Looking for the hologram… (${side} view, ${colour.name}). Keep hands away.`);
        const ms = await measure(todo, [M.viewCenter(display, side)], viewPx * 0.42, colour);
        todo.forEach((c, t) => {
          const k = cams.indexOf(c);
          const blob = c.findBlob(ms[t].diff, null, Math.round(c.W / 6));
          probes[k].push({ side, blob, energy: blob?.energy || 0 });
        });
      }
    }
    // Decide each camera's mode. A side camera sees only the reflection in the
    // face pointing at it (one view lights up); an overhead camera sees the
    // screen itself, so the dots in all four views light up.
    const plan = cams.map((c, k) => {
      const ps = probes[k].filter((p) => p.blob).sort((a, b) => b.energy - a.energy);
      if (!ps.length) return null;
      // Overhead test: at least 3 views light up clearly AND in different places
      // (a side camera only sees its own face's reflection; other views either
      // don't show up or show up in the same spot). The pyramid can dim some views
      // from above, so the brightness bar is lower than before.
      const strong = ps.filter((p) => p.energy > ps[0].energy * 0.15);
      const size = Math.max(ps[0].blob.box.x1 - ps[0].blob.box.x0, ps[0].blob.box.y1 - ps[0].blob.box.y0, 10);
      const apart = strong.filter((p, i) => strong.every((q, j) => j === i
        || Math.hypot(p.blob.x - q.blob.x, p.blob.y - q.blob.y) > size * 0.6));
      // The user can force the mode per camera (e.g. a low-angle camera that sees
      // the screen images directly but only some of them clearly).
      const forced = camModes()[c.label];
      const top = forced === 'overhead' ? true : forced === 'side' ? false : apart.length >= 3;
      const boxes = (top ? (forced === 'overhead' ? ps : strong) : [ps[0]]).map((p) => p.blob.box);
      const b = {
        x0: Math.min(...boxes.map((q) => q.x0)), y0: Math.min(...boxes.map((q) => q.y0)),
        x1: Math.max(...boxes.map((q) => q.x1)), y1: Math.max(...boxes.map((q) => q.y1)),
      };
      const one = ps[0].blob.box;
      const pad = top ? Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.8 : Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.6 + 10;
      return {
        cam: c,
        top,
        side: top ? null : ps[0].side,
        group: top ? 'overhead' : ps[0].side,
        roi: {
          x0: Math.max(0, Math.floor(b.x0 - pad)), y0: Math.max(0, Math.floor(b.y0 - pad)),
          x1: Math.min(c.W, Math.ceil(b.x1 + pad)), y1: Math.min(c.H, Math.ceil(b.y1 + pad)),
        },
        blobR: Math.max(6, Math.round((one.x1 - one.x0) * 0.25)),
        img: [],
        plane: [],
      };
    });
    cams.forEach((c, k) => {
      if (!plan[k]) report.push(`${c.label}: can't see the hologram`);
    });
    const active = plan.filter(Boolean);
    if (!active.length) throw new Error('No camera could see the hologram. Make sure a camera can see the pyramid and the room is not too bright.');

    // Where dots go for each group: side cameras get a 3x3 grid inside their face's
    // view; overhead cameras get 8 dots spread over the whole screen (away from the
    // pyramid tip in the middle), which pins down the screen map precisely.
    const short = Math.min(display.w, display.h);
    const layout = (group) => {
      if (group === 'overhead') {
        const pts = [];
        for (const gy of [-0.42, 0, 0.42]) for (const gx of [-0.38, 0, 0.38]) if (gx || gy) pts.push({ x: gx * display.w, y: gy * display.h });
        return { pts, r: short * 0.035, test: { x: 0.3 * display.w, y: 0.35 * display.h }, testR: short * 0.06 };
      }
      const c = M.viewCenter(display, group);
      const pts = [];
      for (const gy of [-0.33, 0, 0.33]) for (const gx of [-0.33, 0, 0.33]) pts.push({ x: c.x + gx * viewPx, y: c.y + gy * viewPx });
      return { pts, r: viewPx * 0.08, test: c, testR: viewPx * 0.15 };
    };
    const planeOf = (p, pt) => (p.top ? { x: pt.x, y: pt.y } : M.planeCoords({ kind: 'reflect', side: p.side }, pt));

    // 2. Pick the dot colour that stands out most for each group of cameras:
    //    flash each candidate, score signal-to-noise, and remember each camera's
    //    actual colour response for the matched filter.
    const groups = [...new Set(active.map((p) => p.group))];
    const colourFor = {};
    for (const gname of groups) {
      const group = active.filter((p) => p.group === gname);
      const L = layout(gname);
      let best = null;
      for (const colour of COLOURS) {
        setStatus(`Choosing the best calibration colour (${gname === 'overhead' ? 'overhead camera' : `${gname} face`})… ${colour.name}`);
        const ms = await measure(group.map((p) => p.cam), [L.test], L.testR, colour);
        const scores = group.map((p, g) => {
          const blob = p.cam.findBlob(ms[g].diff, p.roi, p.blobR * 2);
          if (!blob) return { snr: 0 };
          return { snr: blob.peak / noiseLevel(ms[g].diff), w: responseAt(p.cam, ms[g], blob.x, blob.y) };
        });
        const worst = Math.min(...scores.map((s) => s.snr)); // must work for every camera in the group
        if (!best || worst > best.snr) best = { colour, snr: worst, weights: scores.map((s) => s.w) };
      }
      colourFor[gname] = best;
      group.forEach((p, g) => {
        p.colour = best.colour.name;
        p.weights = best.weights[g];
      });
    }

    // 3. Individual dots, one at a time, in the chosen colour.
    for (const gname of groups) {
      const group = active.filter((p) => p.group === gname);
      const { colour } = colourFor[gname];
      const L = layout(gname);
      for (let k = 0; k < L.pts.length; k++) {
        setStatus(`Calibrating ${gname === 'overhead' ? 'overhead camera' : `${gname} face`} ${k + 1}/${L.pts.length} (${colour.name} dots)… keep still`);
        const ms = await measure(group.map((p) => p.cam), [L.pts[k]], L.r, colour, group.map((p) => p.weights));
        group.forEach((p, g) => {
          const blob = p.cam.findBlob(ms[g].diff, p.roi, p.blobR);
          if (!blob) return;
          p.img.push({ x: blob.x, y: blob.y });
          p.plane.push(planeOf(p, L.pts[k]));
        });
      }
    }

    // 4. Fit each camera. One mis-detected dot (e.g. someone moving behind the
    //    pyramid) can ruin a fit, so drop the worst dot and refit while the error
    //    is too high and at least 6 good dots remain.
    const robust = (p, fitFwd) => {
      for (;;) {
        const fwd = fitFwd(p.plane, p.img);
        const res = p.plane.map((q, i) => {
          const r = fwd(q);
          return Math.hypot(r.x - p.img[i].x, r.y - p.img[i].y);
        });
        const err = Math.sqrt(res.reduce((sum, r) => sum + r * r, 0) / res.length);
        if (err <= MAX_FIT_PX * 0.3 || p.img.length <= 6) return { err, dropped: p.dropped || 0 };
        const worst = res.indexOf(Math.max(...res));
        p.img.splice(worst, 1);
        p.plane.splice(worst, 1);
        p.dropped = (p.dropped || 0) + 1;
      }
    };
    for (const p of active) {
      p.cam.markers = p.img;
      const total = layout(p.group).pts.length;
      if (p.img.length < 6) {
        report.push(`${p.cam.label}: only found ${p.img.length}/${total} dots`);
        continue;
      }
      if (p.top) {
        // Screen plane <-> image homography, and the camera's position above the screen.
        robust(p, (a, b) => (q) => M.applyH(M.homography(a, b), q));
        const H = M.homography(p.plane, p.img);
        const Hinv = M.homography(p.img, p.plane);
        const err = Math.sqrt(p.plane.reduce((s, q, i) => {
          const r = M.applyH(H, q);
          return s + (r.x - p.img[i].x) ** 2 + (r.y - p.img[i].y) ** 2;
        }, 0) / p.img.length);
        if (err > MAX_FIT_PX) {
          report.push(`${p.cam.label}: FAILED (error ${err.toFixed(0)} px — dots not seen clearly), not saved`);
          p.cam.clearCalib(); // the old calibration is from a different setup
          continue;
        }
        const cam = M.solveCamera(H, p.cam.W, p.cam.H, { kind: 'direct' });
        const C = M.camToPhone(cam, [0, 0, 0]);
        if (!(C[2] < 0)) {
          report.push(`${p.cam.label}: couldn't work out the overhead camera's position`);
          continue;
        }
        p.cam.calib = { mode: 'top', H, Hinv, cam, C, kc: 1, rms: err, found: p.img.length, colour: p.colour };
        p.cam.save();
        report.push(`${p.cam.label}: overhead, ${p.colour} dots, ${err.toFixed(1)} px, ${(-C[2] / 63).toFixed(0)} cm above${p.dropped ? ` (ignored ${p.dropped} bad dot${p.dropped > 1 ? 's' : ''})` : ''}`);
        continue;
      }
      if (p.img.length >= 6) robust(p, (a, b) => M.fitAffine(a, b));
      const inv = M.fitAffine(p.img, p.plane);
      const fwd = M.fitAffine(p.plane, p.img);
      const err = Math.sqrt(p.plane.reduce((s, q, i) => {
        const r = fwd(q);
        return s + (r.x - p.img[i].x) ** 2 + (r.y - p.img[i].y) ** 2;
      }, 0) / p.img.length);
      if (err > MAX_FIT_PX) {
        report.push(`${p.cam.label}: FAILED (error ${err.toFixed(0)} px — reflection not seen clearly), not saved`);
        p.cam.clearCalib(); // the old calibration is from a different setup
          continue;
      }
      p.cam.calib = { mode: 'side', side: p.side, inv: inv.params, fwd: fwd.params, kc: 1, rms: err, found: p.img.length, colour: p.colour };
      p.cam.save();
      report.push(`${p.cam.label}: ${p.side} face, ${p.colour} dots, ${err.toFixed(1)} px${p.dropped ? ` (ignored ${p.dropped} bad dot${p.dropped > 1 ? 's' : ''})` : ''}`);
    }
    const ok = cams.filter((c) => c.calib).length;
    setStatus(ok ? `Calibrated — ${report.join(' · ')}. Now do the finger step.` : `Calibration failed — ${report.join(' · ')}.`, ok ? 'ok' : 'err');
  } catch (e) {
    setStatus([e.message, ...report].join(' · '), 'err');
  } finally {
    net.send({ type: 'calib-end' });
    busy = false;
    $('calibrate').disabled = false;
  }
}

/** World direction from the hologram toward the person watching (relative to camera 1). */
function viewerDir() {
  const primary = cams.find((c) => c.calib && !c.isTop);
  const s = M.SIDES[primary ? primary.calib.side : 'bottom'];
  const v = {
    same: [s[0], s[1]],
    opposite: [-s[0], -s[1]],
    right: [s[1], -s[0]], // the camera's right, looking at the pyramid
    left: [-s[1], s[0]],
  }[$('viewer').value];
  return { x: v[0], z: v[1] };
}

/** Viewer's right direction in phone coords (x, y) — phone y is world z. */
function viewerRight() {
  const v = viewerDir();
  return [v.z, -v.x];
}

async function fingerCalibrate() {
  const ready = cams.filter((c) => c.calib);
  if (!ready.length) return setStatus('Run the hologram calibration first.', 'err');
  busy = true;
  $('finger').disabled = true;
  // Points on the inner calibration pyramid that the viewer can tell apart. A
  // Pepper's-ghost face shows a flat image, so only left/right and height are
  // visible; all these points lie in the plane facing the viewer.
  const LABEL = {
    left: 'the middle of the LEFT edge of the top',
    right: 'the middle of the RIGHT edge of the top',
    top: 'the CENTRE of the top',
  };
  // (No points deeper inside: a fingertip can only reach just inside the real
  // pyramid's opening, so deeper targets can't actually be touched.)
  const targets = Object.keys(LABEL);
  try {
    const v = viewerDir();
    const samples = ready.map(() => ({})); // per camera: where -> { T, tip, ppm }
    const T = {};
    for (const [n, where] of targets.entries()) {
      const posMsg = new Promise((resolve, reject) => {
        targetWaiter = resolve;
        setTimeout(() => reject(new Error('Phone did not respond — reload the hologram page on the phone.')), 3000);
      });
      net.send({ type: 'calib-target', on: true, where, viewer: { x: v.x, z: v.z } });
      T[where] = await posMsg;
      for (let s = 3; s > 0; s--) {
        setStatus(`Touch the flashing point: ${LABEL[where]} of the glowing pyramid (${n + 1}/${targets.length})… ${s}`);
        await sleep(1000);
      }
      setStatus(`Hold still on ${LABEL[where]} (${n + 1}/${targets.length})…`);
      const got = ready.map(() => ({ xs: [], ys: [], ps: [], tips: Object.fromEntries(TIPS.map((t) => [t, { xs: [], ys: [] }])) }));
      const t0 = performance.now();
      while (performance.now() - t0 < 1800) {
        await ready[0].nextFrame();
        ready.forEach((c, k) => {
          const h = c.bestHand();
          if (!h) return;
          got[k].xs.push(h.x);
          got[k].ys.push(h.y);
          got[k].ps.push(h.ppm);
          for (const t of TIPS) {
            got[k].tips[t].xs.push(h.tips[t].x);
            got[k].tips[t].ys.push(h.tips[t].y);
          }
        });
      }
      // Two cameras: use the same finger in both — the one whose views agree best.
      if (ready.length >= 2 && got[0].xs.length >= 8 && got[1].xs.length >= 8) {
        const med = (g, t) => ({ x: median(g.tips[t].xs), y: median(g.tips[t].ys) });
        let bestT = null;
        let bestGap = Infinity;
        for (const t of TIPS) {
          const f = fuse({ cam: ready[0], hand: med(got[0], t) }, { cam: ready[1], hand: med(got[1], t) });
          const toTarget = f ? Math.hypot(f.p.x - T[where].x, f.p.y - T[where].y, f.p.z - T[where].z) : Infinity;
          if (f && f.gap + 0.25 * toTarget < bestGap) {
            bestGap = f.gap + 0.25 * toTarget;
            bestT = t;
          }
        }
        if (bestT !== null) {
          for (const g of got.slice(0, 2)) {
            g.xs = g.tips[bestT].xs;
            g.ys = g.tips[bestT].ys;
          }
        }
      }
      ready.forEach((c, k) => {
        if (got[k].xs.length >= 8) {
          samples[k][where] = { T: T[where], tip: { x: median(got[k].xs), y: median(got[k].ys) }, ppm: median(got[k].ps) };
        }
      });
    }

    // With two cameras, only trust targets that BOTH cameras saw: a target seen by
    // one camera alone can't be checked and could save a bad correction.
    if (ready.length >= 2) {
      const both = targets.filter((w) => samples.every((s) => s[w]));
      if (both.length < 2) {
        const missing = ready.filter((c, k) => Object.keys(samples[k]).length < targets.length).map((c) => c.label);
        throw new Error(`Both cameras need to see your hand at each target, but ${missing.join(' and ')} `
          + `missed most of them (only ${both.length}/${targets.length} seen by both). Nothing was changed. `
          + 'Reach in so your hand is visible to both cameras (watch the white hand skeleton on each view), then try again.');
      }
      for (const s of samples) for (const w of Object.keys(s)) if (!both.includes(w)) delete s[w];
    }

    // Keep the current corrections so a failed run can be undone.
    const backup = ready.map((c) => JSON.stringify(c.calib));

    // 1. Per-camera corrections (also used when only one camera sees the hand).
    //    Side cameras first: their measured height is used for the overhead one.
    const report = [];
    const order = ready.map((c, k) => k).sort((a, b) => Number(ready[a].isTop) - Number(ready[b].isTop));
    const sideK = order.find((k) => !ready[k].isTop);
    order.forEach((k) => {
      const c = ready[k];
      const ss = Object.entries(samples[k]).map(([where, s]) => ({ ...s, where }));
      if (!ss.length) {
        report.push(`${c.label}: didn't see your hand`);
        return;
      }
      if (c.isTop) {
        // Overhead: offset on the screen plane between where the target is and where
        // the fingertip comes out. Parallax needs the finger's height: use the side
        // camera's measurement (exactly what fusion uses at runtime), so a finger
        // held a bit above/below the target doesn't turn into a sideways offset.
        const dx = [];
        const dy = [];
        for (const s of ss) {
          const side = sideK !== undefined ? samples[sideK][s.where] : null;
          const y = side ? ready[sideK].tipToPlane(side.tip).y : s.T.y;
          const want = M.worldToPhone(display, s.T);
          const got = M.worldToPhone(display, c.topPointAt(s.tip, y, false));
          dx.push(want[0] - got[0]);
          dy.push(want[1] - got[1]);
        }
        // Only the viewer's left/right is meaningful: depth along their line of
        // sight can't be seen in the hologram, so touches don't pin it down.
        const r = viewerRight();
        const lat = median(dx.map((x0, i) => x0 * r[0] + dy[i] * r[1]));
        const ox = lat * r[0];
        const oy = lat * r[1];
        c.calib.off = { x: ox, y: oy };
        c.save();
        report.push(`${c.label}: offset ${(Math.hypot(ox, oy) * c.pxPerCss()).toFixed(0)} px`);
        return;
      }
      // Side camera: offset on the hologram plane (where you touch vs the target).
      const { E1, E2 } = c.frame;
      const inv = affine(c.calib.inv);
      let ox = 0;
      let oy = 0;
      for (const s of ss) {
        const Q = M.worldToPhone(display, s.T);
        const pc = inv(s.tip);
        ox += (M.vec.dot(Q, E1) - pc.x) / ss.length;
        oy += (M.vec.dot(Q, E2) - pc.y) / ss.length;
      }
      // Hand-size scale (single-camera fallback only).
      const { u } = M.worldScale(display);
      const n = c.toward;
      const D0 = c.focal() / c.mapScale();
      {
        const r = viewerRight();
        if (Math.abs(E1[0] * r[0] + E1[1] * r[1]) < 0.7) ox = 0; // its lateral = viewer depth
      }
      c.calib.kc = median(ss.map((s) => {
        const depth = s.T.x * n.x + s.T.z * n.z;
        return ((D0 - depth * u) * s.ppm) / (c.focal() * pxPerMeter());
      }));
      c.calib.off = { x: ox, y: oy };
      c.save();
      report.push(`${c.label}: offset ${(Math.hypot(ox, oy) * c.mapScale()).toFixed(0)} px`);
    });

    // 2. Two cameras: fit a per-axis correction (scale + offset) of the fused 3D
    //    fingertip, from every target both cameras saw.
    if (ready.length >= 2) {
      const pairs = [];
      for (const where of targets) {
        const a = samples[0][where];
        const b = samples[1][where];
        if (!a || !b) continue;
        const f = fuse({ cam: ready[0], hand: a.tip }, { cam: ready[1], hand: b.tip });
        if (f) pairs.push({ p: f.p, T: T[where] });
      }
      if (pairs.length >= 3) {
        // Offset only (median, robust to one sloppy touch). Fitting a stretch from a
        // handful of touches amplified noise instead of fixing it.
        // Offsets only along what the viewer can see (left/right, height), median.
        const [rx, rz] = viewerRight();
        const lat = median(pairs.map((q) => (q.T.x - q.p.x) * rx + (q.T.z - q.p.z) * rz));
        const up = median(pairs.map((q) => q.T.y - q.p.y));
        fuseCorr = { x: { k: 1, b: lat * rx }, y: { k: 1, b: up }, z: { k: 1, b: lat * rz } };
        let err = 0;
        for (const q of pairs) {
          const dl = (q.T.x - q.p.x - lat * rx) * rx + (q.T.z - q.p.z - lat * rz) * rz;
          err += dl ** 2 + (q.T.y - q.p.y - up) ** 2;
        }
        localStorage.setItem('holo-fuse-corr', JSON.stringify(fuseCorr));
        report.push(`3D correction from ${pairs.length} targets, leftover error ${Math.sqrt(err / pairs.length).toFixed(2)} units`);
      } else {
        // The two cameras' views of the finger didn't agree: don't keep anything.
        ready.forEach((c, k) => {
          c.calib = JSON.parse(backup[k]);
          c.save();
        });
        throw new Error(`The two cameras didn't agree on your fingertip (${pairs.length}/${targets.length} points matched), `
          + 'so nothing was changed. Keep one finger pointed and clearly visible to both cameras, then try again.');
      }
    }
    setStatus(`Finger calibrated — ${report.join(' · ')}. Try touching the jellyfish!`, 'ok');
  } catch (e) {
    setStatus(e.message, 'err');
  } finally {
    net.send({ type: 'calib-target', on: false });
    busy = false;
    $('finger').disabled = false;
  }
}

// ---------------------------------------------------------------- fusion
/**
 * Each camera gives a horizontal line through the fingertip (point on the centre
 * plane + the camera's viewing direction). Two non-parallel lines cross at the
 * fingertip; heights from both cameras are averaged.
 */
function fuse(a, b) {
  // Side camera + overhead camera: the side camera gives the height, the overhead
  // camera gives the position over the screen (corrected for that height).
  if (a.cam.isTop !== b.cam.isTop) {
    const side = a.cam.isTop ? b : a;
    const top = a.cam.isTop ? a : b;
    const y = side.cam.tipToPlane(side.hand).y;
    const p = top.cam.topPointAt(top.hand, y);
    // Sanity check: the side camera also measures one horizontal direction.
    const P1 = side.cam.tipToPlane(side.hand);
    const n = side.cam.toward;
    const across = { x: -n.z, z: n.x };
    const gap = Math.abs((p.x - P1.x) * across.x + (p.z - P1.z) * across.z);
    if (gap > 2) return null; // different fingers
    return { p, gap };
  }
  if (a.cam.isTop && b.cam.isTop) return null;
  const P1 = a.cam.tipToPlane(a.hand);
  const P2 = b.cam.tipToPlane(b.hand);
  const n1 = a.cam.toward;
  const n2 = b.cam.toward;
  const det = -n1.x * n2.z + n2.x * n1.z;
  if (Math.abs(det) < 0.5) return null; // cameras facing (almost) the same way
  // Height disagreement means the cameras are looking at different fingers.
  if (Math.abs(P1.y - P2.y) > 1.2) return null;
  const dx = P2.x - P1.x;
  const dz = P2.z - P1.z;
  const s = (-dx * n2.z + n2.x * dz) / det;
  return { p: { x: P1.x + s * n1.x, y: (P1.y + P2.y) / 2, z: P1.z + s * n1.z }, gap: Math.abs(P1.y - P2.y) };
}

/**
 * Match the SAME finger in both cameras: for each of the five fingertips, fuse
 * that finger's view from camera A with camera B, and keep the finger whose two
 * views agree best (small gap) and is nearest the hologram. Picking "the tip
 * closest to the hologram" separately per camera often chose different fingers.
 */
function fuseBest(a, b) {
  let best = null;
  for (const ha of a.cam.lastHands) {
    for (const hb of b.cam.lastHands) {
      for (const k of TIPS) {
        const f = fuse({ cam: a.cam, hand: ha.tips[k] }, { cam: b.cam, hand: hb.tips[k] });
        if (!f) continue;
        const toHolo = Math.hypot(f.p.x, f.p.y - 0.3, f.p.z);
        const score = f.gap + 0.25 * toHolo;
        if (!best || score < best.score) best = { ...f, score, finger: k };
      }
    }
  }
  return best;
}

/**
 * Smooth the fused 3D fingertip over time, ignoring one-frame spikes: a jump of
 * more than 1.5 units is only accepted if it persists for 3 frames.
 */
let smooth3 = null;
let spike = 0;
function filter3(p) {
  if (!p) {
    smooth3 = null;
    spike = 0;
    return null;
  }
  if (!smooth3) {
    smooth3 = { ...p };
    return { ...smooth3 };
  }
  const jump = Math.hypot(p.x - smooth3.x, p.y - smooth3.y, p.z - smooth3.z);
  if (jump > 1.5 && ++spike < 3) return { ...smooth3 };
  spike = 0;
  const a = jump > 1.5 ? 1 : 0.55;
  for (const ax of ['x', 'y', 'z']) smooth3[ax] += (p[ax] - smooth3[ax]) * a;
  return { ...smooth3 };
}

// ---------------------------------------------------------------- gestures
const gestures = new GestureController();
let lastTrack = performance.now();
const mode = () => $('mode').value; // 'touch' | 'gesture'

/** Gesture mode: ✌ toggles control, the index finger moves a pointer, a pinch clicks. */
function trackGestures(dt) {
  const cam = cams.find((c) => c.calib) || cams[0];
  if (!cam) return;
  const ev = gestures.update(cam.lastHands, cam.W, cam.H, dt);
  // The pointer lives in the plane facing the viewer, through the hologram centre.
  const v = viewerDir();
  const right = { x: v.z, z: -v.x };
  const { x, y } = gestures.pointer;
  const p = { x: right.x * x, y, z: right.z * x };
  net.send({ type: 'pointer', on: gestures.on, p, pinch: gestures.pinched });
  if (ev.clicked) {
    // Click along the viewer's line of sight through the pointer.
    net.send({ type: 'click', p, o: { x: p.x + v.x * 20, y: p.y, z: p.z + v.z * 20 }, d: { x: -v.x, y: 0, z: -v.z } });
  }
  if (ev.rotate) net.send({ type: 'rotate', delta: ev.rotate });
  if (ev.reset) net.send({ type: 'reset' }); // ✌✌ reset the view
  if (ev.pan) net.send({ type: 'pan', d: { x: right.x * ev.pan, z: right.z * ev.pan } }); // ✊✊ slide sideways (viewer's right)
  if (ev.zoom) net.send({ type: 'zoom', factor: ev.zoom, p }); // left ✊/✌ + right pinch: zoom at the pointer
  // Recent gesture events, for debugging from the console (window.gestureLog).
  if (ev.clicked || ev.zoom || ev.pan || ev.reset || ev.toggled || ev.grab || ev.release || ev.resume) {
    const log = (window.gestureLog ||= []);
    log.push({ t: new Date().toLocaleTimeString(), ...ev, p, right: gestures.label, left: gestures.leftPose.label, modifier: gestures.modifier });
    if (log.length > 50) log.shift();
  }
  window.gestureState = gestures;
  if (ev.grab || ev.release) net.send({ type: 'spin', auto: false }); // grabbed / let go: no auto-rotation
  if (ev.resume) net.send({ type: 'spin', auto: true }); // ✌: rotate again
  if (ev.toggled) {
    setStatus(gestures.on ? 'Gesture control ON — move your pointing finger; pinch to click; 3 fingers to stop. Other people are ignored until you stop.'
      : ev.ownerLeft ? 'The controlling person left the view — control is free: anyone can hold ✌ to start.'
      : 'Gesture control OFF — anyone can hold ✌ to start.', gestures.on ? 'ok' : '');
  }
}

function track() {
  for (const c of cams) c.detect();
  const now = performance.now();
  const dt = Math.min(0.1, (now - lastTrack) / 1000);
  lastTrack = now;
  fused = null;
  if (mode() === 'gesture') {
    fingersOut = [];
    if (!busy) trackGestures(dt);
    return;
  }
  if (!display || busy) {
    fingersOut = [];
    return;
  }
  const seen = cams.filter((c) => c.calib).map((cam) => ({ cam, hand: cam.bestHand() })).filter((x) => x.hand);
  // With 3 cameras, use whichever pair agrees best on the fingertip.
  for (let i = 0; i < seen.length; i++) {
    for (let j = i + 1; j < seen.length; j++) {
      const f = fuseBest(seen[i], seen[j]);
      if (f && (!fused || f.score < fused.score)) fused = f;
    }
  }
  if (fused && fuseCorr) {
    for (const ax of ['x', 'y', 'z']) fused.p[ax] = fuseCorr[ax].k * fused.p[ax] + fuseCorr[ax].b;
  }
  if (fused) fused.p = filter3(fused.p);
  else filter3(null);
  if (fused) {
    // Judge the touch as the viewer sees it: compare left/right + height along
    // their line of sight, and only require the finger to be roughly inside the
    // pyramid in depth (the hologram shows no depth).
    const v = viewerDir();
    const p = fused.p;
    const depth = p.x * v.x + p.z * v.z;
    const o = { x: p.x + v.x * 20, y: p.y, z: p.z + v.z * 20 };
    fingersOut = [{ p, o, d: { x: -v.x, y: 0, z: -v.z }, near: Math.abs(depth) < Number($('gate').value) }];
  } else if (seen.length) {
    // Fallback: one camera, hit test along its line of sight.
    const { p, o, d, near } = seen[0].cam.singleEstimate(seen[0].hand);
    fingersOut = [{ p, o, d, near }];
  } else {
    fingersOut = [];
  }
  net.send({ type: 'fingers', list: fingersOut });
}

// ---------------------------------------------------------------- drawing
function drawAll() {
  for (const c of cams) c.draw();
  if (mode() === 'gesture' && cams[0]) {
    const cam = cams.find((c) => c.calib) || cams[0];
    const ctx = cam.octx;
    const h = gestures.hand;
    // Other people's hands while someone has control: marked as ignored.
    for (const o of gestures.ignored) {
      hudChip(ctx, 'IGNORED', o.lm[0].x * cam.W, o.lm[0].y * cam.H + 62, { size: 16, color: HUD.ink, align: 'center' });
    }
    if (h && gestures.on) {
      hudChip(ctx, 'CONTROLLER', h.lm[0].x * cam.W, h.lm[0].y * cam.H + 62, { size: 16, color: HUD.green, align: 'center' });
    }
    if (h) {
      // Ring around the followed hand's index fingertip.
      const tip = h.lm[8];
      const tx = tip.x * cam.W;
      const ty = tip.y * cam.H;
      const r = gestures.pinched ? 14 : 22;
      ctx.save();
      ctx.strokeStyle = gestures.on ? (gestures.pinched ? HUD.yellow : HUD.green) : HUD.ink;
      ctx.shadowColor = ctx.strokeStyle;
      ctx.shadowBlur = 12;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(tx, ty, r, 0, Math.PI * 2);
      ctx.stroke();
      // Targeting ticks.
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.moveTo(tx + dx * (r + 6), ty + dy * (r + 6));
        ctx.lineTo(tx + dx * (r + 16), ty + dy * (r + 16));
      }
      ctx.stroke();
      ctx.restore();
    }
    const msg = gestures.on
      ? (gestures.resetting ? (gestures.resetLatched ? '✌✌ VIEW RESET' : 'Hold ✌✌ … resetting the view')
        : gestures.modifier ? (gestures.modifier === 'zoomIn' ? '✊ left: ZOOM IN — point & pinch with right' : '✌ left: ZOOM OUT — point & pinch with right')
        : gestures.grabbing ? (gestures.panning ? '✊✊ MOVE — slide right fist left/right' : '✊ GRABBED — move left/right to turn')
        : gestures.pinched ? '● CLICK'
        : gestures.vTime > 0 ? (gestures.sign === 'v' ? 'Hold ✌ … rotating again' : 'Hold 3 fingers … stopping')
        : gestures.paused ? 'PAUSED  ·  ✌ = rotate again  ·  ✊ = turn  ·  pinch = click'
        : 'CONTROL ON  ·  ✊ = turn  ·  pinch = click  ·  left ✊/✌ + pinch = zoom in/out  ·  3 fingers = stop')
      : (h ? (gestures.vTime > 0 ? 'Hold ✌ … starting' : 'Hold ✌ to start') : 'No hand in view');
    const color = !gestures.on ? HUD.ink
      : gestures.resetting || gestures.modifier ? HUD.cyan
      : gestures.grabbing || gestures.paused ? HUD.amber
      : gestures.pinched ? HUD.yellow
      : HUD.green;
    const tag = !gestures.on ? 'STANDBY' : gestures.paused && !gestures.grabbing ? 'PAUSED' : 'CONTROL';
    const shown = msg.replace(/^PAUSED\s+·\s+/, '').replace(/^CONTROL ON\s+·\s+/, '');
    const hh = hudChip(ctx, shown, 18, 18, { size: 28, color, tag });
    if (h) {
      const c = gestures.curls;
      hudChip(ctx, `I${c.index} M${c.middle} R${c.ring} P${c.pinky} → ${gestures.label}`, 18, 18 + hh + 8, { size: 18, color: HUD.cyan, tag: 'BEND°', mono: true });
    }
  }
  const calibrated = cams.filter((c) => c.calib).length;
  let trackText;
  if (fused) trackText = '3D fingertip from 2 cameras ✓';
  else if (fingersOut.length) trackText = 'fingertip from 1 camera (rough along its line of sight)';
  else trackText = 'no hand';
  $('calibInfo').textContent = `${calibrated}/${cams.length} cameras calibrated · ${trackText}`;

  // Hands reach in from above, so the hologram needs headroom in each camera image.
  const warns = cams.filter((c) => c.calib && display && c.worldToImage({ x: 0, y: 0, z: 0 }).y < c.H * 0.4);
  const warn = warns.length
    ? `The hologram is near the TOP of ${warns.map((c) => c.label).join(' and ')}'s view, so your hand goes out of frame. `
      + 'Aim that camera lower / raise it until the hologram is in the lower half, then recalibrate.'
    : '';
  $('framing').textContent = warn;
  $('framing').hidden = !warn;
}

// ---------------------------------------------------------------- debug recording
/** Saves camera frames (with overlays, side by side) plus tracking data to ./debug. */
let recording = false;
async function recordDebug(seconds = 15) {
  if (recording) return;
  recording = true;
  const id = new Date().toISOString().replace(/[:.]/g, '-');
  const comp = document.createElement('canvas');
  const scale = 640 / cams[0].W;
  comp.width = Math.round(cams.reduce((s, c) => s + c.W * scale, 0));
  comp.height = Math.round(Math.max(...cams.map((c) => c.H * scale)));
  const cctx = comp.getContext('2d');
  const log = [];
  const post = (name, body) => fetch(`/debug/save?name=${name}`, { method: 'POST', body });
  const t0 = performance.now();
  let i = 0;
  try {
    while (performance.now() - t0 < seconds * 1000) {
      const left = Math.ceil(seconds - (performance.now() - t0) / 1000);
      setStatus(`● RECORDING (${left}s) — touch the jellyfish now`, 'err');
      let x = 0;
      for (const c of cams) {
        cctx.drawImage(c.video, x, 0, c.W * scale, c.H * scale);
        cctx.drawImage(c.overlay, x, 0, c.W * scale, c.H * scale);
        x += c.W * scale;
      }
      const blob = await new Promise((r) => comp.toBlob(r, 'image/jpeg', 0.8));
      const frame = `${id}-${String(i).padStart(3, '0')}.jpg`;
      log.push({
        frame,
        t: Math.round(performance.now() - t0),
        viewer: $('viewer').value,
        cams: cams.map((c) => ({
          label: c.label,
          hands: c.lastHands.map((h) => ({ x: Math.round(h.x), y: Math.round(h.y), ppm: Math.round(h.ppm) })),
        })),
        fused,
        gesture: mode() === 'gesture' ? gestures.debug() : undefined,
        fingers: fingersOut,
        zones,
      });
      await post(frame, blob);
      i++;
      await sleep(250);
    }
    await post(`${id}-log.json`, JSON.stringify({ calibs: cams.map((c) => c.calib), display, log }, null, 1));
    setStatus(`Saved ${i} debug frames (${id}).`, 'ok');
  } catch (e) {
    setStatus(`Debug recording failed: ${e.message}`, 'err');
  } finally {
    recording = false;
  }
}

// ---------------------------------------------------------------- main
async function main() {
  setStatus('Starting cameras…');
  // Ask once so device labels are available, then open each camera.
  const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
  probe.getTracks().forEach((t) => t.stop());
  const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  // Which cameras to use: saved ticks, or by default the external cameras when
  // there are at least two (they're usually placed around the pyramid), else all.
  let picks = JSON.parse(localStorage.getItem(PICK_STORE) || 'null');
  if (!picks) {
    const external = all.filter((d) => !/integrated|built-?in|facetime/i.test(d.label));
    picks = (external.length >= 2 ? external : all).map((d) => d.label);
  }
  $('camPicks').replaceChildren(...all.map((d) => {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = picks.includes(d.label);
    box.addEventListener('change', () => {
      const next = [...$('camPicks').querySelectorAll('input')].filter((b) => b.checked).map((b) => b.dataset.label);
      localStorage.setItem(PICK_STORE, JSON.stringify(next));
      location.reload(); // reopen with the new set of cameras
    });
    box.dataset.label = d.label;
    const mode = document.createElement('select');
    mode.title = 'How this camera sees the hologram';
    for (const [v, t] of [['auto', 'auto'], ['side', 'side (reflection)'], ['overhead', 'overhead (screen)']]) mode.add(new Option(t, v));
    mode.value = camModes()[d.label] || 'auto';
    mode.addEventListener('change', () => {
      localStorage.setItem(MODE_STORE, JSON.stringify({ ...camModes(), [d.label]: mode.value }));
      setStatus('Camera mode changed — press Calibrate hologram again.', 'err');
    });
    label.append(box, ` ${d.label || 'Camera'} `, mode);
    return label;
  }));
  const devices = all.filter((d) => picks.includes(d.label)).slice(0, MAX_CAMS);
  if (!devices.length) throw new Error('No cameras ticked — tick at least one under "Cameras".');
  cams = devices.map((d, i) => new Cam(i, d));
  for (const c of cams) {
    try {
      await c.start();
    } catch (e) {
      c.wrap.remove();
      c.failed = e;
    }
  }
  cams = cams.filter((c) => !c.failed);
  if (!cams.length) throw new Error('Could not open any camera.');

  setStatus('Loading hand tracker…');
  const vision = await FilesetResolver.forVisionTasks('/vendor/mediapipe/wasm');
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: '/models/hand_landmarker.task', delegate },
    runningMode: 'VIDEO',
    numHands: 4, // several people may be in view; gestures follow the closest
    // Lower than the 0.5 defaults: hands reaching into the pyramid are often
    // partly hidden or seen edge-on, and we'd rather keep tracking them.
    minHandDetectionConfidence: 0.3,
    minHandPresenceConfidence: 0.3,
    minTrackingConfidence: 0.3,
  });
  for (const c of cams) {
    try {
      c.hands = await HandLandmarker.createFromOptions(vision, opts('GPU'));
    } catch {
      c.hands = await HandLandmarker.createFromOptions(vision, opts('CPU'));
    }
  }
  const anyCalib = cams.some((c) => c.calib);
  setStatus(`${cams.length} camera${cams.length > 1 ? 's' : ''} ready. `
    + (anyCalib ? 'Re-calibrate if you moved the phone or a camera.' : 'Place the phone + pyramid where the cameras can see it, then press Calibrate.'));

  (function loop() {
    track();
    drawAll();
    requestAnimationFrame(loop);
  })();
}

$('calibrate').addEventListener('click', calibrate);
$('finger').addEventListener('click', fingerCalibrate);
$('record').addEventListener('click', () => recordDebug(15));
$('resetView').addEventListener('click', () => net.send({ type: 'reset' }));
$('gate').addEventListener('input', () => ($('gateVal').textContent = $('gate').value));
$('mode').value = localStorage.getItem('holo-mode') || 'touch';
$('mode').addEventListener('change', () => {
  localStorage.setItem('holo-mode', $('mode').value);
  if (mode() === 'touch') net.send({ type: 'pointer', on: false });
  setStatus(mode() === 'gesture' ? 'Gesture mode — hold ✌ to start; hold 3 fingers to stop; pinch to click.' : 'Touch mode — touch the hologram inside the pyramid.');
});
$('viewer').value = localStorage.getItem('holo-viewer') || 'opposite';
$('viewer').addEventListener('change', () => localStorage.setItem('holo-viewer', $('viewer').value));
main().catch((e) => {
  console.error(e);
  setStatus(`Error: ${e.message}`, 'err');
});
