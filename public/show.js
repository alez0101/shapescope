import { newState, applyOp, targetMatches } from '/shared.js';
import { drawTile, drawShape, shapePath, buildSource, renderScene, renderPicture, setImageListener, isAnimated } from '/render.js';
import { connect, newRoomCode, roomFromUrl } from '/net.js';
import { unlock, isLocked, playShape, cheer, micLevel } from '/sound.js';

const $ = (id) => document.getElementById(id);
let room = roomFromUrl();
if (!room) { room = newRoomCode(); history.replaceState(null, '', `/show?room=${room}`); }

$('qr').src = `/qr.svg?room=${room}`;
$('code').textContent = room;
$('url').textContent = `${location.host}/play`;
document.title = `Shapescope · ${room}`;

let state = newState();
let dirty = true;
const S = 512;
const tile = document.createElement('canvas');
tile.width = tile.height = S;
let src = tile;
setImageListener(() => (dirty = true));

connect(room, 'show', (m) => {
  const wasDone = state.game?.done;
  if (m.t === 'state') state = m.state;
  else if (m.t === 'peers') { $('who').textContent = m.play ? `🎨 ${m.play} building` : ''; return; }
  else if (m.t === 'you') return;
  else applyOp(state, m);
  // A note for every new or touched shape.
  if (state.sound && (m.t === 'add' || m.t === 'front')) {
    const s = m.t === 'add' ? m.s : state.shapes.find((x) => x.id === m.id);
    if (s) playShape(s, m.t === 'add' ? {} : { vol: 0.1, dur: 0.35 });
  }
  if (m.t === 'game' && state.game?.done && !wasDone) celebrate();
  dirty = true;
  refresh();
}, (ok) => { if (!ok) $('who').textContent = 'reconnecting…'; });

// ---- sound + microphone ----------------------------------------------------
let mic = null, micErr = '', level = 0, musicSpin = 0;
const ASK_MIC = '🎤 Click to let me listen to the music';
async function startMic() {
  micErr = '';
  $('askMic').textContent = '🎤 Starting the microphone…';
  try { mic = await micLevel(); } catch (e) { mic = null; micErr = e.message; }
  refresh();
}
function refresh() {
  autoJoinCard();
  $('askSound').hidden = !(state.sound && isLocked());
  if (state.music !== 'mic' && mic) { mic.stop(); mic = null; level = 0; micErr = ''; }
  $('askMic').hidden = !(state.music === 'mic' && !mic);
  $('askMic').textContent = micErr ? '🎤 ' + micErr : ASK_MIC;
  $('askMic').classList.toggle('err', !!micErr);
  $('micMeter').hidden = !mic;
  paintTarget();
}
// Live meter so you can see the big screen is hearing the music.
const bars = [...document.querySelectorAll('#micMeter i')];
function paintMeter(beat) {
  bars.forEach((b, i) => b.classList.toggle('on', level > (i + 0.5) / bars.length));
  $('micMeter').classList.toggle('beat', beat > 0.6);
}
addEventListener('pointerdown', () => { unlock(); setTimeout(refresh, 100); }, { capture: true });
addEventListener('keydown', () => { unlock(); setTimeout(refresh, 100); }, { capture: true });
$('askMic').onclick = (e) => { e.stopPropagation(); startMic(); };

// ---- game card ------------------------------------------------------------
function paintTarget() {
  const g = state.game;
  $('target').hidden = !g;
  if (!g) { $('yay').hidden = true; return; }
  const c = $('targetCv'), x = c.getContext('2d');
  x.fillStyle = state.bg; x.fillRect(0, 0, c.width, c.height);
  for (const s of g.target) drawShape(x, s, c.width, {}, 0.95);
  const hits = targetMatches(g.target, state.shapes);
  $('tDots').replaceChildren(...hits.map((h) => Object.assign(document.createElement('span'), { className: h ? 'hit' : '' })));
}

// ---- confetti -------------------------------------------------------------
let confetti = [];
const CONF_COLORS = ['#ff3fa4', '#ffe14d', '#4fd8ff', '#8cff3f', '#c84bff', '#ff9a3f'];
function celebrate() {
  cheer();
  $('yay').hidden = false;
  setTimeout(() => ($('yay').hidden = true), 3500);
  const W = cv.width, H = cv.height;
  for (let i = 0; i < 220; i++) {
    confetti.push({ x: W / 2, y: H * 0.55, vx: (Math.random() - 0.5) * W * 0.02, vy: -Math.random() * H * 0.03 - H * 0.008,
      r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, s: (6 + Math.random() * 10) * (W / 1200),
      c: CONF_COLORS[i % CONF_COLORS.length], k: ['square', 'circle', 'star', 'triangle'][i % 4], life: 1 });
  }
}
function drawConfetti(ctx) {
  const H = cv.height;
  confetti = confetti.filter((p) => p.y < H + 50 && p.life > 0);
  for (const p of confetti) {
    p.vy += H * 0.0006; p.x += p.vx; p.y += p.vy; p.r += p.vr; p.vx *= 0.99; p.life -= 0.004;
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.scale(p.s * 2, p.s * 2);
    ctx.fillStyle = p.c; ctx.globalAlpha = Math.min(1, p.life * 2); ctx.fill(shapePath(p.k)); ctx.restore();
  }
}

// ---- render loop ------------------------------------------------------------
const cv = $('cv'), ctx = cv.getContext('2d');
let recording = false;
function frame(ts) {
  const d = Math.min(devicePixelRatio || 1, 2);
  const W = Math.round(innerWidth * d), H = Math.round(innerHeight * d);
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; dirty = true; }
  const t = ts / 1000;
  const dt = Math.min(0.1, t - (frame.last ?? t)); frame.last = t;
  if (mic) {
    const m = mic.get();
    level = Math.min(1, m.level * 0.75 + m.beat * 0.45);
    musicSpin += dt * level * 1.4; // louder music turns the picture faster
    paintMeter(m.beat);
  }
  const anim = isAnimated(state) || level > 0.01;
  if (dirty || anim) {
    drawTile(tile.getContext('2d'), state, S, t, level);
    src = buildSource(tile, state.mode);
  }
  if (dirty || anim || state.motion !== 'still' || confetti.length || recording) {
    renderScene(ctx, src, S, state, W, H, t, level, mic ? musicSpin : 0);
    if (confetti.length) drawConfetti(ctx);
  }
  dirty = false;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---- join card ----------------------------------------------------------------
// Big while the picture is empty, small once kids are building. Click (or Q)
// pins it to the other size; Q cycles big → small → hidden.
let pinned = null;
function autoJoinCard() {
  const j = $('join');
  const want = pinned || (state.shapes.length ? 'mini' : 'big');
  j.hidden = want === 'hidden';
  j.classList.toggle('mini', want === 'mini');
}
$('join').onclick = () => { pinned = $('join').classList.contains('mini') ? 'big' : 'mini'; autoJoinCard(); };
function cycleJoin() {
  const order = ['big', 'mini', 'hidden'];
  const cur = $('join').hidden ? 'hidden' : $('join').classList.contains('mini') ? 'mini' : 'big';
  pinned = order[(order.indexOf(cur) + 1) % 3];
  autoJoinCard();
}
$('hideJoin').onclick = cycleJoin;

// ---- poster + recording -----------------------------------------------------------
function download(blob, name) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function poster() {
  const c = renderPicture(state, 3840, 2160, performance.now() / 1000);
  c.toBlob((b) => download(b, `shapescope-${room}-${Date.now()}.png`), 'image/png');
}
function record() {
  if (recording || !cv.captureStream || !window.MediaRecorder) return;
  const type = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  if (!type) return;
  const rec = new MediaRecorder(cv.captureStream(30), { mimeType: type, videoBitsPerSecond: 8e6 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.onstop = () => {
    recording = false; $('recDot').hidden = true;
    download(new Blob(chunks, { type }), `shapescope-${room}-${Date.now()}.${type.startsWith('video/mp4') ? 'mp4' : 'webm'}`);
  };
  recording = true; $('recDot').hidden = false;
  rec.start();
  setTimeout(() => rec.stop(), 10000);
}
$('poster').onclick = poster;
$('rec').onclick = record;

function toggleFs() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
}
$('fs').onclick = toggleFs;
document.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'f') toggleFs();
  if (k === 'q') cycleJoin();
  if (k === 'p') poster();
  if (k === 'r') record();
});

// Hide the cursor and buttons when the mouse is still.
let idleT;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleT);
  idleT = setTimeout(() => document.body.classList.add('idle'), 2500);
}
addEventListener('mousemove', wake);
wake();

// Keep the screen awake where supported.
async function wakeLock() { try { await navigator.wakeLock?.request('screen'); } catch {} }
wakeLock();
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && wakeLock());
refresh();
