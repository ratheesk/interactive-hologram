// Downloads the model files the app needs (kept out of git):
//  - MediaPipe hand-tracking model (~8 MB)
//  - "Human Heart 3d Model" by Sourav Pan / Biology Notes Online, via NIH 3D
//    (3DPX-022787), public domain (CC0) (~4 MB)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const MODELS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public/models');
const FILES = [
  {
    name: 'hand_landmarker.task',
    url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  },
  {
    name: 'heart.glb',
    url: 'https://3d.nih.gov/api/files/738513',
    md5: 'fda00a293b20e74dcec1796be1a97b02',
  },
];

fs.mkdirSync(MODELS, { recursive: true });
for (const f of FILES) {
  const dest = path.join(MODELS, f.name);
  if (fs.existsSync(dest)) {
    console.log(`${f.name}: already present.`);
    continue;
  }
  console.log(`${f.name}: downloading…`);
  const res = await fetch(f.url);
  if (!res.ok) throw new Error(`${f.name}: download failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (f.md5) {
    const got = crypto.createHash('md5').update(buf).digest('hex');
    if (got !== f.md5) throw new Error(`${f.name}: checksum mismatch (${got})`);
  }
  fs.writeFileSync(dest, buf);
  console.log(`${f.name}: saved (${(buf.length / 1e6).toFixed(1)} MB).`);
}
