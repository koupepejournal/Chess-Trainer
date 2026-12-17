// Stockfish in a Web Worker. One search at a time; calls queue up.
import { parseInfo } from './analysis.js';

export class Engine {
  constructor(path = 'vendor/stockfish/stockfish-19-lite-single.js', hash = 64) {
    this.w = new Worker(path);
    this.ls = new Set();
    this.w.onmessage = e => { const l = typeof e.data === 'string' ? e.data : ''; for (const f of [...this.ls]) f(l); };
    this.q = Promise.resolve();
    this.ready = this.cmd('uci', l => l === 'uciok')
      .then(() => { this.w.postMessage('setoption name Hash value ' + hash); return this.cmd('isready', l => l === 'readyok'); });
  }
  cmd(c, pred) {
    const p = new Promise(r => { const f = l => { if (pred(l)) { this.ls.delete(f); r(l); } }; this.ls.add(f); });
    this.w.postMessage(c);
    return p;
  }
  // opts: { depth, movetime, multipv, onInfo(lines) }  -> resolves { lines, best }
  analyse(fen, opts = {}) {
    const job = this.q.then(() => this.run(fen, opts));
    this.q = job.catch(() => {});
    return job;
  }
  async run(fen, { depth = 16, movetime, multipv = 1, onInfo, token } = {}) {
    await this.ready;
    if (token && token.cancelled) return null;
    const side = fen.split(' ')[1];
    const lines = [];
    const f = l => {
      const o = parseInfo(l, side);
      if (!o) return;
      lines[o.multipv - 1] = o;
      if (o.multipv === multipv || o.multipv === lines.filter(Boolean).length) onInfo?.(lines.filter(Boolean));
    };
    this.ls.add(f);
    this.w.postMessage('setoption name MultiPV value ' + multipv);
    this.w.postMessage('position fen ' + fen);
    if (token) token.stop = () => this.w.postMessage('stop');
    const bm = await this.cmd(movetime ? 'go movetime ' + movetime : 'go depth ' + depth, l => l.startsWith('bestmove'));
    this.ls.delete(f);
    return { lines: lines.filter(Boolean), best: bm.split(' ')[1] };
  }
}

let shared;
export const engine = () => (shared ||= new Engine());

// Several single-threaded engines side by side, one per spare CPU core, for analysing whole games.
// (The single-threaded build needs no special server setup; running copies in parallel gets the same speed-up.)
export class EnginePool {
  constructor(n = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1))) {
    this.engines = Array.from({ length: n }, () => new Engine(undefined, 32));
  }
  get size() { return this.engines.length; }
  // Run job(engine, item) over items, each engine taking the next item as soon as it is free.
  async run(items, job, token) {
    const queue = items.slice();
    await Promise.all(this.engines.map(async e => {
      while (queue.length && !token.cancelled) await job(e, queue.shift());
    }));
  }
  stop() { for (const e of this.engines) e.w.postMessage('stop'); }
}
let sharedPool;
export const pool = () => (sharedPool ||= new EnginePool());
