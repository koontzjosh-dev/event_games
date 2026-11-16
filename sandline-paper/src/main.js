// App shell: screens, HUD, persistence of bests/ghosts, and the rAF loop.

import { Renderer } from './render/renderer.js';
import { Input } from './core/input.js';
import { Game } from './game/game.js';
import { EndlessMode, TimedMode, DemoMode } from './game/modes.js';
import { LEVELS } from './game/levels.js';
import { Store } from './game/storage.js';
import { GhostPlayer } from './game/ghost.js';
import { UNITS_PER_METER } from './config.js';
import { AudioEngine } from './audio/audio.js';
import { Stats, Rider, cleanName, nameCheck } from './net/stats.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const renderer = new Renderer(canvas);
const input = new Input(canvas);
const audio = new AudioEngine();
const isTouch = matchMedia('(pointer: coarse)').matches;
const portraitPhone = matchMedia('(orientation: portrait) and (pointer: coarse) and (max-width: 820px)');

// Browsers only start audio after a user gesture: unlock on the first one.
for (const type of ['pointerdown', 'touchend', 'keydown']) {
  window.addEventListener(type, () => audio.unlock(), { capture: true, passive: true });
}

const screens = { menu: $('menu'), pause: $('pause'), results: $('results') };
const hud = {
  root: $('hud'), score: $('hud-score'), sub: $('hud-sub'), combo: $('hud-combo'),
  timer: $('hud-timer'), ghost: $('hud-ghost'),
};

let game = null;
let makeMode = null; // factory for "ride again"

const fmt = (n) => Math.round(n).toLocaleString();
const fmtTime = (s) => {
  const m = Math.floor(s / 60), r = s - m * 60;
  return `${m}:${r.toFixed(1).padStart(4, '0')}`;
};

function show(name) {
  for (const [k, el] of Object.entries(screens)) el.classList.toggle('hidden', k !== name);
}

// ------------------------------------------------------------------- menu

function buildMenu() {
  const eb = Store.getBest('endless');
  $('endless-best').textContent = eb ? `Best ${fmt(eb.score)} · ${fmt(eb.meters)} m` : 'No runs yet';

  const list = $('level-list');
  list.innerHTML = '';
  for (const level of LEVELS) {
    const best = Store.getBest(`level.${level.id}`);
    const hasGhost = GhostPlayer.isValid(Store.getGhost(level.id));
    const raceGhost = Store.getSetting(`ghost.${level.id}`, true);

    const wrap = document.createElement('div');
    wrap.className = 'level';
    wrap.innerHTML = `
      <button class="card">
        <span class="level-row"><span class="card-title"></span><span class="level-time">${level.duration}s</span></span>
        <span class="card-meta"></span>
      </button>
      <label class="ghost-toggle ${hasGhost ? '' : 'disabled'}" title="${hasGhost ? 'Race your best run' : 'Finish a run to unlock your ghost'}">
        Ghost <input type="checkbox" ${hasGhost && raceGhost ? 'checked' : ''} ${hasGhost ? '' : 'disabled'} /><span class="switch"></span>
      </label>`;
    wrap.querySelector('.card-title').textContent = level.name;
    wrap.querySelector('.card-meta').textContent = best ? `Best ${fmt(best.score)}` : level.blurb;
    const toggle = wrap.querySelector('input');
    toggle.addEventListener('change', () => Store.setSetting(`ghost.${level.id}`, toggle.checked));
    // Ghost is read when each run starts, so "Ride again" races the newest best.
    wrap.querySelector('.card').addEventListener('click', () =>
      startRun(() => {
        const race = Store.getSetting(`ghost.${level.id}`, true);
        return new TimedMode(level, { ghostData: race ? Store.getGhost(level.id) : null });
      }),
    );
    list.appendChild(wrap);
  }
}

$('btn-endless').addEventListener('click', () => startRun(() => new EndlessMode()));

// Controls guide speaks the device's language.
if (!isTouch) {
  document.querySelector('.k-press').textContent = 'Space / click';
  document.querySelector('.k-hold').textContent = 'Hold in the air';
}

// ---------------------------------------------------- rider name + stats

Rider.init();
Stats.init({ isTouch });
Stats.track('open');
const attempts = {};

function syncName() {
  const pn = $('pname');
  if (document.activeElement !== pn) pn.value = Rider.d.name;
  pn.placeholder = Rider.d.auto;
}
function commitName() {
  const pn = $('pname'), note = $('pname-note');
  const v = cleanName(pn.value);
  if (v) {
    const r = nameCheck(v);
    if (!r.ok) {
      pn.value = '';
      Rider.d.name = '';
      Rider.save();
      note.textContent = r.reason === 'contact' ? 'No phone numbers or links in names, please.' : 'Let’s pick a different name.';
      syncName();
      return;
    }
  }
  note.textContent = '';
  if (v !== Rider.d.name) {
    Rider.d.name = v;
    Rider.save();
    Stats.track('name');
  }
  syncName();
}
$('pname').addEventListener('change', commitName);
$('pname').addEventListener('blur', commitName);
$('pname').addEventListener('keydown', (e) => {
  e.stopPropagation(); // typing here never pauses/jumps
  if (e.key === 'Enter') { commitName(); $('pname').blur(); }
});
$('reroll').addEventListener('click', () => { Rider.reroll(); $('pname-note').textContent = ''; syncName(); });
syncName();

// Results screen: top 5 for this course, with your new score slotted in right
// away (the Sheet caches for ~30 s).
let topReq = 0;
async function showTop(mode, myScore) {
  const req = ++topReq, list = $('res-top-list');
  $('res-top-t').textContent = mode.title;
  list.innerHTML = '<li class="dim">Loading…</li>';
  let top;
  try { top = await Stats.top(mode.code, 5); } catch { top = null; }
  if (req !== topReq) return;
  if (!top) {
    list.innerHTML = `<li class="dim">Leaderboard offline.${Stats.on ? ' Your score is saved and will upload later.' : ''}</li>`;
    return;
  }
  const me = Rider.pid().slice(0, 4), mine = top.find((x) => x.pid === me);
  if (Stats.on && myScore > 0 && (!mine || myScore > mine.score)) {
    top = top.filter((x) => x.pid !== me);
    top.push({ name: Rider.display(), pid: me, score: myScore });
    top.sort((a, b) => b.score - a.score);
    top = top.slice(0, 5);
  }
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  list.innerHTML = top.length
    ? top.map((x, i) => `<li class="${x.pid === me ? 'me' : ''}"><span>${i + 1}</span><span>${esc(x.name)}</span><span>${fmt(x.score)}</span></li>`).join('')
    : '<li class="dim">No scores yet. Be the first!</li>';
  if (!Stats.on) list.insertAdjacentHTML('beforeend', '<li class="dim">Test build: scores from here aren’t posted.</li>');
}

// When served with `serve.py --lan`, show the address to open on a phone.
if (!isTouch && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
  fetch('lan.json').then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d?.url) return;
    const el = $('lan-card');
    el.innerHTML = 'Play on your phone (same Wi-Fi):<br><b></b>';
    el.querySelector('b').textContent = d.url;
    el.classList.remove('hidden');
  }).catch(() => {});
}

// ------------------------------------------------------------------ sound

function syncToggles() {
  const set = (sel, on) => {
    for (const el of document.querySelectorAll(sel)) {
      el.classList.toggle('off', !on);
      el.setAttribute('aria-pressed', String(on));
      el.querySelector('.state').textContent = on ? 'On' : 'Off';
    }
  };
  set('.toggle-music', audio.musicOn);
  set('.toggle-sfx', audio.sfxOn);
}
for (const el of document.querySelectorAll('.toggle-music')) el.addEventListener('click', () => { audio.setMusic(!audio.musicOn); syncToggles(); });
for (const el of document.querySelectorAll('.toggle-sfx')) el.addEventListener('click', () => { audio.setSfx(!audio.sfxOn); syncToggles(); });
syncToggles();
document.addEventListener('click', (e) => {
  if (e.target.closest('button, .ghost-toggle')) audio.play('ui', { jitter: 0 });
});

// ------------------------------------------------------------------- runs

function startDemo() {
  trackQuit();
  input.active = false;
  hud.root.classList.add('hidden');
  audio.setPaused(false);
  game = new Game({ mode: new DemoMode(), renderer, audio });
  buildMenu();
  show('menu');
}

function trackQuit() {
  if (game && game.mode.kind !== 'demo' && game.state !== 'over') Stats.track('quit', { level: game.mode.code, secs: Math.round(game.time) });
}

function startRun(factory) {
  trackQuit();
  makeMode = factory;
  if (isTouch && fsWanted) enterFull();
  audio.setPaused(false);
  document.activeElement?.blur();
  show(null);
  hud.root.classList.remove('hidden');
  input.reset();
  input.active = true;
  game = new Game({ mode: factory(), input, renderer, audio, onFinish: onFinish });
  const code = game.mode.code;
  attempts[code] = (attempts[code] || 0) + 1;
  Stats.track('start', { level: code, attempt: attempts[code] });
}

// ------------------------------------------------------------ full screen
//
// Browsers only enter full screen from a tap, so on phones turning to
// landscape "arms" it and the next tap anywhere goes full screen (then locks
// landscape on Android). Turning it off in the menu stops that. iPhone Safari
// has no full-screen API: the switch is hidden there and nothing is attempted
// ("Add to Home Screen" gives a full-screen app instead).

const docEl = document.documentElement;
const fsSupported = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
  !!(docEl.requestFullscreen || docEl.webkitRequestFullscreen);
const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
const landscape = matchMedia('(orientation: landscape)');
let fsWanted = Store.getSetting('fullscreen', true);
let fsArmed = isTouch && landscape.matches; // first tap after load in landscape

let fsAsked = 0;
function enterFull() {
  if (!fsSupported || isFull() || performance.now() - fsAsked < 1000) return;
  fsAsked = performance.now();
  try {
    const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
    Promise.resolve(req.call(docEl, { navigationUI: 'hide' }))
      .then(() => { if (isTouch) return screen.orientation?.lock?.('landscape'); })
      .catch(() => {});
  } catch { /* never let full screen get in the way of playing */ }
}
function exitFull() {
  try {
    const ex = document.exitFullscreen || document.webkitExitFullscreen;
    if (ex && isFull()) Promise.resolve(ex.call(document)).catch(() => {});
  } catch { /* ignore */ }
}

function syncFull() {
  const on = isFull();
  for (const el of document.querySelectorAll('.toggle-full')) {
    el.classList.toggle('hidden', !fsSupported);
    el.classList.toggle('off', !on);
    el.setAttribute('aria-pressed', String(on));
    el.querySelector('.state').textContent = on ? 'On' : 'Off';
  }
}
for (const el of document.querySelectorAll('.toggle-full')) {
  el.addEventListener('click', () => {
    fsArmed = false;
    if (isFull()) { fsWanted = false; exitFull(); } else { fsWanted = true; enterFull(); }
    Store.setSetting('fullscreen', fsWanted);
  });
}
document.addEventListener('fullscreenchange', syncFull);
document.addEventListener('webkitfullscreenchange', syncFull);
syncFull();

// Rotating a phone to landscape arms full screen for the next tap.
landscape.addEventListener('change', (e) => { fsArmed = isTouch && e.matches; });
window.addEventListener('pointerup', (e) => {
  if (!fsArmed || !fsWanted || e.pointerType === 'mouse' || !landscape.matches) return;
  if (e.target.closest?.('.toggle-full, input')) return; // the switch handles itself; don't fight the keyboard
  fsArmed = false;
  enterFull();
}, { capture: true });

portraitPhone.addEventListener('change', (e) => {
  if (e.matches) pause(true);
  setTimeout(() => renderer.resize(), 250);
});
window.addEventListener('orientationchange', () => setTimeout(() => renderer.resize(), 250));

function onFinish(summary) {
  input.active = false;
  const mode = summary.mode;
  if (mode.kind === 'timed') audio.play('finish');
  Stats.track('end', {
    level: mode.code, win: 1, score: summary.score, secs: summary.secs,
    special: summary.meters, stars: summary.maxCombo, shots: summary.crashes,
  });
  showTop(mode, summary.score);
  const prev = Store.getBest(mode.key);
  const isBest = !prev || summary.score > prev.score;
  if (isBest) Store.setBest(mode.key, { score: summary.score, meters: summary.meters, date: Date.now() });
  if (isBest && summary.ghost) Store.setGhost(mode.level.id, summary.ghost);

  $('res-kicker').textContent = mode.kind === 'timed' ? `${mode.title} · ${mode.duration}s` : 'Endless';
  $('res-score').textContent = fmt(summary.score);
  $('res-badge').classList.toggle('hidden', !isBest || !prev);
  let vs = '';
  if (prev && !isBest) vs = `Best ${fmt(prev.score)} · ${fmt(prev.score - summary.score)} short`;
  else if (prev && isBest) vs = `Previous best ${fmt(prev.score)}`;
  else if (mode.kind === 'timed') vs = 'Ghost saved. Race it next time.';
  $('res-vs').textContent = vs;
  $('res-dist').textContent = `${fmt(summary.meters)} m`;
  $('res-coins').textContent = fmt(summary.coins);
  $('res-combo').textContent = summary.maxCombo ? `×${summary.maxCombo}` : '–';
  $('res-trick').textContent = summary.bestTrick ? summary.bestTrick.name : '–';

  // Let the crash / final moment breathe before the panel appears.
  setTimeout(() => {
    hud.root.classList.add('hidden');
    show('results');
  }, mode.kind === 'endless' ? 250 : 600);
}

function pause(on) {
  if (!game || game.mode.kind === 'demo' || game.state === 'over') return;
  game.paused = on;
  audio.setPaused(on);
  input.active = !on;
  input.reset();
  show(on ? 'pause' : null);
}

$('btn-pause').addEventListener('click', (e) => { e.stopPropagation(); pause(true); });
$('btn-pause').addEventListener('pointerdown', (e) => e.stopPropagation());
$('btn-resume').addEventListener('click', () => pause(false));
$('btn-restart').addEventListener('click', () => startRun(makeMode));
$('btn-quit').addEventListener('click', startDemo);
$('btn-retry').addEventListener('click', () => startRun(makeMode));
$('btn-menu').addEventListener('click', startDemo);

window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (game?.paused) pause(false);
    else pause(true);
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(true); });
document.addEventListener('gesturestart', (e) => e.preventDefault());

// -------------------------------------------------------------------- HUD

const last = {};
function setText(el, key, value) {
  if (last[key] !== value) {
    last[key] = value;
    el.textContent = value;
  }
}

// Coaching for the first runs: "tap to jump", then "hold to flip".
const hintEl = $('hint');
let tutorial = Store.getSetting('tutorial', 0); // 0 = never jumped, 1 = never flipped, 2 = done
function updateHint() {
  let text = '';
  if (game && game.mode.kind !== 'demo' && game.state === 'running' && !game.paused && tutorial < 2) {
    if (tutorial === 0 && game.jumps > 0) Store.setSetting('tutorial', (tutorial = 1));
    if (tutorial === 1 && game.flipsLanded > 0) Store.setSetting('tutorial', (tutorial = 2));
    const p = game.player;
    if (tutorial === 0 && game.time < 30) text = isTouch ? 'Tap anywhere to jump' : 'Press Space or click to jump';
    else if (tutorial === 1 && game.time < 45 && p.alive) text = isTouch ? 'Jump, then keep holding to backflip' : 'Jump, then keep holding to backflip';
  }
  if (last.hint !== text) {
    last.hint = text;
    if (text) hintEl.textContent = text;
    hintEl.classList.toggle('on', !!text);
  }
}

function updateHud() {
  updateHint();
  if (!game || game.mode.kind === 'demo') return;
  const m = game.mode, sc = game.scoring;
  setText(hud.score, 'score', fmt(game.score));
  setText(hud.sub, 'sub', `${fmt(game.meters)} m · ${sc.coins} coins`);
  const comboOn = sc.combo >= 2;
  hud.combo.classList.toggle('on', comboOn);
  if (comboOn) setText(hud.combo, 'combo', `×${sc.multiplier} COMBO`);

  if (m.kind === 'timed') {
    setText(hud.timer, 'timer', fmtTime(m.timeLeft));
    hud.timer.classList.toggle('warn', m.timeLeft <= 10 && m.timeLeft > 0);
  } else setText(hud.timer, 'timer', '');

  if (game.ghost && game.ghostState && game.state !== 'countdown') {
    const dm = Math.round((game.player.x - game.ghostState.x) / UNITS_PER_METER);
    const ds = game.score - game.ghostState.score;
    const cls = ds >= 0 ? 'up' : 'down';
    const html = `vs best <span class="${cls}">${ds >= 0 ? '+' : '−'}${fmt(Math.abs(ds))}</span> · ${dm >= 0 ? '+' : '−'}${Math.abs(dm)} m`;
    if (last.ghost !== html) { last.ghost = html; hud.ghost.innerHTML = html; }
  } else setText(hud.ghost, 'ghostTxt', '');
}

// ------------------------------------------------------------------- loop

let prevT = performance.now();
function loop(t) {
  const dt = Math.min(0.1, (t - prevT) / 1000);
  prevT = t;
  if (game) game.frame(dt);
  updateHud();
  requestAnimationFrame(loop);
}

startDemo();
requestAnimationFrame(loop);

// Handy for debugging in the console.
window.__sandline = { get game() { return game; }, renderer, audio, Stats, Rider };
