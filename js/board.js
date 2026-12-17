// Interactive chessboard.
//  Left button: click-click or drag to move. Left click also clears your drawings.
//  Right button: drag square to square to draw an arrow, or click a square to circle it.
//    Hold Shift for red, Alt for blue, Ctrl/Cmd for orange.
//  Right-click while dragging or with a piece selected cancels that move.
//  Premoves: during the opponent's turn you can move your own piece; the move is queued (shown in blue)
//    and played the moment your turn starts, if it is legal then. Any click or right-click cancels it.
//  Holding: a piece you are dragging or have selected stays in your hand when the opponent's move lands.
import { Chess } from '../vendor/chess.js';
import { S } from './store.js';
import { moveSound } from './sound.js';

const FILES = 'abcdefgh';
const NAMES = { k: 'K', q: 'Q', r: 'R', b: 'B', n: 'N', p: 'P' };
export const pieceSrc = (c, t, set = S.settings.pieces || 'cburnett') => `pieces/${set}/${c}${NAMES[t]}.svg`;
const COLORS = { green: '#15803d', blue: '#2563eb', red: '#dc2626', orange: '#ea580c' };
const drawColor = e => (e.shiftKey ? 'red' : e.altKey ? 'blue' : e.ctrlKey || e.metaKey ? 'orange' : 'green');

const all = new Set();
document.addEventListener('appearance', () => all.forEach(b => b.render()));

export class Board {
  constructor(el, opts = {}) {
    this.el = el;
    this.opts = opts;              // { onMove(move), canMove(color) -> bool, display: true for a picture-only board }
    this.orientation = 'w';
    this.chess = new Chess();
    this.selected = null;
    this.lastMove = null;
    this.arrows = [];              // set by the app (engine arrows, hints)
    this.drawn = [];               // drawn by you: { from, to, color } (from === to means a circle)
    this.preview = null;
    this.badge = null;
    this.hint = null;
    this.drag = null;
    this.slides = [];              // pieces currently sliding to their square
    this.premove = null;           // { from, to, promotion } queued during the opponent's turn
    el.classList.add('board');
    el.innerHTML = '<div class="squares"></div><svg class="arrows" viewBox="0 0 8 8"></svg><div class="promo" hidden></div>';
    this.sqEl = el.querySelector('.squares');
    this.svg = el.querySelector('.arrows');
    this.promoEl = el.querySelector('.promo');
    if (opts.display) el.classList.add('display');   // just for show: no moves, no arrows, scrolls like the page
    else {
      this.sqEl.addEventListener('pointerdown', e => this.down(e));
      el.addEventListener('contextmenu', e => e.preventDefault());
    }
    all.add(this);
    this.render();
  }

  setPosition(fen, { lastMove = null, silent = false } = {}) {
    const prev = this.chess.fen();
    if (prev.split(' ')[0] !== fen.split(' ')[0]) this.drawn = [];
    const step = lastMove ? this.findStep(prev, fen, lastMove) : null;
    const before = this.pieceMap();
    this.chess.load(fen);
    this.lastMove = lastMove;
    this.hint = null;
    this.closePromo();
    if (step) {
      // the game moved on by one move: keep whatever you are holding, if it still exists
      const still = sq => sq && this.chess.get(sq)?.color === this.heldColor;
      if (!still(this.selected)) this.selected = null;
      if (this.drag && !still(this.drag.sq)) this.cancelDrag();
      if (this.premove && !still(this.premove.from)) this.premove = null;
    } else {
      // a different position (new puzzle, stepping back, jumping around): drop everything
      this.selected = null; this.premove = null; this.cancelDrag();
    }
    this.render();
    this.animate(before);
    if (step && !silent) moveSound(step.mv, step.c, step.mv.color === this.orientation);
    if (step && this.premove) setTimeout(() => this.playPremove(), 40);
  }
  // Is `fen` exactly one move on from `prev`? (Used for sounds and for keeping a held piece.)
  findStep(prev, fen, [from, to]) {
    const target = fen.split(' ')[0];
    for (const promotion of [undefined, 'q', 'n', 'r', 'b']) {
      try {
        const c = new Chess(prev);
        const mv = c.move({ from, to, promotion });
        if (c.fen().split(' ')[0] === target) return { mv, c };
      } catch { /* not this one */ }
    }
    return null;
  }
  setOrientation(c) { this.orientation = c; this.render(); }
  flip() { this.setOrientation(this.orientation === 'w' ? 'b' : 'w'); }
  setArrows(a) { this.arrows = a || []; this.drawArrows(); }
  setBadge(b) { this.badge = b; this.render(); }
  setHint(sq) { this.hint = sq; this.render(); }
  clearDrawings() { if (this.drawn.length) { this.drawn = []; this.drawArrows(); } }

  squares() {
    const ranks = this.orientation === 'w' ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
    const files = this.orientation === 'w' ? [...FILES] : [...FILES].reverse();
    return ranks.flatMap(r => files.map(f => f + r));
  }

  xy(sq) {
    let x = FILES.indexOf(sq[0]), y = 8 - +sq[1];
    if (this.orientation === 'b') { x = 7 - x; y = 7 - y; }
    return [x, y];
  }

  render() {
    const ch = this.chess;
    const kingSq = ch.inCheck() ? ch.board().flat().find(p => p && p.type === 'k' && p.color === ch.turn())?.square : null;
    const sel = this.selected;
    const pre = sel && !this.movableNow(ch.get(sel)?.color);
    const targets = !sel ? [] : pre ? this.premoveDests(sel) : ch.moves({ square: sel, verbose: true }).map(m => m.to);
    const coords = S.settings.coords ?? true;
    this.sqEl.innerHTML = this.squares().map((sq, i) => {
      const light = (FILES.indexOf(sq[0]) + +sq[1]) % 2 === 0;
      const p = ch.get(sq);
      const cls = ['sq', light ? 'l' : 'd'];
      if (this.lastMove && (this.lastMove[0] === sq || this.lastMove[1] === sq)) cls.push('last');
      if (this.selected === sq) cls.push('sel');
      if (kingSq === sq) cls.push('check');
      if (this.hint === sq) cls.push('hint');
      if (targets.includes(sq)) cls.push(p ? 'cap' : 'dot');
      if (pre) cls.push('premoving');
      if (this.premove && (this.premove.from === sq || this.premove.to === sq)) cls.push('pre');
      const col = i % 8, row = Math.floor(i / 8);
      const lab = coords ? (col === 0 ? `<span class="rk">${sq[1]}</span>` : '') + (row === 7 ? `<span class="fl">${sq[0]}</span>` : '') : '';
      const badge = this.badge && this.badge.square === sq ? `<span class="badge ${this.badge.cls}">${this.badge.text}</span>` : '';
      return `<div class="${cls.join(' ')}" data-sq="${sq}">${lab}${p ? `<img src="${pieceSrc(p.color, p.type)}" alt="" draggable="false">` : ''}${badge}</div>`;
    }).join('');
    if (this.drag) {       // a re-render mid-drag: keep the lifted piece dimmed
      this.drag.img = this.sqEl.querySelector(`[data-sq="${this.drag.sq}"] img`) || this.drag.img;
      if (this.drag.moved) this.drag.img.style.opacity = '.25';
    }
    this.applySlides();
    this.drawArrows();
  }

  drawArrows() {
    const shape = (a, op) => {
      const c = a.color || 'green';
      const [x1, y1] = this.xy(a.from);
      if (a.from === a.to) return `<circle cx="${x1 + .5}" cy="${y1 + .5}" r=".44" fill="none" stroke="${COLORS[c]}" stroke-width=".07" opacity="${op}"/>`;
      const [x2, y2] = this.xy(a.to);
      const ax = x1 + .5, ay = y1 + .5, bx = x2 + .5, by = y2 + .5;
      // knight moves bend at a corner (two squares along, then one across), like the knight itself
      const dx = Math.abs(x2 - x1), dy = Math.abs(y2 - y1);
      const knight = (dx === 1 && dy === 2) || (dx === 2 && dy === 1);
      const [cx, cy] = knight ? (dx === 2 ? [bx, ay] : [ax, by]) : [ax, ay];   // where the last straight part starts
      const len = Math.hypot(bx - cx, by - cy), ux = (bx - cx) / len, uy = (by - cy) / len;
      // arrowhead drawn as a triangle, so it works with several boards on one page
      const tx = bx - ux * .12, ty = by - uy * .12;            // tip, just short of the square's centre
      const hx = tx - ux * .36, hy = ty - uy * .36;             // base of the head
      const nx = -uy * .2, ny = ux * .2;                        // half the head's width
      const f = n => n.toFixed(3);
      const pts = (knight ? [[ax, ay], [cx, cy]] : [[ax, ay]]).concat([[hx + ux * .02, hy + uy * .02]]).map(([x, y]) => f(x) + ',' + f(y)).join(' ');
      return `<g opacity="${op}" fill="${COLORS[c]}" stroke="${COLORS[c]}">` +
        `<polyline points="${pts}" fill="none" stroke-width=".15" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<polygon points="${f(tx)},${f(ty)} ${f(hx + nx)},${f(hy + ny)} ${f(hx - nx)},${f(hy - ny)}" stroke="none"/></g>`;
    };
    this.svg.innerHTML = this.arrows.map(a => shape(a, .8)).join('') + this.drawn.map(a => shape(a, .75)).join('') + (this.preview ? shape(this.preview, .5) : '');
  }

  sqAt(x, y) {
    const r = this.sqEl.getBoundingClientRect();
    const c = Math.floor((x - r.left) / (r.width / 8)), w = Math.floor((y - r.top) / (r.height / 8));
    if (c < 0 || c > 7 || w < 0 || w > 7) return null;
    return this.squares()[w * 8 + c];
  }

  movableNow(color) { return !!color && color === this.chess.turn() && (!this.opts.canMove || this.opts.canMove(color)); }
  premovable(color) { return !!color && !this.movableNow(color) && this.opts.premoveColor?.() === color; }
  canMoveFrom(sq) {
    const c = this.chess.get(sq)?.color;
    return this.movableNow(c) || this.premovable(c);
  }
  get heldColor() { const sq = this.selected || this.drag?.sq || this.premove?.from; return sq ? this.held : null; }

  // Where a piece could go once it's your turn, ignoring blockers (the opponent's move may clear the way).
  premoveDests(sq) {
    const p = this.chess.get(sq);
    if (!p) return [];
    const f = FILES.indexOf(sq[0]), r = +sq[1], out = [];
    const add = (df, dr) => { const nf = f + df, nr = r + dr; if (nf < 0 || nf > 7 || nr < 1 || nr > 8) return false; out.push(FILES[nf] + nr); return true; };
    const ray = (df, dr) => { for (let k = 1; add(df * k, dr * k); k++); };
    const diag = [[1, 1], [1, -1], [-1, 1], [-1, -1]], line = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    if (p.type === 'p') {
      const dir = p.color === 'w' ? 1 : -1;
      add(0, dir); if (r === (p.color === 'w' ? 2 : 7)) add(0, 2 * dir); add(-1, dir); add(1, dir);
    } else if (p.type === 'n') [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]].forEach(d => add(...d));
    else if (p.type === 'b') diag.forEach(d => ray(...d));
    else if (p.type === 'r') line.forEach(d => ray(...d));
    else if (p.type === 'q') [...diag, ...line].forEach(d => ray(...d));
    else if (p.type === 'k') { [...diag, ...line].forEach(d => add(...d)); if (sq === (p.color === 'w' ? 'e1' : 'e8')) { add(2, 0); add(-2, 0); } }
    return out.filter(t => this.chess.get(t)?.color !== p.color);
  }

  playPremove() {
    const pm = this.premove;
    if (!pm) return;
    const c = this.chess.get(pm.from)?.color;
    if (!c || this.premovable(c)) return;            // still not your turn: keep waiting
    this.premove = null;
    const legal = this.movableNow(c) && this.chess.moves({ square: pm.from, verbose: true }).some(m => m.to === pm.to);
    if (legal) this.commit(pm); else this.render();  // illegal now: silently dropped
  }

  down(e) {
    if (!this.promoEl.hidden) return;
    if (e.button === 2) return this.rightDown(e);
    if (e.button !== 0) return;
    if (this.drag) { if (e.pointerType === 'touch') return this.cancelMove(); this.cancelDrag(); }  // a second finger: drop the piece
    this.clearDrawings();
    const sq = this.sqAt(e.clientX, e.clientY);
    if (!sq) return;
    if (this.premove) { this.premove = null; this.render(); }
    if (this.selected && this.selected !== sq && this.tryMove(this.selected, sq)) return;
    if (!this.canMoveFrom(sq)) { this.selected = null; this.render(); return; }
    e.preventDefault();
    const wasSelected = this.selected === sq;
    this.selected = sq;
    this.held = this.chess.get(sq).color;
    this.render();
    const img = this.sqEl.querySelector(`[data-sq="${sq}"] img`);
    if (!img) return;
    const size = img.getBoundingClientRect().width;
    const ghost = img.cloneNode();
    ghost.className = 'ghost';
    ghost.style.width = ghost.style.height = size + 'px';
    const d = { sq, img, ghost, moved: false };
    const place = ev => { ghost.style.left = ev.clientX - size / 2 + 'px'; ghost.style.top = ev.clientY - size / 2 + 'px'; };
    d.id = e.pointerId;
    d.move = ev => {
      if (ev.pointerId !== d.id) return;
      if (ev.button === 2) return this.cancelMove();   // right button pressed during a drag
      if (!d.moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
      if (!d.moved) { d.moved = true; document.body.appendChild(ghost); img.style.opacity = '.25'; }
      place(ev);
    };
    d.mouse = ev => { if (ev.button === 2) { ev.preventDefault(); this.cancelMove(); } };
    d.up = ev => {
      if (ev.pointerId !== d.id || ev.button !== 0) return;
      this.cancelDrag();
      if (d.moved) {
        const to = this.sqAt(ev.clientX, ev.clientY);
        this.dropped = to;
        if (!to || to === sq || !this.tryMove(sq, to)) { this.selected = sq; this.render(); }
        this.dropped = null;
      } else if (wasSelected) { this.selected = null; this.render(); }
    };
    this.drag = d;
    addEventListener('pointermove', d.move);
    addEventListener('pointerup', d.up);
    // the phone took the touch over (scroll, zoom, a call...): put the piece back, keep it selected
    d.cancel = ev => { if (ev.pointerId === d.id) { this.cancelDrag(); this.render(); } };
    addEventListener('pointercancel', d.cancel);
    addEventListener('mousedown', d.mouse, true);
  }
  cancelDrag() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    removeEventListener('pointermove', d.move);
    removeEventListener('pointerup', d.up);
    removeEventListener('pointercancel', d.cancel);
    removeEventListener('mousedown', d.mouse, true);
    d.ghost.remove();
    d.img.style.opacity = '';
  }
  // right-click while moving a piece: put it back and deselect
  cancelMove() {
    this.cancelDrag();
    this.selected = null;
    this.premove = null;
    this.render();
  }

  rightDown(e) {
    e.preventDefault();
    if (this.drag || this.selected || this.premove) return this.cancelMove();
    const from = this.sqAt(e.clientX, e.clientY);
    if (!from) return;
    const color = drawColor(e);
    const move = ev => { const to = this.sqAt(ev.clientX, ev.clientY); this.preview = to && to !== from ? { from, to, color } : null; this.drawArrows(); };
    const up = ev => {
      if (ev.button !== 2) return;
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      this.preview = null;
      const to = this.sqAt(ev.clientX, ev.clientY);
      if (to) {
        const i = this.drawn.findIndex(a => a.from === from && a.to === to);
        if (i >= 0 && this.drawn[i].color === color) this.drawn.splice(i, 1);   // same shape again removes it
        else if (i >= 0) this.drawn[i].color = color;
        else this.drawn.push({ from, to, color });
      }
      this.drawArrows();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  }

  tryMove(from, to) {
    const p = this.chess.get(from);
    if (!p) return false;
    if (this.premovable(p.color)) {
      if (!this.premoveDests(from).includes(to)) return false;
      const promotion = p.type === 'p' && /[18]$/.test(to) ? 'q' : undefined;   // premoves auto-queen
      this.premove = { from, to, promotion };
      this.selected = null;
      this.render();
      return true;
    }
    if (!this.movableNow(p.color)) return false;
    const legal = this.chess.moves({ square: from, verbose: true }).filter(m => m.to === to);
    if (!legal.length) return false;
    if (legal.some(m => m.promotion)) { this.askPromotion(from, to); return true; }
    this.commit({ from, to });
    return true;
  }

  askPromotion(from, to) {
    const c = this.chess.turn();
    this.promoEl.innerHTML = ['q', 'r', 'b', 'n'].map(t => `<button data-p="${t}"><img src="${pieceSrc(c, t)}" alt="${t}"></button>`).join('') + '<button class="x" data-p="">✕</button>';
    this.promoEl.hidden = false;
    this.promoEl.onclick = e => {
      const b = e.target.closest('button');
      if (!b) return;
      this.closePromo();
      if (b.dataset.p) this.commit({ from, to, promotion: b.dataset.p });
      else { this.selected = null; this.render(); }
    };
  }
  closePromo() { this.promoEl.hidden = true; this.promoEl.innerHTML = ''; }

  // Slide pieces from where they were to where they are now.
  pieceMap() {
    const m = {};
    for (const p of this.chess.board().flat()) if (p) m[p.square] = p.color + p.type;
    return m;
  }
  animate(before) {
    const ms = S.settings.animation ?? 200;
    if (!ms || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const after = this.pieceMap();
    const appeared = Object.keys(after).filter(sq => before[sq] !== after[sq]);
    const vanished = Object.keys(before).filter(sq => before[sq] !== after[sq]);
    if (!appeared.length || appeared.length > 4) return;          // nothing moved, or a whole new position
    const dropped = this.justDropped; this.justDropped = null;
    for (const to of appeared) {
      // the nearest square that lost the same kind of piece is where it came from
      const [tx, ty] = this.xy(to);
      let best = null, bd = 99;
      for (const from of vanished) {
        if (before[from] !== after[to]) continue;
        const [fx, fy] = this.xy(from), d = Math.hypot(fx - tx, fy - ty);
        if (d < bd) { bd = d; best = from; }
      }
      if (!best || to === dropped) continue;
      vanished.splice(vanished.indexOf(best), 1);
      const [fx, fy] = this.xy(best);
      this.slides.push({ to, dx: fx - tx, dy: fy - ty, start: performance.now(), ms });
    }
    this.applySlides();
  }
  // Start (or, after a re-render, resume) each slide on the piece image now on its square.
  applySlides() {
    const now = performance.now();
    this.slides = (this.slides || []).filter(a => now - a.start < a.ms);
    for (const a of this.slides) {
      const img = this.sqEl.querySelector(`[data-sq="${a.to}"] img`);
      if (!img || img.getAnimations().length) continue;
      img.style.zIndex = 2;
      img.animate([{ transform: `translate(${a.dx * 100}%, ${a.dy * 100}%)` }, { transform: 'none' }],
        { duration: a.ms, delay: -(now - a.start), easing: 'cubic-bezier(.25,.8,.35,1)' }).onfinish = () => { img.style.zIndex = ''; };
    }
  }

  commit(m) {
    if (this.dropped === m.to) this.justDropped = m.to;   // dragged there by hand: no slide
    this.selected = null;
    const mv = new Chess(this.chess.fen()).move(m);
    this.opts.onMove?.(mv);
  }
}
