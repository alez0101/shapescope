import { SHAPE_KINDS, COLORS, BGS, MODES, SIMPLE_MODES, ANIMS, newState, applyOp, newId, clampToZone, zoneBox, targetMatches } from '/shared.js';
import { shapePath, drawTile, drawShape, hitTest, buildSource, renderScene, renderPicture, setImageListener, isAnimated, animate, MODE_LABELS } from '/render.js';
import { connect, newRoomCode, roomFromUrl } from '/net.js';
import { unlock, playShape, cheer } from '/sound.js';

const $ = (id) => document.getElementById(id);
let room = roomFromUrl();
if (!room) { room = newRoomCode(); history.replaceState(null, '', `/play?room=${room}`); }
$('room').textContent = room;

let state = newState();
let selected = null;
let color = COLORS[0];
let myZone = -1;
let peersShow = 0;
let drawMode = false;
let brush = 0.02;
let localSound = null; // null = automatic: on when no big screen is connected
let adv = localStorage.getItem('ss_adv') === '1';
const undoStack = [];

// ---- network ----------------------------------------------------------
const net = connect(room, 'play', onMsg, (ok) => $('dot').classList.toggle('ok', ok));
function onMsg(m) {
  if (m.t === 'state') state = m.state;
  else if (m.t === 'peers') {
    peersShow = m.show;
    $('peers').textContent = m.show ? `📺 on the big screen · ${m.play} building` : `${m.play} building · no big screen yet`;
    refreshUi();
    return;
  } else if (m.t === 'you') { myZone = m.zone; refreshUi(); changed(); return; }
  else {
    const wasDone = state.game?.done;
    applyOp(state, m);
    if (m.t === 'game' && state.game?.done && !wasDone) { toast('🎉 You did it!'); if (soundHere()) cheer(); }
    if (m.t === 'game' && state.game && !state.game.done) setTimeout(() => $('gameCard').scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
    if (m.t === 'gallery') paintGallery();
  }
  if (selected && !state.shapes.some((s) => s.id === selected)) selected = null;
  changed();
}
function op(o, record = true) {
  const n = applyOp(state, o);
  if (!n) return null;
  const { _s, ...wire } = o;
  net.send(wire);
  if (record) recordUndo(o, n);
  changed();
  return n;
}
const soundHere = () => (localSound == null ? peersShow === 0 : localSound);

// ---- undo -------------------------------------------------------------
const before = new Map(); // shape id -> snapshot before the current gesture
function recordUndo(o, n) {
  if (o.t === 'add') undoStack.push({ t: 'add', id: n.s.id });
  if (o.t === 'del' && o._s) undoStack.push({ t: 'del', s: o._s });
  if (undoStack.length > 60) undoStack.shift();
}
function snapshot(id) { const s = state.shapes.find((x) => x.id === id); return s && { x: s.x, y: s.y, s: s.s, r: s.r, c: s.c, m: s.m || '' }; }
function beginEdit(id) { if (!before.has(id)) before.set(id, snapshot(id)); }
function endEdit(id) {
  const b = before.get(id); before.delete(id);
  const now = snapshot(id);
  if (b && now && JSON.stringify(b) !== JSON.stringify(now)) undoStack.push({ t: 'upd', id, p: b });
}
function undo() {
  while (undoStack.length) {
    const u = undoStack.pop();
    if (u.t === 'add' && state.shapes.some((s) => s.id === u.id)) { op({ t: 'del', id: u.id }, false); if (selected === u.id) selected = null; return; }
    if (u.t === 'del' && !state.shapes.some((s) => s.id === u.s.id)) { op({ t: 'add', s: u.s }, false); return; }
    if (u.t === 'upd' && state.shapes.some((s) => s.id === u.id)) { op({ t: 'upd', id: u.id, p: u.p }, false); return; }
  }
  toast('Nothing to undo');
}
function delShape(id) {
  const s = state.shapes.find((x) => x.id === id);
  if (!s) return;
  op({ t: 'del', id, _s: structuredClone(s) });
  if (selected === id) selected = null;
}

// Drag/pinch updates are coalesced to one message per shape per frame.
const pending = new Map();
let flushQueued = false;
function updLive(id, p) {
  if (state.zones && myZone >= 0) p = clampToZone(p, myZone);
  applyOp(state, { t: 'upd', id, p });
  pending.set(id, { ...(pending.get(id) || {}), ...p });
  if (!flushQueued) {
    flushQueued = true;
    requestAnimationFrame(() => {
      flushQueued = false;
      for (const [id, p] of pending) net.send({ t: 'upd', id, p });
      pending.clear();
    });
  }
  changed(true);
}

// ---- stage ------------------------------------------------------------
const stage = $('stage'), sctx = stage.getContext('2d');
let S = 300, dpr = 1;
new ResizeObserver(() => {
  const r = $('stageWrap').getBoundingClientRect();
  S = Math.floor(Math.max(120, Math.min(r.width, r.height)));
  dpr = Math.min(devicePixelRatio || 1, 2);
  stage.style.width = stage.style.height = S + 'px';
  stage.width = stage.height = Math.round(S * dpr);
  changed();
}).observe($('stageWrap'));
setImageListener(() => changed(true));

let drawQueued = false, thumbsDirty = true;
function changed(liveOnly = false) {
  if (!liveOnly) refreshUi();
  thumbsDirty = true;
  if (!drawQueued) { drawQueued = true; requestAnimationFrame(draw); }
}
// Animated shapes keep the stage moving.
(function tick() { if (isAnimated(state)) changed(true); setTimeout(() => requestAnimationFrame(tick), 33); })();

let stroke = null; // points being drawn right now (tile coords)
function draw() {
  drawQueued = false;
  const P = stage.width, t = performance.now() / 1000;
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  // Game outlines go under the shapes so a placed shape covers its outline.
  sctx.fillStyle = state.bg; sctx.fillRect(0, 0, P, P);
  const g = state.game;
  if (g) {
    const hits = targetMatches(g.target, state.shapes);
    g.target.forEach((ts, i) => {
      sctx.save();
      sctx.translate(ts.x * P, ts.y * P); sctx.rotate(ts.r); sctx.scale(ts.s * P, ts.s * P);
      sctx.globalAlpha = hits[i] ? 0.15 : 0.3; sctx.fillStyle = ts.c; sctx.fill(shapePath(ts.k));
      sctx.globalAlpha = 1; sctx.lineWidth = 3 / (ts.s * P) * dpr; sctx.setLineDash([0.06, 0.04]);
      sctx.strokeStyle = hits[i] ? '#8cff3f' : '#fff'; sctx.stroke(shapePath(ts.k));
      sctx.restore();
    });
  }
  drawShapes(P, t);
  if (g) {
    const hits = targetMatches(g.target, state.shapes);
    g.target.forEach((ts, i) => {
      if (hits[i]) return;
      sctx.save();
      sctx.translate(ts.x * P, ts.y * P); sctx.rotate(ts.r); sctx.scale(ts.s * P, ts.s * P);
      sctx.lineWidth = 3 / (ts.s * P) * dpr; sctx.setLineDash([0.06, 0.04]); sctx.strokeStyle = '#fff';
      sctx.shadowColor = '#000'; sctx.shadowBlur = 3; sctx.stroke(shapePath(ts.k));
      sctx.restore();
    });
  }
  if (state.zones && myZone >= 0) {
    const b = zoneBox(myZone);
    sctx.save();
    sctx.fillStyle = '#000a';
    sctx.beginPath(); sctx.rect(0, 0, P, P); sctx.rect(b.x0 * P, b.y0 * P, (b.x1 - b.x0) * P, (b.y1 - b.y0) * P);
    sctx.fill('evenodd');
    sctx.strokeStyle = '#ffe14d'; sctx.lineWidth = 3 * dpr; sctx.setLineDash([]);
    sctx.strokeRect(b.x0 * P + 1.5 * dpr, b.y0 * P + 1.5 * dpr, (b.x1 - b.x0) * P - 3 * dpr, (b.y1 - b.y0) * P - 3 * dpr);
    sctx.restore();
  }
  if (stroke && stroke.length >= 4) {
    sctx.save();
    sctx.strokeStyle = color; sctx.lineWidth = brush * P; sctx.lineCap = sctx.lineJoin = 'round'; sctx.globalAlpha = 0.92;
    sctx.beginPath(); sctx.moveTo(stroke[0] * P, stroke[1] * P);
    for (let i = 2; i < stroke.length; i += 2) sctx.lineTo(stroke[i] * P, stroke[i + 1] * P);
    sctx.stroke(); sctx.restore();
  }
  const s = state.shapes.find((x) => x.id === selected);
  if (s) {
    sctx.save();
    sctx.translate(s.x * P, s.y * P);
    sctx.lineWidth = 3 * dpr;
    sctx.setLineDash([8 * dpr, 6 * dpr]);
    sctx.strokeStyle = '#fff';
    sctx.shadowColor = '#000'; sctx.shadowBlur = 4 * dpr;
    const rad = s.k === 'stroke' ? strokeRadius(s) * P : s.s * P * 0.62;
    sctx.beginPath(); sctx.arc(0, 0, rad + 6 * dpr, 0, Math.PI * 2); sctx.stroke();
    sctx.restore();
  }
}
function drawShapes(P, t) {
  sctx.save();
  sctx.beginPath(); sctx.rect(0, 0, P, P); sctx.clip();
  // Same drawing as the big screen (the background was painted already).
  for (const sh of state.shapes) drawShape(sctx, animate(sh, t), P, state.images);
  sctx.restore();
}
function strokeRadius(s) {
  let m = 0;
  for (let i = 0; i < s.pts.length; i += 2) m = Math.max(m, Math.hypot(s.pts[i], s.pts[i + 1]));
  return m * s.s;
}

// ---- gestures: 1 finger drags (or draws), 2 fingers pinch + twist --------
const pts = new Map();
let g = null;
const toTile = (e) => { const r = stage.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
const sel = () => state.shapes.find((s) => s.id === selected);
function startDrag(p) {
  const s = sel();
  g = s ? { type: 'drag', dx: s.x - p.x, dy: s.y - p.y } : null;
}
function startPinch() {
  const s = sel();
  if (!s) return;
  const [a, b] = [...pts.values()];
  g = { type: 'pinch', d0: Math.hypot(b.x - a.x, b.y - a.y) || 0.01, a0: Math.atan2(b.y - a.y, b.x - a.x), s0: s.s, r0: s.r };
}
const mine = (s) => !(state.zones && myZone >= 0 && s.z != null && s.z !== myZone);
stage.addEventListener('pointerdown', (e) => {
  unlock();
  stage.setPointerCapture(e.pointerId);
  const p = toTile(e);
  pts.set(e.pointerId, p);
  if (drawMode && pts.size === 1) { stroke = [p.x, p.y]; g = { type: 'draw' }; selected = null; changed(true); return; }
  if (pts.size === 1) {
    let hit = null;
    for (let i = state.shapes.length - 1; i >= 0; i--) if (mine(state.shapes[i]) && hitTest(state.shapes[i], p.x, p.y)) { hit = state.shapes[i]; break; }
    selected = hit ? hit.id : null;
    if (hit) {
      beginEdit(hit.id);
      if (state.shapes[state.shapes.length - 1] !== hit) op({ t: 'front', id: hit.id }, false);
      if (soundHere()) playShape(hit, { vol: 0.12, dur: 0.35 });
    }
    startDrag(p);
    changed();
  } else if (pts.size === 2) { if (g?.type === 'draw') { stroke = null; } startPinch(); }
});
stage.addEventListener('pointermove', (e) => {
  if (!pts.has(e.pointerId)) return;
  const p = toTile(e);
  pts.set(e.pointerId, p);
  if (g?.type === 'draw' && stroke) {
    const lx = stroke[stroke.length - 2], ly = stroke[stroke.length - 1];
    if (Math.hypot(p.x - lx, p.y - ly) > 0.006) { stroke.push(p.x, p.y); changed(true); }
    return;
  }
  if (!g || !selected) return;
  if (g.type === 'drag' && pts.size === 1) {
    updLive(selected, { x: p.x + g.dx, y: p.y + g.dy });
  } else if (g.type === 'pinch' && pts.size >= 2) {
    const [a, b] = [...pts.values()];
    const d = Math.hypot(b.x - a.x, b.y - a.y), ang = Math.atan2(b.y - a.y, b.x - a.x);
    updLive(selected, { s: g.s0 * (d / g.d0), r: g.r0 + ang - g.a0 });
  }
});
function up(e) {
  pts.delete(e.pointerId);
  if (g?.type === 'draw') {
    if (stroke && stroke.length >= 4 && pts.size === 0) finishStroke();
    if (pts.size === 0) { stroke = null; g = null; changed(true); }
    return;
  }
  if (pts.size === 1) startDrag(pts.values().next().value);
  else if (pts.size === 0) { g = null; if (selected) endEdit(selected); }
}
stage.addEventListener('pointerup', up);
stage.addEventListener('pointercancel', up);
stage.addEventListener('wheel', (e) => {
  const s = sel(); if (!s) return;
  e.preventDefault();
  beginEdit(s.id);
  if (e.shiftKey) updLive(s.id, { r: s.r + Math.sign(e.deltaY) * 0.12 });
  else updLive(s.id, { s: s.s * (e.deltaY > 0 ? 0.93 : 1.07) });
  clearTimeout(s._wt); s._wt = setTimeout(() => endEdit(s.id), 400);
}, { passive: false });
document.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected) delShape(selected);
  if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); undo(); }
});

function finishStroke() {
  // Thin to at most 120 points, store relative to the stroke's centre.
  let p = stroke;
  if (p.length > 240) { const step = p.length / 2 / 120; const q = []; for (let i = 0; i < 120; i++) { const j = Math.floor(i * step) * 2; q.push(p[j], p[j + 1]); } q.push(p[p.length - 2], p[p.length - 1]); p = q.slice(0, 240); }
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
  let cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const rel = []; for (let i = 0; i < p.length; i += 2) rel.push(p[i] - cx, p[i + 1] - cy);
  if (state.zones && myZone >= 0) ({ x: cx, y: cy } = clampToZone({ x: cx, y: cy }, myZone));
  const s = { id: newId(), k: 'stroke', x: cx, y: cy, s: 1, r: 0, c: color, w: brush, pts: rel };
  op({ t: 'add', s });
  if (soundHere()) playShape(s, { vol: 0.1, dur: 0.3 });
}

// ---- palette ----------------------------------------------------------
function icon(k, c, px = 128) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = px;
  const x = cv.getContext('2d');
  x.translate(px / 2, px / 2); x.scale(px * 0.8, px * 0.8); x.fillStyle = c; x.fill(shapePath(k));
  return cv;
}
const palBtns = SHAPE_KINDS.map((k) => {
  const b = document.createElement('button');
  b.title = k;
  b.onclick = () => { unlock(); addShape(k); };
  $('palette').append(b);
  return b;
});
const photoBtn = document.createElement('button');
photoBtn.className = 'adv-only emoji'; photoBtn.title = 'Add a photo'; photoBtn.textContent = '📷';
photoBtn.onclick = () => $('photoInput').click();
const drawBtn = document.createElement('button');
drawBtn.className = 'adv-only emoji'; drawBtn.title = 'Draw with your finger'; drawBtn.textContent = '✏️';
drawBtn.onclick = () => { drawMode = !drawMode; selected = null; refreshUi(); toast(drawMode ? '✏️ Draw with your finger' : '👆 Back to moving shapes'); };
$('palette').append(photoBtn, drawBtn);
function paintPalette() { palBtns.forEach((b, i) => b.replaceChildren(icon(SHAPE_KINDS[i], color))); }

function addShape(k, extra = {}) {
  const j = () => (Math.random() - 0.5) * 0.3;
  let s = { id: newId(), k, x: 0.5 + j(), y: 0.5 + j(), s: 0.24, r: 0, c: color, ...extra };
  if (state.zones && myZone >= 0) { const b = zoneBox(myZone); s = { ...s, x: (b.x0 + b.x1) / 2 + j() * 0.5, y: (b.y0 + b.y1) / 2 + j() * 0.5, s: Math.min(s.s, 0.18) }; }
  if (drawMode) { drawMode = false; }
  op({ t: 'add', s });
  selected = s.id;
  if (soundHere()) playShape(s);
  changed();
}

// ---- photos: square-cropped, 256 px JPEG, sent once and shared ------------
$('photoInput').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  try {
    const bmp = await createImageBitmap(f);
    const side = Math.min(bmp.width, bmp.height);
    const c = document.createElement('canvas'); c.width = c.height = 256;
    c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
    let data = c.toDataURL('image/jpeg', 0.8);
    if (data.length > 68000) data = c.toDataURL('image/jpeg', 0.55);
    const id = newId();
    if (!op({ t: 'img', id, data }, false)) return toast('That photo did not work');
    addShape('photo', { img: id, s: 0.3 });
  } catch { toast('That photo did not work'); }
});

// ---- colors / tools ---------------------------------------------------
const colBtns = COLORS.map((c) => {
  const b = document.createElement('button');
  b.style.background = c; b.title = c;
  b.onclick = () => {
    color = c;
    const s = sel();
    if (s && s.k !== 'photo') { beginEdit(s.id); op({ t: 'upd', id: s.id, p: { c } }, false); endEdit(s.id); }
    paintPalette(); refreshUi();
  };
  $('colors').append(b);
  return b;
});
paintPalette();

const DANCE_ICON = { '': '💃', spin: '🌀', pulse: '💓', orbit: '🪐', wobble: '〰️' };
$('tools').addEventListener('click', (e) => {
  const act = e.target.closest('button')?.dataset.act;
  const s = sel(); if (!act || !s) return;
  const step = Math.PI / 12;
  const edit = (p) => { beginEdit(s.id); op({ t: 'upd', id: s.id, p }, false); endEdit(s.id); };
  if (act === 'rotl') edit({ r: s.r - step });
  if (act === 'rotr') edit({ r: s.r + step });
  if (act === 'smaller') edit({ s: s.s * 0.85 });
  if (act === 'bigger') edit({ s: s.s * 1.18 });
  if (act === 'dance') { const next = ANIMS[(ANIMS.indexOf(s.m || '') + 1) % ANIMS.length]; edit({ m: next }); toast(next ? `${DANCE_ICON[next]} ${next}!` : 'Stopped dancing'); }
  if (act === 'del') delShape(s.id);
  if (act === 'copy') addShape(s.k, { x: s.x + 0.06, y: s.y + 0.06, s: s.s, r: s.r, c: s.c, m: s.m, img: s.img, pts: s.pts, w: s.w });
});

// ---- big-screen settings ------------------------------------------------
function seg(el, items, onPick) {
  return items.map(([v, label]) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => onPick(v);
    $(el).append(b);
    return [v, b];
  });
}
const modeBtns = MODES.map((m) => {
  const b = document.createElement('button');
  const cv = document.createElement('canvas');
  cv.width = 180; cv.height = 120;
  b.append(cv, MODE_LABELS[m]);
  b.onclick = () => op({ t: 'set', p: { mode: m } }, false);
  if (!SIMPLE_MODES.includes(m)) b.classList.add('adv-only');
  $('modes').append(b);
  return [m, b, cv];
});
const set = (p) => op({ t: 'set', p }, false);
const motionBtns = seg('motion', [['still', '⏸ Still'], ['drift', '🌊 Drift'], ['spin', '🌀 Spin']], (v) => set({ motion: v }));
const zoomBtns = seg('zoom', [['s', 'Small'], ['m', 'Medium'], ['l', 'Big']], (v) => set({ zoom: v }));
const brushBtns = seg('brush', [[0.01, 'Thin'], [0.02, 'Medium'], [0.045, 'Thick']], (v) => { brush = v; drawMode = true; refreshUi(); });
const bgBtns = BGS.map((c) => {
  const b = document.createElement('button');
  b.style.background = c; b.title = 'background';
  b.onclick = () => set({ bg: c });
  $('bgs').append(b);
  return [c, b];
});
document.querySelectorAll('.tog[data-set]').forEach((b) => {
  b.onclick = () => {
    const k = b.dataset.set;
    if (k === 'music') set({ music: state.music === 'mic' ? 'off' : 'mic' });
    else set({ [k]: !state[k] });
    if (k === 'music' && state.music === 'mic') toast('🎤 On the big screen, click to let it listen');
  };
});
$('localSound').onclick = () => { unlock(); localSound = !soundHere(); refreshUi(); };

// Game controls (grown-ups start it; anyone can go to the next picture).
const gameBtns = seg('gameBtns', [[1, 'Easy'], [2, 'Medium'], [3, 'Hard'], [0, 'Stop']], (lvl) => net.send(lvl ? { t: 'gamenew', level: lvl } : { t: 'gamestop' }));
$('nextLevel').onclick = () => net.send({ t: 'gamenew', level: Math.min(4, (state.game?.level || 1) + 1) });

function refreshUi() {
  document.body.classList.toggle('adv', adv);
  $('lockBtn').textContent = adv ? '🔓' : '🔒';
  $('lockBtn').title = adv ? 'Back to simple mode' : 'Grown-up settings';
  colBtns.forEach((b, i) => b.classList.toggle('on', COLORS[i] === color));
  modeBtns.forEach(([m, b]) => b.classList.toggle('on', state.mode === m));
  motionBtns.forEach(([v, b]) => b.classList.toggle('on', state.motion === v));
  zoomBtns.forEach(([v, b]) => b.classList.toggle('on', state.zoom === v));
  bgBtns.forEach(([v, b]) => b.classList.toggle('on', state.bg === v));
  brushBtns.forEach(([v, b]) => b.classList.toggle('on', drawMode && brush === v));
  drawBtn.classList.toggle('on', drawMode);
  stage.classList.toggle('drawing', drawMode);
  document.querySelectorAll('.tog[data-set]').forEach((b) => {
    const k = b.dataset.set;
    b.classList.toggle('on', k === 'music' ? state.music === 'mic' : !!state[k]);
  });
  $('localSound').classList.toggle('on', soundHere());
  const s = sel();
  document.querySelectorAll('#tools button').forEach((b) => (b.disabled = !s));
  $('danceBtn').textContent = DANCE_ICON[s?.m || ''];
  // corner badge
  const corner = state.zones && myZone >= 0;
  $('corner').hidden = !corner;
  if (corner) $('corner').textContent = `${['↖', '↗', '↙', '↘'][myZone]} your corner`;
  // game card
  const gm = state.game;
  $('gameCard').hidden = !gm;
  gameBtns.forEach(([v, b]) => b.classList.toggle('on', v ? gm?.level === v : false));
  if (gm) {
    const hits = targetMatches(gm.target, state.shapes);
    $('gameDots').replaceChildren(...hits.map((h) => Object.assign(document.createElement('span'), { className: h ? 'hit' : '' })));
    $('gameMsg').textContent = gm.done ? '🎉 You did it! Amazing!' : 'Put the right shapes on the outlines!';
    $('nextLevel').hidden = !gm.done;
  }
}

// Mode thumbnails show the real picture in each mode (refreshed ~4x/s at most).
const thumbTile = document.createElement('canvas');
thumbTile.width = thumbTile.height = 160;
setInterval(() => {
  if (!thumbsDirty) return;
  thumbsDirty = false;
  drawTile(thumbTile.getContext('2d'), state, 160);
  for (const [m, b, cv] of modeBtns) {
    if (b.offsetParent === null) continue; // hidden in simple mode
    renderScene(cv.getContext('2d'), buildSource(thumbTile, m), 160, { ...state, mode: m, motion: 'still', zoom: 's' }, cv.width, cv.height, 0);
  }
}, 250);

// ---- gallery / saving ----------------------------------------------------
$('saveGallery').onclick = () => { if (!state.shapes.length) return toast('Add some shapes first'); net.send({ t: 'save' }); toast('⭐ Saved to the gallery'); };
function paintGallery() {
  const el = $('gallery');
  el.replaceChildren();
  for (const gi of [...state.gallery].reverse()) {
    const wrap = document.createElement('div');
    wrap.className = 'gitem';
    const c = renderPicture({ ...state, shapes: gi.shapes, mode: gi.mode, bg: gi.bg }, 150, 100);
    c.title = 'Tap to bring this picture back';
    c.onclick = () => { if (confirm('Bring back this picture? It replaces what is on the screen now.')) net.send({ t: 'load', id: gi.id }); };
    const x = document.createElement('button');
    x.textContent = '×'; x.title = 'Remove from gallery';
    x.onclick = () => { if (confirm('Remove this picture from the gallery?')) net.send({ t: 'unsave', id: gi.id }); };
    wrap.append(c, x);
    el.append(wrap);
  }
  if (!state.gallery.length) el.textContent = 'No saved pictures yet.';
}
$('savePng').onclick = async () => {
  const c = renderPicture(state, 2048, 2048, performance.now() / 1000);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const file = new File([blob], `shapescope-${Date.now()}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Shapescope' }); } catch {}
  } else {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
};

// ---- surprise / clear / undo --------------------------------------------
$('surprise').onclick = () => {
  unlock();
  const n = 3 + Math.floor(Math.random() * 3);
  for (let i = 0; i < n; i++) {
    let s = { id: newId(), k: SHAPE_KINDS[Math.floor(Math.random() * SHAPE_KINDS.length)], x: 0.15 + Math.random() * 0.7, y: 0.15 + Math.random() * 0.7,
      s: 0.12 + Math.random() * 0.25, r: Math.random() * Math.PI * 2, c: COLORS[Math.floor(Math.random() * COLORS.length)] };
    if (state.zones && myZone >= 0) { const b = zoneBox(myZone); s = { ...s, x: b.x0 + 0.05 + Math.random() * 0.4, y: b.y0 + 0.05 + Math.random() * 0.4, s: s.s * 0.6 }; }
    op({ t: 'add', s });
    if (soundHere()) setTimeout(() => playShape(s, { vol: 0.1 }), i * 90);
  }
};
$('undo').onclick = undo;
let armTimer = null;
$('clear').onclick = () => {
  const b = $('clear');
  if (!b.classList.contains('arm')) {
    b.classList.add('arm'); b.textContent = 'Tap again to clear';
    armTimer = setTimeout(() => { b.classList.remove('arm'); b.textContent = '🧽 Clear all'; }, 3000);
    return;
  }
  clearTimeout(armTimer);
  b.classList.remove('arm'); b.textContent = '🧽 Clear all';
  op({ t: 'clear', ...(state.zones && myZone >= 0 ? { z: myZone } : {}) }, false); selected = null; undoStack.length = 0; changed();
};

// ---- grown-up gate: a sum little ones can't do yet --------------------------
let gateAns = 0, gateTyped = '';
function newQuestion() {
  const a = 11 + Math.floor(Math.random() * 9), b = 6 + Math.floor(Math.random() * 4);
  gateAns = a + b; gateTyped = '';
  $('gateQ').textContent = `${a} + ${b}`;
  $('gateA').innerHTML = '&nbsp;';
}
for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✓']) {
  const b = document.createElement('button');
  b.textContent = k;
  b.onclick = () => {
    if (k === '⌫') gateTyped = gateTyped.slice(0, -1);
    else if (k === '✓') return checkGate();
    else if (gateTyped.length < 3) gateTyped += k;
    $('gateA').textContent = gateTyped || ' ';
    if (gateTyped.length === String(gateAns).length) setTimeout(checkGate, 150);
  };
  $('gatePad').append(b);
}
function checkGate() {
  if (Number(gateTyped) === gateAns) {
    adv = true; localStorage.setItem('ss_adv', '1');
    $('gate').hidden = true; refreshUi(); paintGallery(); thumbsDirty = true;
    toast('🔓 Grown-up settings are below');
  } else {
    const c = $('gate').querySelector('.card');
    c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake');
    newQuestion();
  }
}
$('lockBtn').onclick = () => {
  if (adv) { adv = false; localStorage.removeItem('ss_adv'); drawMode = false; refreshUi(); thumbsDirty = true; toast('🔒 Simple mode'); return; }
  newQuestion(); $('gate').hidden = false;
};
$('gateCancel').onclick = () => ($('gate').hidden = true);

// ---- toast ----------------------------------------------------------------
let toastT;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 1800);
}

// ---- full-screen preview -------------------------------------------------
const pv = $('preview'), pvc = pv.querySelector('canvas'), pvx = pvc.getContext('2d');
const pvTile = document.createElement('canvas');
pvTile.width = pvTile.height = 384;
let pvOn = false;
$('previewBtn').onclick = () => { unlock(); pv.hidden = false; pvOn = true; requestAnimationFrame(pvFrame); };
pv.onclick = () => { pv.hidden = true; pvOn = false; };
function pvFrame(ts) {
  if (!pvOn) return;
  const d = Math.min(devicePixelRatio || 1, 2);
  const W = Math.round(innerWidth * d), H = Math.round(innerHeight * d);
  if (pvc.width !== W || pvc.height !== H) { pvc.width = W; pvc.height = H; }
  drawTile(pvTile.getContext('2d'), state, 384, ts / 1000);
  renderScene(pvx, buildSource(pvTile, state.mode), 384, state, W, H, ts / 1000);
  requestAnimationFrame(pvFrame);
}

refreshUi();
paintGallery();
