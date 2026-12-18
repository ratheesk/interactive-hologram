// Hand-gesture control for the hologram (mid-air, outside the pyramid).
//
//   ✌  V sign held ~0.5 s   -> start control
//   🤟 3 fingers held ~0.5 s -> stop control (index + middle + ring up)
//   ✊ fist                  -> grab: move the fist left/right to turn the hologram
//   🖐 open the hand         -> let go: the hologram stays paused at that angle
//   ✌  V sign (while paused) -> resume the automatic rotation
//   ☝  index finger         -> moves a pointer across the hologram (air trackpad)
//   🤏 thumb + index pinch   -> click at the pointer
//
// Gestures are read from MediaPipe's 3D world landmarks (metres, hand-centred),
// so they don't depend on how big the hand looks or where it is in the image.

const WRIST = 0;
const THUMB = [1, 2, 3, 4];
const INDEX = [5, 6, 7, 8];
const MIDDLE = [9, 10, 11, 12];
const RING = [13, 14, 15, 16];
const PINKY = [17, 18, 19, 20];

const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** A finger is extended when its tip is much farther from the wrist than its middle joint. */
function extended(wl, [, pip, , tip]) {
  return d3(wl[WRIST], wl[tip]) > d3(wl[WRIST], wl[pip]) * 1.22;
}

/** Folded: tip pulled back toward the palm. */
function folded(wl, [mcp, , , tip]) {
  return d3(wl[WRIST], wl[tip]) < d3(wl[WRIST], wl[mcp]) * 1.25;
}

/** Hand size: wrist to middle-finger knuckle (for scale-free thresholds). */
const palm = (wl) => d3(wl[WRIST], wl[MIDDLE[0]]);

export function isVSign(wl) {
  if (!extended(wl, INDEX) || !extended(wl, MIDDLE)) return false;
  if (!folded(wl, RING) || !folded(wl, PINKY)) return false;
  // Index and middle tips spread apart (a V, not two fingers held together).
  return d3(wl[INDEX[3]], wl[MIDDLE[3]]) > palm(wl) * 0.35;
}

/** Three fingers up (index, middle, ring), little finger folded: the stop sign. */
export function isThreeFingers(wl) {
  return extended(wl, INDEX) && extended(wl, MIDDLE) && extended(wl, RING) && folded(wl, PINKY);
}

/** Fist: all four fingers folded (thumb can be anywhere). */
export function isFist(wl) {
  return folded(wl, INDEX) && folded(wl, MIDDLE) && folded(wl, RING) && folded(wl, PINKY);
}

/** Pinch amount: thumb-tip to index-tip distance relative to hand size. */
export function pinchRatio(wl) {
  return d3(wl[THUMB[3]], wl[INDEX[3]]) / palm(wl);
}

/** Apparent hand size in the image (px) — bigger = closer to the camera. */
function imageSize(lm, W, H) {
  return Math.hypot((lm[WRIST].x - lm[MIDDLE[0]].x) * W, (lm[WRIST].y - lm[MIDDLE[0]].y) * H);
}

export class GestureController {
  constructor() {
    this.on = false; // control active
    this.vTime = 0; // how long the V sign has been held
    this.vLatched = false; // V already acted; wait for release
    this.releaseTime = 0;
    this.pinched = false;
    this.origin = null; // image position (px) that maps to the hologram centre
    this.pointer = { x: 0, y: 0 }; // in the viewer's plane, world units (x right, y up)
    this.smooth = null;
    this.hand = null; // the tracked hand (closest person)
    this.lastToggle = 0;
    this.grabbing = false; // fist held: turning the hologram
    this.paused = false; // automatic rotation paused (after letting go)
    this.fistTime = 0;
    this.openTime = 0;
    this.grabPrevX = 0;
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
      return ev;
    }
    const { lm, wl } = pick.h;
    this.hand = { x: lm[WRIST].x, y: lm[WRIST].y, size: pick.size, lm };

    // Signs (each held ~0.5 s, then released before it can act again):
    //   ✌ when off -> start control (and resume rotation)
    //   🤟 when on  -> stop control
    //   ✌ when on and paused -> resume the automatic rotation
    const now = performance.now();
    const sign = isVSign(wl) ? 'v' : isThreeFingers(wl) ? 'three' : null;
    this.sign = sign;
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
          this.smooth = null;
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

    // ✊ grab & turn: a fist (held briefly) grabs; moving it left/right turns the
    // hologram; opening the hand lets go and leaves it paused at that angle.
    const fist = isFist(wl);
    this.fistTime = fist ? this.fistTime + dt : 0;
    this.openTime = fist ? 0 : this.openTime + dt;
    const palmX = ((lm[WRIST].x + lm[INDEX[0]].x + lm[PINKY[0]].x) / 3) * W;
    if (!this.grabbing && this.fistTime > 0.2) {
      this.grabbing = true;
      this.grabPrevX = palmX;
      ev.grab = true;
    } else if (this.grabbing && this.openTime > 0.25) {
      this.grabbing = false;
      this.paused = true;
      ev.release = true;
    }
    if (this.grabbing) {
      // The camera faces the user: moving right = image left. Positive yaw turns the
      // side facing the viewer toward their right, so the hologram follows the hand.
      // A ~30%-of-image sweep turns it half a revolution.
      ev.rotate = ((this.grabPrevX - palmX) / W) * (Math.PI / 0.3);
      this.grabPrevX = palmX;
      this.pinched = false;
      return ev; // pointer and clicks are frozen while grabbing
    }

    // ☝ pointer: index fingertip, relative to where the hand was when control started.
    const tip = { x: lm[INDEX[3]].x * W, y: lm[INDEX[3]].y * H };
    this.smooth = this.smooth ? { x: this.smooth.x + (tip.x - this.smooth.x) * 0.45, y: this.smooth.y + (tip.y - this.smooth.y) * 0.45 } : tip;
    if (!this.origin) this.origin = { ...this.smooth };
    // Moving the hand ~30% of the image width sweeps the whole hologram (~3 units).
    // The camera faces the user, so the user's right is the image's left.
    const gain = 3 / (0.3 * W);
    this.pointer = {
      x: Math.max(-1.6, Math.min(1.6, (this.origin.x - this.smooth.x) * gain)),
      y: Math.max(-1.4, Math.min(1.6, (this.origin.y - this.smooth.y) * gain)),
    };

    // 🤏 click on pinch (with hysteresis so one pinch = one click). Not while
    // making the V sign (that's the on/off gesture).
    const r = pinchRatio(wl);
    if (!this.pinched && r < 0.3 && !this.sign && !fist) {
      this.pinched = true;
      ev.clicked = true;
    } else if (this.pinched && r > 0.45) {
      this.pinched = false;
    }
    return ev;
  }
}
