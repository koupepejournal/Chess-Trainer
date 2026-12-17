export const $ = (s, r = document) => r.querySelector(s);
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let toastTimer;
export function toast(msg) {
  let el = $('#toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.textContent = msg; el.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 3500);
}

// A bar that stays until dismissed, with one action button.
export function notice(msg, label, action) {
  let el = $('#notice');
  if (!el) { el = document.createElement('div'); el.id = 'notice'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.innerHTML = `<span>${esc(msg)}</span><button class="primary">${esc(label)}</button><button class="x" aria-label="Dismiss">✕</button>`;
  el.querySelector('.primary').onclick = action;
  el.querySelector('.x').onclick = () => el.remove();
}

// Lichess puzzle themes ("angles") offered in the theme filter.
export const THEMES = [
  ['mix', 'All themes'], ['mateIn1', 'Mate in 1'], ['mateIn2', 'Mate in 2'], ['mateIn3', 'Mate in 3'], ['mate', 'Checkmate'],
  ['fork', 'Fork'], ['pin', 'Pin'], ['skewer', 'Skewer'], ['discoveredAttack', 'Discovered attack'], ['doubleCheck', 'Double check'],
  ['hangingPiece', 'Hanging piece'], ['trappedPiece', 'Trapped piece'], ['sacrifice', 'Sacrifice'], ['deflection', 'Deflection'],
  ['attraction', 'Attraction'], ['clearance', 'Clearance'], ['interference', 'Interference'], ['intermezzo', 'Intermezzo'],
  ['xRayAttack', 'X-ray attack'], ['zugzwang', 'Zugzwang'], ['quietMove', 'Quiet move'], ['defensiveMove', 'Defensive move'],
  ['backRankMate', 'Back-rank mate'], ['smotheredMate', 'Smothered mate'], ['kingsideAttack', 'Kingside attack'],
  ['advancedPawn', 'Advanced pawn'], ['promotion', 'Promotion'], ['capturingDefender', 'Capture the defender'],
  ['exposedKing', 'Exposed king'], ['opening', 'Opening'], ['middlegame', 'Middlegame'], ['endgame', 'Endgame'],
  ['rookEndgame', 'Rook endgame'], ['pawnEndgame', 'Pawn endgame'], ['queenEndgame', 'Queen endgame'],
  ['bishopEndgame', 'Bishop endgame'], ['knightEndgame', 'Knight endgame'],
  ['oneMove', 'One-move'], ['short', 'Short (2 moves)'], ['long', 'Long (3+ moves)'], ['veryLong', 'Very long'],
  ['crushing', 'Crushing'], ['advantage', 'Advantage'], ['equality', 'Equality'],
];
const NAME = Object.fromEntries(THEMES);
export const themeName = t => NAME[t] || t.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
