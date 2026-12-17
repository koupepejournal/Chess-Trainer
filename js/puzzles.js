import { Chess } from '../vendor/chess.js';
import { Board } from './board.js';
import { S, save, ratePuzzle, logAttempt, dueReviews, pendingReviews, puzzlesNear, countPuzzles } from './store.js';
import { uciToMove } from './analysis.js';
import { esc, $, toast, THEMES, themeName } from './ui.js';
import { play as sfx } from './sound.js';

// ---------------------------------------------------------------- sources
let starter = null;
async function starterPool() {
  if (!starter) starter = await fetch('data/starter-puzzles.json').then(r => r.json()).catch(() => []);
  return starter;
}

const DIFF = [[-450, 'easiest'], [-150, 'easier'], [150, 'normal'], [450, 'harder'], [1e9, 'hardest']];
// Lichess "difficulty" is relative to the player's rating; anonymous requests count as 1500.
async function fromLichess(theme, target) {
  const d = DIFF.find(([lim]) => target - 1500 < lim)[1];
  const r = await fetch(`https://lichess.org/api/puzzle/next?angle=${encodeURIComponent(theme)}&difficulty=${d}`, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error('Lichess answered ' + r.status);
  return lichessToPuzzle(await r.json());
}
export function lichessToPuzzle(j) {
  const ch = new Chess();
  for (const t of j.game.pgn.trim().split(/\s+/)) if (!/^\d+\.+$/.test(t)) ch.move(t.replace(/^\d+\.+/, ''));
  const h = ch.history({ verbose: true });
  const last = h[h.length - 1];
  const p = { id: 'li' + j.puzzle.id, fen: last.before, moves: [last.lan, ...j.puzzle.solution], rating: j.puzzle.rating,
    themes: j.puzzle.themes || [], source: 'lichess', url: 'https://lichess.org/training/' + j.puzzle.id };
  if (valid(p)) return p;
  // older format: position already after the setup move
  const q = { ...p, fen: last.after, moves: j.puzzle.solution, noSetup: true };
  if (valid(q)) return q;
  throw new Error('Could not read that puzzle');
}
function valid(p) {
  try { const c = new Chess(p.fen); for (const m of p.moves) c.move(uciToMove(m)); return true; } catch { return false; }
}

const recent = () => new Set(S.log.slice(0, 400).map(l => l.id));

async function fromOffline(theme, target) {
  const seen = recent();
  const ok = p => !seen.has(p.id) && (theme === 'mix' || p.themes?.includes(theme));
  const local = [...await starterPool(), ...S.mine];
  for (const span of [150, 300, 600, 3000]) {
    const center = target + Math.round((Math.random() - .5) * span);
    const imported = await puzzlesNear(center, 40, 80);
    const pool = [...imported, ...local.filter(p => Math.abs(p.rating - target) <= span)].filter(ok);
    if (pool.length) return pool[Math.floor(Math.random() * pool.length)];
  }
  const any = local.filter(p => theme === 'mix' || p.themes?.includes(theme));
  if (any.length) return any[Math.floor(Math.random() * any.length)];
  throw new Error('No offline puzzles match. Import a Lichess puzzle file in Stats, or switch to Lichess.');
}

export async function nextPuzzle(theme, target) {
  if (S.settings.source === 'lichess') {
    try { return await fromLichess(theme, target); }
    catch (e) { toast('Lichess unavailable (' + e.message + '), using offline puzzles'); }
  }
  return fromOffline(theme, target);
}

// ---------------------------------------------------------------- solver
// A puzzle: { id, fen, moves:[uci], rating, themes, source, url, alts?, noSetup? }
// moves[0] is the opponent's move that sets up the puzzle (unless noSetup); the solver plays the moves after it.
class Solver {
  constructor(board, onEvent) { this.board = board; this.on = onEvent; }
  load(p) {
    this.p = p; this.ch = new Chess(p.fen); this.i = 0; this.view = null; this.failed = false; this.hinted = 0; this.done = false; this.reverting = false; this.busy = true;
    const solverTurn = p.noSetup ? this.ch.turn() : (this.ch.turn() === 'w' ? 'b' : 'w');
    this.color = solverTurn;
    this.board.setOrientation(solverTurn);
    this.board.setArrows([]); this.board.setBadge(null);
    this.board.setPosition(p.fen);
    if (p.noSetup) { this.busy = false; this.on('ready'); return; }
    setTimeout(() => { if (this.p === p) { this.play(p.moves[0]); this.i = 1; this.busy = false; this.on('ready'); } }, 500);
  }
  play(uci) {
    this.view = null;
    const mv = this.ch.move(uciToMove(uci));
    this.board.setPosition(this.ch.fen(), { lastMove: [mv.from, mv.to] });
    return mv;
  }
  canMove(c) { return !this.busy && !this.done && this.view == null && c === this.color; }
  // you may queue a premove while the opponent is replying (not while a wrong move is being undone)
  premoveColor() { return this.p && !this.done && !this.reverting && this.view == null ? this.color : null; }
  // ← / → : step back and forward through the moves played so far in this puzzle
  step(d) {
    if (this.busy && !this.done) return;
    const h = this.ch.history({ verbose: true });
    const n = h.length, cur = this.view ?? n;
    const k = Math.max(0, Math.min(n, d === 'start' ? 0 : d === 'end' ? n : cur + d));
    if (k === cur) return;
    this.view = k === n ? null : k;
    const m = h[k - 1];
    this.board.setPosition(k === 0 ? this.p.fen : m.after, { lastMove: m ? [m.from, m.to] : null });
    if (this.view == null && this.done) this.finishBadge();
  }
  userMove(mv) {
    if (this.busy || this.done) return;
    const expected = this.p.moves[this.i];
    const test = new Chess(this.ch.fen()); test.move(mv);
    const ok = mv.lan === expected || test.isCheckmate() || (this.i === (this.p.noSetup ? 0 : 1) && this.p.alts?.includes(mv.lan));
    if (!ok) {
      this.busy = true;
      const before = this.ch.fen();
      this.board.setPosition(test.fen(), { lastMove: [mv.from, mv.to] });
      this.board.setBadge({ square: mv.to, cls: 'bad', text: '✕' });
      const first = !this.failed; this.failed = true;
      this.on('wrong', { first });
      setTimeout(() => sfx('wrong'), 120);
      this.reverting = true;
      setTimeout(() => { this.reverting = false; this.board.setBadge(null); this.board.setPosition(before, { lastMove: this.lastPair() }); this.busy = false; }, 700);
      return;
    }
    this.play(mv.lan); this.i++;
    this.board.setHint(null); this.board.setArrows([]);
    if (this.i >= this.p.moves.length || test.isCheckmate()) return this.finish();
    this.board.setBadge({ square: mv.to, cls: 'good', text: '✓' });
    this.busy = true;
    this.on('correct');
    setTimeout(() => { this.board.setBadge(null); this.play(this.p.moves[this.i]); this.i++; this.busy = false; }, 400);
  }
  lastPair() { const h = this.ch.history({ verbose: true }); const l = h[h.length - 1]; return l ? [l.from, l.to] : null; }
  finish() {
    this.done = true;
    this.finishBadge();
    setTimeout(() => sfx(this.failed ? 'correct' : 'solved'), 150);
    this.on('solved', { clean: !this.failed });
  }
  finishBadge() {
    const sq = this.lastPair()?.[1];
    if (sq) this.board.setBadge({ square: sq, cls: this.failed ? 'meh' : 'good', text: this.failed ? '✓' : '★' });
  }
  hint() {
    if (this.busy || this.done) return;
    const m = uciToMove(this.p.moves[this.i]);
    this.hinted++;
    if (this.hinted === 1) this.board.setHint(m.from);
    else this.board.setArrows([{ from: m.from, to: m.to, color: 'blue' }]);
    const first = !this.failed; this.failed = true;
    return first;
  }
  async showSolution() {
    if (this.done) return;
    const first = !this.failed; this.failed = true; this.busy = true; this.done = true;
    this.board.setHint(null); this.board.setArrows([]);
    while (this.i < this.p.moves.length) { await new Promise(r => setTimeout(r, 550)); this.play(this.p.moves[this.i]); this.i++; }
    this.busy = false;
    return first;
  }
  line() { return { fen: this.p.fen, moves: this.p.moves.slice(0, this.i) }; }
}

// ---------------------------------------------------------------- view
export function mountPuzzles(root, { openAnalysis }) {
  root.innerHTML = `
  <div class="stage">
    <div class="board-col"><div id="pz-board"></div>
      <div class="under"><span id="pz-turn" class="turn"></span><span class="stepbtns"><button data-s="-1" class="ghost-btn" title="Previous move (←)">◀</button><button data-s="1" class="ghost-btn" title="Next move (→)">▶</button><button id="pz-flip" class="ghost-btn" title="Flip board">⇅ Flip</button></span></div></div>
    <aside class="panel">
      <div class="seg" id="pz-mode">
        <button data-m="rated" class="on">Rated</button><button data-m="rush">Rush</button><button data-m="review">Missed <b id="pz-due"></b></button><button data-m="mine">My games</button>
      </div>
      <div class="status" id="pz-status"></div>
      <div id="pz-rush" class="rush" hidden></div>
      <div class="actions" id="pz-actions">
        <button id="pz-hint">Hint</button><button id="pz-sol">Solution</button><button id="pz-retry">Retry</button><button id="pz-next" class="primary">Next puzzle</button>
      </div>
      <div class="meta" id="pz-meta"></div>
      <details class="opts"><summary>Puzzle options</summary>
        <label>Source <select id="pz-src"><option value="lichess">Lichess (online, millions of puzzles)</option><option value="offline">Offline (starter pack, imports, your games)</option></select></label>
        <label>Theme <select id="pz-theme">${THEMES.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label>
        <p class="small" id="pz-poolinfo"></p>
      </details>
      <div class="session" id="pz-session"></div>
    </aside>
  </div>`;

  const board = new Board($('#pz-board', root), { canMove: c => solver.canMove(c), premoveColor: () => solver.premoveColor(), onMove: mv => solver.userMove(mv) });
  const solver = new Solver(board, event);
  let mode = 'rated', cur = null, recorded = false, session = { ok: 0, n: 0, streak: 0 }, rush = null, queue = [];
  const src = $('#pz-src', root), theme = $('#pz-theme', root);
  src.value = S.settings.source; theme.value = S.settings.theme;
  src.onchange = () => { S.settings.source = src.value; save(); };
  theme.onchange = () => { S.settings.theme = theme.value; save(); if (mode === 'rated') next(); };
  $('#pz-flip', root).onclick = () => board.flip();
  root.querySelectorAll('[data-s]').forEach(b => b.onclick = () => solver.step(+b.dataset.s));
  addEventListener('keydown', e => {
    if (root.hidden || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 'start', ArrowDown: 'end', Home: 'start', End: 'end' }[e.key];
    if (d != null && solver.p) { e.preventDefault(); solver.step(d); }
  });
  countPuzzles().then(n => { $('#pz-poolinfo', root).textContent = `Offline pool: 43 starter puzzles, ${n.toLocaleString()} imported, ${S.mine.length} from your games.`; });

  const status = (cls, html) => { const el = $('#pz-status', root); el.className = 'status ' + cls; el.innerHTML = html; };
  const show = (id, on) => { $(id, root).hidden = !on; };

  function updateDue() { const n = dueReviews().length; $('#pz-due', root).textContent = n ? n : ''; }
  function sessionLine() {
    $('#pz-session', root).innerHTML = mode === 'rush' ? '' :
      `<div><b>${session.ok}/${session.n}</b> solved this session</div><div>Streak <b>${session.streak}</b></div><div>${pendingReviews()} missed puzzles scheduled for review</div>`;
    updateDue();
  }

  function meta(revealed) {
    const p = cur;
    if (!p) return $('#pz-meta', root).innerHTML = '';
    const r = revealed || mode !== 'rated' ? p.rating : '?';
    $('#pz-meta', root).innerHTML = `<div class="row"><span>Puzzle rating</span><b>${esc(r)}</b></div>` +
      (revealed ? `<div class="tags">${(p.themes || []).map(t => `<span>${esc(themeName(t))}</span>`).join('')}</div>` : '') +
      (revealed ? `<div class="links"><button class="link" id="pz-analyze">Analyze with engine</button>${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">Source game ↗</a>` : ''}</div>` : '');
    const a = $('#pz-analyze', root);
    if (a) a.onclick = () => openAnalysis(solver.line(), 'Puzzle ' + p.id);
  }

  function turnLabel() { $('#pz-turn', root).textContent = solver.color === 'w' ? '○ White to move' : '● Black to move'; }

  async function load(p) {
    cur = p; recorded = false;
    solver.load(p);
    turnLabel();
    status('', `<h2>Find the best move</h2><p>You play ${solver.color === 'w' ? 'White' : 'Black'}.</p>`);
    show('#pz-retry', false); show('#pz-hint', true); show('#pz-sol', true); show('#pz-next', mode !== 'rush');
    meta(false); sessionLine();
  }

  function record(clean) {
    if (recorded || !cur) return;
    recorded = true;
    session.n++; if (clean) { session.ok++; session.streak++; } else session.streak = 0;
    let delta = 0;
    if (mode === 'rated') delta = ratePuzzle(cur, clean);
    logAttempt(cur, clean, mode === 'rated', delta);
    document.dispatchEvent(new CustomEvent('rating'));
    return delta;
  }
  const deltaText = d => mode === 'rated' ? ` <span class="delta ${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '+' : ''}${d}</span>` : '';

  function event(type, info) {
    if (type === 'wrong') {
      if (mode === 'rush') return rushResult(false);
      const d = info.first ? record(false) : null;
      status('bad', `<h2>Not the move</h2><p>Try again, or see the solution.${d != null ? deltaText(d) : ''}</p>`);
      show('#pz-retry', false);
    } else if (type === 'correct') {
      status('good', `<h2>Correct</h2><p>Keep going.</p>`);
    } else if (type === 'solved') {
      if (mode === 'rush') return rushResult(true);
      const d = record(info.clean);
      status(info.clean ? 'good' : 'meh', `<h2>${info.clean ? 'Solved!' : 'Completed'}</h2><p>${info.clean ? 'Clean solve.' : 'Counted as a miss; it will come back for review.'}${d != null ? deltaText(d) : ''}</p>`);
      show('#pz-hint', false); show('#pz-sol', false); show('#pz-retry', true);
      meta(true); sessionLine();
    }
  }

  $('#pz-hint', root).onclick = () => { if (solver.hint() && mode !== 'rush') { const d = record(false); status('meh', `<h2>Hint shown</h2><p>Using a hint counts as a miss.${deltaText(d)}</p>`); } };
  $('#pz-sol', root).onclick = async () => {
    if (mode === 'rush') return;
    const first = await solver.showSolution();
    const d = first ? record(false) : null;
    status('meh', `<h2>Solution shown</h2><p>This one will come back for review.${d != null ? deltaText(d) : ''}</p>`);
    show('#pz-hint', false); show('#pz-sol', false); show('#pz-retry', true); meta(true); sessionLine();
  };
  $('#pz-retry', root).onclick = () => { const p = cur; load(p); recorded = true; };
  $('#pz-next', root).onclick = () => next();

  async function next() {
    started = true;
    status('', '<h2>Loading…</h2>');
    try {
      if (mode === 'review') {
        const due = dueReviews();
        if (!due.length) { cur = null; meta(); status('', `<h2>Nothing due</h2><p>Missed puzzles return after 10 minutes, then 1, 3, 7 and 21 days. ${pendingReviews()} are scheduled.</p>`); return; }
        return load(due[0]);
      }
      if (mode === 'mine') {
        if (!S.mine.length) { cur = null; meta(); status('', '<h2>No puzzles from your games yet</h2><p>Review a game, then press “Save my mistakes as puzzles”.</p>'); return; }
        const seen = recent();
        const fresh = S.mine.filter(p => !seen.has(p.id));
        const pool = fresh.length ? fresh : S.mine;
        return load(pool[Math.floor(Math.random() * pool.length)]);
      }
      load(await nextPuzzle(S.settings.theme, S.rating));
    } catch (e) { status('bad', `<h2>Couldn't load a puzzle</h2><p>${esc(e.message)}</p>`); }
  }

  // ---------------- rush
  function rushPanel() {
    const el = $('#pz-rush', root);
    if (!rush) {
      el.innerHTML = `<p>Solve as many as you can. Puzzles get harder; three misses and you're out.</p>
        <div class="actions"><button data-r="3" class="primary">3 minutes</button><button data-r="5">5 minutes</button><button data-r="survival">Survival</button></div>
        <p class="small">Best: 3 min <b>${S.rushBest[3]}</b> · 5 min <b>${S.rushBest[5]}</b> · survival <b>${S.rushBest.survival}</b></p>`;
      el.onclick = e => { const b = e.target.closest('[data-r]'); if (b) startRush(b.dataset.r); };
      return;
    }
    const left = rush.end ? Math.max(0, Math.ceil((rush.end - Date.now()) / 1000)) : null;
    el.innerHTML = `<div class="rushbar"><div class="big">${rush.score}</div>
      <div class="strikes">${[0, 1, 2].map(i => `<i class="${i < rush.strikes ? 'x' : ''}"></i>`).join('')}</div>
      ${left != null ? `<div class="clock">${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</div>` : ''}</div>
      <div class="trail">${rush.trail.map(ok => `<i class="${ok ? 'ok' : 'x'}"></i>`).join('')}</div>`;
    el.onclick = null;
  }
  function rushTarget(n) { return 700 + n * 55; }
  async function rushFetch(n) {
    // keep a small queue so the next puzzle is ready instantly
    while (queue.length < 3) {
      const k = n + queue.length;
      queue.push(nextPuzzle('mix', rushTarget(k)).catch(() => null));
    }
  }
  async function startRush(kind) {
    rush = { kind, score: 0, strikes: 0, n: 0, trail: [], end: kind === 'survival' ? null : Date.now() + kind * 60e3 };
    queue = []; rushFetch(0);
    clearInterval(rush.timer);
    if (rush.end) rush.timer = setInterval(() => { rushPanel(); if (Date.now() >= rush.end) endRush('Time!'); }, 250);
    rushPanel(); rushNext();
  }
  async function rushNext() {
    if (!rush) return;
    status('', '<h2>Loading…</h2>');
    const p = await queue.shift(); rush.n++; rushFetch(rush.n);
    if (!rush) return;
    if (!p) return rushNext();
    load(p);
    status('', `<h2>Puzzle ${rush.n}</h2><p>You play ${solver.color === 'w' ? 'White' : 'Black'}.</p>`);
    show('#pz-hint', false); show('#pz-sol', false); show('#pz-next', false);
  }
  function rushResult(ok) {
    if (!rush) return;
    solver.done = true;
    rush.trail.push(ok);
    if (ok) rush.score++; else rush.strikes++;
    logAttempt(cur, ok, false);
    rushPanel();
    if (rush.strikes >= 3) return endRush('Three strikes');
    setTimeout(rushNext, ok ? 300 : 900);
  }
  function endRush(why) {
    if (!rush) return;
    clearInterval(rush.timer);
    const { score, kind } = rush;
    const best = score > S.rushBest[kind];
    if (best) { S.rushBest[kind] = score; save(); }
    rush = null; solver.done = true;
    status(best ? 'good' : '', `<h2>${why} You scored ${score}</h2><p>${best ? 'New personal best!' : 'Best: ' + S.rushBest[kind]}</p>`);
    rushPanel(); meta(true); show('#pz-actions', false);
  }

  $('#pz-mode', root).onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (rush) { clearInterval(rush.timer); rush = null; }
    mode = b.dataset.m;
    root.querySelectorAll('#pz-mode button').forEach(x => x.classList.toggle('on', x === b));
    show('#pz-rush', mode === 'rush'); show('#pz-actions', mode !== 'rush');
    if (mode === 'rush') { cur = null; meta(); rushPanel(); solver.done = true; status('', '<h2>Puzzle Rush</h2>'); show('#pz-actions', true); show('#pz-hint', false); show('#pz-sol', false); show('#pz-retry', false); show('#pz-next', false); sessionLine(); }
    else next();
  };

  sessionLine();
  // the first puzzle is fetched when the Puzzles screen is first opened, not at start-up
  let started = false;
  return {
    show: () => { updateDue(); if (!started && mode !== 'rush') next(); },
    playSet(list, title) { // used by "Retry mistakes" from review
      started = true; mode = 'mine';
      root.querySelectorAll('#pz-mode button').forEach(x => x.classList.toggle('on', x.dataset.m === 'mine'));
      show('#pz-rush', false); show('#pz-actions', true);
      if (list[0]) load(list[0]);
      toast(title);
    },
  };
}
