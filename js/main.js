import { S } from './store.js';
import { $, toast } from './ui.js';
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
if ('serviceWorker' in navigator && isSecureContext) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('service worker', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) toast('App updated. Restart it to use the new version.'); });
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
