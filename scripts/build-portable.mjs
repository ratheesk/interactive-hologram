// Builds dist/hologram-portable(.zip): the app plus the browser libraries it
// needs, served by a PowerShell script, so it runs on a Windows laptop
// WITHOUT Node. Tracker and hologram then talk inside one Chrome
// (BroadcastChannel, see public/js/net.js); no phone support.
//
//   npm run build:portable
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const out = path.join(dist, 'hologram-portable');
const app = path.join(out, 'app');
const nm = (...p) => path.join(root, 'node_modules', ...p);

const model = path.join(root, 'public/models/hand_landmarker.task');
if (!fs.existsSync(model)) throw new Error('Hand model missing: run npm install first (it downloads it).');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(app, { recursive: true });

const copy = (from, to) => fs.cpSync(from, path.join(app, to), { recursive: true });

// The pages and assets, served at / exactly as the Node server does.
copy(path.join(root, 'public'), '.');
// Libraries the Node server maps from node_modules under /vendor/.
copy(nm('three/build/three.module.js'), 'vendor/three/build/three.module.js');
copy(nm('three/build/three.core.js'), 'vendor/three/build/three.core.js');
copy(nm('three/examples/jsm'), 'vendor/three/examples/jsm');
copy(nm('three/LICENSE'), 'vendor/three/LICENSE');
copy(nm('@mediapipe/tasks-vision/vision_bundle.mjs'), 'vendor/mediapipe/vision_bundle.mjs');
copy(nm('@mediapipe/tasks-vision/wasm'), 'vendor/mediapipe/wasm');
copy(nm('@mediapipe/tasks-vision/LICENSE'), 'vendor/mediapipe/LICENSE');
// Tells net.js there is no relay server: use the in-browser channel.
fs.writeFileSync(path.join(app, 'standalone.json'), JSON.stringify({ standalone: true }) + '\n');

// Launcher files; Windows wants CRLF line endings.
const crlf = (s) => s.replace(/\r?\n/g, '\r\n');
for (const f of ['serve.ps1', 'Start Hologram.bat', 'README.txt']) {
  const text = fs.readFileSync(path.join(root, 'scripts/portable', f), 'utf8');
  fs.writeFileSync(path.join(out, f), crlf(text));
}
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(out, 'LICENSE.txt'));

// Zip it for copying to the other laptop (Windows' built-in tar makes zips).
const zip = path.join(dist, 'hologram-portable.zip');
fs.rmSync(zip, { force: true });
try {
  // On Windows use System32's bsdtar (Git Bash's GNU tar can't write zips).
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, ['-a', '-c', '-f', 'hologram-portable.zip', 'hologram-portable'], { cwd: dist, stdio: 'inherit' });
} catch {
  console.warn('Could not make the zip; copy the folder instead.');
}

const size = (p) => {
  const s = fs.statSync(p);
  return s.isDirectory() ? fs.readdirSync(p).reduce((t, f) => t + size(path.join(p, f)), 0) : s.size;
};
console.log(`Portable build: ${out} (${(size(out) / 1e6).toFixed(0)} MB)`);
if (fs.existsSync(zip)) console.log(`Zip:            ${zip} (${(fs.statSync(zip).size / 1e6).toFixed(0)} MB)`);
