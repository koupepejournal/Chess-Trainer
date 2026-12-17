// Sync between devices through a private (secret) GitHub Gist.
// Every device holding the same GitHub token reads the gist, merges it with its own progress and writes
// the result back, so solving puzzles on two devices (even offline) never loses anything.
import { S, onSave, replaceAll } from './store.js';

const CFG = 'chesstrainer.sync';             // kept apart from progress, so it's never in a backup file
const DESC = 'Chess trainer sync';
const FILE = 'chess-trainer-sync.txt';
const API = 'https://api.github.com';

let cfg = load();
let timer = null, busy = null, applying = false;
export const status = { state: cfg ? 'idle' : 'off', at: cfg?.last || 0, error: '' };

function load() { try { return JSON.parse(localStorage.getItem(CFG)); } catch { return null; } }
function store() { try { if (cfg) localStorage.setItem(CFG, JSON.stringify(cfg)); else localStorage.removeItem(CFG); } catch { /* ignore */ } }
const emit = () => document.dispatchEvent(new CustomEvent('sync-status'));
export const connected = () => !!cfg;

// ---------------------------------------------------------------- merge
const logKey = l => l.t + '|' + l.id;
export function merge(a, b) {
  b = { log: [], ratingHistory: [], attempts: {}, mine: [], games: [], rushBest: {}, rating: 1200, plays: 0, resetAt: 0, ...b };
  const reset = Math.max(a.resetAt || 0, b.resetAt || 0);
  // the side that saw the latest "reset everything" is the base; the other only adds what came after it
  const [base, other] = (b.resetAt || 0) > (a.resetAt || 0) ? [b, a] : [a, b];
  const fresh = x => (x.t ?? x.u ?? 0) >= reset;

  const baseKeys = new Set(base.log.map(logKey));
  const extra = other.log.filter(l => fresh(l) && !baseKeys.has(logKey(l)));
  const log = [...base.log.filter(fresh), ...extra].sort((x, y) => y.t - x.t).slice(0, 3000);

  // rating: the base's rating plus the changes from rated puzzles only the other device has counted
  const extraRated = extra.filter(l => l.rated);
  const rating = Math.max(100, base.rating + extraRated.reduce((s, l) => s + (l.delta || 0), 0));
  const plays = base.plays + extraRated.length;
  let ratingHistory = base.ratingHistory;
  if (extraRated.length) {   // rebuild the rating line from the merged history of rated puzzles
    const rated = log.filter(l => l.rated).reverse();
    let r = rating - rated.reduce((s, l) => s + (l.delta || 0), 0);
    ratingHistory = rated.map(l => [l.t, (r = Math.max(100, r + (l.delta || 0)))]).slice(-2000);
  }

  const attempts = {};
  for (const src of [other.attempts, base.attempts]) for (const [id, x] of Object.entries(src || {})) {
    if (!fresh(x) || (x.box < 0 && Date.now() - (x.u || 0) > 120 * 864e5)) continue;   // drop markers after 4 months
    if (!attempts[id] || (x.u || 0) >= (attempts[id].u || 0)) attempts[id] = x;
  }
  const byId = (lists, pick) => {
    const m = new Map();
    for (const x of lists.flat()) if (fresh(x)) { const y = m.get(x.id); m.set(x.id, y ? pick(y, x) : x); }
    return [...m.values()];
  };
  const mine = byId([base.mine || [], other.mine || []], y => y);
  const games = byId([base.games || [], other.games || []], (y, x) => ((x.t || 0) > (y.t || 0) ? x : y))
    .sort((x, y) => (y.t || 0) - (x.t || 0)).slice(0, 200);
  const rushBest = { ...base.rushBest };
  if ((a.resetAt || 0) === (b.resetAt || 0)) for (const [k, v] of Object.entries(other.rushBest || {})) rushBest[k] = Math.max(rushBest[k] || 0, v);

  // appearance and sound stay per device; usernames are filled in from the other device if missing
  const settings = { ...a.settings };
  for (const k of ['chesscom', 'lichess']) if (!settings[k] && b.settings?.[k]) settings[k] = b.settings[k];

  return { ...a, rating, plays, ratingHistory, log, attempts, mine, games, rushBest, settings, resetAt: reset };
}
const synced = x => JSON.stringify({ ...x, settings: undefined });

// ---------------------------------------------------------------- encoding (gzip + base64 keeps big histories small)
async function encode(obj) {
  const json = JSON.stringify(obj);
  if (typeof CompressionStream === 'undefined') return 'json:' + json;
  const buf = await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  let bin = ''; const u = new Uint8Array(buf);
  for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return 'gz:' + btoa(bin);
}
async function decode(text) {
  if (!text) return null;
  if (text.startsWith('json:')) return JSON.parse(text.slice(5));
  const bin = atob(text.slice(3)), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return JSON.parse(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}

// ---------------------------------------------------------------- GitHub
async function gh(path, opts = {}, token = cfg?.token) {
  const r = await fetch(API + path, { ...opts, headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) }, cache: 'no-store' });
  if (r.status === 401) throw new Error('GitHub rejected the token. It may have expired or been deleted.');
  if (r.status === 404) throw Object.assign(new Error('Sync file not found'), { notFound: true });
  if (!r.ok) throw new Error('GitHub answered ' + r.status);
  return r.status === 204 ? null : r.json();
}

// find this account's sync gist, or create it
async function findOrCreate(token) {
  let gistId = null;
  for (let page = 1; page <= 5 && !gistId; page++) {
    const list = await gh(`/gists?per_page=100&page=${page}`, {}, token);
    gistId = list.find(g => g.description === DESC && g.files[FILE])?.id;
    if (list.length < 100) break;
  }
  if (!gistId) {
    const g = await gh('/gists', { method: 'POST', body: JSON.stringify({ description: DESC, public: false, files: { [FILE]: { content: await encode(S) } } }) }, token);
    gistId = g.id;
  }
  return gistId;
}

export async function connect(token) {
  token = token.trim();
  const user = await gh('/user', {}, token);
  const gistId = await findOrCreate(token);
  cfg = { token, gistId, user: user.login, last: 0 };
  store();
  await syncNow();
  return user.login;
}

export function disconnect() { cfg = null; store(); status.state = 'off'; status.error = ''; emit(); }
export const account = () => cfg?.user || '';

export function syncNow() {
  if (!cfg) return Promise.resolve();
  if (busy) { busy.again = true; return busy.p; }
  busy = { again: false };
  busy.p = (async () => {
    do {
      busy.again = false;
      status.state = 'syncing'; emit();
      try {
        const g = await gh('/gists/' + cfg.gistId);
        const f = g.files[FILE];
        const text = f?.truncated ? await fetch(f.raw_url, { cache: 'no-store' }).then(r => r.text()) : f?.content;
        const remote = await decode(text);
        // merge with progress as it is right now (no await between here and replaceAll)
        const merged = remote ? merge(S, remote) : S;
        if (synced(merged) !== synced(S)) {
          applying = true; replaceAll(merged); applying = false;
          document.dispatchEvent(new CustomEvent('synced'));
        }
        if (!remote || synced(merged) !== synced(remote)) {
          await gh('/gists/' + cfg.gistId, { method: 'PATCH', body: JSON.stringify({ files: { [FILE]: { content: await encode(S) } } }) });
        }
        cfg.last = Date.now(); store();
        status.state = 'ok'; status.at = cfg.last; status.error = '';
      } catch (e) {
        status.state = 'error'; status.error = navigator.onLine === false ? 'Offline. Will sync when back online.' : e.message;
        if (e.notFound && !busy.recreated) {   // the sync gist was deleted: make a new one and go again
          busy.recreated = true;
          try { cfg.gistId = await findOrCreate(cfg.token); store(); busy.again = true; } catch (e2) { status.error = e2.message; }
        }
      }
      emit();
    } while (busy.again);
    busy = null;
  })();
  return busy.p;
}

// after any change, sync a few seconds later (changes in quick succession go up together)
onSave(() => {
  if (!cfg || applying) return;
  clearTimeout(timer);
  timer = setTimeout(syncNow, 4000);
});
// pick up the other device's progress when coming back to the app
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
addEventListener('online', () => syncNow());
if (cfg) setTimeout(syncNow, 800);
