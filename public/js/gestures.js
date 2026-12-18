// Hand-gesture control for the hologram (mid-air, outside the pyramid).
//
//   ✌  V sign held ~0.5 s   -> start control
//   🤟 3 fingers held ~0.5 s -> stop control (index + middle + ring up)
//   ☝  index finger         -> moves a pointer across the hologram (air trackpad)
//   🤏 thumb + index pinch   -> click at the pointer
//   ✊ fist                  -> grab: move the fist left/right to turn the hologram
//   🖐 open the hand         -> let go: the hologram stays paused at that angle
//   ✌  V sign (while paused) -> resume the automatic rotation
//
// Fingers are classified from the hand SKELETON: the accumulated bend angles at
// each finger's three joints, from MediaPipe's 3D world landmarks (the method
// Google describes for its own gesture classification). Bend angles stay reliable
// when fingers hide each other, e.g. in a fist. Each finger has hysteresis, a
// gesture must be steady for a few frames, and hand motion is One-Euro filtered.

const WRIST = 0;
const THUMB = [1, 2, 3, 4];
const INDEX = [5, 6, 7, 8];
const MIDDLE = [9, 10, 11, 12];
const RING = [13, 14, 15, 16];
const PINKY = [17, 18, 19, 20];
const FINGERS = { index: INDEX, middle: MIDDLE, ring: RING, pinky: PINKY };

// Total bend (degrees) over the three joints: straight finger ~0-40, fist ~180+.
const EXTENDED_BELOW = 70;
const FOLDED_ABOVE = 125;
const STEADY_FRAMES = 3; // a gesture must last this many frames to count

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len = (v) => Math.hypot(v.x, v.y, v.z);
const d3 = (a, b) => len(sub(a, b));
function angle(u, v) {
  const c = (u.x * v.x + u.y * v.y + u.z * v.z) / (len(u) * len(v) || 1);
  return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
}

/** Total bend of a finger (degrees) at its knuckle, middle and end joints. */
export function fingerCurl(wl, [mcp, pip, dip, tip]) {
  const base = sub(wl[mcp], wl[WRIST]);
  const s1 = sub(wl[pip], wl[mcp]);
  const s2 = sub(wl[dip], wl[pip]);
  const s3 = sub(wl[tip], wl[dip]);
  return angle(base, s1) + angle(s1, s2) + angle(s2, s3);
}

/** Hand size: wrist to middle-finger knuckle (for scale-free thresholds). */
const palm = (wl) => d3(wl[WRIST], wl[MIDDLE[0]]);

/** Pinch amount: thumb-tip to index-tip distance relative to hand size. */
export function pinchRatio(wl) {
  return d3(wl[THUMB[3]], wl[INDEX[3]]) / palm(wl);
}

/** Apparent hand size in the image (px) — bigger = closer to the camera. */
function imageSize(lm, W, H) {
  return Math.hypot((lm[WRIST].x - lm[MIDDLE[0]].x) * W, (lm[WRIST].y - lm[MIDDLE[0]].y) * H);
}

/**
 * One Euro filter (Casiez et al.): smooths jitter when the hand is slow, but
 * keeps fast movements responsive.
 */
class OneEuro {
  constructor(minCutoff = 1.2, beta = 0.02, dCutoff = 1.0) {
    Object.assign(this, { minCutoff, beta, dCutoff, x: null, dx: 0 });
  }

  static alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  reset() {
    this.x = null;
    this.dx = 0;
  }

  filter(value, dt) {
    if (this.x === null || dt <= 0) {
      this.x = value;
      return value;
    }
    const dx = (value - this.x) / dt;
    this.dx += OneEuro.alpha(this.dCutoff, dt) * (dx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += OneEuro.alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

/** Image distance (px) between two hands' pinch points (thumb tip + index tip midpoints). */
function pinchDist([a, b], W, H) {
  const mid = (lm) => ({ x: ((lm[4].x + lm[8].x) / 2) * W, y: ((lm[4].y + lm[8].y) / 2) * H });
  const p = mid(a.lm);
  const q = mid(b.lm);
  return Math.hypot(p.x - q.x, p.y - q.y);
}

export class GestureController {
  constructor() {
    this.on = false; // control active
    this.vTime = 0; // how long the current start/stop/resume sign has been held
    this.vLatched = false; // sign already acted; wait for release
    this.releaseTime = 0;
    this.pinched = false;
    this.origin = null; // image position (px) that maps to the hologram centre
    this.pointer = { x: 0, y: 0 }; // in the viewer's plane, world units (x right, y up)
    this.tipX = new OneEuro();
    this.tipY = new OneEuro();
    this.hand = null; // the tracked hand (closest person)
    this.lastToggle = 0;
    this.grabbing = false; // fist held: turning the hologram
    this.paused = false; // automatic rotation paused (after letting go)
    this.openTime = 0;
    this.palmX = new OneEuro(1.0, 0.03);
    this.lastPalmX = null;
    // Skeleton state: per-finger extended/folded with hysteresis, and a steady label.
    this.fingerState = { index: 'ext', middle: 'ext', ring: 'ext', pinky: 'ext' };
    this.curls = {};
    this.candidate = null;
    this.candidateFrames = 0;
    this.label = 'none'; // steady gesture: v | three | fist | point | open | two | none
    this.sign = null;
    // 🤏🤏 two-hand zoom: pinch with both hands and pull apart / push together.
    this.zoom = 1; // current zoom factor (sent to the phone)
    this.zooming = false;
    this.zoomStart = null; // { dist, zoom } when both pinches began
    this.zoomEndTime = 0;
    this.pinchTime = 0; // how long the current one-hand pinch has been held
    this.pinchUsed = false; // the current pinch turned into a zoom: don't click on release
  }

  /**
   * Two-hand zoom. Returns true while zooming (other gestures are then frozen).
   * Uses the two biggest hands; distance between their pinch points (thumb+index
   * midpoints) sets the zoom relative to when both pinches started.
   */
  twoHandZoom(hands, W, H, dt, ev) {
    const two = [...hands].sort((a, b) => imageSize(b.lm, W, H) - imageSize(a.lm, W, H)).slice(0, 2);
    const ratios = two.map((h) => pinchRatio(h.wl));
    const both = two.length === 2 && ratios.every((r) => r < 0.3);
    const eitherOpen = two.length < 2 || ratios.some((r) => r > 0.45);
    if (!this.zooming && both) {
      this.zooming = true;
      this.zoomStart = { dist: pinchDist(two, W, H), zoom: this.zoom };
      this.zoomEndTime = 0;
      this.pinchUsed = true;
      ev.zoomStart = true;
    }
    if (!this.zooming) return false;
    if (eitherOpen) {
      // Let go after a short grace period (one noisy frame doesn't end it).
      this.zoomEndTime += dt;
      if (this.zoomEndTime > 0.15) {
        this.zooming = false;
        ev.zoomEnd = true;
        return false;
      }
      return true;
    }
    this.zoomEndTime = 0;
    const d = pinchDist(two, W, H);
    if (this.zoomStart.dist > 1) {
      const z = Math.max(0.5, Math.min(2.5, this.zoomStart.zoom * (d / this.zoomStart.dist)));
      if (Math.abs(z - this.zoom) > 0.005) {
        this.zoom = z;
        ev.zoom = z;
      }
    }
    return true;
  }

  /** Classify the hand pose from the skeleton (with hysteresis + steadiness). */
  classify(wl) {
    for (const [name, joints] of Object.entries(FINGERS)) {
      const c = fingerCurl(wl, joints);
      this.curls[name] = Math.round(c);
      if (c < EXTENDED_BELOW) this.fingerState[name] = 'ext';
      else if (c > FOLDED_ABOVE) this.fingerState[name] = 'fold';
      // in between: keep the previous state
    }
    const f = this.fingerState;
    const up = (n) => f[n] === 'ext';
    const down = (n) => f[n] === 'fold';
    let raw = 'none';
    if (down('index') && down('middle') && down('ring') && down('pinky')) raw = 'fist';
    else if (up('index') && up('middle') && up('ring') && down('pinky')) raw = 'three';
    else if (up('index') && up('middle') && down('ring') && down('pinky')) {
      // V: the two fingers spread apart (not held together).
      raw = d3(wl[INDEX[3]], wl[MIDDLE[3]]) > palm(wl) * 0.3 ? 'v' : 'two';
    } else if (up('index') && down('middle') && down('ring') && down('pinky')) raw = 'point';
    else if (up('index') && up('middle') && up('ring') && up('pinky')) raw = 'open';
    // Only switch the steady label after it has held for a few frames.
    if (raw === this.candidate) this.candidateFrames++;
    else {
      this.candidate = raw;
      this.candidateFrames = 1;
    }
    if (this.candidateFrames >= STEADY_FRAMES) this.label = raw;
    return this.label;
  }

  /**
   * hands: [{ lm (normalised image landmarks), wl (world landmarks) }], W/H: image size.
   * Returns events for this frame: { toggled, clicked, rotate (radians), grab, release, resume }.
   */
  update(hands, W, H, dt) {
    const ev = { toggled: false, clicked: false };
    // Follow the closest person's hand: the biggest in the image. Stick with the
    // current hand unless another is clearly bigger (avoids flicking between people).
    let pick = null;
    for (const h of hands) {
      const size = imageSize(h.lm, W, H);
      const near = this.hand
        ? Math.hypot((h.lm[WRIST].x - this.hand.x) * W, (h.lm[WRIST].y - this.hand.y) * H) < size * 1.5
        : false;
      const score = size * (near ? 1.4 : 1);
      if (!pick || score > pick.score) pick = { h, score, size };
    }
    if (!pick) {
      this.hand = null;
      this.vTime = 0;
      this.pinched = false;
      this.sign = null;
      // Hand gone while grabbing = let go (after a short grace period).
      this.openTime += dt;
      if (this.grabbing && this.openTime > 0.4) {
        this.grabbing = false;
        this.paused = true;
        ev.release = true;
      }
      return ev;
    }
    const { lm, wl } = pick.h;
    this.hand = { x: lm[WRIST].x, y: lm[WRIST].y, size: pick.size, lm, side: pick.h.side };
    const label = this.classify(wl);
    this.sign = label === 'v' || label === 'three' ? label : null;

    // Signs (each held ~0.5 s, then released before it can act again):
    //   ✌ when off -> start control (and resume rotation)
    //   🤟 when on  -> stop control
    //   ✌ when on and paused -> resume the automatic rotation
    const now = performance.now();
    const sign = this.sign;
    const acts = sign && ((!this.on && sign === 'v') || (this.on && sign === 'three') || (this.on && sign === 'v' && this.paused));
    if (acts) {
      this.vTime += dt;
      this.releaseTime = 0;
      if (!this.vLatched && this.vTime > 0.5 && now - this.lastToggle > 1000) {
        this.vLatched = true;
        this.lastToggle = now;
        if (this.on && sign === 'v') {
          ev.resume = true; // rotate again
          this.paused = false;
        } else {
          this.on = !this.on;
          ev.toggled = true;
          this.origin = null; // re-centre the pointer on the hand's current position
          this.tipX.reset();
          this.tipY.reset();
          this.pointer = { x: 0, y: 0 };
          if (this.on) {
            ev.resume = true;
            this.paused = false;
          }
        }
      }
    } else if (sign) {
      this.vTime = 0;
      this.releaseTime = 0;
    } else {
      this.vTime = 0;
      this.releaseTime += dt;
      if (this.releaseTime > 0.3) this.vLatched = false;
    }
    if (!this.on) {
      this.pinched = false;
      this.grabbing = false;
      this.zooming = false;
      return ev;
    }

    // 🤏🤏 both hands pinching: zoom (pointer, clicks and grabbing wait).
    if (this.twoHandZoom(hands, W, H, dt, ev)) return ev;

    // ✊ grab & turn: a steady fist grabs; moving it left/right turns the hologram;
    // opening the hand (steadily, ~0.3 s) lets go and leaves it paused at that angle.
    const palmXraw = ((lm[WRIST].x + lm[INDEX[0]].x + lm[PINKY[0]].x) / 3) * W;
    if (label === 'fist') this.openTime = 0;
    else this.openTime += dt;
    if (!this.grabbing && label === 'fist') {
      this.grabbing = true;
      this.palmX.reset();
      this.lastPalmX = this.palmX.filter(palmXraw, dt);
      ev.grab = true;
    } else if (this.grabbing && this.openTime > 0.3) {
      this.grabbing = false;
      this.paused = true;
      ev.release = true;
    }
    if (this.grabbing) {
      const x = this.palmX.filter(palmXraw, dt);
      const dx = this.lastPalmX - x;
      this.lastPalmX = x;
      // The camera faces the user: moving right = image left. Positive yaw turns the
      // side facing the viewer toward their right, so the hologram follows the hand.
      // A ~30%-of-image sweep turns it half a revolution.
      if (Math.abs(dx) > 0.3) ev.rotate = (dx / W) * (Math.PI / 0.3);
      this.pinched = false;
      return ev; // pointer and clicks are frozen while grabbing
    }

    // ☝ pointer: index fingertip, relative to where the hand was when control started.
    // Held still while pinching, so the click lands where you aimed.
    const tx = this.tipX.filter(lm[INDEX[3]].x * W, dt);
    const ty = this.tipY.filter(lm[INDEX[3]].y * H, dt);
    if (!this.origin) this.origin = { x: tx, y: ty };
    // Moving the hand ~30% of the image width sweeps the whole hologram (~3 units).
    const gain = 3 / (0.3 * W);
    if (!this.pinched) {
      this.pointer = {
        x: Math.max(-1.6, Math.min(1.6, (this.origin.x - tx) * gain)),
        y: Math.max(-1.4, Math.min(1.6, (this.origin.y - ty) * gain)),
      };
    }

    // 🤏 click on a quick pinch, fired on RELEASE — so a pinch that becomes a
    // two-hand zoom (or is held long) never clicks. Not during a sign or fist.
    const r = pinchRatio(wl);
    if (!this.pinched && r < 0.3 && !this.sign && label !== 'fist') {
      this.pinched = true;
      this.pinchTime = 0;
      this.pinchUsed = false;
    } else if (this.pinched) {
      this.pinchTime += dt;
      if (r > 0.45) {
        this.pinched = false;
        if (!this.pinchUsed && this.pinchTime < 0.6) ev.clicked = true;
      }
    }
    return ev;
  }

  /** Snapshot for debug recordings. */
  debug() {
    return {
      on: this.on, label: this.label, side: this.hand?.side, grabbing: this.grabbing, paused: this.paused, curls: { ...this.curls },
      fingers: { ...this.fingerState }, pointer: this.pointer, pinched: this.pinched, zooming: this.zooming, zoom: this.zoom,
    };
  }
}
