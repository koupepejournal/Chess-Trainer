// Shared evaluation maths. Used by the browser app and by tools/mine-puzzles.mjs.

// Scores are always stored from White's point of view: { cp } or { mate }.
// mate > 0 means White mates, mate < 0 means Black mates.

export function scoreToCp(s) {
  if (!s) return 0;
  if (s.mate != null) {
    if (s.mate === 0) return 0;
    return s.mate > 0 ? 10000 - s.mate : -10000 - s.mate;
  }
  return s.cp;
}

// Lichess win-probability curve: centipawns -> chance of winning (0..100) for White.
export function winPct(s) {
  if (s && s.mate != null && s.mate !== 0) return s.mate > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, scoreToCp(s)));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export const winFor = (s, color) => (color === 'w' ? winPct(s) : 100 - winPct(s));

// Lichess per-move accuracy from the win% the mover gave away.
export function moveAccuracy(winBefore, winAfter) {
  const a = 103.1668 * Math.exp(-0.04354 * (winBefore - winAfter)) - 3.1669;
  return Math.max(0, Math.min(100, a + 1)); // +1 uncertainty bonus, as Lichess does
}

export function gameAccuracy(list) {
  if (!list.length) return null;
  const mean = list.reduce((a, b) => a + b, 0) / list.length;
  const harm = list.length / list.reduce((a, b) => a + 1 / Math.max(b, 1), 0);
  return (mean + harm) / 2;
}

export function formatScore(s) {
  if (!s) return '';
  if (s.mate != null) return s.mate === 0 ? '#' : (s.mate > 0 ? '+M' : '-M') + Math.abs(s.mate);
  const v = s.cp / 100;
  return (v > 0 ? '+' : '') + v.toFixed(1);
}

// Parse one UCI "info" line. Score is converted to White's POV using sideToMove.
export function parseInfo(line, sideToMove) {
  if (!line.startsWith('info') || !line.includes(' pv ') || !line.includes(' score ')) return null;
  const t = line.split(' ');
  const o = { multipv: 1 };
  for (let i = 0; i < t.length; i++) {
    if (t[i] === 'depth') o.depth = +t[i + 1];
    else if (t[i] === 'multipv') o.multipv = +t[i + 1];
    else if (t[i] === 'score') {
      const v = +t[i + 2];
      const sign = sideToMove === 'w' ? 1 : -1;
      o.score = t[i + 1] === 'mate' ? { mate: v * sign } : { cp: v * sign };
      if (t[i + 3] === 'lowerbound' || t[i + 3] === 'upperbound') o.bound = true;
    } else if (t[i] === 'pv') { o.pv = t.slice(i + 1); break; }
  }
  return o.bound ? null : o;
}

export const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export function uciToMove(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined };
}
