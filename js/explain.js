// Plain-language reasons for the game review: why a move was bad, and why the engine's move is better.
// Built from the engine's lines: it plays them out on a board and looks for mate, lost or won material,
// pieces left hanging and forks. Anything else is described as a change in winning chances.
import { Chess } from '../vendor/chess.js';
import { winFor, scoreToCp, uciToMove } from './analysis.js';

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const PLURAL = { p: 'pawns', n: 'knights', b: 'bishops', r: 'rooks', q: 'queens' };
const NUM = ['', 'a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

// "a knight", "a rook and two pawns"
function pieces(list) {
  const n = {};
  for (const t of list) n[t] = (n[t] || 0) + 1;
  const parts = Object.keys(n).sort((a, b) => VAL[b] - VAL[a]).map(t => n[t] === 1 ? `a ${NAME[t]}` : `${NUM[n[t]] || n[t]} ${PLURAL[t]}`);
  return parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0] || '';
}
const sum = list => list.reduce((a, t) => a + VAL[t], 0);

// Play `pv` from `fen` and see what material `side` comes out with once the first run of captures is over.
export function playOut(fen, pv, maxPlies = 8) {
  const c = new Chess(fen), moves = [];
  for (const u of (pv || []).slice(0, maxPlies)) { try { moves.push(c.move(uciToMove(u))); } catch { break; } }
  const first = moves.findIndex(m => m.captured || m.promotion);
  let cut = 0;
  if (first >= 0) { cut = first + 1; while (cut < moves.length && (moves[cut].captured || moves[cut].promotion)) cut++; }
  const part = moves.slice(0, cut);
  const taken = { w: [], b: [] };   // pieces each side captured
  for (const m of part) if (m.captured) taken[m.color].push(m.captured);
  // cancel like-for-like trades, so "a knight for a knight" doesn't count
  for (const t of Object.keys(VAL)) {
    while (taken.w.includes(t) && taken.b.includes(t)) { taken.w.splice(taken.w.indexOf(t), 1); taken.b.splice(taken.b.indexOf(t), 1); }
  }
  const promo = { w: part.filter(m => m.promotion && m.color === 'w').length * 8, b: part.filter(m => m.promotion && m.color === 'b').length * 8 };
  return { moves, cut, taken, net: s => sum(taken[s]) - sum(taken[s === 'w' ? 'b' : 'w']) + promo[s] - promo[s === 'w' ? 'b' : 'w'] };
}

// The squares a piece on `sq` attacks, worked out from the board (pins and checks don't matter here)
const FILES = 'abcdefgh';
function attacksFrom(c, sq) {
  const p = c.get(sq); if (!p) return [];
  const f = FILES.indexOf(sq[0]), r = +sq[1], out = [];
  const at = (df, dr) => { const nf = f + df, nr = r + dr; return nf >= 0 && nf < 8 && nr >= 1 && nr <= 8 ? FILES[nf] + nr : null; };
  const step = ds => ds.forEach(([a, b]) => { const t = at(a, b); if (t) out.push(t); });
  const ray = ds => ds.forEach(([a, b]) => { for (let k = 1; ; k++) { const t = at(a * k, b * k); if (!t) break; out.push(t); if (c.get(t)) break; } });
  const D = [[1, 1], [1, -1], [-1, 1], [-1, -1]], L = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  if (p.type === 'p') step(p.color === 'w' ? [[1, 1], [-1, 1]] : [[1, -1], [-1, -1]]);
  else if (p.type === 'n') step([[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]);
  else if (p.type === 'k') step([...D, ...L]);
  if (p.type === 'b' || p.type === 'q') ray(D);
  if (p.type === 'r' || p.type === 'q') ray(L);
  return out;
}
// The enemy pieces a piece on `sq` attacks
function attacked(fen, sq) {
  const c = new Chess(fen, { skipValidation: true }), p = c.get(sq);
  if (!p) return [];
  return attacksFrom(c, sq).map(t => ({ sq: t, piece: c.get(t) })).filter(x => x.piece && x.piece.color !== p.color).map(x => ({ sq: x.sq, type: x.piece.type }));
}
function isDefended(fen, sq) {
  const c = new Chess(fen, { skipValidation: true }), p = c.get(sq);
  if (!p) return false;
  return c.board().flat().some(x => x && x.color === p.color && x.square !== sq && attacksFrom(c, x.square).includes(sq));
}

// A fork: after `mv`, the moved piece attacks two or more things worth more than it (or undefended), the king included
function fork(mv) {
  const mover = VAL[mv.promotion || mv.piece];
  const hits = attacked(mv.after, mv.to).filter(h => h.type === 'k' || VAL[h.type] > mover || (VAL[h.type] >= 3 && !isDefended(mv.after, h.sq)));
  return hits.length >= 2 ? hits : null;
}
const list2 = hits => {
  const names = hits.sort((a, b) => (b.type === 'k') - (a.type === 'k') || VAL[b.type] - VAL[a.type]).map(h => `the ${h.type === 'k' ? 'king' : NAME[h.type]} on ${h.sq}`);
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
};

const mateFor = (s, side) => s && s.mate != null && s.mate !== 0 && (s.mate > 0) === (side === 'w') ? Math.abs(s.mate) : 0;
const pct = n => Math.round(n) + '%';

// Words for a side: you / White
function voice(side, me) {
  const you = side === me;
  return {
    S: you ? 'You' : side === 'w' ? 'White' : 'Black',
    s: you ? 'you' : side === 'w' ? 'White' : 'Black',
    pos: you ? 'your' : side === 'w' ? "White's" : "Black's",
    v: (plain, third) => you ? plain : third,
  };
}
const opp = c => (c === 'w' ? 'b' : 'w');

// san list for a line
function sanLine(moves, n = 6) { return moves.slice(0, n).map(m => m.san).join(' '); }

/**
 * Why the played move is bad.
 * m: the played move (chess.js verbose, with before/after); before/now: evals before and after it.
 * Returns { text, line: { fen, uci[] } | null } where line is the sequence worth showing on the board.
 */
export function whyBad(m, before, now, me) {
  const c = m.color, o = opp(c), W = voice(c, me), O = voice(o, me);
  const out = [];
  let line = null;

  // 1. it allows mate
  const mated = mateFor(now?.s, o);
  if (mated) {
    const r = playOut(m.after, now.pv, 10);
    out.push(`It allows mate in ${mated}: ${sanLine(r.moves, mated * 2)}.`);
    return { text: out.join(' '), line: { fen: m.after, uci: now.pv.slice(0, mated * 2) } };
  }
  // 2. it misses a mate
  const hadMate = mateFor(before?.s, c);
  if (hadMate && !mateFor(now?.s, c)) {
    const r = playOut(m.before, before.pv, 10);
    out.push(`${W.S} had mate in ${hadMate}: ${sanLine(r.moves, hadMate * 2 - 1)}.`);
    line = { fen: m.before, uci: before.pv.slice(0, hadMate * 2 - 1) };
  }

  // 3. it loses material to the opponent's best reply
  if (now?.pv?.length) {
    const r = playOut(m.after, now.pv);
    const lost = -r.net(c);
    if (lost >= 1) {
      const reply = r.moves[0];
      const hung = r.moves.slice(0, r.cut).find(x => x.color === o && x.captured && x.to === m.to);
      const what = pieces(r.taken[o]) + (r.taken[c].length ? ` for ${pieces(r.taken[c])}` : '');
      if (hung && r.moves.indexOf(hung) === 0) {
        out.push(`It leaves ${W.pos} ${NAME[m.promotion || m.piece]} on ${m.to} unprotected: ${reply.san} just takes it.`);
      } else {
        const f = reply && fork(reply);
        if (f) out.push(`${O.S} ${O.v('reply', 'replies')} ${reply.san}, forking ${list2(f)}.`);
        else if (reply?.san.includes('+')) out.push(`${O.S} ${O.v('answer', 'answers')} with the check ${reply.san}.`);
        else out.push(`${O.S} ${O.v('answer', 'answers')} ${reply.san}.`);
      }
      out.push(`${W.S} ${W.v('lose', 'loses')} ${what}: ${sanLine(r.moves, Math.max(r.cut, 2))}.`);
      line ||= { fen: m.after, uci: now.pv.slice(0, Math.max(r.cut, 2)) };
    }
  }

  // 4. it misses a chance to win material
  if (!out.length && before?.pv?.length) {
    const best = playOut(m.before, before.pv);
    const gain = best.net(c);
    if (gain >= 1) {
      const f = best.moves[0] && fork(best.moves[0]);
      out.push(`${W.S} missed ${best.moves[0].san}${f ? `, a fork of ${list2(f)}` : ''}, which wins ${pieces(best.taken[c])}${best.taken[o].length ? ` for ${pieces(best.taken[o])}` : ''}: ${sanLine(best.moves, Math.max(best.cut, 2))}.`);
      line = { fen: m.before, uci: before.pv.slice(0, Math.max(best.cut, 2)) };
    }
  }

  // 5. nothing concrete: describe the swing and the opponent's plan
  if (!out.length) {
    const wb = winFor(before.s, c), wa = winFor(now.s, c);
    out.push(`Nothing is lost straight away, but it lets ${O.s} improve: ${W.pos} winning chances drop from ${pct(wb)} to ${pct(wa)}.`);
    if (now?.pv?.length) {
      const r = playOut(m.after, now.pv, 4);
      out.push(`${O.S}'s best plan starts ${sanLine(r.moves, 4)}.`.replace("You's", 'Your'));
      line = { fen: m.after, uci: now.pv.slice(0, 4) };
    }
  } else if (!line && now?.pv?.length) line = { fen: m.after, uci: now.pv.slice(0, 4) };
  return { text: out.join(' '), line };
}

/** Why the engine's move (before.b) is better than the move played. */
export function whyBetter(m, before, now, me) {
  const c = m.color, W = voice(c, me);
  const r = playOut(m.before, before.pv);
  const best = r.moves[0];
  if (!best) return { text: '', line: null };
  const out = [];
  const mate = mateFor(before.s, c);
  if (mate) out.push(mate === 1 ? `${best.san} is checkmate.` : `${best.san} starts a forced mate in ${mate}: ${sanLine(r.moves, mate * 2 - 1)}.`);
  else {
    const f = fork(best);
    const gain = r.net(c);
    if (f) out.push(`${best.san} forks ${list2(f)}.`);
    if (gain >= 1) out.push(`It wins ${pieces(r.taken[c])}${r.taken[opp(c)].length ? ` for ${pieces(r.taken[opp(c)])}` : ''}: ${sanLine(r.moves, Math.max(r.cut, 2))}.`);
    // what the played move gave away, that the best move avoids
    const after = now?.pv?.length ? playOut(m.after, now.pv) : null;
    if (after && -after.net(c) >= 1 && gain < 1) out.push(`It keeps ${W.pos} material safe, where ${m.san} loses ${pieces(after.taken[opp(c)])}.`);
    if (!out.length) {
      const wb = winFor(before.s, c), wa = winFor(now.s, c);
      if (best.san.includes('+')) out.push(`${best.san} is a check that keeps the initiative.`);
      else if (best.captured) out.push(`${best.san} takes ${NAME[best.captured] === 'pawn' ? 'a pawn' : 'the ' + NAME[best.captured]}.`);
      out.push(`It keeps ${W.pos} winning chances at ${pct(wb)}, instead of ${pct(wa)} after ${m.san}.`);
      out.push(`The idea: ${sanLine(r.moves, 5)}.`);
    }
  }
  return { text: out.join(' '), line: { fen: m.before, uci: before.pv.slice(0, mate ? mate * 2 - 1 : Math.max(r.cut, 3)) } };
}

// ------------------------------------------------------------------ estimated rating
// A rough playing strength for one game. It averages two rules of thumb: one from the average centipawn
// loss (rating ≈ 3100·e^(−ACPL/100)) and one from the accuracy score. One game is a small sample, so it's
// only a ballpark figure: a single blunder moves it a lot.
const ACC_TO_RATING = [[40, 200], [50, 450], [60, 800], [70, 1200], [80, 1650], [85, 1950], [90, 2300], [95, 2700], [100, 3000]];
function fromAccuracy(acc) {
  if (acc <= ACC_TO_RATING[0][0]) return ACC_TO_RATING[0][1];
  for (let i = 1; i < ACC_TO_RATING.length; i++) {
    const [a1, r1] = ACC_TO_RATING[i - 1], [a2, r2] = ACC_TO_RATING[i];
    if (acc <= a2) return r1 + (r2 - r1) * (acc - a1) / (a2 - a1);
  }
  return 3000;
}
export function estimateRating(plies, ev, side, accuracy) {
  const clamp = s => Math.max(-1000, Math.min(1000, scoreToCp(s)));
  const losses = [];
  plies.forEach((m, i) => {
    if (m.color !== side || !ev[i] || !ev[i + 1]) return;
    const sign = side === 'w' ? 1 : -1;
    losses.push(Math.max(0, sign * (clamp(ev[i].s) - clamp(ev[i + 1].s))));
  });
  if (losses.length < 5) return null;
  const acpl = losses.reduce((a, b) => a + b, 0) / losses.length;
  const byLoss = 3100 * Math.exp(-acpl / 100);
  const r = accuracy != null ? (byLoss + fromAccuracy(accuracy)) / 2 : byLoss;
  return { rating: Math.round(Math.max(100, Math.min(3000, r)) / 50) * 50, acpl: Math.round(acpl) };
}
