// Drawing: shapes -> square tile -> repeating / kaleidoscope scene.
import { idPhase } from '/shared.js';

const TAU = Math.PI * 2;
const paths = {};

function poly(n, r, rot = -Math.PI / 2) {
  const p = new Path2D();
  for (let i = 0; i < n; i++) {
    const a = rot + (i * TAU) / n;
    i ? p.lineTo(r * Math.cos(a), r * Math.sin(a)) : p.moveTo(r * Math.cos(a), r * Math.sin(a));
  }
  p.closePath();
  return p;
}

// Unit shapes centred on 0, roughly filling [-0.5, 0.5].
export function shapePath(k) {
  if (paths[k]) return paths[k];
  let p;
  switch (k) {
    case 'square': p = new Path2D(); p.rect(-0.45, -0.45, 0.9, 0.9); break;
    case 'triangle': { const q = poly(3, 0.58); p = new Path2D(); p.addPath(q, new DOMMatrix().translate(0, 0.07)); break; }
    case 'circle': case 'photo': p = new Path2D(); p.arc(0, 0, 0.48, 0, TAU); break;
    case 'pentagon': p = poly(5, 0.52); break;
    case 'hexagon': p = poly(6, 0.5, 0); break;
    case 'diamond': p = new Path2D(); p.moveTo(0, -0.52); p.lineTo(0.33, 0); p.lineTo(0, 0.52); p.lineTo(-0.33, 0); p.closePath(); break;
    case 'star': {
      p = new Path2D();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 0.23 : 0.56, a = -Math.PI / 2 + (i * TAU) / 10;
        i ? p.lineTo(r * Math.cos(a), r * Math.sin(a)) : p.moveTo(r * Math.cos(a), r * Math.sin(a));
      }
      p.closePath();
      break;
    }
    case 'heart':
      p = new Path2D();
      p.moveTo(0, 0.46);
      p.bezierCurveTo(-0.62, 0.02, -0.46, -0.52, 0, -0.2);
      p.bezierCurveTo(0.46, -0.52, 0.62, 0.02, 0, 0.46);
      p.closePath();
      break;
    default: p = poly(4, 0.5);
  }
  return (paths[k] = p);
}

// ---- photos: decoded once, shared by every drawing call -----------------
const imgCache = new Map();
let onImageReady = () => {};
export function setImageListener(fn) { onImageReady = fn; }
function getImage(images, id) {
  let im = imgCache.get(id);
  if (!im && images && images[id]) {
    im = new Image();
    im.onload = () => onImageReady(id);
    im.src = images[id];
    imgCache.set(id, im);
  }
  return im && im.complete && im.naturalWidth ? im : null;
}

// ---- animation ------------------------------------------------------------
export function animate(s, t, level = 0) {
  if (!s.m && !level) return s;
  const ph = idPhase(s.id) * TAU;
  let { x, y, r, s: z } = s;
  switch (s.m) {
    case 'spin': r += t * 1.4 * (ph > Math.PI ? 1 : -1); break;
    case 'pulse': z *= 1 + 0.2 * Math.sin(t * 3 + ph); break;
    case 'orbit': x += 0.05 * Math.cos(t * 1.6 + ph); y += 0.05 * Math.sin(t * 1.6 + ph); break;
    case 'wobble': r += 0.45 * Math.sin(t * 2.6 + ph); break;
  }
  if (level) z *= 1 + level * 0.5;
  return { ...s, x, y, r, s: z };
}
export const isAnimated = (state) => state.shapes.some((s) => s.m);

const strokeCache = new WeakMap();
function strokePath(pts) {
  if (strokeCache.has(pts)) return strokeCache.get(pts);
  const p = new Path2D();
  p.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length - 2; i += 2) {
    const mx = (pts[i] + pts[i + 2]) / 2, my = (pts[i + 1] + pts[i + 3]) / 2;
    p.quadraticCurveTo(pts[i], pts[i + 1], mx, my);
  }
  p.lineTo(pts[pts.length - 2], pts[pts.length - 1]);
  strokeCache.set(pts, p);
  return p;
}

export function drawShape(ctx, s, S, images, alpha = 0.88) {
  ctx.save();
  ctx.translate(s.x * S, s.y * S);
  ctx.rotate(s.r);
  if (s.k === 'stroke') {
    ctx.scale(s.s * S, s.s * S);
    ctx.globalAlpha = 0.92;
    ctx.strokeStyle = s.c;
    ctx.lineWidth = s.w;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.stroke(strokePath(s.pts));
    ctx.restore();
    return;
  }
  ctx.scale(s.s * S, s.s * S);
  if (s.k === 'photo') {
    const im = getImage(images, s.img);
    ctx.clip(shapePath('photo'));
    if (im) ctx.drawImage(im, -0.48, -0.48, 0.96, 0.96);
    else { ctx.fillStyle = '#777'; ctx.fill(shapePath('photo')); }
    ctx.restore();
    return;
  }
  ctx.globalAlpha = alpha;
  ctx.fillStyle = s.c;
  ctx.fill(shapePath(s.k));
  ctx.restore();
}

// Is tile-space point (px, py) (0..1) inside shape s?
const hitCtx = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('2d') : null;
export function hitTest(s, px, py) {
  const dx = px - s.x, dy = py - s.y;
  const c = Math.cos(-s.r), n = Math.sin(-s.r);
  const lx = (dx * c - dy * n) / s.s, ly = (dx * n + dy * c) / s.s;
  if (s.k === 'stroke') {
    const tol = s.w / 2 + 0.035 / s.s;
    for (let i = 0; i < s.pts.length - 2; i += 2) {
      const ax = s.pts[i], ay = s.pts[i + 1], bx = s.pts[i + 2], by = s.pts[i + 3];
      const vx = bx - ax, vy = by - ay, L = vx * vx + vy * vy || 1e-9;
      const u = Math.max(0, Math.min(1, ((lx - ax) * vx + (ly - ay) * vy) / L));
      if (Math.hypot(lx - ax - u * vx, ly - ay - u * vy) < tol) return true;
    }
    return false;
  }
  if (Math.abs(lx) > 0.7 || Math.abs(ly) > 0.7) return false;
  if (!hitCtx) return Math.hypot(lx, ly) < 0.5;
  return hitCtx.isPointInPath(shapePath(s.k), lx, ly) || Math.hypot(lx, ly) < 0.3;
}

export function drawTile(ctx, state, S, t = 0, level = 0) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = state.bg;
  ctx.fillRect(0, 0, S, S);
  ctx.beginPath();
  ctx.rect(0, 0, S, S);
  ctx.clip();
  for (const s of state.shapes) drawShape(ctx, animate(s, t, level), S, state.images);
  ctx.restore();
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// Three-mirror kaleidoscope: a hexagon of six alternately mirrored triangles,
// repeated on a hex lattice. The repeat cell is 3R x sqrt(3)R.
function buildTri(tile) {
  const S = tile.width, R = S / 2;
  const W = Math.round(3 * R), Hf = Math.sqrt(3) * R, H = Math.round(Hf);
  const c = canvas(W, H), g = c.getContext('2d');
  g.scale(1, H / Hf);
  const tri = new Path2D();
  tri.moveTo(0, 0); tri.lineTo(R + 0.6, 0); tri.lineTo((R + 0.6) / 2, ((R + 0.6) * Math.sqrt(3)) / 2); tri.closePath();
  const th = Math.PI / 3;
  const hex = (cx, cy) => {
    for (let i = 0; i < 6; i++) {
      g.save();
      g.translate(cx, cy);
      if (i % 2) { g.rotate((i + 1) * th); g.scale(1, -1); } else g.rotate(i * th);
      g.clip(tri);
      g.drawImage(tile, -0.3 * S, -0.3 * S);
      g.restore();
    }
  };
  for (let i = -1; i <= 2; i++) for (let j = -1; j <= 2; j++) {
    hex(i * 3 * R, j * Hf);
    hex(i * 3 * R + 1.5 * R, j * Hf + Hf / 2);
  }
  return c;
}

// Build the canvas that gets repeated. Mirror and kaleidoscope modes use a
// 2x2 mirrored block, which repeats with no visible seams.
export function buildSource(tile, mode) {
  const S = tile.width;
  if (mode === 'tiles') return tile;
  if (mode === 'tri') return buildTri(tile);
  const c = canvas(S * 2, S * 2), g = c.getContext('2d');
  if (mode === 'pinwheel') {
    for (let k = 0; k < 4; k++) {
      g.save(); g.translate(S, S); g.rotate((k * Math.PI) / 2); g.drawImage(tile, -S, -S); g.restore();
    }
    return c;
  }
  g.drawImage(tile, 0, 0);
  g.save(); g.translate(2 * S, 0); g.scale(-1, 1); g.drawImage(tile, 0, 0); g.restore();
  g.save(); g.translate(0, 2 * S); g.scale(1, -1); g.drawImage(tile, 0, 0); g.restore();
  g.save(); g.translate(2 * S, 2 * S); g.scale(-1, -1); g.drawImage(tile, 0, 0); g.restore();
  return c;
}

const ZOOM = { s: 0.2, m: 0.32, l: 0.55 };

// Paint the whole scene. t = seconds (for motion), level = music 0..1.
// extraSpin = radians of turn added by the music, so the picture spins faster when it's loud.
export function renderScene(ctx, src, tileSize, state, W, H, t, level = 0, extraSpin = 0) {
  const tilePx = Math.min(W, H) * (ZOOM[state.zoom] || 0.32) * (1 + level * 0.22);
  const k = tilePx / tileSize;
  const drift = state.motion === 'drift' ? t * tilePx * 0.12 : 0;
  const spin = (state.motion === 'spin' ? t * 0.12 : state.motion === 'drift' ? t * 0.03 : 0) + extraSpin;
  const pat = ctx.createPattern(src, 'repeat');
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = state.bg;
  ctx.fillRect(0, 0, W, H);

  const n = { k6: 6, k8: 8, k12: 12 }[state.mode];
  if (!n) {
    pat.setTransform(new DOMMatrix().translate(drift, drift * 0.6).scale(k));
    ctx.translate(W / 2, H / 2);
    if (state.motion === 'spin' || extraSpin) ctx.rotate(spin);
    ctx.fillStyle = pat;
    const R = Math.hypot(W, H);
    ctx.fillRect(-R, -R, 2 * R, 2 * R);
  } else {
    const th = TAU / n, R = Math.hypot(W, H) / 2 + 4;
    const wedge = new Path2D();
    wedge.moveTo(0, 0);
    wedge.arc(0, 0, R, -0.004, th + 0.004);
    wedge.closePath();
    pat.setTransform(new DOMMatrix().translate(drift - tilePx * 0.5, drift * 0.6 - tilePx * 0.5).scale(k));
    ctx.translate(W / 2, H / 2);
    ctx.rotate(spin);
    ctx.fillStyle = pat;
    for (let i = 0; i < n; i++) {
      ctx.save();
      if (i % 2) { ctx.rotate((i + 1) * th); ctx.scale(1, -1); } else ctx.rotate(i * th);
      ctx.fill(wedge);
      ctx.restore();
    }
  }
  ctx.restore();
}

export const MODE_LABELS = {
  mirror: 'Mirror floor', tiles: 'Tiles', pinwheel: 'Pinwheel',
  k6: 'Kaleido 6', k8: 'Kaleido 8', k12: 'Kaleido 12', tri: 'Kaleido ∞',
};

// Render a full picture to a new canvas (posters, gallery thumbnails, saving).
export function renderPicture(state, W, H, t = 0) {
  const T = 512;
  const tile = canvas(T, T);
  drawTile(tile.getContext('2d'), state, T, t);
  const out = canvas(W, H);
  renderScene(out.getContext('2d'), buildSource(tile, state.mode), T, { ...state, motion: 'still' }, W, H, 0);
  return out;
}
