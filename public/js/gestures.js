// Hand-gesture control for the hologram (mid-air, outside the pyramid).
//
//   ✌  V sign held ~0.5 s   -> start control
//   🤟 3 fingers held ~0.5 s -> stop control (index + middle + ring up)
//   ☝  index finger         -> moves a pointer across the hologram (air trackpad)
//   🤏 thumb + index pinch   -> click at the pointer
//   ✊ fist                  -> grab: move the fist left/right to turn the hologram
//   ✊ -> any other pose     -> let go: the hologram stays paused at that angle
//   (An open hand is the natural resting pose, so it never triggers anything.)
//   ✌  V sign (while paused) -> resume the automatic rotation
//   Only the RIGHT hand controls (signs, fist, pointer, pinch). The LEFT hand is
//   just a modifier for the right hand's pinch:
//   ✊ left fist  + right pinch -> zoom IN at the pointed spot (on release)
//   ✊ left fist  + right ✊ moved left/right -> slide the model sideways
//   ✌✌ V with both hands, held ~1 s -> reset the view
//   ✌  left V     + right pinch -> zoom OUT from the pointed spot (on release)
//
// Several people: whoever shows ✌ first takes control. Their right hand is then
// followed frame to frame (position + size) and everyone else's hands are
// ignored, until they stop (3 fingers) or leave the view for OWNER_TIMEOUT s.
// Their left hand is the one beside the right at a similar size (same depth).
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
const OWNER_TIMEOUT = 3; // s: controller's hand out of view this long -> control is free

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

/** State-free pose check, to spot who is showing ✌ before anyone has control. */
function quickPose(wl) {
  const mid = (EXTENDED_BELOW + FOLDED_ABOVE) / 2;
  const up = {};
  for (const [name, joints] of Object.entries(FINGERS)) up[name] = fingerCurl(wl, joints) < mid;
  if (up.index && up.middle && !up.ring && !up.pinky) return d3(wl[INDEX[3]], wl[MIDDLE[3]]) > palm(wl) * 0.3 ? 'v' : 'two';
  return 'other';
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
    this.pinchTime = 0; // how long the current pinch has been held
    // Left hand = modifier (its own steady pose classifier).
    this.leftPose = { fingerState: { index: 'ext', middle: 'ext', ring: 'ext', pinky: 'ext' }, curls: {}, candidate: null, candidateFrames: 0, label: 'none' };
    this.modifier = null; // 'zoomIn' (left ✊) | 'zoomOut' (left ✌) | null
    this.leftHand = null;
    this.resetTime = 0; // how long ✌✌ has been held
    this.resetLatched = false;
    this.resetting = false;
    this.owner = null; // controller's right hand { x, y, size } in image px, while control is on
    this.ownerLost = 0; // s the controller's hand has been out of view
    this.ignored = []; // other people's hands (for the tracker overlay)
  }

  /**
   * Choose the controlling RIGHT hand and its person's LEFT (modifier) hand.
   * - Control on: follow the controller's right hand (nearest to where it was,
   *   at a similar size). Other people's hands are ignored.
   * - Control off: a right hand showing ✌ comes first, so the first person to
   *   sign takes control; otherwise the biggest (closest) right hand.
   * The left hand must be beside that right hand at a similar size. Handedness
   * is used when known; otherwise image position (in this camera feed the
   * user's right hand is on the image's right).
   */
  pickHands(hands, W, H, dt) {
    const all = hands.map((h) => ({ h, size: imageSize(h.lm, W, H), x: h.lm[WRIST].x * W, y: h.lm[WRIST].y * H }));
    let right = null;
    if (this.owner) {
      const o = this.owner;
      // Near where it was; a little more room after a short loss, but never so
      // much that a neighbour's hand gets taken over.
      const reach = o.size * (3 + 2 * Math.min(1, this.ownerLost));
      let best = Infinity;
      for (const s of all) {
        const ratio = s.size / o.size;
        if (ratio < 0.5 || ratio > 2) continue; // much nearer or farther: someone else
        const d = Math.hypot(s.x - o.x, s.y - o.y) + (s.h.side === 'left' ? o.size * 2 : 0);
        if (d < reach && d < best) {
          best = d;
          right = s;
        }
      }
      if (right) {
        this.owner = { x: right.x, y: right.y, size: right.size };
        this.ownerLost = 0;
      } else this.ownerLost += dt;
    } else {
      const rights = all.filter((s) => s.h.side !== 'left').sort((a, b) => b.size - a.size);
      right = rights.find((s) => quickPose(s.h.wl) === 'v') || rights[0] || null;
      // A different person's hand: their sign starts fresh (no latch from the last one).
      const last = this.lastPick;
      if (right && last && Math.hypot(right.x - last.x, right.y - last.y) > 3 * Math.max(right.size, last.size)) {
        this.vLatched = false;
        this.vTime = 0;
      }
    }
    this.lastPick = right ? { x: right.x, y: right.y, size: right.size } : this.lastPick;
    let left = null;
    if (right) {
      let best = Infinity;
      for (const s of all) {
        if (s === right) continue;
        const ratio = s.size / right.size;
        if (ratio < 0.5 || ratio > 2) continue;
        const sideOk = s.h.side && right.h.side && s.h.side !== right.h.side ? s.h.side === 'left' : s.x < right.x;
        if (!sideOk) continue;
        const d = Math.hypot(s.x - right.x, s.y - right.y);
        if (d < right.size * 6 && d < best) {
          best = d;
          left = s;
        }
      }
    }
    this.ignored = this.owner ? all.filter((s) => s !== right && s !== left).map((s) => s.h) : [];
    return { right: right?.h || null, left: left?.h || null, rightSize: right?.size || 0 };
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
    // Right hand controls, left modifies; with several people, the controller's.
    const { right, left, rightSize } = this.pickHands(hands, W, H, dt);
    // The controller left (hand out of view too long): control is free again.
    if (this.owner && this.ownerLost > OWNER_TIMEOUT) {
      this.owner = null;
      if (this.on) {
        this.on = false;
        ev.toggled = true;
        ev.ownerLeft = true;
        if (this.grabbing) ev.release = true;
        this.grabbing = false;
        this.pinched = false;
      }
    }
    this.leftHand = left;
    if (left) {
      const lp = GestureController.prototype.classify.call(this.leftPose, left.wl);
      const want = lp === 'fist' ? 'zoomIn' : lp === 'v' || lp === 'two' ? 'zoomOut' : null; // loose V counts too
      // The left pose must be held steadily (~0.4 s) to count, so a hand that's
      // just passing through or curling at rest doesn't turn a click into a zoom.
      if (want && want === this.leftWant) this.leftHeld += dt;
      else this.leftHeld = 0;
      this.leftWant = want;
      this.modifier = want && this.leftHeld > 0.4 ? want : null;
    } else {
      this.modifier = null;
      this.leftWant = null;
      this.leftHeld = 0;
      this.leftPose.label = 'none';
      this.leftPose.candidate = null;
    }
    // Everything (start/stop, turn, point, pinch) is done by the RIGHT hand only.
    const pick = right ? { h: right, size: rightSize } : null;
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
    // ✌✌ both hands in a V, held ~1 s -> reset the view (zoom, slide, turn, organ).
    const leftV = !!this.leftHand && (this.leftPose.label === 'v' || this.leftPose.label === 'two');
    const bothV = this.on && sign === 'v' && leftV;
    this.resetting = bothV;
    if (bothV) {
      this.resetTime += dt;
      this.vTime = 0;
      if (!this.resetLatched && this.resetTime > 1) {
        this.resetLatched = true;
        this.paused = false;
        ev.reset = true;
      }
    } else {
      this.resetTime = 0;
      this.resetLatched = false;
    }
    const acts = !bothV && sign && ((!this.on && sign === 'v') || (this.on && sign === 'three') || (this.on && sign === 'v' && this.paused));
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
          // Control belongs to the person who made the sign, until they stop.
          this.owner = this.on ? { x: lm[WRIST].x * W, y: lm[WRIST].y * H, size: pick.size } : null;
          this.ownerLost = 0;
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
      return ev;
    }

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
      // ✊✊ with the LEFT hand also in a fist, the same motion slides the model
      // sideways instead (same gain as the pointer: ~30% of the image = 3 units).
      this.panning = this.leftPose.label === 'fist' && !!this.leftHand;
      if (Math.abs(dx) > 0.3) {
        if (this.panning) ev.pan = -dx * (3 / (0.3 * W)); // same direction as the pointer
        else ev.rotate = (dx / W) * (Math.PI / 0.3);
      }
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
        x: Math.max(-1.6, Math.min(1.6, (tx - this.origin.x) * gain)),
        y: Math.max(-1.4, Math.min(1.6, (this.origin.y - ty) * gain)),
      };
    }

    // 🤏 pinch, acted on at RELEASE (the pointer holds still meanwhile):
    //   left hand ✊ / ✌ held -> zoom in / out at the pointer; otherwise a click.
    //   Not during a sign or fist.
    const r = pinchRatio(wl);
    if (!this.pinched && r < 0.3 && !this.sign && label !== 'fist') {
      this.pinched = true;
      this.pinchTime = 0;
    } else if (this.pinched) {
      this.pinchTime += dt;
      if (r > 0.45) {
        this.pinched = false;
        if (this.modifier) ev.zoom = this.modifier === 'zoomIn' ? 1.5 : 1 / 1.5;
        else ev.clicked = true; // any pinch length: release = click
      }
    }
    return ev;
  }

  /** Snapshot for debug recordings. */
  debug() {
    return {
      on: this.on, label: this.label, side: this.hand?.side, grabbing: this.grabbing, paused: this.paused, curls: { ...this.curls },
      fingers: { ...this.fingerState }, pointer: this.pointer, pinched: this.pinched, modifier: this.modifier, leftLabel: this.leftPose.label,
    };
  }
}
