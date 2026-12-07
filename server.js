// Shapescope: phones/tablets build a tile, a big screen shows it as a
// mirrored floor or kaleidoscope. Static files + a WebSocket relay per room.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { newState, cleanState, applyOp, clampToZone, makeTarget, targetMatches, newId, MAX_GALLERY } from './public/shared.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(DIR, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(DIR, 'data');
const DATA = path.join(DATA_DIR, 'rooms.json');
const PORT = Number(process.env.PORT || 8796);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_ROOMS = 300;
const ROOM_TTL = 30 * 24 * 3600 * 1000;
const ROOM_RE = /^[A-Z0-9]{3,8}$/;

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.xml': 'application/xml; charset=utf-8' };
const ROUTES = { '/': 'index.html', '/play': 'play.html', '/show': 'show.html', '/video': 'video.html' };

// ---- rooms -------------------------------------------------------------
const rooms = new Map(); // code -> { state, clients:Set, touched }

function loadRooms() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA, 'utf8'));
    const now = Date.now();
    for (const [code, r] of Object.entries(raw)) {
      if (ROOM_RE.test(code) && now - (r.touched || 0) < ROOM_TTL)
        rooms.set(code, { state: cleanState(r.state), clients: new Set(), touched: r.touched });
    }
  } catch {}
}
// Photos live in memory only: they are never written to disk.
const noPhotos = (shapes) => shapes.filter((s) => s.k !== 'photo');
function diskState(st) {
  return {
    shapes: noPhotos(st.shapes), mode: st.mode, bg: st.bg, zoom: st.zoom, motion: st.motion,
    sound: st.sound, music: st.music, zones: st.zones,
    gallery: st.gallery.map((g) => ({ ...g, shapes: noPhotos(g.shapes) })),
  };
}
let saveTimer = null;
function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const out = {};
    for (const [code, r] of rooms) if (r.state.shapes.length || r.state.gallery.length || r.clients.size) out[code] = { state: diskState(r.state), touched: r.touched };
    fs.writeFileSync(DATA + '.tmp', JSON.stringify(out));
    fs.renameSync(DATA + '.tmp', DATA);
  }, 2000);
}
function getRoom(code) {
  let r = rooms.get(code);
  if (!r) {
    if (rooms.size >= MAX_ROOMS) {
      let oldest = null;
      for (const [c, x] of rooms) if (!x.clients.size && (!oldest || x.touched < rooms.get(oldest).touched)) oldest = c;
      if (!oldest) return null;
      rooms.delete(oldest);
    }
    r = { state: newState(), clients: new Set(), touched: Date.now() };
    rooms.set(code, r);
  }
  return r;
}
const send = (ws, m) => ws.readyState === 1 && ws.send(typeof m === 'string' ? m : JSON.stringify(m));
function toAll(r, m, except) { const s = JSON.stringify(m); for (const c of r.clients) if (c !== except) send(c, s); }
function peers(r) {
  let play = 0, show = 0;
  for (const c of r.clients) c.role === 'show' ? show++ : play++;
  toAll(r, { t: 'peers', play, show });
}
// Each controller gets the lowest free corner (0-3); a fifth one gets none.
function assignZone(r, ws) {
  const taken = new Set([...r.clients].filter((c) => c !== ws && c.role === 'play').map((c) => c.zone));
  ws.zone = [0, 1, 2, 3].find((z) => !taken.has(z)) ?? -1;
  send(ws, { t: 'you', zone: ws.zone });
}

// Zone rules: with zones on, a controller only adds to and edits its own corner.
function zoneRules(st, ws, msg) {
  if (msg.t === 'add' && msg.s && typeof msg.s === 'object') {
    delete msg.s.z;
    if (st.zones && ws.zone >= 0) msg.s = { ...clampToZone(msg.s, ws.zone), z: ws.zone };
    return msg;
  }
  if (!st.zones || ws.zone < 0) return msg;
  if (msg.t === 'clear') return { t: 'clear', z: ws.zone };
  if (['upd', 'del', 'front'].includes(msg.t)) {
    const s = st.shapes.find((x) => x.id === msg.id);
    if (s && s.z != null && s.z !== ws.zone) return null;
    if (msg.t === 'upd' && msg.p) msg.p = clampToZone(msg.p, ws.zone);
  }
  return msg;
}

function checkGame(r) {
  const g = r.state.game;
  if (!g || g.done) return;
  if (targetMatches(g.target, r.state.shapes).every(Boolean)) {
    g.done = true;
    toAll(r, { t: 'game', game: g });
  }
}

// Server-side actions that aren't plain state ops.
function special(r, ws, msg) {
  const st = r.state;
  switch (msg.t) {
    case 'gamenew': {
      const level = Math.min(4, Math.max(1, Number(msg.level) || 1));
      st.game = { level, target: makeTarget(level), done: false };
      toAll(r, { t: 'game', game: st.game });
      return true;
    }
    case 'gamestop':
      st.game = null;
      toAll(r, { t: 'game', game: null });
      return true;
    case 'save': {
      if (!st.shapes.length) return true;
      st.gallery.push({ id: newId(), at: Date.now(), mode: st.mode, bg: st.bg, shapes: structuredClone(st.shapes) });
      st.gallery = st.gallery.slice(-MAX_GALLERY);
      toAll(r, { t: 'gallery', gallery: st.gallery });
      return true;
    }
    case 'unsave':
      st.gallery = st.gallery.filter((g) => g.id !== msg.id);
      toAll(r, { t: 'gallery', gallery: st.gallery });
      return true;
    case 'load': {
      const g = st.gallery.find((x) => x.id === msg.id);
      if (!g) return true;
      st.shapes = structuredClone(g.shapes);
      st.mode = g.mode; st.bg = g.bg;
      toAll(r, { t: 'state', state: st });
      return true;
    }
  }
  return false;
}

// ---- suggestions ---------------------------------------------------------
// Saved to <DATA_DIR>/suggestions.jsonl.  Optionally piped to NOTIFY_CMD
// (any command that reads a message on stdin, e.g. a chat-notifier script);
// the text goes over stdin, never on a command line.  Off when unset.
const SUGGEST_FILE = path.join(DATA_DIR, 'suggestions.jsonl');
const NOTIFY = process.env.NOTIFY_CMD || '';
const perIp = new Map(); // ip -> [timestamps]
let dayCount = 0, dayStart = Date.now();
const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, n);
function device(ua) {
  const os = /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'unknown device';
  const br = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${os}, ${br}`;
}
function notify(text) {
  if (!NOTIFY) return;
  const [cmd, ...args] = NOTIFY.split(' ');
  const p = spawn(cmd, args, { stdio: ['pipe', 'ignore', 'ignore'] });
  p.on('error', () => {});
  p.stdin.end(text);
}
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > max) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
async function suggest(req) {
  const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
  const now = Date.now();
  if (now - dayStart > 86400000) { dayStart = now; dayCount = 0; }
  const hits = (perIp.get(ip) || []).filter((t) => now - t < 3600000);
  if (hits.length >= 5 || dayCount >= 100) return 429;
  let b;
  try { b = JSON.parse(await readBody(req, 4096)); } catch { return 400; }
  if (b.hp) return 200; // bots fill the hidden field; pretend it worked
  const text = clean(b.text, 1000);
  if (text.length < 3) return 400;
  hits.push(now); perIp.set(ip, hits); dayCount++;
  const entry = {
    at: new Date(now).toISOString(),
    kind: b.kind === 'bug' ? 'bug' : 'idea',
    text,
    name: clean(b.name, 40),
    room: /^[A-Z0-9]{3,8}$/.test(String(b.room).toUpperCase()) ? String(b.room).toUpperCase() : '',
    page: ['/', '/play', '/show'].includes(b.page) ? b.page : '',
    device: device(String(req.headers['user-agent'] || '')),
  };
  fs.appendFileSync(SUGGEST_FILE, JSON.stringify(entry) + '\n');
  notify(`${entry.kind === 'bug' ? '🐞 Shapescope problem' : '💡 Shapescope idea'}${entry.name ? ' from ' + entry.name : ''}\n\n${entry.text}\n\n(${entry.device}${entry.room ? ', room ' + entry.room : ''})`);
  return 200;
}

// ---- http --------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  // Static pages may be indexed (each page's own meta tag decides); API, QR and error replies never are.
  const reply = (code, type, body, indexable = false) => {
    const head = { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
    if (!indexable) head['X-Robots-Tag'] = 'noindex';
    res.writeHead(code, head);
    res.end(body);
  };
  if (url.pathname === '/healthz') return reply(200, 'text/plain', 'ok');
  if (url.pathname === '/api/suggest') {
    if (req.method !== 'POST') return reply(405, 'text/plain', 'POST only');
    const code = await suggest(req).catch(() => 500);
    return reply(code, 'application/json', JSON.stringify({ ok: code === 200 }));
  }
  if (url.pathname === '/qr.svg') {
    const room = (url.searchParams.get('room') || '').toUpperCase();
    if (!ROOM_RE.test(room)) return reply(400, 'text/plain', 'bad room');
    const proto = req.headers['x-forwarded-proto'] || 'http';
    const host = String(req.headers.host || '').replace(/[^a-z0-9.:\-]/gi, '');
    const svg = await QRCode.toString(`${proto}://${host}/play?room=${room}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return reply(200, 'image/svg+xml', svg);
  }
  const file = ROUTES[url.pathname] || url.pathname.slice(1);
  const full = path.normalize(path.join(PUB, file));
  if (!full.startsWith(PUB + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return reply(404, 'text/plain', 'not found');
  const type = MIME[path.extname(full)] || 'application/octet-stream';
  if (path.extname(full) === '.mp4') return sendVideo(req, res, full, type);
  reply(200, type, fs.readFileSync(full), true);
});

// Video with byte-range support: iPhone and iPad Safari won't play without it.
function sendVideo(req, res, file, type) {
  const size = fs.statSync(file).size;
  const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (!m) { res.writeHead(200, { ...head, 'Content-Length': size }); return fs.createReadStream(file).pipe(res); }
  let start = m[1] === '' ? size - Number(m[2]) : Number(m[1]);
  let end = m[1] !== '' && m[2] !== '' ? Number(m[2]) : size - 1;
  end = Math.min(end, size - 1);
  if (!(start >= 0) || start > end) { res.writeHead(416, { ...head, 'Content-Range': `bytes */${size}` }); return res.end(); }
  res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
  fs.createReadStream(file, { start, end }).pipe(res);
}

// ---- websocket ---------------------------------------------------------
const wss = new WebSocketServer({ noServer: true, maxPayload: 96 * 1024 });
server.on('upgrade', (req, sock, head) => {
  const url = new URL(req.url, 'http://x');
  const code = (url.searchParams.get('room') || '').toUpperCase();
  if (url.pathname !== '/ws' || !ROOM_RE.test(code)) return sock.destroy();
  wss.handleUpgrade(req, sock, head, (ws) => {
    const room = getRoom(code);
    if (!room) return ws.close(1013, 'busy');
    ws.role = url.searchParams.get('role') === 'show' ? 'show' : 'play';
    ws.alive = true;
    ws.tokens = 120;
    room.clients.add(ws);
    send(ws, { t: 'state', state: room.state });
    if (ws.role === 'play') assignZone(room, ws);
    peers(room);
    ws.on('pong', () => (ws.alive = true));
    ws.on('message', (data) => {
      if (ws.role !== 'play') return;
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      const cost = msg.t === 'img' ? 30 : 1;
      if (ws.tokens < cost) return; // rate limit: ~60 msgs/s sustained, photos cost more
      ws.tokens -= cost;
      room.touched = Date.now();
      if (special(room, ws, msg)) { saveSoon(); return; }
      msg = zoneRules(room.state, ws, msg);
      const op = msg && applyOp(room.state, msg);
      if (!op) return;
      // The sender already applied it, except where zone rules changed it.
      toAll(room, op, op.t === 'clear' ? null : ws);
      checkGame(room);
      saveSoon();
    });
    ws.on('close', () => { room.clients.delete(ws); peers(room); });
  });
});
setInterval(() => { for (const ws of wss.clients) ws.tokens = Math.min(120, ws.tokens + 60); }, 1000);
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 30000);

fs.mkdirSync(DATA_DIR, { recursive: true });
loadRooms();
server.listen(PORT, HOST, () => console.log(`shapescope on http://${HOST}:${PORT}`));
