// Board sounds, synthesised in code so no audio files are needed.
// Two ways to play them:
//  - normally through WebAudio, live;
//  - in the iPhone home-screen app, WebAudio can stay silent, so there each sound is rendered once into a
//    small WAV file in memory and played with ordinary <audio> elements, which iPhones always let through.
import { S } from './store.js';

const vol = () => (S.settings.sound ?? true) ? (S.settings.volume ?? 0.7) : 0;
const iOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const useMedia = iOS && standalone;

// iPhone Safari: play even when the ring/silent switch is on silent (Safari 16.4+)
if (!useMedia) try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older iOS */ }

// ---------------------------------------------------------------- synthesis
// The synth functions draw into `T`: { c: an AudioContext (live or offline), out: where to connect, v: volume }
let T;
function makeBus(c) {
  // a gentle low-pass so nothing sounds sharp or metallic, and a compressor so peaks never crackle
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200; lp.Q.value = 0.5;
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -18; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = 0.001; comp.release.value = 0.12;
  lp.connect(comp).connect(c.destination);
  return lp;
}
const env = (g, t0, peak, attack, dur) => {
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
};
// A soft wooden "thock": a muffled knock in the middle of the range (phone speakers can't play deep sounds)
// with the sharp top end filtered away. `pitch` scales it: the opponent's pieces sound a little lower.
function thock(t0, { pitch = 1, gain = 1, body = 1 } = {}) {
  const { c, out } = T, v = T.v * gain;
  const len = Math.ceil(c.sampleRate * 0.07);
  const buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 5;
  const n = c.createBufferSource(); n.buffer = buf;
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 800 * pitch; bp.Q.value = 1.6;
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2000; lp.Q.value = 0.5;
  const ng = c.createGain(); ng.gain.value = 6 * v;
  n.connect(bp).connect(lp).connect(ng).connect(out); n.start(t0);
  const o = c.createOscillator(), og = c.createGain();      // the hollow "wood" resonance
  o.type = 'sine';
  o.frequency.setValueAtTime(560 * pitch, t0);
  o.frequency.exponentialRampToValueAtTime(420 * pitch, t0 + 0.06);
  env(og, t0, 0.35 * v * body, 0.003, 0.08);
  o.connect(og).connect(out); o.start(t0); o.stop(t0 + 0.1);
}
// A soft bell-like note, for check, promotion and puzzle results.
function chime(t0, freq, dur = 0.45, gain = 0.16) {
  const { c, out } = T, v = T.v * gain;
  for (const [mult, amt] of [[1, 1], [2, 0.18]]) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.value = freq * mult;
    env(g, t0, v * amt, 0.012, dur);
    o.connect(g).connect(out); o.start(t0); o.stop(t0 + dur + 0.05);
  }
}
// A soft low "boop" that slides down, for a wrong move.
function boop(t0, from, to, dur = 0.28, gain = 0.2) {
  const { c, out } = T, o = c.createOscillator(), g = c.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(from, t0); o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
  env(g, t0, T.v * gain, 0.015, dur);
  o.connect(g).connect(out); o.start(t0); o.stop(t0 + dur + 0.05);
}
function synth(kind, mine, t) {
  const p = mine ? 1 : 0.82;                    // opponent: a slightly lower, deeper knock
  switch (kind) {
    case 'move': thock(t, { pitch: p }); break;
    case 'capture': thock(t, { pitch: p * 0.85, gain: 1.15, body: 1.2 }); thock(t + 0.055, { pitch: p * 1.2, gain: 0.6 }); break;
    case 'castle': thock(t, { pitch: p }); thock(t + 0.11, { pitch: p * 1.08, gain: 0.8 }); break;
    case 'check': thock(t, { pitch: p }); chime(t + 0.02, mine ? 784 : 698, 0.5, 0.13); break;
    case 'promote': thock(t, { pitch: p }); chime(t + 0.04, 659, 0.3, 0.12); chime(t + 0.13, 988, 0.45, 0.12); break;
    case 'mate': thock(t, { pitch: p, body: 1.2 }); chime(t + 0.04, 523, 0.7, 0.13); chime(t + 0.04, 659, 0.7, 0.09); break;
    case 'correct': chime(t, 659, 0.3); chime(t + 0.1, 988, 0.45); break;
    case 'wrong': boop(t, 300, 190); break;
    case 'solved': [523, 659, 784, 1047].forEach((f, i) => chime(t + i * 0.085, f, 0.5, 0.12)); break;
    case 'end': chime(t, 392, 0.6, 0.14); chime(t + 0.16, 523, 0.8, 0.14); break;
  }
}
const KINDS = ['move', 'capture', 'castle', 'check', 'promote', 'mate', 'correct', 'wrong', 'solved', 'end'];

// ---------------------------------------------------------------- live WebAudio
let ctx, bus;
function ac() {
  ctx ||= new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  return ctx;
}

// ---------------------------------------------------------------- <audio> elements (iPhone app)
const rendered = new Map();       // "kind|mine|volume" -> blob URL of a WAV
const pool = []; let next = 0;
function wav(samples, rate) {
  const n = samples.length, b = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o, s) => [...s].forEach((ch, i) => b.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); str(36, 'data'); b.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}
async function render(kind, mine, v) {
  const key = `${kind}|${mine}|${v}`;
  if (rendered.has(key)) return rendered.get(key);
  const job = (async () => {
    const rate = 44100, Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const c = new Off(1, Math.ceil(rate * 1.2), rate);
    T = { c, out: makeBus(c), v }; synth(kind, mine, 0.01);
    const d = (await c.startRendering()).getChannelData(0);
    let end = d.length; while (end > 0 && Math.abs(d[end - 1]) < 0.0005) end--;   // trim the silent tail
    return wav(d.subarray(0, Math.min(d.length, end + 200)), rate);
  })();
  rendered.set(key, job);
  return job;
}
const silence = () => wav(new Float32Array(800), 8000);
function unlockMedia() {
  // iPhones only let an <audio> element play from code after it has played once during a tap
  if (!pool.length) for (let i = 0; i < 4; i++) {
    const a = new Audio(); a.setAttribute('playsinline', ''); a.preload = 'auto'; pool.push(a);
  }
  for (const a of pool) if (!a.unlocked && !a.unlocking) {
    a.unlocking = true;
    a.src = silence();
    a.ready = a.play().then(() => { a.unlocked = true; }).catch(() => {}).finally(() => { a.unlocking = false; });
  }
  // get every sound ready at the current volume, so the first moves don't wait
  const v = vol();
  if (v) for (const k of KINDS) for (const m of [true, false]) render(k, m, v);
}
async function playMedia(kind, mine) {
  const url = await render(kind, mine, vol());
  if (!pool.some(a => a.unlocked)) {            // the first tap is still switching sound on: give it a moment
    await Promise.race([Promise.allSettled(pool.map(a => a.ready)), new Promise(r => setTimeout(r, 400))]);
  }
  const ready = pool.filter(a => a.unlocked);
  const a = ready[next++ % ready.length];
  if (!a) return;
  a.src = url; a.currentTime = 0;
  a.play().catch(() => {});
}

// ---------------------------------------------------------------- unlocking
// Phones only allow audio to start during certain touch events (when the finger lifts, not when it goes
// down), and tap-to-move happens as the finger goes down. So switch audio on at the first tap, key press
// or click anywhere, and again whenever the phone has paused it (e.g. after switching apps).
function unlock() {
  try {
    if (useMedia) return unlockMedia();
    const c = ac();
    if (c.state === 'running') return;
    const src = c.createBufferSource();          // a silent sound "claims" the audio for this page
    src.buffer = c.createBuffer(1, 1, 22050);
    src.connect(c.destination); src.start(0);
  } catch { /* no audio */ }
}
for (const e of ['pointerup', 'touchend', 'click', 'keydown']) addEventListener(e, unlock, { capture: true, passive: true });

// ---------------------------------------------------------------- public
export function play(kind, { mine = true } = {}) {
  if (!vol()) return;
  try {
    if (useMedia) return void playMedia(kind, mine);
    const c = ac();
    bus ||= makeBus(c);
    T = { c, out: bus, v: vol() };
    synth(kind, mine, c.currentTime + 0.005);
  } catch { /* audio not available */ }
}

// Pick the right sound for a chess.js move object
// (`mine`: whether it was your move, i.e. the side the board is facing; the opponent's moves sound lower)
export function moveSound(mv, after, mine = true) {
  const o = { mine };
  if (after?.isCheckmate?.()) return play('mate', o);
  if (after?.inCheck?.()) return play('check', o);
  if (mv.promotion) return play('promote', o);
  if (mv.captured) return play('capture', o);
  if (mv.san?.startsWith('O-O')) return play('castle', o);
  play('move', o);
}

// For the settings screen: how sound is being played on this device
export function soundInfo() {
  if (useMedia) return `iPhone app mode · ${pool.filter(a => a.unlocked).length}/4 ready`;
  return `Web audio · ${ctx ? ctx.state : 'not started yet'}`;
}
