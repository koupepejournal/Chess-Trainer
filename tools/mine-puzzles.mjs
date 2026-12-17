// Mine tactics puzzles from a PGN file with Stockfish.
//   cd tools && npm install && node mine-puzzles.mjs games.pgn > ../data/my-puzzles.json
// Output: JSON array in the app's puzzle format (same as data/starter-puzzles.json).
// Optional: --depth 14 (search depth for candidate checks), --limit 200 (max games)

import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { Chess } from 'chess.js';
import { parseInfo, winFor, PIECE_VALUE, uciToMove } from '../js/analysis.js';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--') && !/^\d+$/.test(a));
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? +args[i + 1] : d; };
const DEPTH = opt('depth', 14), SCAN = opt('scan', 10), LIMIT = opt('limit', 1e9);
if (!file) { console.error('usage: node mine-puzzles.mjs games.pgn [--depth 14] [--limit 200]'); process.exit(1); }

// ---- engine -------------------------------------------------------------
const listeners = new Set();
const sf = require('stockfish')('lite-single', line => { for (const f of [...listeners]) f(line); });
const send = c => sf.processCommand(c);
const waitFor = pred => new Promise(r => { const f = l => { if (pred(l)) { listeners.delete(f); r(l); } }; listeners.add(f); });

async function analyse(fen, depth, multipv = 1) {
  const side = fen.split(' ')[1];
  const lines = [];
  const f = l => { const o = parseInfo(l, side); if (o) lines[o.multipv - 1] = o; };
  listeners.add(f);
  send(`setoption name MultiPV value ${multipv}`);
  send('position fen ' + fen);
  const done = waitFor(l => l.startsWith('bestmove'));
  send('go depth ' + depth);
  await done;
  listeners.delete(f);
  return lines.filter(Boolean);
}

// ---- helpers --------------------------------------------------------------
function splitPgn(text) {
  return text.split(/\n(?=\[Event )/).map(s => s.trim()).filter(Boolean);
}
const material = (ch, color) => ch.board().flat().filter(p => p && p.color === color).reduce((a, p) => a + PIECE_VALUE[p.type], 0);

function isSacrifice(fen, uci) {
  const ch = new Chess(fen);
  const me = ch.turn();
  const mv = ch.move(uciToMove(uci));
  const gained = mv.captured ? PIECE_VALUE[mv.captured] : 0;
  const val = PIECE_VALUE[mv.promotion || mv.piece];
  if (val < 3) return false;
  const them = me === 'w' ? 'b' : 'w';
  const attackers = ch.attackers(mv.to, them);
  if (!attackers.length) return false;
  const minAtt = Math.min(...attackers.map(s => PIECE_VALUE[ch.get(s).type] || 100));
  const defended = ch.attackers(mv.to, me).length > 0;
  return val - gained >= 2 && (!defended || minAtt < val);
}

function themesFor(fen, line, mateIn) {
  const t = new Set();
  const ch = new Chess(fen);
  const first = ch.move(uciToMove(line[0]));
  if (mateIn) { t.add('mate'); t.add('mateIn' + mateIn); }
  const checks = /[+#]/.test(first.san);
  if (first.captured) t.add('capture'); else if (!checks) t.add('quietMove');
  if (checks) t.add('check');
  if (first.promotion) t.add('promotion');
  if (isSacrifice(fen, line[0])) t.add('sacrifice');
  // fork: moved piece attacks two+ valuable enemy pieces
  const them = first.color === 'w' ? 'b' : 'w';
  let hits = 0;
  for (const sq of ch.board().flat().filter(p => p && p.color === them).map(p => p.square)) {
    const p = ch.get(sq);
    if (ch.attackers(sq, first.color).includes(first.to) && (p.type === 'k' || PIECE_VALUE[p.type] > PIECE_VALUE[first.piece])) hits++;
  }
  if (hits >= 2 && first.piece !== 'k') t.add('fork');
  if (first.captured) {
    const before = new Chess(fen);
    if (!before.attackers(first.to, them).length) t.add('hangingPiece');
  }
  const n = Math.ceil(line.length / 2);
  t.add(n === 1 ? 'oneMove' : n === 2 ? 'short' : 'long');
  return [...t];
}

function estimateRating(themes, solverMoves) {
  let r = 900 + 260 * (solverMoves - 1);
  if (themes.includes('quietMove')) r += 260;
  if (themes.includes('sacrifice')) r += 200;
  if (themes.includes('hangingPiece')) r -= 250;
  if (themes.includes('check') && solverMoves === 1) r -= 100;
  if (themes.includes('mateIn1')) r -= 150;
  return Math.max(600, Math.min(2400, Math.round(r / 10) * 10));
}

// Extend the solution while the solver's move is the only good one.
async function buildLine(fen, solver) {
  const ch = new Chess(fen);
  const line = [];
  let mateIn = null;
  for (let step = 0; step < 4; step++) {
    const pos = ch.fen();
    const lines = await analyse(pos, DEPTH, 2);
    if (!lines.length) break;
    const best = lines[0];
    const bestW = winFor(best.score, solver);
    const secondW = lines[1] ? winFor(lines[1].score, solver) : 0;
    const isMate = best.score.mate != null && (solver === 'w' ? best.score.mate > 0 : best.score.mate < 0);
    if (step === 0 && isMate) mateIn = Math.abs(best.score.mate);
    // Unique if the 2nd best move is clearly worse. Mating lines: any mate is fine for the last move,
    // but earlier moves must be the only way to keep the mate.
    const secondMates = lines[1]?.score.mate != null && (solver === 'w' ? lines[1].score.mate > 0 : lines[1].score.mate < 0);
    const unique = isMate ? (!secondMates || Math.abs(best.score.mate) === 1) : (bestW - secondW >= 22 && secondW < 75);
    if (!unique) { if (step === 0) return null; break; }
    if (step === 0 && bestW < 70) return null;
    line.push(best.pv[0]);
    ch.move(uciToMove(best.pv[0]));
    if (ch.isGameOver()) break;
    if (!isMate && step >= 1) break;          // non-mate puzzles: at most two solver moves
    if (isMate && Math.abs(best.score.mate) === 1) break;
    // opponent's best defence
    const reply = best.pv[1] || (await analyse(ch.fen(), DEPTH, 1))[0]?.pv[0];
    if (!reply) break;
    // Before committing to a longer line, check the solver's next move is unique too; otherwise stop here.
    const ch2 = new Chess(ch.fen());
    ch2.move(uciToMove(reply));
    const next = await analyse(ch2.fen(), DEPTH, 2);
    if (!next.length) break;
    const nb = winFor(next[0].score, solver), ns = next[1] ? winFor(next[1].score, solver) : 0;
    const nMate = next[0].score.mate != null;
    const nSecondMate = next[1]?.score.mate != null && Math.sign(next[1].score.mate) === Math.sign(next[0].score.mate);
    const nUnique = nMate ? (!nSecondMate || Math.abs(next[0].score.mate) === 1) : (nb - ns >= 22 && ns < 75);
    if (!nUnique) break;
    line.push(reply);
    ch.move(uciToMove(reply));
  }
  if (line.length % 2 === 0) line.pop(); // puzzle always ends on the solver's move
  return line.length ? { line, mateIn } : null;
}

// ---- main -----------------------------------------------------------------
const keepAlive = setInterval(() => {}, 1000); // engine loads asynchronously
let w = waitFor(l => l === 'uciok'); send('uci'); await w;
w = waitFor(l => l === 'readyok'); send('setoption name Hash value 64'); send('isready'); await w;

const games = splitPgn(readFileSync(file, 'utf8')).slice(0, LIMIT);
const out = [];
let gi = 0;
for (const pgn of games) {
  gi++;
  const g = new Chess();
  try { g.loadPgn(pgn); } catch { continue; }
  const hist = g.history({ verbose: true });
  const site = (pgn.match(/\[Site "([^"]+)"/) || [])[1] || '';
  // quick scan of every position
  const evals = [];
  for (let i = 0; i <= hist.length; i++) {
    const fen = i < hist.length ? hist[i].before : hist[hist.length - 1].after;
    const c = new Chess(fen);
    if (c.isGameOver()) { evals.push(c.isCheckmate() ? { mate: c.turn() === 'w' ? -1 : 1 } : { cp: 0 }); continue; }
    evals.push((await analyse(fen, SCAN, 1))[0]?.score || { cp: 0 });
  }
  let lastPly = -10;
  for (let i = 6; i < hist.length; i++) {
    const mover = hist[i].color, solver = mover === 'w' ? 'b' : 'w';
    const before = winFor(evals[i], solver), after = winFor(evals[i + 1], solver);
    if (!(after - before >= 30 && after >= 70 && before <= 60)) continue;
    if (i - lastPly < 4) continue;
    const res = await buildLine(hist[i].after, solver);
    if (!res) continue;
    const themes = themesFor(hist[i].after, res.line, res.mateIn);
    const solverMoves = Math.ceil(res.line.length / 2);
    out.push({
      id: 'm' + Buffer.from(hist[i].before + hist[i].lan).toString('base64').replace(/[^a-z0-9]/gi, '').slice(-10),
      fen: hist[i].before,
      moves: [hist[i].lan, ...res.line],
      rating: estimateRating(themes, solverMoves),
      themes,
      source: 'starter',
      url: site ? site + '#' + (i + 1) : '',
    });
    lastPly = i;
  }
  console.error(`game ${gi}/${games.length}: ${out.length} puzzles so far`);
}
console.log(JSON.stringify(out, null, 0).replace(/},{/g, '},\n{'));
process.exit(0);
