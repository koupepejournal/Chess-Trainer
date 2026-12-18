import { Chess } from '../vendor/chess.js';
import { Board } from './board.js';
import { engine, pool } from './engine.js';
import { S, save } from './store.js';
import { winPct, winFor, moveAccuracy, gameAccuracy, formatScore, PIECE_VALUE, uciToMove } from './analysis.js';
import { esc, $, toast } from './ui.js';
import { whyBad, whyBetter, estimateRating } from './explain.js';

export const CLASSES = {
  brilliant: { sym: '!!', label: 'Brilliant' }, great: { sym: '!', label: 'Great' }, best: { sym: '★', label: 'Best' },
  excellent: { sym: '✓', label: 'Excellent' }, good: { sym: '✓', label: 'Good' }, forced: { sym: '□', label: 'Forced' },
  inaccuracy: { sym: '?!', label: 'Inaccuracy' }, mistake: { sym: '?', label: 'Mistake' }, miss: { sym: '✕', label: 'Miss' },
  blunder: { sym: '??', label: 'Blunder' },
};
const VERDICT = { brilliant: 'is brilliant', great: 'is a great move', best: 'is the best move', excellent: 'is excellent', good: 'is good',
  forced: 'was forced', inaccuracy: 'is an inaccuracy', mistake: 'is a mistake', miss: 'is a missed chance', blunder: 'is a blunder' };
const ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'forced', 'inaccuracy', 'mistake', 'miss', 'blunder'];
const DEPTHS = [[12, 'Fast'], [16, 'Standard'], [20, 'Deep']];

// ------------------------------------------------------------------ game model
const real = v => (v && v !== '?' ? v : '');   // PGN uses "?" for unknown values
function parseGame(pgn, meta = {}) {
  const ch = new Chess();
  ch.loadPgn(pgn);
  const h = ch.history({ verbose: true });
  const hd = ch.getHeaders();
  const start = h.length ? h[0].before : ch.fen();
  return {
    id: meta.id || 'p' + hash(pgn),
    white: real(hd.White) || meta.white || 'White', black: real(hd.Black) || meta.black || 'Black',
    welo: real(hd.WhiteElo) || meta.welo || '', belo: real(hd.BlackElo) || meta.belo || '',
    result: hd.Result || '*', date: (hd.UTCDate || hd.Date || '').replace(/\?+/g, '').replace(/\.+$/, ''), site: meta.url || (hd.Site?.startsWith('http') ? hd.Site : (hd.Link || '')),
    opening: hd.Opening || (hd.ECOUrl ? decodeURIComponent(hd.ECOUrl.split('/').pop()).replace(/-/g, ' ') : ''),
    pgn, start,
    plies: h.map(m => ({ san: m.san, lan: m.lan, from: m.from, to: m.to, color: m.color, before: m.before, after: m.after, piece: m.piece, captured: m.captured, promotion: m.promotion })),
  };
}
function lineGame(fen, moves, title) {
  const ch = new Chess(fen);
  const plies = moves.map(u => { const m = ch.move(uciToMove(u)); return { san: m.san, lan: m.lan, from: m.from, to: m.to, color: m.color, before: m.before, after: m.after, piece: m.piece, captured: m.captured }; });
  return { id: 'x' + hash(fen + moves.join()), white: 'White', black: 'Black', result: '*', date: '', site: '', opening: title || '', pgn: '', start: fen, plies, temp: true };
}
function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
const fenAt = (g, i) => (i === 0 ? g.start : g.plies[i - 1].after); // position after i plies

function terminalScore(fen) {
  const c = new Chess(fen);
  if (c.isCheckmate()) return { mate: c.turn() === 'w' ? -1 : 1, over: true };
  if (c.isGameOver()) return { cp: 0, over: true };
  return null;
}

// ------------------------------------------------------------------ classification
function isSacrifice(fen, lan) {
  const ch = new Chess(fen);
  const me = ch.turn(), them = me === 'w' ? 'b' : 'w';
  const mv = ch.move(uciToMove(lan));
  const val = PIECE_VALUE[mv.promotion || mv.piece];
  const gained = mv.captured ? PIECE_VALUE[mv.captured] : 0;
  if (val < 3 || val - gained < 2) {
    // also count leaving a piece hanging elsewhere: any of my pieces now attacked by something cheaper
    return false;
  }
  const att = ch.attackers(mv.to, them);
  if (!att.length) return false;
  const cheapest = Math.min(...att.map(s => PIECE_VALUE[ch.get(s).type] || 99));
  return cheapest < val || !ch.attackers(mv.to, me).length;
}

export function classify(g, ev) {
  const out = [];
  for (let i = 0; i < g.plies.length; i++) {
    const a = ev[i], b = ev[i + 1];
    if (!a || !b) { out.push(null); continue; }
    const m = g.plies[i], c = m.color;
    const wb = winFor(a.s, c), wa = winFor(b.s, c);
    const loss = Math.max(0, wb - wa);
    const legal = new Chess(m.before).moves().length;
    let k;
    const isBest = m.lan === a.b;
    if (legal === 1) k = 'forced';
    else if (isBest || loss < 1) k = 'best';
    else if (loss < 2) k = 'excellent';
    else if (loss < 5) k = 'good';
    else if (loss < 10) k = 'inaccuracy';
    else if (loss < 20) k = 'mistake';
    else k = 'blunder';
    if ((k === 'best' || k === 'excellent') && legal > 1) {
      // how much worse the engine's second choice is (both from the quick pass, so they are comparable)
      const gap = a.s2 ? winFor(a.qs || a.s, c) - winFor(a.s2, c) : null;
      const prev = g.plies[i - 1];
      const recapture = prev && prev.captured && m.to === prev.to;
      if (wb < 97 && wa >= 50 && isSacrifice(m.before, m.lan) && !(gap != null && gap < 1 && !isBest)) k = 'brilliant';
      else if (isBest && gap != null && gap >= 20 && wb < 95 && !recapture) k = 'great';
    }
    // a miss: the opponent just erred and you let it slip
    const po = out[i - 1];
    if (po && ['mistake', 'blunder', 'miss'].includes(po.k) && ['inaccuracy', 'mistake'].includes(k) && loss >= 8) k = 'miss';
    out.push({ k, loss, wb, wa, acc: legal === 1 ? null : moveAccuracy(wb, wa) });
  }
  return out;
}

export function summarize(cls) {
  const sides = { w: { acc: [], counts: {} }, b: { acc: [], counts: {} } };
  cls.forEach((c, i) => {
    if (!c) return;
    const s = sides[i % 2 === 0 ? 'w' : 'b'];
    s.counts[c.k] = (s.counts[c.k] || 0) + 1;
    if (c.acc != null) s.acc.push(c.acc);
  });
  return { w: { acc: gameAccuracy(sides.w.acc), counts: sides.w.counts }, b: { acc: gameAccuracy(sides.b.acc), counts: sides.b.counts } };
}

// compact storage of evals
const packEv = e => e && [e.s.mate != null ? 'm' + e.s.mate : e.s.cp, e.b || '', (e.pv || []).slice(0, 6).join(' '), e.s2 ? (e.s2.mate != null ? 'm' + e.s2.mate : e.s2.cp) : null, e.s.over ? 1 : 0, e.b2 || '', e.d || 0, e.qs ? (e.qs.mate != null ? 'm' + e.qs.mate : e.qs.cp) : null];
const unS = v => (v == null ? null : typeof v === 'string' && v[0] === 'm' ? { mate: +v.slice(1) } : { cp: +v });
const unpackEv = a => a && { s: { ...unS(a[0]), ...(a[4] ? { over: true } : {}) }, b: a[1], pv: a[2] ? a[2].split(' ') : [], s2: unS(a[3]), b2: a[5] || '', d: a[6] || 0, qs: unS(a[7]) };

// ------------------------------------------------------------------ imports
async function chesscomGames(user) {
  const u = user.trim().toLowerCase();
  const r = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(u)}/games/archives`);
  if (!r.ok) throw new Error(r.status === 404 ? 'No chess.com player called ' + user : 'chess.com answered ' + r.status);
  const { archives } = await r.json();
  const out = [];
  for (const url of archives.slice(-2).reverse()) {
    const j = await fetch(url).then(r => r.json());
    out.push(...j.games.filter(g => g.rules === 'chess' && g.pgn).reverse());
    if (out.length >= 40) break;
  }
  return out.slice(0, 40).map(g => ({
    id: 'c' + g.url.split('/').pop(), pgn: g.pgn, url: g.url, when: g.end_time * 1000, speed: g.time_class,
    white: g.white.username, black: g.black.username, welo: g.white.rating, belo: g.black.rating,
    result: g.white.result === 'win' ? '1-0' : g.black.result === 'win' ? '0-1' : '½-½',
    me: g.white.username.toLowerCase() === u ? 'w' : 'b',
  }));
}
async function lichessGames(user) {
  const u = user.trim();
  const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(u)}?max=40&pgnInJson=true&opening=true&clocks=false&evals=false`, { headers: { Accept: 'application/x-ndjson' } });
  if (!r.ok) throw new Error(r.status === 404 ? 'No Lichess player called ' + user : 'Lichess answered ' + r.status);
  const text = await r.text();
  return text.trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(g => g.variant === 'standard' && g.pgn).map(g => {
    const wn = g.players.white.user?.name || 'Anonymous', bn = g.players.black.user?.name || 'Anonymous';
    return {
      id: 'l' + g.id, pgn: g.pgn, url: 'https://lichess.org/' + g.id, when: g.createdAt, speed: g.speed,
      white: wn, black: bn, welo: g.players.white.rating, belo: g.players.black.rating,
      result: g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : '½-½',
      me: wn.toLowerCase() === u.toLowerCase() ? 'w' : 'b',
    };
  });
}

// ------------------------------------------------------------------ view
export function mountReview(root, { playPuzzles }) {
  root.innerHTML = `
  <div class="stage">
    <div class="board-col">
      <div class="board-with-bar"><div class="evalbar" id="rv-bar"><div class="fill"></div><span></span></div><div id="rv-board"></div></div>
      <div class="mini-line" id="rv-mini"></div>
      <div class="nav">
        <button data-n="start" title="Start (Home)">⏮</button><button data-n="prev" title="Back (←)">◀</button>
        <button data-n="next" title="Forward (→)">▶</button><button data-n="end" title="End (End)">⏭</button>
        <button data-n="flip" title="Flip board">⇅</button>
      </div>
      <svg id="rv-graph" class="graph" role="img" aria-label="Evaluation graph"></svg>
    </div>
    <aside class="panel" id="rv-panel"></aside>
  </div>`;

  const board = new Board($('#rv-board', root), { onMove: mv => explore(mv), canMove: () => !replying });
  const panel = $('#rv-panel', root);
  let g = null, ev = [], cls = [], ply = 0, varLine = null, running = null, live = null, liveOn = false, liveLines = [];
  let replying = null, autoReply = S.settings.autoReply ?? true, why = null, whyLine = null;   // why: which explanation is open

  // ---------- import screen
  function importScreen() {
    g = null; ev = []; cls = []; ply = 0; varLine = null;
    board.setPosition(new Chess().fen()); board.setArrows([]); board.setBadge(null); board.setOrientation('w');
    setBar(null); drawGraph(); mini();
    panel.innerHTML = `
      <h2 class="ph">Review a game</h2>
      <div class="fetch">
        <label>chess.com username<div class="inline"><input id="rv-cc" value="${esc(S.settings.chesscom)}" autocomplete="off" spellcheck="false"><button id="rv-ccgo">Load games</button></div></label>
        <label>Lichess username<div class="inline"><input id="rv-li" value="${esc(S.settings.lichess)}" autocomplete="off" spellcheck="false"><button id="rv-ligo">Load games</button></div></label>
      </div>
      <div id="rv-list" class="gamelist"></div>
      <label>…or paste a PGN<textarea id="rv-pgn" rows="5" placeholder="[Event &quot;…&quot;]\n1. e4 e5 2. Nf3 …"></textarea></label>
      <div class="actions"><button id="rv-pgngo" class="primary">Review PGN</button><label class="filebtn">Open .pgn file<input type="file" id="rv-file" accept=".pgn,text/plain" hidden></label></div>
      ${S.games.length ? `<h3>Reviewed games</h3><div class="gamelist">${S.games.slice(0, 15).map(savedRow).join('')}</div>` : ''}`;
    const go = async (kind) => {
      const inp = $(kind === 'cc' ? '#rv-cc' : '#rv-li', panel), name = inp.value.trim();
      if (!name) return inp.focus();
      S.settings[kind === 'cc' ? 'chesscom' : 'lichess'] = name; save();
      const list = $('#rv-list', panel);
      list.innerHTML = '<p class="small">Loading…</p>';
      try {
        const games = kind === 'cc' ? await chesscomGames(name) : await lichessGames(name);
        list.innerHTML = games.length ? games.map(remoteRow).join('') : '<p class="small">No games found.</p>';
        list.onclick = e => { const r = e.target.closest('[data-i]'); if (r) { const x = games[+r.dataset.i]; open(parseGame(x.pgn, x), { me: x.me }); } };
      } catch (e) { list.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
    };
    $('#rv-ccgo', panel).onclick = () => go('cc');
    $('#rv-ligo', panel).onclick = () => go('li');
    // (an onkeydown handler that returns false would block typing, so use a listener)
    $('#rv-cc', panel).addEventListener('keydown', e => { if (e.key === 'Enter') go('cc'); });
    $('#rv-li', panel).addEventListener('keydown', e => { if (e.key === 'Enter') go('li'); });
    $('#rv-pgngo', panel).onclick = () => openPgn($('#rv-pgn', panel).value);
    $('#rv-file', panel).onchange = async e => { const f = e.target.files[0]; if (f) openPgn(await f.text()); };
    panel.querySelectorAll('[data-saved]').forEach(el => el.onclick = () => openSaved(el.dataset.saved));
  }
  const remoteRow = (x, i) => `<button class="grow" data-i="${i}"><span class="res r${esc(x.result === '1-0' ? (x.me === 'w' ? 'win' : 'loss') : x.result === '0-1' ? (x.me === 'b' ? 'win' : 'loss') : 'draw')}"></span>
      <span class="who">${esc(x.white)} (${esc(x.welo)}) – ${esc(x.black)} (${esc(x.belo)})</span><span class="when">${esc(x.speed || '')} · ${new Date(x.when).toLocaleDateString()}</span></button>`;
  const savedRow = s => `<button class="grow" data-saved="${esc(s.id)}"><span class="who">${esc(s.white)} – ${esc(s.black)} <b>${esc(s.result)}</b></span>
      <span class="when">${s.sum ? `${fmtAcc(s.sum.w.acc)} / ${fmtAcc(s.sum.b.acc)} accuracy` : 'not analysed'}${s.date ? ' · ' + esc(s.date) : ''}</span></button>`;

  function openPgn(text) {
    const one = text.trim().split(/\n\s*\n(?=\[)/)[0];
    if (!one) return toast('Paste a PGN first');
    try { open(parseGame(one)); } catch (e) { toast('Could not read that PGN: ' + e.message); }
  }
  function openSaved(id) {
    const s = S.games.find(x => x.id === id);
    if (!s) return;
    const game = parseGame(s.pgn, { id: s.id, url: s.site });
    open(game, { me: s.me, cached: s.ev });
  }

  // ---------- open a game
  function open(game, { me = null, cached = null, autorun = true } = {}) {
    stopAll();
    g = game; g.me = me ?? guessMe(game); ev = cached ? cached.map(unpackEv) : []; cls = classify(g, ev); ply = 0; varLine = null;
    board.setOrientation(g.me || 'w');
    renderPanel();
    go(0);
    if (!g.temp && autorun && ev.filter(Boolean).length < g.plies.length + 1) runAnalysis();
    if (g.temp) { liveOn = true; renderPanel(); refresh(); }
  }
  function guessMe(game) {
    const names = [S.settings.chesscom, S.settings.lichess].filter(Boolean).map(n => n.toLowerCase());
    if (names.includes(game.white.toLowerCase())) return 'w';
    if (names.includes(game.black.toLowerCase())) return 'b';
    return null;
  }

  // ---------- full-game analysis
  // Two passes, spread over one engine per spare CPU core:
  //  1. quick (depth 10, top two moves) so the whole review appears within seconds;
  //  2. deep (your chosen depth, best move only, which is ~4x cheaper than two lines) to firm up every eval.
  const QUICK = 10;
  async function runAnalysis() {
    const depth = S.settings.depth;
    const token = { cancelled: false, stop: () => pool().stop() };
    running = token;
    const n = g.plies.length, all = [...Array(n + 1).keys()];
    let done = 0, total = 0, last = 0, label = '';
    const tick = () => {
      done++;
      progress(done, total, label);
      const now = performance.now();
      if (now - last > 250 || done === total) { last = now; cls = classify(g, ev); drawGraph(); show(); renderMoves(); }
    };
    const pass = async (items, d, multipv, apply) => {
      done = 0; total = items.length;
      progress(0, total, label);
      await pool().run(items, async (eng, i) => {
        const fen = fenAt(g, i), term = terminalScore(fen);
        if (term) ev[i] = { s: term, b: '', pv: [], d: 99 };
        else {
          const r = await eng.analyse(fen, { depth: d, multipv, token });
          if (!r || token.cancelled) return;
          apply(i, r);
        }
        tick();
      }, token);
    };
    label = 'Quick pass';
    await pass(all.filter(i => !ev[i] || (ev[i].d < 99 && !ev[i].qs)), QUICK, 2, (i, { lines: [l1, l2], best }) => {
      const q = { qs: l1?.score || { cp: 0 }, s2: l2?.score || null, b2: l2?.pv?.[0] || '' };
      ev[i] = ev[i] && ev[i].d >= QUICK ? { ...ev[i], ...q } : { s: q.qs, b: best, pv: l1?.pv || [], d: QUICK, ...q };
    });
    if (token.cancelled) return;
    cls = classify(g, ev); persist(); renderPanel(); show();
    label = `Deep pass, depth ${depth}`;
    await pass(all.filter(i => ev[i] && ev[i].d < depth), depth, 1, (i, { lines: [l1], best }) => {
      ev[i] = { ...ev[i], s: l1?.score || ev[i].s, b: best, pv: l1?.pv || [], d: depth };
    });
    if (token.cancelled) return;
    running = null;
    cls = classify(g, ev);
    persist();
    renderPanel(); show();
  }
  function stopAll() {
    cancelReply();
    if (running) { running.cancelled = true; running.stop?.(); running = null; }
    if (live) { live.cancelled = true; live.stop?.(); live = null; }
  }
  function persist() {
    if (g.temp) return;
    const sum = summarize(cls);
    const rec = { id: g.id, white: g.white, black: g.black, result: g.result, date: g.date, site: g.site, me: g.me, pgn: g.pgn, sum, ev: ev.map(packEv), t: Date.now() };
    S.games = [rec, ...S.games.filter(x => x.id !== g.id)].slice(0, 200);
    save();
  }
  function progress(done, total, label) {
    const el = $('#rv-prog', panel);
    if (el) el.innerHTML = `<div class="bar"><i style="width:${(100 * done / Math.max(1, total)).toFixed(1)}%"></i></div><span>${label}: ${done}/${total} positions · ${pool().size} engine${pool().size > 1 ? 's' : ''} in parallel</span>`;
  }

  // ---------- panel
  function renderPanel() {
    if (!g) return importScreen();
    const sum = summarize(cls);
    const done = ev.filter(Boolean).length >= g.plies.length + 1;
    const est = c => done ? estimateRating(g.plies, ev, c, sum[c].acc) : null;
    const side = (c) => { const e = est(c); return `<div class="acc ${c}"><div class="nm">${esc(c === 'w' ? g.white : g.black)}${g.me === c ? ' <i>(you)</i>' : ''}</div><div class="num">${fmtAcc(sum[c].acc)}</div><div class="small">accuracy</div>${e ? `<div class="est" title="A rough guess from how accurately this one game was played (average loss ${e.acpl} centipawns per move). One game is a small sample.">Played like <b>~${e.rating}</b></div>` : ''}</div>`; };
    panel.innerHTML = `
      <div class="ghead"><div><b>${esc(g.white)}</b>${g.welo ? ' ' + esc(g.welo) : ''} – <b>${esc(g.black)}</b>${g.belo ? ' ' + esc(g.belo) : ''} <span class="res-t">${esc(g.result)}</span>
        <div class="small">${esc(g.opening || '')}${g.date ? ' · ' + esc(g.date) : ''}${g.site ? ` · <a href="${esc(g.site)}" target="_blank" rel="noopener">original ↗</a>` : ''}</div></div>
        <div class="ghead-btns"><button id="rv-new" class="ghost-btn">New game</button><button id="rv-done" class="primary">Done</button></div></div>
      ${g.temp ? '' : `<div class="accrow">${side('w')}${side('b')}</div>
      <div id="rv-prog" class="prog">${done ? '' : running ? '' : `<button id="rv-run" class="primary">Analyse game</button>`}</div>
      <table class="counts"><tbody>${ORDER.filter(k => sum.w.counts[k] || sum.b.counts[k]).map(k =>
        `<tr><td>${sum.w.counts[k] || 0}</td><td><span class="cb ${k}">${CLASSES[k].sym}</span> ${CLASSES[k].label}</td><td>${sum.b.counts[k] || 0}</td></tr>`).join('')}</tbody></table>`}
      <div class="explain" id="rv-explain"></div>
      <div class="lines-head"><label class="sw"><input type="checkbox" id="rv-live" ${liveOn ? 'checked' : ''}> Engine lines</label>
        <label class="small">Depth <select id="rv-depth">${DEPTHS.map(([d, n]) => `<option value="${d}" ${d === S.settings.depth ? 'selected' : ''}>${n} (${d})</option>`).join('')}</select></label></div>
      <div id="rv-lines" class="lines"></div>
      <div class="moves" id="rv-moves"></div>
      ${g.temp ? '' : `<div class="actions"><button id="rv-retry" ${done ? '' : 'disabled'}>Retry my mistakes</button><button id="rv-save" ${done ? '' : 'disabled'}>Save mistakes as puzzles</button><button id="rv-copy">Copy PGN</button></div>`}`;
    $('#rv-new', panel).onclick = () => { stopAll(); importScreen(); };
    $('#rv-done', panel).onclick = () => { stopAll(); importScreen(); location.hash = '#home'; };
    $('#rv-run', panel) && ($('#rv-run', panel).onclick = () => { renderPanel(); runAnalysis(); });
    $('#rv-live', panel).onchange = e => { liveOn = e.target.checked; refresh(); };
    $('#rv-depth', panel).onchange = e => {
      S.settings.depth = +e.target.value; save();
      if (!g.temp && !running) { const b = $('#rv-prog', panel); if (b) b.innerHTML = '<button id="rv-run2" class="primary">Re-analyse at this depth</button>'; $('#rv-run2', panel).onclick = () => { renderPanel(); runAnalysis(); }; }
    };
    if (!g.temp) {
      $('#rv-retry', panel).onclick = () => { const l = mistakesAsPuzzles(); if (!l.length) return toast('No mistakes to retry. Nice game!'); playPuzzles(l, `${l.length} positions from this game`); };
      $('#rv-save', panel).onclick = () => {
        const l = mistakesAsPuzzles();
        const ids = new Set(S.mine.map(p => p.id));
        const add = l.filter(p => !ids.has(p.id)).map(p => ({ ...p, t: Date.now() }));
        S.mine.push(...add); save();
        toast(add.length ? `Saved ${add.length} puzzles. Find them under Puzzles → My games.` : 'These are already saved.');
      };
      $('#rv-copy', panel).onclick = () => navigator.clipboard.writeText(g.pgn).then(() => toast('PGN copied'), () => toast('Copy failed'));
    }
    $('#rv-moves', panel).onclick = e => { const m = e.target.closest('[data-p]'); if (m) { varLine = null; go(+m.dataset.p); } };
    renderMoves();
  }

  function renderMoves() {
    const el = $('#rv-moves', panel);
    if (!el) return;
    let html = '';
    for (let i = 0; i < g.plies.length; i += 2) {
      const cell = j => {
        const m = g.plies[j]; if (!m) return '<span></span>';
        const c = cls[j];
        return `<button data-p="${j + 1}" class="mv ${ply === j + 1 && !varLine ? 'cur' : ''}">${esc(m.san)}${c ? `<span class="cb ${c.k}" title="${CLASSES[c.k].label}">${CLASSES[c.k].sym}</span>` : ''}</button>`;
      };
      const no = Math.floor((fenAt(g, i).split(' ')[5] | 0) || i / 2 + 1);
      html += `<div class="mrow"><span class="no">${no}.</span>${g.plies[i].color === 'b' ? '<span>…</span>' + cell(i) : cell(i) + cell(i + 1)}</div>`;
      if (g.plies[i].color === 'b') i--;
    }
    el.innerHTML = html || '<p class="small">No moves.</p>';
    // keep the current move in view by scrolling the move list only (scrollIntoView would also scroll the page)
    const cur = el.querySelector('.cur');
    if (cur) {
      const top = cur.offsetTop, bottom = top + cur.offsetHeight;
      if (top < el.scrollTop) el.scrollTop = top - 4;
      else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight + 4;
    }
  }

  // ---------- navigation
  function go(p) {
    if (!g) return;
    cancelReply();
    if (p !== ply) why = null;
    ply = Math.max(0, Math.min(g.plies.length, p));
    show();
    renderMoves();
  }
  function curFen() { return varLine ? varLine.fens[varLine.fens.length - 1] : fenAt(g, ply); }

  function show() {
    if (!g) return;
    if (varLine) {
      const last = varLine.moves[varLine.moves.length - 1];
      board.setPosition(curFen(), { lastMove: last ? [last.from, last.to] : null });
      board.setBadge(null); board.setArrows([]);
      explainVar();
      refresh();
      return;
    }
    const m = g.plies[ply - 1];
    board.setPosition(fenAt(g, ply), { lastMove: m ? [m.from, m.to] : null });
    const c = cls[ply - 1];
    board.setBadge(c && m ? { square: m.to, cls: c.k, text: CLASSES[c.k].sym } : null);
    // arrows: best move in the position before the played move, if different; then best move from here
    const arrows = [];
    const prevEv = ev[ply - 1];
    if (m && prevEv?.b && prevEv.b !== m.lan && c && !['best', 'forced', 'brilliant', 'great'].includes(c.k)) arrows.push({ ...uciToMove(prevEv.b), color: 'green' });
    board.setArrows(arrows);
    const e = ev[ply];
    setBar(e?.s);
    drawGraph();
    explain();
    refresh();
  }

  function sanOf(fen, uci) { try { return new Chess(fen).move(uciToMove(uci)).san; } catch { return uci; } }
  function pvSan(fen, pv, n = 6) {
    const c = new Chess(fen); const out = [];
    for (const u of pv.slice(0, n)) { try { const m = c.move(uciToMove(u)); out.push(m.san); } catch { break; } }
    return out.join(' ');
  }

  // one-line summary under the board (shown on phones, where the panel is further down the page)
  function mini() {
    const el = $('#rv-mini', root);
    if (!g) { el.innerHTML = ''; return; }
    if (varLine) { el.innerHTML = `<span>Side line: <b>${esc(varLine.moves.map(m => m.san).join(' '))}</b></span>`; return; }
    const m = g.plies[ply - 1], c = cls[ply - 1], before = ev[ply - 1], now = ev[ply];
    if (!m) { el.innerHTML = '<span>Start of game</span>'; return; }
    let h = `<b>${moveNo(ply - 1)} ${esc(m.san)}</b>`;
    if (c) {
      h = `<span class="cb ${c.k}">${CLASSES[c.k].sym}</span> ${h} <span>${CLASSES[c.k].label}</span>`;
      if (before?.b && before.b !== m.lan && !['best', 'forced', 'brilliant', 'great', 'excellent'].includes(c.k)) h += ` <span class="mbest">best ${esc(sanOf(m.before, before.b))}</span>`;
      h += ` <em>${formatScore(now.s)}</em>`;
    }
    el.innerHTML = h;
  }

  function explain() {
    mini();
    const el = $('#rv-explain', panel); if (!el) return;
    const m = g.plies[ply - 1], c = cls[ply - 1], before = ev[ply - 1], now = ev[ply];
    if (!m) { el.innerHTML = `<p class="small">Starting position${now ? ' · ' + formatScore(now.s) : ''}. Use ← → to step through the game, or play a move on the board to explore.</p>`; return; }
    if (!c) { el.innerHTML = `<p><b>${moveNo(ply - 1)} ${esc(m.san)}</b></p><p class="small">${running ? 'Analysing…' : 'Not analysed yet.'}</p>`; return; }
    const who = m.color === g.me ? 'You' : m.color === 'w' ? g.white : g.black;
    let txt = `<div class="eh"><span class="cb big ${c.k}">${CLASSES[c.k].sym}</span><div><b>${moveNo(ply - 1)} ${esc(m.san)}</b> ${VERDICT[c.k]}<div class="small">${esc(who)} · eval ${formatScore(now.s)}</div></div></div>`;
    const bestSan = before?.b ? sanOf(m.before, before.b) : '';
    if (before?.b && before.b !== m.lan && !['best', 'forced'].includes(c.k)) {
      txt += `<p>Best was <button class="link" id="rv-best"><b>${esc(bestSan)}</b></button> (${formatScore(before.s)}): <span class="pv">${esc(pvSan(m.before, before.pv))}</span></p>`;
    }
    // "why?" buttons for weak moves
    if (['inaccuracy', 'mistake', 'blunder', 'miss'].includes(c.k) && now) {
      txt += `<div class="why-btns"><button class="ghost-btn ${why === 'bad' ? 'on' : ''}" data-why="bad">Why is ${esc(m.san)} bad?</button>` +
        (before?.b && before.b !== m.lan ? `<button class="ghost-btn ${why === 'best' ? 'on' : ''}" data-why="best">Why is ${esc(bestSan)} better?</button>` : '') + '</div>';
      if (why) {
        const r = why === 'bad' ? whyBad(m, before, now, g.me) : whyBetter(m, before, now, g.me);
        txt += `<div class="why"><p>${esc(r.text)}</p>${r.line?.uci.length ? '<button id="rv-why-show">Show it on the board</button>' : ''}</div>`;
        whyLine = r.line;
      }
    }
    if (['mistake', 'blunder', 'miss'].includes(c.k) && now.pv?.length) {
      txt += `<p class="small">Best reply: <span class="pv">${esc(pvSan(m.after, now.pv, 4))}</span></p>`;
    }
    txt += `<p class="small">Win chance for ${m.color === 'w' ? 'White' : 'Black'}: ${c.wb.toFixed(0)}% → ${c.wa.toFixed(0)}%</p>`;
    el.innerHTML = txt;
    el.querySelectorAll('[data-why]').forEach(x => x.onclick = () => { why = why === x.dataset.why ? null : x.dataset.why; explain(); });
    const sw = $('#rv-why-show', el);
    if (sw) sw.onclick = () => {   // play the explained line on the board as a side line
      const l = whyLine, base = l.fen === m.after ? ply : ply - 1;
      varLine = { base, moves: [], fens: [l.fen] };
      for (const u of l.uci) { try { const x = new Chess(varLine.fens[varLine.fens.length - 1]).move(uciToMove(u)); varLine.moves.push(x); varLine.fens.push(x.after); } catch { break; } }
      show(); renderMoves();
    };
    const b = $('#rv-best', el);
    if (b) b.onclick = () => { // play the engine line as a variation
      varLine = { base: ply - 1, moves: [], fens: [m.before] };
      for (const u of before.pv.slice(0, 1)) { const x = new Chess(m.before).move(uciToMove(u)); varLine.moves.push(x); varLine.fens.push(x.after); }
      show();
    };
  }
  function moveNo(i) { const m = g.plies[i]; const n = +fenAt(g, i).split(' ')[5] || 1; return n + (m.color === 'w' ? '.' : '…'); }

  function explainVar() {
    mini();
    const el = $('#rv-explain', panel); if (!el) return;
    const you = varLine.you, side = you ? (you === 'w' ? 'White' : 'Black') : null;
    el.innerHTML = `<p><b>Side line:</b> <span class="pv">${esc(varLine.moves.map(m => m.san).join(' ')) || '–'}</span></p>
      <p class="small">${replying ? 'The engine is answering…' : side && autoReply ? `You're playing ${side}, the engine answers. ` : 'Play any move on the board. '}← takes back your last move; keep pressing it to get back to the game.</p>
      <label class="sw small"><input type="checkbox" id="rv-auto" ${autoReply ? 'checked' : ''}> Engine answers my moves</label>
      <div class="actions"><button id="rv-vback">Take back</button><button id="rv-vexit" class="primary">Back to game</button></div>`;
    $('#rv-vexit', el).onclick = () => { const b = varLine.base; varLine = null; go(b); };
    $('#rv-vback', el).onclick = () => nav('prev');
    $('#rv-auto', el).onchange = e => {
      autoReply = S.settings.autoReply = e.target.checked; save();
      if (autoReply && varLine?.you && new Chess(curFen()).turn() !== varLine.you) engineReply(); else explainVar();
    };
  }

  // the engine plays the other side in a side line
  function cancelReply() { if (replying) { replying.cancelled = true; replying.stop?.(); replying = null; } }
  async function engineReply() {
    const v = varLine, fen = curFen();
    if (!v || terminalScore(fen)) return;
    cancelReply();
    if (live) { live.cancelled = true; live.stop?.(); live = null; }
    const token = { cancelled: false }; replying = token;
    explainVar(); refresh();
    const [r] = await Promise.all([engine().analyse(fen, { depth: 12, token }), new Promise(res => setTimeout(res, 350))]);
    if (replying !== token) return;
    replying = null;
    if (token.cancelled || varLine !== v || curFen() !== fen || !r?.best) return show();
    try {
      const mv = new Chess(fen).move(uciToMove(r.best)); mv.auto = true;
      v.moves.push(mv); v.fens.push(mv.after);
    } catch { /* ignore */ }
    show(); renderMoves();
  }
  // ← in a side line: take back the engine's answer and your move; with nothing left, back to the game
  function undoVar() {
    cancelReply();
    const ms = varLine.moves, pop = () => { ms.pop(); varLine.fens.pop(); };
    while (ms.length && ms[ms.length - 1].auto) pop();
    if (ms.length) pop();
    if (!ms.length) { const b = varLine.base; varLine = null; return go(b); }
    show(); renderMoves();
  }

  function explore(mv) {
    if (!g) { g = lineGame(new Chess().fen(), [], 'Analysis board'); g.me = null; renderPanel(); }
    if (!varLine) {
      // a move matching the game just steps forward
      if (g.plies[ply] && g.plies[ply].lan === mv.lan) return go(ply + 1);
      varLine = { base: ply, moves: [], fens: [fenAt(g, ply)] };
    }
    varLine.moves.push(mv); varLine.fens.push(mv.after);
    varLine.you ??= mv.color;
    if (!liveOn) { liveOn = true; const cb = $('#rv-live', panel); if (cb) cb.checked = true; }
    const answer = autoReply && mv.color === varLine.you;
    if (answer) replying = { cancelled: false };    // keeps the live lines quiet until the engine has answered
    show(); renderMoves();
    if (answer) { replying = null; engineReply(); }
  }

  // ---------- live engine lines
  async function refresh() {
    const el = $('#rv-lines', panel);
    if (!el) return;
    if (live) { live.cancelled = true; live.stop?.(); live = null; }
    if (!liveOn) { el.innerHTML = ''; return; }
    if (running) { el.innerHTML = '<p class="small">Engine is busy analysing the game.</p>'; return; }
    if (replying) { el.innerHTML = '<p class="small">The engine is choosing its answer…</p>'; return; }
    const fen = curFen();
    const term = terminalScore(fen);
    if (term) { el.innerHTML = `<p class="small">Game over.</p>`; setBar(term); return; }
    const token = { cancelled: false }; live = token;
    el.innerHTML = '<p class="small">Thinking…</p>';
    const draw = lines => {
      if (token.cancelled) return;
      liveLines = lines;
      el.innerHTML = lines.map(l => `<div class="ln"><b class="${winPct(l.score) >= 50 ? 'wv' : 'bv'}">${formatScore(l.score)}</b><span class="pv">${esc(pvSan(fen, l.pv, 8))}</span></div>`).join('') + `<div class="small">depth ${lines[0]?.depth || 0}</div>`;
      if (varLine || g.temp) { setBar(lines[0]?.score); }
    };
    await engine().analyse(fen, { depth: 22, multipv: 3, token, onInfo: draw });
    if (live === token) live = null;
  }

  // ---------- eval bar & graph
  function setBar(s) {
    const bar = $('#rv-bar', root);
    const w = s ? winPct(s) : 50;
    bar.classList.toggle('flip', board.orientation === 'b');
    bar.querySelector('.fill').style.height = w + '%';
    bar.querySelector('span').textContent = s ? formatScore(s).replace('+', '') : '';
    bar.querySelector('span').className = w >= 50 ? 'w' : 'b';
  }

  const graph = $('#rv-graph', root);
  function drawGraph() {
    const W = graph.clientWidth || 400, H = 90;
    graph.setAttribute('viewBox', `0 0 ${W} ${H}`);
    if (!g || !g.plies.length || !ev.some(Boolean)) { graph.innerHTML = `<rect width="${W}" height="${H}" class="gbg"/><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" class="gmid"/>`; return; }
    const n = g.plies.length, x = i => (i / n) * W, y = s => H - (winPct(s) / 100) * H;
    let d = `M0,${H}`, last = H / 2;
    for (let i = 0; i <= n; i++) { if (ev[i]) last = y(ev[i].s); d += ` L${x(i).toFixed(1)},${last.toFixed(1)}`; }
    d += ` L${W},${H} Z`;
    const dots = cls.map((c, i) => c && ['blunder', 'mistake', 'miss', 'brilliant', 'great'].includes(c.k) && ev[i + 1]
      ? `<circle cx="${x(i + 1)}" cy="${y(ev[i + 1].s)}" r="3.5" class="dot ${c.k}"/>` : '').join('');
    graph.innerHTML = `<rect width="${W}" height="${H}" class="gbg"/><path d="${d}" class="gw"/><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" class="gmid"/>
      <line x1="${x(ply)}" x2="${x(ply)}" y1="0" y2="${H}" class="gcur"/>${dots}`;
  }
  graph.addEventListener('click', e => { if (!g) return; const r = graph.getBoundingClientRect(); varLine = null; go(Math.round(((e.clientX - r.left) / r.width) * g.plies.length)); });
  new ResizeObserver(() => drawGraph()).observe(graph);

  // ---------- mistakes -> puzzles
  function mistakesAsPuzzles() {
    const out = [];
    cls.forEach((c, i) => {
      if (!c || !['mistake', 'blunder', 'miss'].includes(c.k)) return;
      const m = g.plies[i];
      if (g.me && m.color !== g.me) return;
      const e = ev[i]; if (!e?.b) return;
      const prev = g.plies[i - 1];
      const p = {
        id: `g${g.id}-${i}`, rating: Math.round(Math.min(2200, Math.max(600, S.rating - 100 + c.loss * 4)) / 10) * 10,
        themes: ['fromMyGame', c.k], source: 'mine', url: g.site,
        ...(prev ? { fen: prev.before, moves: [prev.lan, e.b] } : { fen: m.before, moves: [e.b], noSetup: true }),
      };
      // accept the engine's second choice too when it is about as good
      if (e.b2 && e.s2 && winFor(e.s2, m.color) >= winFor(e.qs || e.s, m.color) - 3) p.alts = [e.b2];
      out.push(p);
    });
    return out;
  }

  // ---------- keyboard & nav buttons
  root.querySelector('.nav').onclick = e => {
    const b = e.target.closest('[data-n]'); if (!b) return;
    const n = b.dataset.n;
    if (n === 'flip') { board.flip(); setBar(varLine ? liveLines[0]?.score : ev[ply]?.s); return; }
    nav(n);
  };
  function nav(n) {
    if (!g) return;
    if (varLine) {
      if (n === 'prev') return undoVar();
      const b = varLine.base; varLine = null;
      return go(n === 'start' ? 0 : n === 'end' ? g.plies.length : b + (n === 'next' ? 1 : 0));
    }
    go(n === 'start' ? 0 : n === 'end' ? g.plies.length : ply + (n === 'next' ? 1 : -1));
  }
  addEventListener('keydown', e => {
    if (root.hidden || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    const k = { ArrowLeft: 'prev', ArrowRight: 'next', Home: 'start', End: 'end', ArrowUp: 'start', ArrowDown: 'end' }[e.key];
    if (k) { e.preventDefault(); nav(k); }
  });

  importScreen();
  return {
    openLine(line, title) { open(lineGame(line.fen, line.moves, title), { me: null }); go(line.moves.length); },
    openSaved,
  };
}

export const fmtAcc = a => (a == null ? '–' : a.toFixed(1));
