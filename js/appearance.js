// Board colours, piece sets, sound and coordinates. Opened from the gear button in the header.
import { S, save } from './store.js';
import { $, esc } from './ui.js';
import { play, soundInfo } from './sound.js';

export const BOARDS = {
  wood: ['Wood', '#ecd8b4', '#b38157'],
  green: ['Green', '#eeeed2', '#769656'],
  blue: ['Blue', '#dee3e6', '#8ca2ad'],
  slate: ['Slate', '#d9dde3', '#6f7e8f'],
  purple: ['Purple', '#ece4f4', '#8e72b8'],
  coral: ['Coral', '#f6e3d8', '#cf7f68'],
  olive: ['Olive', '#e8e6c8', '#9a9a5a'],
  ice: ['Ice', '#eef5fb', '#93b6d3'],
  night: ['Night', '#8d97a5', '#4a5463'],
  sand: ['Sand', '#f3e9d2', '#c9a66b'],
};
export const PIECES = {
  cburnett: 'Classic', merida: 'Merida', alpha: 'Alpha', california: 'California', cardinal: 'Cardinal',
  staunty: 'Staunty', maestro: 'Maestro', tatiana: 'Tatiana', chessnut: 'Chessnut', companion: 'Companion', pixel: 'Pixel',
};

const get = (k, d) => S.settings[k] ?? d;
export function boardColors() {
  const b = get('board', 'wood');
  if (b === 'custom') return [get('customLight', '#f0e6d0'), get('customDark', '#7a9a6a')];
  return (BOARDS[b] || BOARDS.wood).slice(1);
}

export function applyAppearance() {
  const [l, d] = boardColors();
  const r = document.documentElement.style;
  r.setProperty('--sq-l', l);
  r.setProperty('--sq-d', d);
  document.dispatchEvent(new CustomEvent('appearance'));
}

export function openSettings() {
  let dlg = $('#settings');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'settings';
    document.body.appendChild(dlg);
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); }); // click outside closes
  }
  const mini = (l, d) => `<span class="mini">${[l, d, d, l].map(c => `<i style="background:${c}"></i>`).join('')}</span>`;
  const render = () => {
    const board = get('board', 'wood'), pieces = get('pieces', 'cburnett');
    dlg.innerHTML = `
      <div class="dlg-head"><h2>Board &amp; sound</h2><button class="ghost-btn" id="set-close" aria-label="Close">✕</button></div>
      <h3>Board colours</h3>
      <div class="swatches">${Object.entries(BOARDS).map(([k, [n, l, d]]) =>
        `<button class="sw-b ${board === k ? 'on' : ''}" data-board="${k}">${mini(l, d)}<span>${n}</span></button>`).join('')}
        <button class="sw-b ${board === 'custom' ? 'on' : ''}" data-board="custom">${mini(get('customLight', '#f0e6d0'), get('customDark', '#7a9a6a'))}<span>Custom</span></button></div>
      <div class="custom" ${board === 'custom' ? '' : 'hidden'}>
        <label>Light squares <input type="color" id="set-cl" value="${esc(get('customLight', '#f0e6d0'))}"></label>
        <label>Dark squares <input type="color" id="set-cd" value="${esc(get('customDark', '#7a9a6a'))}"></label>
      </div>
      <h3>Pieces</h3>
      <div class="swatches pieces">${Object.entries(PIECES).map(([k, n]) =>
        `<button class="sw-p ${pieces === k ? 'on' : ''}" data-pieces="${k}"><span class="pv2" style="background:${boardColors()[0]}"><img src="pieces/${k}/wN.svg" alt=""><img src="pieces/${k}/bQ.svg" alt=""></span><span>${n}</span></button>`).join('')}</div>
      <h3>Sound &amp; display</h3>
      <div class="setrow"><label class="sw"><input type="checkbox" id="set-snd" ${get('sound', true) ? 'checked' : ''}> Move sounds</label>
        <input type="range" id="set-vol" min="0" max="1" step="0.05" value="${get('volume', 0.7)}" aria-label="Volume">
        <button class="ghost-btn" id="set-test">Test</button></div>
      <div class="setrow"><span class="small" id="set-sinfo"></span></div>
      <div class="setrow"><label class="small">Piece animation <select id="set-anim">${[[0, 'Off'], [120, 'Fast'], [200, 'Normal'], [320, 'Slow']].map(([v, n]) =>
        `<option value="${v}" ${get('animation', 200) === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
      <div class="setrow"><label class="sw"><input type="checkbox" id="set-coords" ${get('coords', true) ? 'checked' : ''}> Show coordinates</label></div>
      <h3>App</h3>
      <div class="setrow"><span class="small" id="set-ver">Version …</span><button class="ghost-btn" id="set-upd">Check for updates</button></div>
      <p class="small">Right-click and drag on the board to draw arrows; right-click a square to circle it. Hold Shift, Alt or Ctrl for other colours. Left-click clears them.</p>`;
    $('#set-close', dlg).onclick = () => dlg.close();
    dlg.querySelectorAll('[data-board]').forEach(b => b.onclick = () => { S.settings.board = b.dataset.board; save(); applyAppearance(); render(); });
    dlg.querySelectorAll('[data-pieces]').forEach(b => b.onclick = () => { S.settings.pieces = b.dataset.pieces; save(); applyAppearance(); render(); });
    const col = (id, key) => $(id, dlg).addEventListener('input', e => { S.settings[key] = e.target.value; save(); applyAppearance(); });
    col('#set-cl', 'customLight'); col('#set-cd', 'customDark');
    $('#set-cl', dlg).addEventListener('change', render); $('#set-cd', dlg).addEventListener('change', render);
    $('#set-snd', dlg).onchange = e => { S.settings.sound = e.target.checked; save(); if (e.target.checked) play('move'); };
    $('#set-vol', dlg).oninput = e => { S.settings.volume = +e.target.value; save(); };
    $('#set-vol', dlg).onchange = () => play('capture');
    const sinfo = () => { $('#set-sinfo', dlg).textContent = 'Sound: ' + soundInfo(); };
    sinfo(); setTimeout(sinfo, 600);
    $('#set-test', dlg).onclick = () => { setTimeout(sinfo, 400); return [['move'], ['move', { mine: false }], ['capture'], ['castle'], ['check'], ['promote']].forEach(([k, o], i) => setTimeout(() => play(k, o), i * 450)); };
    // version = the name of the offline copy the app is running from
    caches?.keys?.().then(k => { const v = k.find(x => x.startsWith('chesstrainer-')); $('#set-ver', dlg).textContent = (v ? 'Version ' + v.slice(13, 20) : 'Version: not installed (running online only)') + ' · ' + location.host; }).catch(() => {});
    $('#set-upd', dlg).onclick = async e => {
      const b = e.target;
      const reg = await navigator.serviceWorker?.getRegistration?.();
      if (!reg) { b.textContent = 'Updates are automatic here'; return; }
      b.textContent = 'Checking…'; b.disabled = true;
      window.__updateNow = true;                 // if a new version takes over, reload straight away
      try { await reg.update(); } catch { /* offline */ }
      setTimeout(() => {
        if (!reg.installing && !reg.waiting) { b.textContent = navigator.onLine === false ? 'Offline, try later' : 'You have the latest version'; window.__updateNow = false; }
        else b.textContent = 'Updating…';
      }, 2500);
    };
    $('#set-anim', dlg).onchange = e => { S.settings.animation = +e.target.value; save(); };
    $('#set-coords', dlg).onchange = e => { S.settings.coords = e.target.checked; save(); applyAppearance(); };
  };
  render();
  dlg.showModal();
}
