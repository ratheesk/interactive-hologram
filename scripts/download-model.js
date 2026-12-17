// Downloads the MediaPipe hand-tracking model (kept out of git, ~8 MB).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const dest = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public/models/hand_landmarker.task');

if (fs.existsSync(dest)) {
  console.log('Hand model already present.');
} else {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  console.log('Downloading hand model…');
  const res = await fetch(URL);
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  console.log('Saved', dest);
}
