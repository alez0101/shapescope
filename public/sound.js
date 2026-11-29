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

// Listen to the microphone.  Throws an Error with a friendly .message when it
// can't start.  get() returns { level, beat } (both 0..1) about 60 times a second.
//
// It is self-calibrating: loudness is measured against the room's quiet level
// and the music's own recent peak, so a laptop mic across the room gets the
// same full range as a mic next to the speaker.  The beat comes from the bass.
export async function micLevel() {
  if (!window.isSecureContext) throw new Error('The microphone only works on the https address.');
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser can’t use a microphone.');
  const a = unlock();
  if (!a) throw new Error('This browser can’t play or analyse sound.');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (e) {
    if (e.name === 'NotAllowedError' || e.name === 'SecurityError') throw new Error('The microphone is blocked.  Click the icon at the left of the address bar, allow the microphone, then click here again.');
    if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') throw new Error('No microphone found on this computer.  Plug one in or use a laptop with a built-in mic, then click here again.');
    if (e.name === 'NotReadableError') throw new Error('Another app is using the microphone.  Close it, then click here again.');
    throw new Error(`The microphone didn’t start (${e.name}).  Click here to try again.`);
  }
  if (a.state !== 'running') await a.resume().catch(() => {});
  const src = a.createMediaStreamSource(stream);
  const an = a.createAnalyser();
  an.fftSize = 1024;
  an.smoothingTimeConstant = 0.5;
  src.connect(an);
  const td = new Float32Array(an.fftSize);
  const fd = new Uint8Array(an.frequencyBinCount);
  const bassBins = Math.max(2, Math.ceil(180 / (a.sampleRate / an.fftSize))); // up to ~180 Hz
  let floor = null, peak = 0.003, lvl = 0, bassAvg = 0, beat = 0;
  return {
    get() {
      an.getFloatTimeDomainData(td);
      let sum = 0;
      for (const v of td) sum += v * v;
      const rms = Math.sqrt(sum / td.length);
      // Quiet level: drops quickly, creeps up over ~15 s, so steady music stays above it.
      if (floor === null) floor = rms;
      floor = rms < floor ? floor * 0.85 + rms * 0.15 : floor + (rms - floor) * 0.001;
      // Recent peak: jumps up at once, relaxes over a few seconds.
      peak = Math.max(rms, peak * 0.996, floor * 2.5, 0.002);
      // A small dead zone keeps room noise from making the picture twitch.
      const x = Math.min(1, Math.max(0, ((rms - floor) / (peak - floor) - 0.18) / 0.82));
      lvl = x > lvl ? lvl * 0.45 + x * 0.55 : lvl * 0.88 + x * 0.12;
      // Beat: the bass jumps above its running average.
      an.getByteFrequencyData(fd);
      let b = 0;
      for (let i = 1; i <= bassBins; i++) b += fd[i];
      b /= bassBins * 255;
      if (b > bassAvg * 1.3 && b > 0.12 && beat < 0.5) beat = 1;
      else beat *= 0.86;
      bassAvg = bassAvg * 0.94 + b * 0.06;
      return { level: lvl, beat };
    },
    stop() { stream.getTracks().forEach((t) => t.stop()); },
  };
}
