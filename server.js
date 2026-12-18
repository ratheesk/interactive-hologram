// Laptop-side server: serves the hologram web app on the LAN and relays
// real-time events (later: hand-tracking touches) between laptop and phones.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import qrcode from 'qrcode-terminal';
import QRCode from 'qrcode';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8080;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
};

// URL prefix -> folder on disk
const ROOTS = [
  ['/vendor/three/', path.join(__dirname, 'node_modules/three')],
  ['/vendor/mediapipe/', path.join(__dirname, 'node_modules/@mediapipe/tasks-vision')],
  ['/', path.join(__dirname, 'public')],
];

// Debug snapshots from the tracker (webcam frame + overlay, and tracking data),
// saved to ./debug so they can be inspected later.
const DEBUG_DIR = path.join(__dirname, 'debug');
function saveDebug(req, res) {
  const name = new URL(req.url, 'http://x').searchParams.get('name') || '';
  if (!/^[\w.-]+\.(jpg|json)$/.test(name)) return res.writeHead(400).end('bad name');
  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > 5e6) req.destroy();
    else chunks.push(c);
  });
  req.on('end', () => {
    fs.mkdirSync(DEBUG_DIR, { recursive: true });
    fs.writeFile(path.join(DEBUG_DIR, name), Buffer.concat(chunks), (err) => res.writeHead(err ? 500 : 200).end());
  });
}

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url.startsWith('/debug/save')) return saveDebug(req, res);
  // Phone page address on the Wi-Fi network, as JSON and as a QR code (SVG).
  const route = req.url.split('?')[0];
  if (route === '/api/phone-url') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ urls: lanAddresses().map((ip) => `http://${ip}:${PORT}`) }));
  }
  if (route === '/phone-qr.svg') {
    const ip = lanAddresses()[0];
    if (!ip) return res.writeHead(404).end('Not on a network');
    QRCode.toString(`http://${ip}:${PORT}`, { type: 'svg', margin: 2, color: { dark: '#000', light: '#fff' } }, (err, svg) => {
      if (err) return res.writeHead(500).end(String(err));
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-cache' });
      res.end(svg);
    });
    return;
  }
  let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (urlPath === '/') urlPath = '/index.html';
  if (urlPath === '/control') urlPath = '/control.html';
  if (urlPath === '/tracker') urlPath = '/tracker.html';

  for (const [prefix, root] of ROOTS) {
    if (!urlPath.startsWith(prefix)) continue;
    const file = path.normalize(path.join(root, urlPath.slice(prefix.length)));
    if (!file.startsWith(root)) break; // path traversal guard
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404).end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(data);
    });
    return;
  }
  res.writeHead(404).end('Not found');
});

// Every message from any client is broadcast to all other clients.
const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (socket) => {
  socket.on('message', (raw) => {
    for (const client of wss.clients) {
      if (client !== socket && client.readyState === 1) client.send(raw.toString());
    }
  });
});

function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
}

server.listen(PORT, '0.0.0.0', () => {
  const ips = lanAddresses();
  console.log(`\n  Hologram server running\n`);
  console.log(`  Laptop:   http://localhost:${PORT}`);
  console.log(`  Tracker:  http://localhost:${PORT}/tracker   (open on the laptop - uses the webcam)`);
  console.log(`  Control:  http://localhost:${PORT}/control`);
  for (const ip of ips) console.log(`  Phone:    http://${ip}:${PORT}`);
  if (ips[0]) {
    console.log(`\n  Scan with your phone (same Wi-Fi):\n`);
    qrcode.generate(`http://${ips[0]}:${PORT}`, { small: true });
  }
});
