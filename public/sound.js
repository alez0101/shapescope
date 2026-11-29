// Little synth: every shape has a note. Pentatonic, so nothing ever clashes.
const SCALE = [0, 2, 4, 7, 9]; // C major pentatonic
const KIND_STEP = { square: 0, triangle: 1, circle: 2, pentagon: 3, hexagon: 4, diamond: 5, star: 6, heart: 7, photo: 2, stroke: 4 };
let ac = null;

export function audio() {
  if (!ac) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ac = new AC();
  }
  return ac;
}
export function unlock() { const a = audio(); if (a && a.state === 'suspended') a.resume(); return a; }
export const isLocked = () => !ac || ac.state !== 'running';

// y (0..1, top = high) picks the octave band; kind picks the step.
export function noteFor(s) {
  const step = (KIND_STEP[s.k] ?? 0) + Math.round((1 - Math.min(1, Math.max(0, s.y))) * 4);
  const semis = SCALE[step % 5] + 12 * Math.floor(step / 5);
  return 261.63 * 2 ** (semis / 12);
}

export function play(freq, { vol = 0.18, dur = 0.5, type = 'triangle' } = {}) {
  const a = audio();
  if (!a || a.state !== 'running') return;
  const t = a.currentTime;
  const o = a.createOscillator(), o2 = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.value = freq;
  o2.type = 'sine'; o2.frequency.value = freq * 2;
  const g2 = a.createGain(); g2.gain.value = 0.25;
  o.connect(g); o2.connect(g2); g2.connect(g); g.connect(a.destination);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.start(t); o2.start(t); o.stop(t + dur + 0.05); o2.stop(t + dur + 0.05);
}

export function playShape(s, opts) { play(noteFor(s), opts); }

export function cheer() {
  [0, 4, 7, 12, 16].forEach((semi, i) => setTimeout(() => play(523.25 * 2 ** (semi / 12), { vol: 0.2, dur: 0.6 }), i * 110));
}

// Microphone loudness 0..1, smoothed. Returns a getter, or null if refused.
export async function micLevel() {
  const a = unlock();
  if (!a || !navigator.mediaDevices?.getUserMedia) return null;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false } });
  const src = a.createMediaStreamSource(stream);
  const an = a.createAnalyser();
  an.fftSize = 512;
  src.connect(an);
  const buf = new Uint8Array(an.fftSize);
  let lvl = 0, floor = 0.02;
  return {
    get() {
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) { const d = (v - 128) / 128; sum += d * d; }
      const rms = Math.sqrt(sum / buf.length);
      floor = Math.min(floor * 1.0005 + 0.00001, rms * 0.9 + floor * 0.1); // slow-adapting noise floor
      const x = Math.min(1, Math.max(0, (rms - floor) * 6));
      lvl = x > lvl ? lvl * 0.4 + x * 0.6 : lvl * 0.9 + x * 0.1;
      return lvl;
    },
    stop() { stream.getTracks().forEach((t) => t.stop()); },
  };
}
