// Online leaderboard + play stats: the same Google Sheet (Apps Script) as the
// Slingshot games and Critter Kart, no backend change. Game id 'sandline'.
// Backend: Event Games/Slingshot/base/backend/Code.gs
//
// Mapping onto the Sheet's columns:
//   level   1 = Endless, 2 = Golden Dunes, 3 = Ember Ridge, 4 = Moonlit Drift (levels.js `code`)
//   end     win=1, score = run score, secs = run time, special = metres,
//           stars = best combo, shots = crashes
//   events  open, name, start (level, attempt), end, quit
// The Sheet's leaderboard keeps each rider's best score per level (higher is better),
// and ignores scores above its MAX_SCORE (400,000).
//
// Riders: named riders are tracked by a hash of their name (same spot on any
// phone); unnamed riders by a random device id, shown with an auto name.
// Posting is off on localhost (dev) unless the URL has ?stats; ?test turns it off anywhere.

import NameFilter from './namefilter.js';

export const STATS = {
  endpoint: 'https://script.google.com/macros/s/AKfycbz3hC8h7GBVOdxbrVbQqtGk5qSY6XHyEmRoqYtrmfn3VXKYvr4rxbqqStQZpNvQEC8/exec',
  game: 'sandline-paper',
  version: 'sl-1',
};

const lsJ = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};

export const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f<>"`\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 18);
export const nameCheck = (n) => NameFilter.check(n);
const nameOK = (n) => NameFilter.check(n).ok;

function genName() {
  const A = ['Dusty', 'Sunny', 'Drifty', 'Breezy', 'Golden', 'Swift', 'Sandy', 'Lucky', 'Starry', 'Mellow'];
  const B = ['Fox', 'Hawk', 'Gecko', 'Hare', 'Camel', 'Owl', 'Lynx', 'Falcon', 'Coyote', 'Fennec'];
  const pick = (a) => a[(Math.random() * a.length) | 0];
  for (let k = 0; k < 20; k++) {
    const s = `${pick(A)} ${pick(B)} ${10 + ((Math.random() * 90) | 0)}`;
    if (nameOK(s)) return s;
  }
  return 'Sandy Fox 12';
}

// A short stable id for a name, so the same rider keeps one spot on the board on any phone.
const nameId = (n) => {
  let h = 2166136261;
  const s = n.toLowerCase();
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return 'n' + (h >>> 0).toString(36) + s.length.toString(36);
};

export const Rider = {
  d: null,
  init() {
    this.d = lsJ.get('sandline_rider') || {};
    if (!this.d.dev) this.d.dev = 'd' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    if (!this.d.auto || !nameOK(this.d.auto)) this.d.auto = genName();
    if (typeof this.d.name !== 'string' || (this.d.name && !nameOK(this.d.name))) this.d.name = '';
    this.save();
  },
  save() { lsJ.set('sandline_rider', this.d); },
  display() { return this.d.name || this.d.auto; },
  pid() { return this.d.name ? nameId(this.d.name) : this.d.dev; },
  reroll() { this.d.auto = genName(); this.d.name = ''; this.save(); },
};

// Tiny, offline-tolerant event queue (same pattern as the slingshot games): GET ?action=log&d=...
export const Stats = {
  q: [],
  sid: Math.random().toString(36).slice(2, 10),
  busy: false,
  wait: 0,
  on: false,
  isTouch: false,

  init({ isTouch = false } = {}) {
    const qs = location.search, local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    this.isTouch = isTouch;
    this.on = !!STATS.endpoint && !/[?&]test\b/.test(qs) && (!local || /[?&]stats\b/.test(qs));
    this.q = (lsJ.get('sandline_tq') || []).slice(-200);
    addEventListener('online', () => { this.wait = 0; this.flush(); });
    document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? this.flush(true) : this.flush()));
    if (this.q.length) setTimeout(() => this.flush(), 1500);
  },

  uid: () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8),

  track(type, data = {}) {
    if (!this.on) return;
    const ev = Object.assign({
      id: this.uid(), ts: Date.now(), type, game: STATS.game, v: STATS.version,
      pid: Rider.pid(), sid: this.sid, name: Rider.display(), named: Rider.d.name ? 1 : 0, touch: this.isTouch ? 1 : 0,
    }, data);
    this.q.push(ev);
    if (this.q.length > 200) this.q.splice(0, this.q.length - 200);
    lsJ.set('sandline_tq', this.q);
    clearTimeout(this.tm);
    this.tm = setTimeout(() => this.flush(), type === 'end' || type === 'open' ? 0 : 1500);
  },

  url(batch) {
    const e = STATS.endpoint;
    return e + (e.includes('?') ? '&' : '?') + 'action=log&d=' + encodeURIComponent(JSON.stringify({ events: batch }));
  },

  async flush(leaving) {
    if (!this.on || !this.q.length || this.busy) return;
    if (navigator.onLine === false) return;
    let n = Math.min(10, this.q.length);
    while (n > 1 && this.url(this.q.slice(0, n)).length > 6000) n--;
    const batch = this.q.slice(0, n), u = this.url(batch);
    if (leaving) {
      try { fetch(u, { credentials: 'omit', keepalive: true, cache: 'no-store' }); } catch { /* stays queued */ }
      return;
    }
    this.busy = true;
    try {
      const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 15000);
      const res = await fetch(u, { credentials: 'omit', cache: 'no-store', redirect: 'follow', signal: ctl.signal });
      clearTimeout(to);
      const j = await res.json();
      if (!j || !j.ok) throw new Error('bad reply');
      const sent = new Set(batch.map((ev) => ev.id));
      this.q = this.q.filter((ev) => !sent.has(ev.id));
      lsJ.set('sandline_tq', this.q);
      this.wait = 0;
    } catch {
      this.wait = Math.min(60000, (this.wait || 2500) * 2);
      setTimeout(() => this.flush(), this.wait);
    }
    this.busy = false;
    if (this.q.length && !this.wait) setTimeout(() => this.flush(), 300);
  },

  /** Top scores for one level (highest first). Reading works even when posting is off. */
  async top(level, limit = 5) {
    if (!STATS.endpoint) return null;
    const u = STATS.endpoint + '?' + new URLSearchParams({ action: 'leaderboard', game: STATS.game, level, limit });
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 12000);
    const r = await fetch(u, { credentials: 'omit', cache: 'no-store', signal: ctl.signal });
    clearTimeout(to);
    const j = await r.json();
    return (j.top || []).map((x) => ({ name: x.name, pid: x.pid, score: Number(x.score) || 0 })).filter((x) => x.score > 0);
  },
};
