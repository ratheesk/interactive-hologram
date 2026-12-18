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

const [listDir, objDir] = process.argv.slice(2);
if (!listDir || !objDir) {
  console.error('Usage: node scripts/build-anatomy.mjs <list folder> <obj folder>');
  process.exit(1);
}

// id, BodyParts3D concept names (merged), display colour, triangle budget
const ORGANS = [
  { id: 'skin', names: ['skin'], color: [0.3, 0.85, 1.0], tris: 24000 },
  { id: 'skeleton', names: ['skeletal system'], color: [0.9, 0.9, 0.82], tris: 30000 },
  { id: 'brain', names: ['brain'], color: [1.0, 0.62, 0.75], tris: 18000 },
  { id: 'heart', names: ['heart'], color: [1.0, 0.22, 0.3], tris: 14000 },
  { id: 'lungs', names: ['right lung', 'left lung'], color: [1.0, 0.55, 0.65], tris: 14000 },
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
