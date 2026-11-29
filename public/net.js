// WebSocket client with auto-reconnect. The server sends full state on every
// (re)connect, so a dropped connection heals itself.
export function connect(room, role, onMsg, onStatus) {
  let ws, tries = 0, closed = false;
  function open() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws?room=${encodeURIComponent(room)}&role=${role}`);
    ws.onopen = () => { tries = 0; onStatus(true); };
    ws.onmessage = (e) => { try { onMsg(JSON.parse(e.data)); } catch {} };
    ws.onclose = () => {
      onStatus(false);
      if (!closed) setTimeout(open, Math.min(5000, 300 * 2 ** tries++));
    };
  }
  open();
  return {
    send(m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); },
    close() { closed = true; ws.close(); },
  };
}

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export function newRoomCode() {
  let s = '';
  for (let i = 0; i < 4; i++) s += ALPHA[Math.floor(Math.random() * ALPHA.length)];
  return s;
}

export function roomFromUrl() {
  const r = (new URLSearchParams(location.search).get('room') || '').toUpperCase();
  return /^[A-Z0-9]{3,8}$/.test(r) ? r : null;
}
