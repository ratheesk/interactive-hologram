/**
 * Message link between the tracker and the hologram page(s).
 *
 * Two transports, used together:
 *  - BroadcastChannel: pages open in the SAME browser (tracker + hologram on a
 *    second monitor) talk directly, no server needed.
 *  - WebSocket relay of the Node server (`npm start`): reaches a phone or any
 *    other device on the Wi-Fi.
 * In the portable build (no Node, see scripts/build-portable.mjs) the folder
 * holds `standalone.json` and only the BroadcastChannel is used.
 * Each message carries an id so a page that hears it on both transports
 * handles it once.
 */
export function connect({ role, onMessage = () => {}, onStatus = () => {} }) {
  const me = Math.random().toString(36).slice(2, 10);
  let seq = 0;
  let ws = null;

  const seen = new Set();
  const order = [];
  function deliver(raw) {
    let m;
    try {
      m = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return; // ignore malformed
    }
    if (!m || m._from === me) return;
    if (m._id) {
      if (seen.has(m._id)) return;
      seen.add(m._id);
      order.push(m._id);
      if (order.length > 1000) seen.delete(order.shift());
    }
    delete m._id;
    delete m._from;
    onMessage(m);
  }

  const bc = 'BroadcastChannel' in window ? new BroadcastChannel('holo') : null;
  if (bc) bc.onmessage = (e) => deliver(e.data);

  const api = {
    send(msg) {
      const s = JSON.stringify({ ...msg, _id: `${me}.${seq++}`, _from: me });
      bc?.postMessage(s);
      if (ws?.readyState === WebSocket.OPEN) ws.send(s);
    },
  };

  function openSocket() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => {
      onStatus(true);
      api.send({ type: 'hello', role });
    };
    ws.onmessage = (e) => deliver(e.data);
    ws.onclose = () => {
      onStatus(false);
      setTimeout(openSocket, 1500);
    };
  }

  // Portable build: no server to relay, the same-browser channel is the link.
  fetch('/standalone.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((standalone) => {
      if (standalone && bc) {
        onStatus(true);
        api.send({ type: 'hello', role });
      } else {
        openSocket();
      }
    });

  return api;
}
