// Board sounds synthesised with WebAudio, so no audio files are needed.
import { S } from './store.js';

let ctx;
function ac() {
  ctx ||= new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
// Phones only allow audio to start during certain touch events (when the finger lifts, not when it goes
// down), and tap-to-move happens as the finger goes down. So switch audio on at the first tap, key press
// or click anywhere, and again whenever the phone has paused it (e.g. after switching apps).
function unlock() {
  keepPlayback();
  try {
    const c = ac();
    if (c.state === 'running') return;
    c.resume();
    const src = c.createBufferSource();          // a silent sound "claims" the audio for this page
    src.buffer = c.createBuffer(1, 1, 22050);
    src.connect(c.destination); src.start(0);
  } catch { /* no audio */ }
}
for (const e of ['pointerup', 'touchend', 'click', 'keydown']) addEventListener(e, unlock, { capture: true, passive: true });

// iPhone home-screen app: it ignores audioSession below, so the ring/silent switch mutes the sounds. A silent
// HTML <audio> loop puts the app in "playback" mode, where the sounds are heard whatever the switch says.
const iOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let keeper;
function silentWav() {
  const rate = 8000, n = rate, b = new DataView(new ArrayBuffer(44 + n));
  const str = (o, t) => [...t].forEach((ch, i) => b.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); b.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, rate, true); b.setUint32(28, rate, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true); str(36, 'data'); b.setUint32(40, n, true);
  for (let i = 0; i < n; i++) b.setUint8(44 + i, 128);   // 8-bit silence
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}
function keepPlayback() {
  if (!iOS) return;
  if (!vol() || document.visibilityState !== 'visible') return keeper?.pause();
  try {
    if (!keeper) {
      keeper = document.createElement('audio');
      keeper.src = silentWav(); keeper.loop = true; keeper.preload = 'auto';
      keeper.setAttribute('playsinline', ''); keeper.setAttribute('x-webkit-airplay', 'deny');
      keeper.disableRemotePlayback = true;
    }
    if (keeper.paused) keeper.play().catch(() => {});
  } catch { /* ignore */ }
}
// stop the silent loop while the app is in the background, so nothing shows as "playing"
document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') keeper?.pause(); });
// iPhone: play even when the ring/silent switch is on silent (Safari 16.4+); it's the app's own volume setting that rules
try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older iOS */ }

const vol = () => (S.settings.sound ?? true) ? (S.settings.volume ?? 0.7) : 0;

// Everything goes through a gentle low-pass filter, so nothing sounds sharp or metallic.
let out;
function bus() {
  const c = ac();
  if (!out) {
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200; lp.Q.value = 0.5;
    const comp = c.createDynamicsCompressor();   // evens out loudness and stops peaks from crackling
    comp.threshold.value = -18; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = 0.001; comp.release.value = 0.12;
    lp.connect(comp).connect(c.destination); out = lp;
  }
  return out;
}
const env = (g, t0, peak, attack, dur) => {
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
};

// A soft wooden "thock": a muffled knock in the middle of the range (phone speakers can't play deep sounds,
// so it stays above ~400 Hz) with the sharp top end filtered away so it never sounds metallic.
// `pitch` scales it: the opponent's pieces sound a little lower than yours.
function thock(t0, { pitch = 1, gain = 1, body = 1 } = {}) {
  const c = ac(), v = vol() * gain;
  const len = Math.ceil(c.sampleRate * 0.07);
  const buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 5;
  const n = c.createBufferSource(); n.buffer = buf;
  const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 800 * pitch; bp.Q.value = 1.6;
  const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2000; lp.Q.value = 0.5;
  const ng = c.createGain(); ng.gain.value = 6 * v;
  n.connect(bp).connect(lp).connect(ng).connect(bus()); n.start(t0);

  const o = c.createOscillator(), og = c.createGain();      // the hollow "wood" resonance
  o.type = 'sine';
  o.frequency.setValueAtTime(560 * pitch, t0);
  o.frequency.exponentialRampToValueAtTime(420 * pitch, t0 + 0.06);
  env(og, t0, 0.35 * v * body, 0.003, 0.08);
  o.connect(og).connect(bus()); o.start(t0); o.stop(t0 + 0.1);
}
// A soft bell-like note (sine with a quiet octave on top), for check, promotion and puzzle results.
function chime(t0, freq, dur = 0.45, gain = 0.16) {
  const c = ac(), v = vol() * gain;
  for (const [mult, amt] of [[1, 1], [2, 0.18]]) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.value = freq * mult;
    env(g, t0, v * amt, 0.012, dur);
    o.connect(g).connect(bus()); o.start(t0); o.stop(t0 + dur + 0.05);
  }
}
// A soft low "boop" that slides down, for a wrong move.
function boop(t0, from, to, dur = 0.28, gain = 0.2) {
  const c = ac(), o = c.createOscillator(), g = c.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(from, t0); o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
  env(g, t0, vol() * gain, 0.015, dur);
  o.connect(g).connect(bus()); o.start(t0); o.stop(t0 + dur + 0.05);
}

export function play(kind, { mine = true } = {}) {
  if (!vol()) return;
  try {
    const t = ac().currentTime + 0.005;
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
