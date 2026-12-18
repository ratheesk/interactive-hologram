// Builds public/anatomy/anatomy.glb from the BodyParts3D organ meshes.
//
// Source: BodyParts3D, © The Database Center for Life Science, licensed under
// CC BY 4.0 (https://dbarchive.biosciencedbc.jp/en/bodyparts3d/).
// Download partof_BP3D_4.0_obj_99.zip and partof_element_parts.txt from
// https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/ , unzip, then run:
//
//   node scripts/build-anatomy.mjs <folder with partof_element_parts.txt> <folder with the .obj files>
//
// Each organ's parts are merged into one mesh, converted to three.js axes
// (y up, body facing +z, metres), welded and simplified to a phone-friendly
// triangle budget, and written as one node per organ.
import fs from 'node:fs';
import path from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { weld, simplify, dedup, prune } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';

const [listDir, objDir] = process.argv.slice(2);
if (!listDir || !objDir) {
  console.error('Usage: node scripts/build-anatomy.mjs <list folder> <obj folder>');
  process.exit(1);
}

// id, BodyParts3D concept names (merged), display colour, triangle budget
const ORGANS = [
  // The external genitals are smoothed away (mannequin-like) for a school setting.
  { id: 'skin', names: ['skin'], color: [0.3, 0.85, 1.0], tris: 24000,
    fair: { center: [0, 0.71, 0.12], radii: [0.075, 0.12, 0.12], iters: 400 } },
  { id: 'skeleton', names: ['skeletal system'], color: [0.9, 0.9, 0.82], tris: 30000 },
  { id: 'brain', names: ['brain'], color: [1.0, 0.62, 0.75], tris: 18000 },
  { id: 'heart', names: ['heart'], color: [1.0, 0.22, 0.3], tris: 14000 },
  // BodyParts3D's lungs are only the airway tree and vessels (no outer surface),
  // so each lobe also gets a shell wrapped around its branches (see lobeShells).
  { id: 'lungs', names: ['right lung', 'left lung'], color: [1.0, 0.55, 0.65], tris: 16000,
    shells: [['right lung'], ['left lung']] },
  { id: 'trachea', names: ['trachea'], color: [0.75, 0.85, 1.0], tris: 2500 },
  { id: 'esophagus', names: ['esophagus'], color: [0.95, 0.6, 0.45], tris: 600 },
  { id: 'liver', names: ['liver'], color: [0.75, 0.25, 0.2], tris: 9000 },
  { id: 'gallbladder', names: ['gallbladder'], color: [0.3, 0.8, 0.35], tris: 1500 },
  { id: 'stomach', names: ['stomach'], color: [1.0, 0.65, 0.4], tris: 1810 },
  { id: 'pancreas', names: ['pancreas'], color: [1.0, 0.85, 0.45], tris: 4000 },
  { id: 'small_intestine', names: ['small intestine'], color: [1.0, 0.55, 0.5], tris: 9000 },
  { id: 'large_intestine', names: ['large intestine'], color: [0.85, 0.55, 0.35], tris: 9000 },
  { id: 'kidneys', names: ['right kidney', 'left kidney'], color: [0.85, 0.3, 0.35], tris: 5292 },
  { id: 'bladder', names: ['urinary bladder'], color: [1.0, 0.85, 0.3], tris: 226 },
];

const rows = fs.readFileSync(path.join(listDir, 'partof_element_parts.txt'), 'utf8').trim().split('\n').slice(1).map((l) => l.split('\t'));
const files = {};
for (const [, name, fj] of rows) (files[name] ||= new Set()).add(fj.trim());

/** Parse an OBJ (v + f only) into positions/indices, appended to acc. */
function addObj(file, acc) {
  const base = acc.pos.length / 3;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (line.startsWith('v ')) {
      const [x, y, z] = line.trim().split(/\s+/).slice(1, 4).map(Number);
      // BodyParts3D: mm, z up, front = -y, patient's left = +x.
      // three.js: metres, y up, body facing +z.
      acc.pos.push(x / 1000, z / 1000, -y / 1000);
    } else if (line.startsWith('f ')) {
      const idx = line.trim().split(/\s+/).slice(1).map((t) => parseInt(t, 10) - 1 + base);
      for (let i = 1; i + 1 < idx.length; i++) acc.idx.push(idx[0], idx[i], idx[i + 1]);
    }
  }
}

/**
 * Lung surface stand-in: for each lung, the convex hull of its airway/vessel
 * branches, pushed out a little (the branches stop short of the lung's edge).
 * Appended to acc as extra triangles.
 */
function lobeShells(groups, acc, grow = 1.08) {
  for (const group of groups) {
    const lobe = group.join(' + ');
    const tmp = { pos: [], idx: [] };
    for (const fj of new Set(group.flatMap((g) => [...(files[g] || [])]))) {
      const f = path.join(objDir, `${fj}.obj`);
      if (fs.existsSync(f)) addObj(f, tmp);
    }
    if (tmp.pos.length < 12) continue;
    const pts = [];
    const c = new THREE.Vector3();
    for (let i = 0; i < tmp.pos.length; i += 3) {
      const v = new THREE.Vector3(tmp.pos[i], tmp.pos[i + 1], tmp.pos[i + 2]);
      pts.push(v);
      c.add(v);
    }
    c.divideScalar(pts.length);
    // Ignore stray branches: keep points within the 2nd-98th percentile on each axis.
    const lim = ['x', 'y', 'z'].map((ax) => {
      const v = pts.map((p) => p[ax]).sort((m, n) => m - n);
      return [v[Math.floor(v.length * 0.02)], v[Math.floor(v.length * 0.98)]];
    });
    const kept = pts.filter((p) => ['x', 'y', 'z'].every((ax, k) => p[ax] >= lim[k][0] && p[ax] <= lim[k][1]));
    for (const v of kept) v.sub(c).multiplyScalar(grow).add(c);
    const hull = new ConvexGeometry(kept).getAttribute('position').array; // non-indexed triangles
    const base = acc.pos.length / 3;
    for (let i = 0; i < hull.length; i++) acc.pos.push(hull[i]);
    for (let i = 0; i < hull.length / 3; i++) acc.idx.push(base + i);
    console.log(`  shell: ${lobe} (${hull.length / 9} tris)`);
  }
}

/**
 * Smooth away a region of a mesh: vertices inside the ellipsoid are repeatedly
 * moved to the average of their neighbours while those outside stay fixed, so
 * the region relaxes into a smooth membrane spanning its edge.
 */
function fairRegion(acc, { center, radii, iters }) {
  const n = acc.pos.length / 3;
  const inside = new Uint8Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) {
    let d = 0;
    for (let k = 0; k < 3; k++) d += ((acc.pos[i * 3 + k] - center[k]) / radii[k]) ** 2;
    if (d < 1) {
      inside[i] = 1;
      count++;
    }
  }
  const nb = new Map();
  const link = (a, b) => {
    if (!inside[a]) return;
    if (!nb.has(a)) nb.set(a, new Set());
    nb.get(a).add(b);
  };
  for (let t = 0; t < acc.idx.length; t += 3) {
    const [a, b, c] = [acc.idx[t], acc.idx[t + 1], acc.idx[t + 2]];
    link(a, b); link(a, c); link(b, a); link(b, c); link(c, a); link(c, b);
  }
  const list = [...nb.entries()].map(([v, s]) => [v, [...s]]);
  for (let it = 0; it < iters; it++) {
    for (const [v, ns] of list) {
      for (let k = 0; k < 3; k++) {
        let sum = 0;
        for (const u of ns) sum += acc.pos[u * 3 + k];
        acc.pos[v * 3 + k] = sum / ns.length;
      }
    }
  }
  console.log(`  smoothed ${count} vertices`);
}

await MeshoptSimplifier.ready;
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('anatomy');
for (const o of ORGANS) {
  const acc = { pos: [], idx: [] };
  const used = new Set();
  for (const n of o.names) for (const fj of files[n] || []) if (!used.has(fj)) {
    used.add(fj);
    const f = path.join(objDir, `${fj}.obj`);
    if (fs.existsSync(f)) addObj(f, acc);
  }
  if (o.shells) lobeShells(o.shells, acc);
  if (o.fair) fairRegion(acc, o.fair);
  if (!acc.idx.length) {
    console.warn(`${o.id}: no meshes found`);
    continue;
  }
  const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array(acc.pos)).setBuffer(buffer);
  const ind = doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(acc.idx)).setBuffer(buffer);
  const mat = doc.createMaterial(o.id).setBaseColorFactor([...o.color, 1]);
  const prim = doc.createPrimitive().setAttribute('POSITION', pos).setIndices(ind).setMaterial(mat);
  const mesh = doc.createMesh(o.id).addPrimitive(prim);
  const before = acc.idx.length / 3;
  // Simplify this organ to its budget (ratio of current triangles).
  const ratio = Math.min(1, o.tris / before);
  scene.addChild(doc.createNode(o.id).setMesh(mesh).setExtras({ organ: o.id, sourceTriangles: before, ratio }));
  o.ratio = ratio;
  o.before = before;
}

// Weld duplicate vertices, then simplify each organ's mesh to its own ratio.
await doc.transform(weld());
for (const node of doc.getRoot().listNodes()) {
  const { ratio } = node.getExtras();
  if (ratio >= 0.999) continue;
  // simplify() works per document; isolate by running on a temp doc is complex,
  // so simplify primitives directly with meshoptimizer via the transform's options.
  const prim = node.getMesh().listPrimitives()[0];
  const positions = prim.getAttribute('POSITION').getArray();
  const indices = prim.getIndices().getArray();
  const target = Math.floor((indices.length * ratio) / 3) * 3;
  const [out] = MeshoptSimplifier.simplify(indices, positions, 3, target, 0.02, ['LockBorder']);
  // Keep only the vertices the simplified triangles still use.
  const remap = new Map();
  const newPos = [];
  const newIdx = new Uint32Array(out.length);
  for (let i = 0; i < out.length; i++) {
    let j = remap.get(out[i]);
    if (j === undefined) {
      j = remap.size;
      remap.set(out[i], j);
      newPos.push(positions[out[i] * 3], positions[out[i] * 3 + 1], positions[out[i] * 3 + 2]);
    }
    newIdx[i] = j;
  }
  prim.getAttribute('POSITION').setArray(new Float32Array(newPos));
  prim.getIndices().setArray(newIdx);
}
await doc.transform(prune(), dedup());

const outDir = path.resolve('public/anatomy');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'anatomy.glb');
await new NodeIO().write(outFile, doc);
let total = 0;
for (const node of doc.getRoot().listNodes()) {
  const n = node.getMesh().listPrimitives()[0].getIndices().getCount() / 3;
  total += n;
  console.log(`${node.getName().padEnd(16)} ${String(node.getExtras().sourceTriangles).padStart(7)} -> ${n} tris`);
}
console.log('total triangles', total);
console.log('Wrote', outFile, (fs.statSync(outFile).size / 1e6).toFixed(2), 'MB');
