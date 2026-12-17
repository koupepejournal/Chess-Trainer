import { S } from './store.js';
import { $, toast, notice } from './ui.js';
import { mountPuzzles } from './puzzles.js';
import { mountReview } from './review.js';
import { mountStats } from './stats.js';
import { mountHome } from './home.js';
import './sync.js';
import { applyAppearance, openSettings } from './appearance.js';

applyAppearance();
$('#gear').onclick = openSettings;

const views = { home: $('#v-home'), puzzles: $('#v-puzzles'), review: $('#v-review'), stats: $('#v-stats') };
const review = mountReview(views.review, { playPuzzles: (list, title) => { puzzles.playSet(list, title); route('puzzles'); } });
const puzzles = mountPuzzles(views.puzzles, { openAnalysis: (line, title) => { route('review'); review.openLine(line, title); } });
const stats = mountStats(views.stats, { openGame: id => { route('review'); review.openSaved(id); } });
const home = mountHome(views.home, {
  go: route,
  startPuzzles(mode) {
    const m = { rated: 'rated', rush: 'rush', 'review-missed': 'review', mine: 'mine' }[mode] || 'rated';
    const btn = views.puzzles.querySelector(`#pz-mode [data-m="${m}"]`);
    if (btn && !btn.classList.contains('on')) btn.click();   // pick the mode first, then show the screen
    route('puzzles');
  },
  openGame: id => { route('review'); review.openSaved(id); },
});
const api = { home, puzzles, review, stats };

function route(name) {
  if (!views[name]) name = 'home';
  for (const [k, el] of Object.entries(views)) el.hidden = k !== name;
  document.querySelectorAll('header nav a').forEach(a => a.classList.toggle('on', a.hash === '#' + name));
  if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
  api[name].show?.();
}
addEventListener('hashchange', () => route(location.hash.slice(1)));
const rating = () => { $('#rating').textContent = S.rating; };
// another device's progress arrived: refresh what's on screen
document.addEventListener('synced', () => { rating(); const v = Object.keys(views).find(k => !views[k].hidden); api[v]?.show?.(); });
document.addEventListener('rating', rating);
rating();
route(location.hash.slice(1) || 'home');

// ---- installable app ---------------------------------------------------------
// The service worker keeps the app on the device (instant start, works offline). Browsers only allow
// it on https:// addresses and on localhost, so it's skipped when the page is opened over plain http.
// Updates: the app asks for a new version every time it is opened or brought back to the front (an
// installed app resumed from the app switcher is not reloaded, so the browser would not check by itself).
// A new version that arrives while the app is starting up is applied straight away; later, a bar offers it.
// Phones: never zoom the page. Zooming gets in the way of playing (and the board blocks pinching back out).
// iPhone ignores the viewport setting, so also block its pinch gesture and the double-tap zoom here.
for (const g of ['gesturestart', 'gesturechange']) document.addEventListener(g, e => e.preventDefault());
document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
let lastTap = 0;
document.addEventListener('touchend', e => {
  const now = e.timeStamp, quick = now - lastTap < 350;
  lastTap = now;
  if (!quick || e.touches.length || e.changedTouches.length !== 1) return;
  const t = e.target;
  if (t.closest?.('input, textarea, select, [contenteditable]')) return;
  e.preventDefault();                               // stops the zoom (and the browser's own click)...
  if (!t.closest?.('.board')) t.click?.();          // ...so click buttons ourselves; the board uses its own touch handling
}, { passive: false });

// ask the browser not to clear this app's storage (progress, sync key) when the phone is short of space
navigator.storage?.persist?.().catch(() => {});

if ('serviceWorker' in navigator && isSecureContext) {
  const opened = performance.now();
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  const check = () => navigator.serviceWorker.getRegistration().then(r => r?.update()).catch(() => {});
  navigator.serviceWorker.register('sw.js').then(check).catch(e => console.warn('service worker', e));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    if (performance.now() - opened < 20000 || document.visibilityState === 'hidden' || window.__updateNow) { reloading = true; location.reload(); }
    else notice('A new version of the app is ready.', 'Reload', () => location.reload());
  });
}
// ask the browser not to clear saved progress when the phone is low on space
navigator.storage?.persist?.().catch(() => {});

let installEvent = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; installUI(); });
addEventListener('appinstalled', () => { installEvent = null; installUI(); toast('Installed. Open it from your home screen.'); });
function installUI() {
  const el = $('#install');
  if (!el) return;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (standalone) { el.hidden = true; return; }
  el.hidden = false;
  if (installEvent) {
    el.innerHTML = '<button class="primary" id="install-btn">Install app</button><span>Adds it to your home screen and works offline.</span>';
    $('#install-btn').onclick = async () => { installEvent.prompt(); await installEvent.userChoice.catch(() => {}); installEvent = null; installUI(); };
  } else if (!isSecureContext) {
    el.innerHTML = '<span>To install this as an app, open it from an https:// address. See “Use it on your phone” in the README.</span>';
  } else if (ios) {
    el.innerHTML = '<span>To install: tap <b>Share</b> <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true"><path d="M7 1v9M3.5 4.5 7 1l3.5 3.5M2 7v8h10V7" fill="none" stroke="currentColor" stroke-width="1.6"/></svg> in Safari, then <b>Add to Home Screen</b>.</span>';
  } else el.hidden = true;
}
document.addEventListener('home-rendered', installUI);
installUI();
