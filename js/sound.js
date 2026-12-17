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
// iPhone: play even when the ring/silent switch is on silent (Safari 16.4+); it's the app's own volume setting that rules
try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older iOS */ }

const vol = () => (S.settings.sound ?? true) ? (S.settings.volume ?? 0.7) : 0;

// short filtered noise burst: a wooden "tock"
function knock(t0, { freq = 900, q = 2.5, dur = 0.07, gain = 1 } = {}) {
  const c = ac(), len = Math.ceil(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = c.createGain(); g.gain.value = gain * vol() * 2.2;
  src.connect(f).connect(g).connect(c.destination);
  src.start(t0);
}
function tone(t0, freq, dur, { type = 'sine', gain = 0.25 } = {}) {
  const c = ac(), o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain * vol(), t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(c.destination);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

export function play(kind) {
  if (!vol()) return;
  try {
    const t = ac().currentTime + 0.005;
    switch (kind) {
      case 'move': knock(t, { freq: 850 }); break;
      case 'capture': knock(t, { freq: 650, gain: 1.2 }); knock(t + 0.045, { freq: 1100, gain: 0.8 }); break;
      case 'castle': knock(t, { freq: 850 }); knock(t + 0.09, { freq: 950, gain: 0.8 }); break;
      case 'check': knock(t, { freq: 800 }); tone(t, 880, 0.18, { type: 'triangle', gain: 0.18 }); break;
      case 'promote': knock(t, { freq: 850 }); tone(t + 0.03, 660, 0.12, { gain: 0.15 }); tone(t + 0.1, 990, 0.18, { gain: 0.15 }); break;
      case 'correct': tone(t, 660, 0.12, { gain: 0.18 }); tone(t + 0.09, 990, 0.22, { gain: 0.18 }); break;
      case 'wrong': tone(t, 220, 0.25, { type: 'square', gain: 0.08 }); tone(t + 0.12, 175, 0.3, { type: 'square', gain: 0.08 }); break;
      case 'solved': [523, 659, 784, 1047].forEach((f, i) => tone(t + i * 0.08, f, 0.3, { gain: 0.15 })); break;
      case 'end': tone(t, 392, 0.4, { gain: 0.15 }); tone(t + 0.15, 523, 0.5, { gain: 0.15 }); break;
    }
  } catch { /* audio not available */ }
}

// Pick the right sound for a chess.js move object
export function moveSound(mv, after) {
  if (after?.isCheckmate?.()) return play('end');
  if (after?.inCheck?.()) return play('check');
  if (mv.promotion) return play('promote');
  if (mv.captured) return play('capture');
  if (mv.san?.startsWith('O-O')) return play('castle');
  play('move');
}
