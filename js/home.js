// Landing screen: what to do next, at a glance.
import { S, dueReviews, pendingReviews } from './store.js';
import { Board } from './board.js';
import { esc, $ } from './ui.js';
import { fmtAcc } from './review.js';

export function mountHome(root, { go, startPuzzles, loadGames, openGame }) {
  root.innerHTML = `
    <div class="hero">
      <div class="hero-text">
        <h1>Sharpen your tactics. Learn from your games.</h1>
        <p>Rated puzzles, Puzzle Rush and a full engine review of your chess.com and Lichess games. It's free and runs on your own computer.</p>
        <div class="hero-stats" id="hm-stats"></div>
        <div class="actions"><button class="primary big-btn" data-go="rated">Solve puzzles</button><button class="big-btn" data-go="review">Review a game</button></div>
        <div class="install" id="install" hidden></div>
      </div>
      <div class="hero-board"><div id="hm-board"></div></div>
    </div>
    <div class="cards" id="hm-cards"></div>`;

  // A decorative position: Légal's mate, one move before Nd5#.
  const board = new Board($('#hm-board', root), { canMove: () => false });
  board.setPosition('rn1q1bnr/ppp1kB1p/3p2p1/4N3/4P3/2N5/PPPP1PPP/R1BbK2R w KQ - 1 7', { lastMove: ['e8', 'e7'], silent: true });
  board.setArrows([{ from: 'c3', to: 'd5', color: 'green' }]);

  root.addEventListener('click', e => {
    const b = e.target.closest('[data-go]');
    if (!b) return;
    const k = b.dataset.go;
    if (k === 'review') go('review');
    else if (k === 'stats') go('stats');
    else if (k.startsWith('game:')) openGame(k.slice(5));
    else startPuzzles(k);
  });

  function render() {
    const today = new Date().toDateString();
    const todayN = S.log.filter(l => new Date(l.t).toDateString() === today).length;
    const due = dueReviews().length;
    $('#hm-stats', root).innerHTML = `
      <div><b>${S.rating}</b><span>puzzle rating</span></div>
      <div><b>${todayN}</b><span>puzzles today</span></div>
      <div><b>${S.games.length}</b><span>games reviewed</span></div>`;
    const recent = S.games.slice(0, 3);
    const user = S.settings.chesscom || S.settings.lichess;
    $('#hm-cards', root).innerHTML = `
      <button class="card" data-go="rated"><h3>Rated puzzles</h3><p>Puzzles matched to your rating of <b>${S.rating}</b>. Every solve moves your rating up or down.</p><span class="go">Play →</span></button>
      <button class="card" data-go="rush"><h3>Puzzle Rush</h3><p>Race the clock as puzzles get harder. Best: <b>${S.rushBest[3]}</b> in 3 min, <b>${S.rushBest[5]}</b> in 5 min, <b>${S.rushBest.survival}</b> in survival.</p><span class="go">Start a run →</span></button>
      <button class="card ${due ? 'hot' : ''}" data-go="review-missed"><h3>Missed puzzles</h3><p>${due ? `<b>${due}</b> puzzle${due > 1 ? 's are' : ' is'} due for another try.` : pendingReviews() ? `${pendingReviews()} scheduled; none due right now.` : 'Puzzles you miss come back here on a spaced schedule.'}</p><span class="go">${due ? 'Retry now →' : 'Open →'}</span></button>
      <button class="card" data-go="mine"><h3>Puzzles from my games</h3><p>${S.mine.length ? `<b>${S.mine.length}</b> positions where you went wrong in your own games.` : 'Review a game and save your mistakes to practise them here.'}</p><span class="go">Practise →</span></button>
      <button class="card" data-go="review"><h3>Game review</h3><p>${user ? `Load the latest games for <b>${esc(user)}</b>, or paste a PGN.` : 'Enter your chess.com or Lichess username, or paste a PGN.'}</p><span class="go">Review →</span></button>
      <div class="card list"><h3>Recently reviewed</h3>${recent.length ? recent.map(g => `<button class="mini-game" data-go="game:${esc(g.id)}"><span>${esc(g.white)} – ${esc(g.black)} <b>${esc(g.result)}</b></span><em>${g.sum ? fmtAcc(g.sum.w.acc) + ' / ' + fmtAcc(g.sum.b.acc) : ''}</em></button>`).join('') : '<p>Nothing yet.</p>'}
        <button class="link" data-go="stats">All stats →</button></div>`;
  }
  render();
  return { show: render };
}
