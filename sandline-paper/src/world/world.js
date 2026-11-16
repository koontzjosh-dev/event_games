// Procedural course. Terrain is a chain of key points joined by cubic Hermite
// curves (smooth slopes with analytic slope + curvature for physics). The
// course is built in "sections" (rolling hills, chasms, rails, drops...) from
// a single seeded RNG, so a given seed always yields the identical course no
// matter the frame rate. That is the foundation for time trials and ghosts.

import { RNG } from '../core/rng.js';
import { clamp } from '../core/math.js';
import { UNITS_PER_METER } from '../config.js';
import { rockIsFair, span } from './fairness.js';

const GEN_AHEAD = 5200;
const VALIDATE_AHEAD = 1800; // terrain that must be final past a rock before judging it
const MUST_VALIDATE_AHEAD = 2400; // beyond the widest zoomed-out view; closer rocks are validated right away
const KEEP_BEHIND = 1800;

export class World {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rng = new RNG(this.seed);
    this.keys = [];
    this.gaps = [];
    this.rocks = [];
    this.rockCandidates = [];
    this.droppedRocks = 0;
    this.rails = [];
    this.coins = [];
    this.balloons = [];
    this.pending = [];
    this._job = null;
    this.sections = 0;
    this.lastType = 'start';

    // Calm opening runway.
    for (let x = -2000; x <= 600; x += 325) this._push(x, x * 0.14);
    this._finalize();
  }

  // ---------------------------------------------------------------- queries

  get last() {
    return this.keys[this.keys.length - 1];
  }

  groundY(x) {
    return this._eval(x, 0);
  }

  slope(x) {
    return this._eval(x, 1) ?? 0;
  }

  /** Second derivative d²y/dx² (y points down, so > 0 means a crest). */
  curvature(x) {
    return this._eval(x, 2) ?? 0;
  }

  gapAt(x) {
    for (const g of this.gaps) if (x >= g.x0 && x <= g.x1) return g;
    return null;
  }

  /** Nearest x at or after `x` that has ground under it. */
  safeX(x) {
    const g = this.gapAt(x);
    return g ? g.x1 + 90 : x;
  }

  railY(rail, x) {
    return rail.y0 + ((x - rail.x0) / (rail.x1 - rail.x0)) * (rail.y1 - rail.y0);
  }

  // ------------------------------------------------------------- lifecycle

  ensure(x, budgetMs = 1.5) {
    let guard = 0;
    while (this.last.x < x + GEN_AHEAD && guard++ < 64) this._generate();
    // Rock validation is spread across frames (it simulates jumps), but any
    // rock that could appear on screen soon is always resolved immediately.
    // Results don't depend on timing, so courses stay deterministic.
    this._validateRocks(x + MUST_VALIDATE_AHEAD, budgetMs);
  }

  prune(x) {
    const cut = x - KEEP_BEHIND;
    while (this.keys.length > 8 && this.keys[2].x < cut) this.keys.shift();
    this.gaps = this.gaps.filter((o) => o.x1 > cut);
    this.rocks = this.rocks.filter((o) => o.x > cut);
    this.rockCandidates = this.rockCandidates.filter((o) => o.x > cut);
    this.rails = this.rails.filter((o) => o.x1 > cut);
    this.coins = this.coins.filter((o) => o.x > cut && !o.taken);
    this.balloons = this.balloons.filter((o) => o.x > cut);
  }

  // ------------------------------------------------------------ evaluation

  _segIndex(x) {
    const k = this.keys;
    if (x < k[0].x || x >= k[k.length - 1].x) return -1;
    let lo = 0, hi = k.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (k[mid].x <= x) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  _eval(x, deriv) {
    const i = this._segIndex(x);
    if (i < 0) return null;
    const a = this.keys[i];
    if (a.gap) return null;
    const b = this.keys[i + 1];
    const h = b.x - a.x, t = (x - a.x) / h, t2 = t * t, t3 = t2 * t;
    if (deriv === 0)
      return (2 * t3 - 3 * t2 + 1) * a.y + (t3 - 2 * t2 + t) * h * a.m + (-2 * t3 + 3 * t2) * b.y + (t3 - t2) * h * b.m;
    if (deriv === 1)
      return ((6 * t2 - 6 * t) * a.y + (3 * t2 - 4 * t + 1) * h * a.m + (-6 * t2 + 6 * t) * b.y + (3 * t2 - 2 * t) * h * b.m) / h;
    return ((12 * t - 6) * a.y + (6 * t - 4) * h * a.m + (-12 * t + 6) * b.y + (6 * t - 2) * h * b.m) / (h * h);
  }

  // ------------------------------------------------------------ generation

  _push(x, y, gap = false) {
    this.keys.push({ x, y, m: 0, gap });
  }

  _difficulty(x) {
    return clamp(x / (UNITS_PER_METER * 1500), 0, 1);
  }

  _finalize() {
    const k = this.keys, n = k.length;
    for (let i = Math.max(0, n - 8); i < n; i++) {
      const hasPrev = i > 0 && !k[i - 1].gap;
      const hasNext = i < n - 1 && !k[i].gap;
      if (hasPrev && hasNext) k[i].m = (k[i + 1].y - k[i - 1].y) / (k[i + 1].x - k[i - 1].x);
      else if (hasPrev) k[i].m = (k[i].y - k[i - 1].y) / (k[i].x - k[i - 1].x);
      else if (hasNext) k[i].m = (k[i + 1].y - k[i].y) / (k[i + 1].x - k[i].x);
    }
    // Objects that sit on the ground are resolved once their terrain is final.
    const solidTo = n >= 2 ? k[n - 2].x : -Infinity;
    const still = [];
    for (const p of this.pending) (p.needX < solidTo ? p.fn() : still.push(p));
    this.pending = still;
  }

  /** Accept or drop candidate rocks, in course order, once their surroundings are final. */
  // The work is a resumable generator (each step is one simulated batch of
  // jumps), so it can pause mid-rock when the frame budget runs out.
  _validateRocks(deadlineX, budgetMs) {
    const t0 = performance.now();
    while (true) {
      if (!this._job) {
        const k = this.keys, solidTo = k[k.length - 2].x;
        const cands = this.rockCandidates;
        cands.sort((a, b) => a.x - b.x);
        if (!cands.length || cands[0].x + VALIDATE_AHEAD + 400 >= solidTo) return;
        const c = cands.shift();
        this._job = { c, it: this._placeRock(c) };
      }
      const urgent = this._job.c.x <= deadlineX;
      if (!urgent && performance.now() - t0 > budgetMs) return;
      if (this._job.it.next().done) this._job = null;
    }
  }

  /** Try the intended spot, then slide forward to the first fair spot. */
  *_placeRock(c) {
    for (let shift = 0; shift <= 400; shift += 80) {
      const x = c.x + shift;
      const y = this.groundY(x);
      if (y === null || this.gapAt(x - c.r * 1.5) || this.gapAt(x + c.r * 1.5)) continue;
      const cand = { ...c, x, y, ang: Math.atan(this.slope(x)) };
      if (yield* this._rockFairAt(cand)) {
        this.rocks.push(cand);
        return;
      }
    }
    this.droppedRocks++;
  }

  *_rockFairAt(c) {
    const [cs, ce] = span(c);
    let prev = null;
    for (const h of [...this.rocks, ...this.gaps]) {
      const he = span(h)[1];
      if (he < cs && cs - he < 1800 && (!prev || he > span(prev)[1])) prev = h;
    }
    let nextGap = null;
    for (const g of this.gaps) if (g.x0 > ce && g.x0 - ce < 1800 && (!nextGap || g.x0 < nextGap.x0)) nextGap = g;
    return yield* rockIsFair(this, c, prev, nextGap);
  }

  _generate() {
    const r = this.rng;
    const d = this._difficulty(this.last.x);
    let type = 'rolling';
    if (this.sections > 0) {
      type = r.weighted([
        ['rolling', 2.6],
        ['gap', this.lastType === 'gap' ? 0.3 : 1.1 + d * 1.4],
        ['rail', 1.2],
        ['drop', 0.8],
        ['rocky', 0.6 + d * 1.2],
        ['bounce', 0.7],
      ]);
    }
    this['_' + type](r, d);
    this.sections++;
    this.lastType = type;
    this._finalize();
  }

  _rolling(r, d) {
    const x0 = this.last.x;
    const n = r.int(3, 5);
    for (let i = 0; i < n; i++) {
      const k = this.last, dx = r.float(280, 460);
      this._push(k.x + dx, k.y + dx * r.float(0.08, 0.3) + r.float(-70, 55));
    }
    const x1 = this.last.x;
    if (this.sections === 0) {
      this._coinArc(x0 + 300, x0 + 500, 5, 34, 30);
      return;
    }
    let x = x0 + r.float(220, 420);
    const rockChance = 0.45 + d * 0.35;
    while (x < x1 - 200) {
      const roll = r.next();
      if (roll < rockChance) {
        this._rock(x, r.float(18, 26 + d * 8), r);
        if (r.chance(0.5)) this._coinArc(x - 110, x + 110, 5, 50, 100);
      } else if (roll < rockChance + 0.25) {
        this._coinArc(x - 90, x + 90, 5, 34, 26);
      }
      x += r.float(380, 760 - d * 160);
    }
  }

  _gap(r, d) {
    let k = this.last;
    this._push(k.x + r.float(320, 400), k.y + r.float(80, 130));
    k = this.last;
    const lipX = k.x + r.float(200, 250);
    const lipY = k.y - r.float(15, 45); // small kicker at the lip
    this._push(lipX, lipY, true);
    const w = r.float(170, 220 + d * 170);
    const landY = lipY + r.float(50, 150);
    this._push(lipX + w, landY);
    this._push(lipX + w + r.float(280, 360), landY + r.float(90, 150));
    this.gaps.push({ kind: 'gap', x0: lipX, x1: lipX + w, y: Math.max(lipY, landY) });

    if (w > 260 && r.chance(0.5)) {
      this.balloons.push({ x: lipX + w * 0.5, y: lipY - r.float(30, 70), popped: false, phase: r.float(0, 6) });
    } else {
      for (let i = 0; i < 5; i++) {
        const t = i / 4;
        this.coins.push({ x: lipX + w * (0.1 + 0.8 * t), y: lipY - 70 - 90 * 4 * t * (1 - t), taken: false });
      }
    }
  }

  _drop(r, d) {
    const x0 = this.last.x;
    const n = r.int(2, 3);
    for (let i = 0; i < n; i++) {
      const k = this.last, dx = r.float(300, 380);
      this._push(k.x + dx, k.y + dx * r.float(0.45, 0.7));
    }
    const k = this.last, dx = r.float(320, 400);
    this._push(k.x + dx, k.y + dx * 0.08);
    for (let x = x0 + 120; x < this.last.x - 200; x += 70) this._coin(x, 36);
  }

  _rail(r, d) {
    const x0 = this.last.x;
    const slope = r.float(0.12, 0.24);
    for (let i = 0; i < 3; i++) {
      const k = this.last, dx = r.float(300, 380);
      this._push(k.x + dx, k.y + dx * slope + r.float(-15, 15));
    }
    const x1 = this.last.x;
    const len = Math.min(r.float(380, 640), x1 - x0 - 320);
    const rx0 = x0 + r.float(150, 220);
    const h = r.float(80, 105);
    this._railAt(rx0, rx0 + len, h);
    if (r.chance(0.35 + d * 0.35)) this._rock(rx0 + len * 0.5, r.float(18, 26), r);
  }

  _rocky(r, d) {
    const x0 = this.last.x;
    const slope = r.float(0.12, 0.22);
    for (let i = 0; i < 3; i++) {
      const k = this.last, dx = r.float(300, 400);
      this._push(k.x + dx, k.y + dx * slope + r.float(-20, 20));
    }
    const x1 = this.last.x;
    // Spacing is varied on purpose; fairness.js removes any rock that can't
    // be handled fairly (see rockIsFair).
    const count = r.int(2, 4);
    let x = x0 + r.float(200, 300);
    for (let i = 0; i < count && x < x1 - 180; i++) {
      this._rock(x, r.float(18, 26 + d * 8), r);
      x += r.chance(0.35) ? r.float(110, 170) : r.float(320, 720);
    }
  }

  _bounce(r, d) {
    const x0 = this.last.x;
    for (let i = 0; i < 3; i++) {
      const k = this.last, dx = r.float(300, 380);
      this._push(k.x + dx, k.y + dx * r.float(0.1, 0.22) + r.float(-30, 30));
    }
    const x1 = this.last.x;
    let x = x0 + 250;
    const count = r.int(2, 3);
    for (let i = 0; i < count && x < x1 - 150; i++) {
      const yOff = r.float(150, 190);
      this._balloon(x, yOff, r.float(0, 6));
      this._coinArc(x + 60, x + 200, 3, yOff + 60, 30);
      x += r.float(280, 360);
    }
  }

  // ---------------------------------------------------- object placement

  _rock(x, rad, r) {
    const shape = Array.from({ length: 8 }, () => r.float(0.8, 1.12));
    this.pending.push({
      needX: x + 60,
      fn: () => {
        const y = this.groundY(x);
        if (y === null) return;
        this.rockCandidates.push({ kind: 'rock', x, y, r: rad, shape, ang: Math.atan(this.slope(x)) });
      },
    });
  }

  _coin(x, yOff) {
    this.pending.push({
      needX: x,
      fn: () => {
        const g = this.groundY(x);
        if (g !== null) this.coins.push({ x, y: g - yOff, taken: false });
      },
    });
  }

  _coinArc(x0, x1, n, base, peak) {
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : i / (n - 1);
      this._coin(x0 + (x1 - x0) * t, base + peak * 4 * t * (1 - t));
    }
  }

  _balloon(x, yOff, phase) {
    this.pending.push({
      needX: x,
      fn: () => {
        const g = this.groundY(x);
        if (g !== null) this.balloons.push({ x, y: g - yOff, popped: false, phase });
      },
    });
  }

  _railAt(x0, x1, h) {
    this.pending.push({
      needX: x1 + 20,
      fn: () => {
        const g0 = this.groundY(x0), g1 = this.groundY(x1);
        if (g0 === null || g1 === null) return;
        let y0 = g0 - h, y1 = g1 - h, lift = 0;
        for (let x = x0; x <= x1; x += 20) {
          const g = this.groundY(x);
          if (g === null) return;
          const ry = y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
          lift = Math.max(lift, ry + 55 - g);
        }
        y0 -= lift;
        y1 -= lift;
        const rail = { x0, x1, y0, y1 };
        this.rails.push(rail);
        for (let x = x0 + 40; x < x1 - 20; x += 64) this.coins.push({ x, y: this.railY(rail, x) - 34, taken: false });
      },
    });
  }
}
