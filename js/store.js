// Persistence: small state in localStorage, big puzzle collections in IndexedDB.

const KEY = 'chesstrainer.v1';
const DEFAULT = {
  rating: 1200, plays: 0, ratingHistory: [], log: [], attempts: {},
  mine: [],          // puzzles generated from your own reviewed games
  games: [],         // reviewed games (summary + cached analysis)
  settings: { source: 'lichess', theme: 'mix', depth: 16, chesscom: '', lichess: '' },
  rushBest: { 3: 0, 5: 0, survival: 0 },
};

export const S = load();
function load() {
  try { return { ...structuredClone(DEFAULT), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
  catch { return structuredClone(DEFAULT); }
}
const saveHooks = [];
export const onSave = f => saveHooks.push(f);
export function save() {
  for (const f of saveHooks) f();
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) {
    // out of space: drop cached analysis of the oldest games first
    const old = S.games.findLast(g => g.analysis);
    if (old) { delete old.analysis; save(); } else console.warn(e);
  }
}
export function replaceAll(data) {
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, structuredClone(DEFAULT), data);
  save();
}

// ---- rating --------------------------------------------------------------
export function ratePuzzle(p, solved) {
  const exp = 1 / (1 + 10 ** ((p.rating - S.rating) / 400));
  const k = S.plays < 20 ? 48 : S.plays < 60 ? 32 : 20;
  const delta = Math.round(k * ((solved ? 1 : 0) - exp));
  S.rating = Math.max(100, S.rating + delta);
  S.plays++;
  S.ratingHistory.push([Date.now(), S.rating]);
  if (S.ratingHistory.length > 2000) S.ratingHistory.splice(0, S.ratingHistory.length - 2000);
  return delta;
}

export function logAttempt(p, solved, rated, delta = 0) {
  S.log.unshift({ id: p.id, t: Date.now(), ok: solved, rated, delta, pr: p.rating, themes: p.themes || [], src: p.source });
  if (S.log.length > 3000) S.log.length = 3000;
  // spaced repetition: missed puzzles come back after 10 min, 1, 3, 7, 21 days
  const a = S.attempts[p.id] || { box: -1 };
  a.puzzle ||= slim(p);
  a.u = Date.now();   // last change, so two synced devices can tell which is newer
  if (!solved) { a.box = 0; a.due = Date.now() + 10 * 60e3; }
  else if (a.box >= 0) {
    a.box++;
    const days = [1, 3, 7, 21][a.box - 1];
    if (days == null) a.box = -1; else a.due = Date.now() + days * 864e5;
  }
  // finished puzzles stay as a small marker (box -1) so syncing doesn't bring them back
  if (a.box >= 0) S.attempts[p.id] = a;
  else if (S.attempts[p.id]) S.attempts[p.id] = { box: -1, u: a.u };
  save();
}
const slim = p => ({ id: p.id, fen: p.fen, moves: p.moves, rating: p.rating, themes: p.themes, source: p.source, url: p.url, alts: p.alts });

export const dueReviews = () => Object.values(S.attempts).filter(a => a.box >= 0 && a.puzzle && a.due <= Date.now()).map(a => a.puzzle);
export const pendingReviews = () => Object.values(S.attempts).filter(a => a.box >= 0).length;

// ---- IndexedDB for imported puzzle packs ----------------------------------------------
let dbp;
function db() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('chesstrainer', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('puzzles', { keyPath: 'id' }).createIndex('rating', 'rating');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export async function putPuzzles(list) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction('puzzles', 'readwrite');
    const st = tx.objectStore('puzzles');
    for (const p of list) st.put(p);
    tx.oncomplete = res; tx.onerror = () => rej(tx.error);
  });
}
export async function countPuzzles() {
  try {
    const d = await db();
    return await new Promise(res => { const r = d.transaction('puzzles').objectStore('puzzles').count(); r.onsuccess = () => res(r.result); r.onerror = () => res(0); });
  } catch { return 0; }
}
export async function puzzlesNear(rating, span, limit = 300) {
  try {
    const d = await db();
    return await new Promise(res => {
      const out = [];
      const r = d.transaction('puzzles').objectStore('puzzles').index('rating').openCursor(IDBKeyRange.bound(rating - span, rating + span));
      r.onsuccess = () => { const c = r.result; if (c && out.length < limit) { out.push(c.value); c.continue(); } else res(out); };
      r.onerror = () => res(out);
    });
  } catch { return []; }
}
export async function clearPuzzles() {
  const d = await db();
  return new Promise(res => { const tx = d.transaction('puzzles', 'readwrite'); tx.objectStore('puzzles').clear(); tx.oncomplete = res; });
}
