import { S, save, replaceAll, putPuzzles, countPuzzles, clearPuzzles, pendingReviews } from './store.js';
import { esc, $, toast, themeName } from './ui.js';
import { fmtAcc } from './review.js';
import * as sync from './sync.js';

export function mountStats(root, { openGame }) {
  function render() {
    const rated = S.log.filter(l => l.rated);
    const ok = rated.filter(l => l.ok).length;
    const peak = S.ratingHistory.reduce((m, [, r]) => Math.max(m, r), S.rating);
    const today = new Date().toDateString();
    const todayN = S.log.filter(l => new Date(l.t).toDateString() === today).length;

    // theme performance over the last 1000 attempts
    const th = {};
    for (const l of S.log.slice(0, 1000)) for (const t of l.themes || []) {
      if (['oneMove', 'short', 'long', 'veryLong', 'crushing', 'advantage', 'mate', 'middlegame', 'fromMyGame', 'master', 'masterVsMaster', 'superGM'].includes(t)) continue;
      (th[t] ||= { n: 0, ok: 0 }).n++; if (l.ok) th[t].ok++;
    }
    const themes = Object.entries(th).filter(([, v]) => v.n >= 3).map(([k, v]) => ({ k, n: v.n, pct: 100 * v.ok / v.n })).sort((a, b) => a.pct - b.pct);

    root.innerHTML = `
    <div class="stats">
      <section class="figs">
        <div><span>Puzzle rating</span><b>${S.rating}</b></div>
        <div><span>Peak</span><b>${peak}</b></div>
        <div><span>Rated solved</span><b>${rated.length ? Math.round(100 * ok / rated.length) : 0}%</b><i>${ok} of ${rated.length}</i></div>
        <div><span>Today</span><b>${todayN}</b><i>puzzles</i></div>
        <div><span>Rush best</span><b>${S.rushBest[3]}</b><i>3 min · ${S.rushBest[5]} 5 min · ${S.rushBest.survival} survival</i></div>
        <div><span>Missed, queued</span><b>${pendingReviews()}</b></div>
      </section>
      <section><h2>Rating over time</h2><svg id="st-chart" class="chart"></svg></section>
      <section><h2>Themes, weakest first</h2>${themes.length ? `<div class="bars">${themes.slice(0, 14).map(t =>
        `<div class="brow"><span>${esc(themeName(t.k))}</span><div class="b"><i style="width:${t.pct.toFixed(0)}%"></i></div><b>${t.pct.toFixed(0)}%</b><em>${t.n}</em></div>`).join('')}</div>`
        : '<p class="small">Solve a few puzzles to see which themes you miss most.</p>'}</section>
      <section><h2>Reviewed games</h2>${S.games.length ? `<table class="gtable stack"><thead><tr><th>Game</th><th>Result</th><th>Accuracy W / B</th><th>Date</th></tr></thead><tbody>${S.games.slice(0, 30).map(g =>
        `<tr data-g="${esc(g.id)}"><td data-l="Game">${esc(g.white)} – ${esc(g.black)}</td><td data-l="Result">${esc(g.result)}</td><td data-l="Accuracy">${g.sum ? `${fmtAcc(g.sum.w.acc)} / ${fmtAcc(g.sum.b.acc)}` : '–'}</td><td data-l="Date">${esc(g.date || new Date(g.t).toLocaleDateString())}</td></tr>`).join('')}</tbody></table>`
        : '<p class="small">No reviewed games yet.</p>'}</section>
      <section><h2>Offline puzzle database</h2>
        <p>Lichess publishes its whole puzzle database for free (CC0). Download <code>lichess_db_puzzle.csv.zst</code> from <a href="https://database.lichess.org/#puzzles" target="_blank" rel="noopener">database.lichess.org</a>, decompress it (7-Zip, or <code>zstd -d</code>), then import the .csv here. A spread of up to 60,000 popular puzzles across all ratings is kept in your browser.</p>
        <div class="actions"><label class="filebtn primary">Import puzzle CSV<input type="file" id="st-csv" accept=".csv,.zst" hidden></label><button id="st-clear">Remove imported puzzles</button></div>
        <p class="small" id="st-pool">…</p></section>
      <section id="st-sync"></section>
      <section><h2>Backup</h2><p class="small">Everything is stored in this browser only. Export a backup to move it to another browser or computer.</p>
        <div class="actions"><button id="st-exp">Export backup</button><label class="filebtn">Import backup<input type="file" id="st-imp" accept=".json" hidden></label><button id="st-reset" class="danger">Reset everything</button></div></section>
    </div>`;

    syncSection();
    countPuzzles().then(n => { $('#st-pool', root).textContent = `${n.toLocaleString()} imported puzzles stored.`; });
    drawChart();
    root.querySelectorAll('[data-g]').forEach(tr => tr.onclick = () => openGame(tr.dataset.g));
    $('#st-csv', root).onchange = e => e.target.files[0] && importCsv(e.target.files[0]);
    $('#st-clear', root).onclick = async () => { await clearPuzzles(); toast('Imported puzzles removed'); render(); };
    $('#st-exp', root).onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(S)], { type: 'application/json' }));
      a.download = `chess-trainer-backup-${new Date().toLocaleDateString('sv')}.json`;
      a.click();
    };
    $('#st-imp', root).onchange = async e => {
      try { const d = JSON.parse(await e.target.files[0].text()); if (typeof d.rating !== 'number') throw 0; replaceAll(d); toast('Backup restored'); render(); document.dispatchEvent(new CustomEvent('rating')); }
      catch { toast('That file is not a backup from this app'); }
    };
    let armed = false;
    $('#st-reset', root).onclick = e => {
      if (!armed) { armed = true; e.target.textContent = 'Click again to erase all progress'; return; }
      replaceAll({ resetAt: Date.now(), settings: S.settings }); toast('Progress reset'); render(); document.dispatchEvent(new CustomEvent('rating'));
    };
  }

  function syncSection() {
    const el = $('#st-sync', root);
    if (!el) return;
    if (sync.connected()) {
      const st = sync.status;
      const line = st.state === 'syncing' ? 'Syncing…' : st.state === 'error' ? `<span class="err">${esc(st.error)}</span>` : st.at ? `Last synced ${new Date(st.at).toLocaleString()}` : 'Waiting to sync…';
      el.innerHTML = `<h2>Sync between devices</h2>
        <p>On, through GitHub account <b>${esc(sync.account())}</b>. Puzzles, rating, missed puzzles and reviewed games sync automatically on every device that uses the same key.</p>
        <p class="small" id="st-sync-line">${line}</p>
        <div class="actions"><button id="st-sync-now" class="primary">Sync now</button><button id="st-sync-off">Turn off on this device</button></div>`;
      $('#st-sync-now', el).onclick = () => sync.syncNow();
      $('#st-sync-off', el).onclick = () => { sync.disconnect(); toast('Sync turned off on this device'); syncSection(); };
      return;
    }
    el.innerHTML = `<h2>Sync between devices</h2>
      <p>Keep your computer and phone in step automatically. Your progress is stored in a private file (a “secret gist”) in your own free GitHub account. Set it up once on each device:</p>
      <ol class="steps">
        <li>Make a free account at <a href="https://github.com/signup" target="_blank" rel="noopener">github.com</a> if you don't have one.</li>
        <li>Create a key: open <a href="https://github.com/settings/tokens/new?scopes=gist&amp;description=Chess%20trainer%20sync" target="_blank" rel="noopener">this page</a>, choose an expiration (or “No expiration”), keep only <b>gist</b> ticked, and press <b>Generate token</b>. Copy the key it shows (it starts with <code>ghp_</code>).</li>
        <li>Paste it below, then do the same on your other device with the <b>same key</b>.</li>
      </ol>
      <div class="inline"><input id="st-token" type="password" placeholder="ghp_…" autocomplete="off" spellcheck="false" aria-label="GitHub key"><button id="st-paste">Paste</button><button id="st-connect" class="primary">Turn on sync</button></div>
      <p class="small">On iPhone, the app on your home screen and Safari keep separate storage: enter the key in the home-screen app, and use that.</p>
      <p class="small">The key only lets this app manage your gists, and it is stored on this device only. It is never included in backups. Anyone who knows the gist's web address could read your chess progress, but nothing else.</p>`;
    $('#st-paste', el).onclick = async () => {
      try {
        const t = (await navigator.clipboard.readText()).trim();
        if (!t) return toast('Nothing copied yet');
        $('#st-token', el).value = t;
        if (/^(ghp_|github_pat_)/.test(t)) $('#st-connect', el).click();
      } catch { toast('Paste it into the box instead (press and hold, then Paste)'); $('#st-token', el).focus(); }
    };
    $('#st-connect', el).onclick = async () => {
      const t = $('#st-token', el).value.trim();
      if (!t) return $('#st-token', el).focus();
      $('#st-connect', el).disabled = true; $('#st-connect', el).textContent = 'Connecting…';
      try { const who = await sync.connect(t); toast('Sync is on for ' + who); render(); }
      catch (e) { toast(e.message.includes('rejected') ? 'That key was not accepted. Check it was copied completely.' : 'Could not connect: ' + e.message); syncSection(); }
    };
  }
  document.addEventListener('sync-status', () => { if (!root.hidden) syncSection(); });

  function drawChart() {
    const svg = $('#st-chart', root);
    if (!svg) return;
    const W = svg.clientWidth || 600, H = 220, P = 34;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const pts = S.ratingHistory;
    if (pts.length < 2) { svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" class="ctext">Your rating line appears after a couple of rated puzzles.</text>`; return; }
    const rs = pts.map(p => p[1]);
    const lo = Math.floor((Math.min(...rs) - 20) / 50) * 50, hi = Math.ceil((Math.max(...rs) + 20) / 50) * 50;
    const x = i => P + (i / (pts.length - 1)) * (W - P - 8), y = r => 8 + (1 - (r - lo) / (hi - lo)) * (H - 30);
    const step = Math.max(50, Math.ceil((hi - lo) / 4 / 50) * 50);
    let grid = '';
    for (let r = lo; r <= hi; r += step) grid += `<line x1="${P}" x2="${W}" y1="${y(r)}" y2="${y(r)}" class="cgrid"/><text x="${P - 6}" y="${y(r) + 4}" text-anchor="end" class="ctext">${r}</text>`;
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ');
    svg.innerHTML = `${grid}<path d="${d}" class="cline"/><circle cx="${x(pts.length - 1)}" cy="${y(rs[rs.length - 1])}" r="4" class="cdot"/>
      <text x="${P}" y="${H - 4}" class="ctext">${new Date(pts[0][0]).toLocaleDateString()}</text><text x="${W - 4}" y="${H - 4}" text-anchor="end" class="ctext">${pts.length} rated puzzles</text>`;
  }
  new ResizeObserver(() => drawChart()).observe(root);

  async function importCsv(file) {
    const el = $('#st-pool', root);
    let stream = file.stream();
    if (file.name.endsWith('.zst')) {
      try { stream = stream.pipeThrough(new DecompressionStream('zstd')); }
      catch { toast('This browser cannot unpack .zst files. Decompress it first (7-Zip or zstd -d).'); return; }
    }
    const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
    const PER = 1500, buckets = {}; // up to 1500 puzzles per 100-point band
    let buf = '', seen = 0, kept = 0, batch = [], bytes = 0;
    const flush = async () => { if (batch.length) { await putPuzzles(batch); batch = []; } };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.length; buf += value;
        const rows = buf.split('\n'); buf = rows.pop();
        for (const row of rows) {
          const c = row.split(',');
          if (c.length < 8 || c[0] === 'PuzzleId') continue;
          seen++;
          const rating = +c[3], pop = +c[5], plays = +c[6];
          if (pop < 80 || plays < 200) continue;
          const b = Math.floor(rating / 100);
          if ((buckets[b] || 0) >= PER) continue;
          buckets[b] = (buckets[b] || 0) + 1; kept++;
          batch.push({ id: 'li' + c[0], fen: c[1], moves: c[2].split(' '), rating, themes: c[7].split(' '), source: 'lichess-db', url: 'https://lichess.org/training/' + c[0] });
        }
        if (batch.length >= 2000) await flush();
        el.textContent = `Reading… ${(bytes / 1e6).toFixed(0)} MB, ${seen.toLocaleString()} puzzles scanned, ${kept.toLocaleString()} kept`;
        if (kept >= PER * 40) break;
      }
      await flush();
      toast(`Imported ${kept.toLocaleString()} puzzles`);
      S.settings.source = 'offline'; save();
      render();
    } catch (e) { el.textContent = 'Import failed: ' + e.message; }
  }

  render();
  return { show: render };
}
