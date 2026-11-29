// Shared state model: used by the server (authoritative) and by both pages.
// Everything a client sends goes through applyOp, which validates and
// normalises it, so a bad message can never corrupt a room.

export const SHAPE_KINDS = ['square', 'triangle', 'circle', 'pentagon', 'hexagon', 'diamond', 'star', 'heart'];
export const KINDS = [...SHAPE_KINDS, 'photo', 'stroke'];
const KINDS_SET = new Set(KINDS);
export const COLORS = ['#ff3fa4', '#c84bff', '#4f7dff', '#4fd8ff', '#8affd8', '#8cff3f', '#ffe14d', '#ff9a3f', '#ff4f4f', '#ffffff'];
export const BGS = ['#2d2d33', '#000000', '#14143a', '#3a1430', '#f4f1ea'];
export const MODES = ['mirror', 'tiles', 'pinwheel', 'k6', 'k8', 'k12', 'tri'];
export const SIMPLE_MODES = ['mirror', 'k8', 'tri'];
export const ZOOMS = ['s', 'm', 'l'];
export const MOTIONS = ['still', 'drift', 'spin'];
export const ANIMS = ['', 'spin', 'pulse', 'orbit', 'wobble'];
export const MUSIC = ['off', 'mic'];
export const MAX_SHAPES = 150;
export const MAX_POINTS = 240; // stroke: 120 x,y pairs
export const MAX_IMAGES = 16;
export const MAX_IMAGE_CHARS = 70000;
export const MAX_GALLERY = 12;

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const ID_RE = /^[a-z0-9]{1,24}$/i;

export function newState() {
  return {
    shapes: [], mode: 'mirror', bg: BGS[0], zoom: 'm', motion: 'still',
    sound: true, music: 'off', zones: false,
    game: null, gallery: [], images: {},
  };
}

// Quadrant per zone: 0 top-left, 1 top-right, 2 bottom-left, 3 bottom-right.
export function zoneBox(z) {
  return { x0: z % 2 ? 0.5 : 0, y0: z >= 2 ? 0.5 : 0, x1: z % 2 ? 1 : 0.5, y1: z >= 2 ? 1 : 0.5 };
}
export function clampToZone(p, z) {
  if (z == null || z < 0) return p;
  const b = zoneBox(z);
  const out = { ...p };
  if ('x' in p) out.x = clamp(p.x, b.x0 + 0.03, b.x1 - 0.03);
  if ('y' in p) out.y = clamp(p.y, b.y0 + 0.03, b.y1 - 0.03);
  return out;
}

export function cleanShape(s) {
  if (!s || typeof s !== 'object' || !KINDS_SET.has(s.k)) return null;
  const id = String(s.id ?? '');
  if (!ID_RE.test(id)) return null;
  const out = {
    id,
    k: s.k,
    x: clamp(num(s.x, 0.5), -0.25, 1.25),
    y: clamp(num(s.y, 0.5), -0.25, 1.25),
    s: s.k === 'stroke' ? clamp(num(s.s, 1), 0.25, 3) : clamp(num(s.s, 0.2), 0.04, 0.9),
    r: ((num(s.r, 0) % TAU) + TAU) % TAU,
    c: COLORS.includes(s.c) ? s.c : COLORS[0],
  };
  if (s.m && ANIMS.includes(s.m)) out.m = s.m;
  if (Number.isInteger(s.z) && s.z >= 0 && s.z <= 3) out.z = s.z;
  if (s.k === 'photo') {
    if (!ID_RE.test(String(s.img ?? ''))) return null;
    out.img = String(s.img);
  }
  if (s.k === 'stroke') {
    if (!Array.isArray(s.pts) || s.pts.length < 4) return null;
    const pts = [];
    for (const v of s.pts.slice(0, MAX_POINTS)) pts.push(Math.round(clamp(num(v, 0), -1.5, 1.5) * 1000) / 1000);
    if (pts.length % 2) pts.pop();
    out.pts = pts;
    out.w = clamp(num(s.w, 0.02), 0.005, 0.08);
  }
  return out;
}

function cleanGallery(g) {
  if (!Array.isArray(g)) return [];
  return g.slice(-MAX_GALLERY).map((e) => ({
    id: ID_RE.test(String(e?.id)) ? String(e.id) : newId(),
    at: num(e?.at, 0),
    mode: MODES.includes(e?.mode) ? e.mode : 'mirror',
    bg: BGS.includes(e?.bg) ? e.bg : BGS[0],
    shapes: (Array.isArray(e?.shapes) ? e.shapes : []).slice(0, MAX_SHAPES).map(cleanShape).filter(Boolean),
  }));
}

export function cleanState(st) {
  const out = newState();
  if (!st || typeof st !== 'object') return out;
  if (Array.isArray(st.shapes)) {
    const seen = new Set();
    for (const s of st.shapes.slice(0, MAX_SHAPES)) {
      const c = cleanShape(s);
      if (c && !seen.has(c.id)) { seen.add(c.id); out.shapes.push(c); }
    }
  }
  if (MODES.includes(st.mode)) out.mode = st.mode;
  if (BGS.includes(st.bg)) out.bg = st.bg;
  if (ZOOMS.includes(st.zoom)) out.zoom = st.zoom;
  if (MOTIONS.includes(st.motion)) out.motion = st.motion;
  if (typeof st.sound === 'boolean') out.sound = st.sound;
  if (MUSIC.includes(st.music)) out.music = st.music;
  if (typeof st.zones === 'boolean') out.zones = st.zones;
  out.gallery = cleanGallery(st.gallery);
  return out;
}

// Apply op to st in place. Returns the normalised op to broadcast, or null.
// Zone rules, the game and the gallery are handled by the server around this.
export function applyOp(st, op) {
  if (!op || typeof op !== 'object') return null;
  const find = (id) => st.shapes.findIndex((s) => s.id === id);
  switch (op.t) {
    case 'add': {
      if (st.shapes.length >= MAX_SHAPES) return null;
      const s = cleanShape(op.s);
      if (!s || find(s.id) >= 0) return null;
      st.shapes.push(s);
      return { t: 'add', s };
    }
    case 'upd': {
      const i = find(op.id);
      if (i < 0 || !op.p || typeof op.p !== 'object') return null;
      const p = {};
      for (const k of ['x', 'y', 's', 'r', 'c', 'm']) if (k in op.p) p[k] = op.p[k];
      const merged = cleanShape({ ...st.shapes[i], ...p });
      if (!merged) return null;
      st.shapes[i] = merged;
      const out = {};
      for (const k of Object.keys(p)) out[k] = merged[k] ?? '';
      return { t: 'upd', id: merged.id, p: out };
    }
    case 'del': {
      const i = find(op.id);
      if (i < 0) return null;
      st.shapes.splice(i, 1);
      return { t: 'del', id: op.id };
    }
    case 'front': {
      const i = find(op.id);
      if (i < 0) return null;
      const [s] = st.shapes.splice(i, 1);
      st.shapes.push(s);
      return { t: 'front', id: op.id };
    }
    case 'clear': {
      // With zones on, a controller only clears its own corner.
      if (Number.isInteger(op.z)) { st.shapes = st.shapes.filter((s) => s.z !== op.z); return { t: 'clear', z: op.z }; }
      st.shapes = [];
      return { t: 'clear' };
    }
    case 'img': {
      const id = String(op.id ?? '');
      const data = String(op.data ?? '');
      if (!ID_RE.test(id) || data.length > MAX_IMAGE_CHARS || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) return null;
      st.images[id] = data;
      const ids = Object.keys(st.images);
      if (ids.length > MAX_IMAGES) {
        const used = new Set(st.shapes.filter((s) => s.k === 'photo').map((s) => s.img));
        for (const old of ids) {
          if (Object.keys(st.images).length <= MAX_IMAGES) break;
          if (!used.has(old) && old !== id) delete st.images[old];
        }
      }
      return { t: 'img', id, data };
    }
    case 'set': {
      const p = op.p || {};
      const out = {};
      if (MODES.includes(p.mode)) out.mode = st.mode = p.mode;
      if (BGS.includes(p.bg)) out.bg = st.bg = p.bg;
      if (ZOOMS.includes(p.zoom)) out.zoom = st.zoom = p.zoom;
      if (MOTIONS.includes(p.motion)) out.motion = st.motion = p.motion;
      if (typeof p.sound === 'boolean') out.sound = st.sound = p.sound;
      if (MUSIC.includes(p.music)) out.music = st.music = p.music;
      if (typeof p.zones === 'boolean') out.zones = st.zones = p.zones;
      return Object.keys(out).length ? { t: 'set', p: out } : null;
    }
    // Server-originated messages; clients apply them as they arrive.
    case 'game': st.game = op.game || null; return op;
    case 'gallery': st.gallery = cleanGallery(op.gallery); return op;
    default:
      return null;
  }
}

// ---- copy-the-pattern game --------------------------------------------
export function makeTarget(level, rand = Math.random) {
  const n = Math.min(5, level + 1);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const shapes = [];
  for (let i = 0; i < n; i++) {
    let x, y, tries = 0;
    do { x = 0.2 + rand() * 0.6; y = 0.2 + rand() * 0.6; tries++; }
    while (tries < 60 && shapes.some((s) => Math.hypot(s.x - x, s.y - y) < 0.26));
    shapes.push({ id: 't' + i, k: pick(SHAPE_KINDS), x, y, s: 0.22, r: 0, c: pick(COLORS.slice(0, 9)) });
  }
  return shapes;
}

// Each target needs its own shape: same kind and color, close by, about the same size.
export function targetMatches(target, shapes) {
  const used = new Set();
  return target.map((t) => {
    const m = shapes.find((s) => !used.has(s.id) && s.k === t.k && s.c === t.c &&
      Math.hypot(s.x - t.x, s.y - t.y) < 0.09 && s.s / t.s > 0.55 && s.s / t.s < 1.8);
    if (m) used.add(m.id);
    return !!m;
  });
}

export function newId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

// Deterministic 0..1 per id, for animation phase.
export function idPhase(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return ((h >>> 0) % 1000) / 1000;
}
