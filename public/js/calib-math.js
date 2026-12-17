// Geometry for calibrating the laptop webcam against the phone + pyramid.
//
// Frames
//  - image:  webcam pixels (u right, v down)
//  - phone:  Q = [x, y, z] in phone viewport CSS px, origin at viewport centre,
//            x right, y down (toward the phone's bottom edge), z INTO the screen.
//            Height above the screen is h = -z. (Right-handed.)
//  - world:  the hologram's Three.js scene (x right, y up, z toward the phone's bottom edge)
//
// A pyramid face facing side s (unit 2D vector, e.g. bottom = [0, 1]) reflects a
// screen point P to the virtual point (P - (P·s)s, h = P·s): a vertical plane
// through the screen centre. So the webcam either sees calibration dots directly
// on the screen (looking down) or reflected in that plane (looking level).

export const HOLO_FOV = 35; // degrees, must match hologram cameras
export const HOLO_DIST = 5.5; // world units, camera distance in hologram.js
export const CSS_PX_PER_METER = 6290; // ~0.159 mm per CSS px on most phones

// ---------- small linear algebra ----------
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const unit = (a) => scale(a, 1 / norm(a));
export const vec = { dot, cross, norm, scale, sub, add, unit };

function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

const mul3 = (A, B) => {
  const C = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) C[i * 3 + j] += A[i * 3 + k] * B[k * 3 + j];
  return C;
};

function normalizer(pts) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const d = pts.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / pts.length || 1;
  const s = Math.SQRT2 / d;
  return { T: [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1], Tinv: [1 / s, 0, cx, 0, 1 / s, cy, 0, 0, 1] };
}

export function applyH(H, p) {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w };
}

/** Least-squares homography mapping src[i] -> dst[i] (>= 4 points). Row-major 3x3. */
export function homography(src, dst) {
  const ns = normalizer(src);
  const nd = normalizer(dst);
  const s = src.map((p) => applyH(ns.T, p));
  const d = dst.map((p) => applyH(nd.T, p));
  const AtA = Array.from({ length: 8 }, () => new Array(8).fill(0));
  const Atb = new Array(8).fill(0);
  const addRow = (row, b) => {
    for (let i = 0; i < 8; i++) {
      Atb[i] += row[i] * b;
      for (let j = 0; j < 8; j++) AtA[i][j] += row[i] * row[j];
    }
  };
  for (let i = 0; i < s.length; i++) {
    const { x, y } = s[i];
    const { x: u, y: v } = d[i];
    addRow([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    addRow([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  }
  const h = solveLinear(AtA, Atb);
  return mul3(nd.Tinv, mul3([...h, 1], ns.T));
}

/** Least-squares affine map src[i] -> dst[i]; returns a mapping function. */
export function fitAffine(src, dst) {
  const AtA = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const bx = [0, 0, 0];
  const by = [0, 0, 0];
  for (let i = 0; i < src.length; i++) {
    const r = [src[i].x, src[i].y, 1];
    for (let a = 0; a < 3; a++) {
      bx[a] += r[a] * dst[i].x;
      by[a] += r[a] * dst[i].y;
      for (let b = 0; b < 3; b++) AtA[a][b] += r[a] * r[b];
    }
  }
  const [a, b, c] = solveLinear(AtA, bx);
  const [d, e, g] = solveLinear(AtA, by);
  const fn = (p) => ({ x: a * p.x + b * p.y + c, y: d * p.x + e * p.y + g });
  fn.params = [a, b, c, d, e, g];
  return fn;
}

// ---------- calibration planes ----------
export const SIDES = { bottom: [0, 1], right: [1, 0], top: [0, -1], left: [-1, 0] };

/**
 * The 2D frame (in phone coords) of the plane the camera sees dots on.
 * mode = { kind: 'direct' } or { kind: 'reflect', side: 'bottom' | ... }
 */
export function planeFrame(mode) {
  if (mode.kind === 'direct') return { E1: [1, 0, 0], E2: [0, 1, 0] };
  const s = SIDES[mode.side];
  return { E1: [-s[1], s[0], 0], E2: [0, 0, -1] }; // lateral, up
}

/** Where a screen point (CSS px from centre) appears in 3D phone coords. */
export function screenPointTo3D(mode, p) {
  if (mode.kind === 'direct') return [p.x, p.y, 0];
  const s = SIDES[mode.side];
  const d = p.x * s[0] + p.y * s[1];
  return [p.x - d * s[0], p.y - d * s[1], -d];
}

/** 2D coords of a screen point within the calibration plane. */
export function planeCoords(mode, p) {
  const Q = screenPointTo3D(mode, p);
  const { E1, E2 } = planeFrame(mode);
  return { x: dot(Q, E1), y: dot(Q, E2) };
}

/**
 * Recover focal length and pose from a plane->image homography.
 * Assumes square pixels and principal point at the image centre.
 */
export function solveCamera(H, imgW, imgH, mode, fOverride) {
  const cx = imgW / 2;
  const cy = imgH / 2;
  const col = (j) => [H[j], H[3 + j], H[6 + j]];
  const center = (h) => [h[0] - cx * h[2], h[1] - cy * h[2], h[2]];
  const a = center(col(0));
  const b = center(col(1));

  // Focal length from r1 ⟂ r2 and |r1| = |r2| (unstable when viewed head-on).
  const cands = [
    -(a[0] * b[0] + a[1] * b[1]) / (a[2] * b[2]),
    (a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2) / (b[2] ** 2 - a[2] ** 2),
  ].filter((f2) => Number.isFinite(f2) && f2 > 0).map(Math.sqrt);
  const fDefault = imgW / 2 / Math.tan((35 * Math.PI) / 180); // ~70° horizontal FOV laptop webcam
  const fEstimated = cands.length ? cands.reduce((s, v) => s + v, 0) / cands.length : NaN;
  let f = fEstimated > 0.55 * imgW && fEstimated < 1.3 * imgW ? fEstimated : fDefault;
  if (fOverride) f = fOverride;

  const kinv = (h) => [(h[0] - cx * h[2]) / f, (h[1] - cy * h[2]) / f, h[2]];
  const m1 = kinv(col(0));
  const m2 = kinv(col(1));
  const m3 = kinv(col(2));
  let lambda = 2 / (norm(m1) + norm(m2));
  if (m3[2] * lambda < 0) lambda = -lambda; // plane in front of the camera
  const r1 = unit(scale(m1, lambda));
  const r2 = unit(sub(scale(m2, lambda), scale(r1, dot(r1, scale(m2, lambda)))));
  const r3 = cross(r1, r2);
  const t = scale(m3, lambda);
  const { E1, E2 } = planeFrame(mode);
  const E3 = cross(E1, E2);
  return { f, fEstimated, cx, cy, R: [r1, r2, r3], t, E: [E1, E2, E3], mode };
}

/** camera-frame point -> phone coords [x, y, z] */
export function camToPhone(cam, P) {
  const d = sub(P, cam.t);
  const a = dot(cam.R[0], d);
  const b = dot(cam.R[1], d);
  const c = dot(cam.R[2], d);
  return add(add(scale(cam.E[0], a), scale(cam.E[1], b)), scale(cam.E[2], c));
}

/** phone coords -> camera-frame point */
export function phoneToCam(cam, Q) {
  const a = dot(Q, cam.E[0]);
  const b = dot(Q, cam.E[1]);
  const c = dot(Q, cam.E[2]);
  return add(add(add(scale(cam.R[0], a), scale(cam.R[1], b)), scale(cam.R[2], c)), cam.t);
}

export function projectCam(cam, P) {
  return { x: (cam.f * P[0]) / P[2] + cam.cx, y: (cam.f * P[1]) / P[2] + cam.cy };
}

/** Camera-frame point on pixel (u, v)'s ray at optical depth Z. */
export function unprojectAtDepth(cam, u, v, Z) {
  return [((u - cam.cx) / cam.f) * Z, ((v - cam.cy) / cam.f) * Z, Z];
}

// ---------- hologram world <-> phone ----------
/** CSS px per world unit, and the height of the world origin above the screen. */
export function worldScale(display) {
  const short = Math.min(display.w, display.h);
  const viewPx = short * display.size;
  const u = viewPx / (2 * Math.tan(((HOLO_FOV / 2) * Math.PI) / 180) * HOLO_DIST);
  const originHeight = short * (display.gap / 2 + display.size / 2);
  return { u, originHeight, viewPx, offset: originHeight };
}

export function phoneToWorld(display, Q) {
  const { u, originHeight } = worldScale(display);
  return { x: Q[0] / u, y: (-Q[2] - originHeight) / u, z: Q[1] / u };
}

export function worldToPhone(display, w) {
  const { u, originHeight } = worldScale(display);
  return [w.x * u, w.z * u, -(w.y * u + originHeight)];
}

/** Centre of each pyramid view on screen (CSS px from centre, y down). */
export function viewCenter(display, side) {
  const { offset } = worldScale(display);
  const s = SIDES[side];
  return { x: s[0] * offset, y: s[1] * offset };
}
