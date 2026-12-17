/** WebSocket link to the laptop server, with automatic reconnect. */
export function connect({ role, onMessage = () => {}, onStatus = () => {} }) {
  let ws;
  const api = {
    send(msg) {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    },
  };
  (function open() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => {
      onStatus(true);
      api.send({ type: 'hello', role });
    };
    ws.onmessage = (e) => {
      try {
        onMessage(JSON.parse(e.data));
      } catch {
        /* ignore malformed */
      }
    };
    ws.onclose = () => {
      onStatus(false);
      setTimeout(open, 1500);
    };
  })();
  return api;
}
