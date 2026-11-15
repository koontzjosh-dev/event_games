// Fairness checker for obstacle placement.
//
// Before a rock is allowed onto the course we ride into it with the real rider
// physics (a "probe" Player) at several entry speeds and with several natural
// jump timings (early/late, tap/held). A rock is kept only if:
//   1. it can be cleared at every speed, and
//   2. after jumping the hazard before it (rock or chasm) there's always a
//      safe line: every natural jump lands with time to react before this
//      rock, OR this rock was already on screen when you had to commit to the
//      jump (so you could plan a longer/shorter jump), and at least one natural
//      jump works.
// Same for a rock sitting before a chasm. Everything is a pure function of the
// terrain, so a seed still produces the same course every time.

import { Player } from './player.js';
import { DT } from '../config.js';

const SPEEDS = [430, 620, 820, 1020, 1240]; // covers min speed .. max boosted speed
const LEADS = [0.4, 0.3, 0.22, 0.15, 0.08]; // seconds before the hazard you press jump
const HOLDS = [0.04, 0.17]; // tap vs. full-height jump (released before a flip starts)
export const VISIBLE_AHEAD = 600; // world units of look-ahead guaranteed on the smallest screens
const REACTION = 0.4; // seconds needed after landing to spot and jump the next rock

export const span = (h) => (h.kind === 'gap' ? [h.x0, h.x1] : [h.x - h.r * 1.3, h.x + h.r * 1.3]);

function clone(p) {
  const c = Object.create(Player.prototype);
  Object.assign(c, p);
  c.events = [];
  return c;
}

/**
 * Simulate natural jumps over hazard `h` at entry speed `v`.
 * Returns [{ takeoffX, outcome: 'landed'|'crashFirst'|'crashLater', landX, landSpeed }]
 */
export function jumpOptions(world, h, v) {
  const [hs, he] = span(h);
  let start = hs - v * 0.6 - 60;
  for (const g of world.gaps) if (g.x1 < hs && g.x1 > start - 30) start = g.x1 + 30;

  const p = new Player(world, start);
  p.probe = true;
  p.invuln = 99; // ignore earlier rocks on the approach; we only judge `h` onward
  p.speed = v;
  p.vx = v * Math.cos(p.angle);
  p.vy = v * Math.sin(p.angle);

  const takeoffs = LEADS.map((t, i) => ({ x: hs - v * t, i })).filter((o) => o.x > start);
  const snaps = [];
  const idle = { pressed: false, held: false };
  for (let i = 0, ti = 0; i < 400 && ti < takeoffs.length; i++) {
    while (ti < takeoffs.length && p.x >= takeoffs[ti].x) {
      if (p.state === 'ground') {
        const s = clone(p);
        s.invuln = 0;
        s.leadIdx = takeoffs[ti].i;
        snaps.push(s);
      }
      ti++;
    }
    p.update(DT, idle, world);
    p.events.length = 0;
    if (!p.alive) break;
  }

  const out = [];
  for (const snap of snaps) {
    for (let hi = 0; hi < HOLDS.length; hi++) {
      const hold = HOLDS[hi];
      const q = clone(snap);
      const takeoffX = q.x;
      let wasAir = false, t = 0, res = null;
      for (let i = 0; i < 420; i++, t += DT) {
        q.update(DT, { pressed: i === 0, held: t < hold }, world);
        q.events.length = 0;
        if (!q.alive) {
          res = { outcome: q.x <= he + 20 ? 'crashFirst' : 'crashLater', crashX: q.x };
          break;
        }
        if (q.state === 'air') wasAir = true;
        else if (wasAir && q.x > he) {
          res = { outcome: 'landed', landX: q.x, landSpeed: q.speed };
          break;
        } else wasAir = false;
      }
      // `key` identifies the same reaction (lead time + tap/hold) across speeds.
      out.push({ key: snap.leadIdx * HOLDS.length + hi, v, takeoffX, ...(res || { outcome: 'landed', landX: q.x, landSpeed: q.speed }) });
    }
  }
  return out;
}

/**
 * Is there always a fair line from the hazard these options jump into `next`?
 * `bySpeed` holds jumpOptions results for each sampled speed, in SPEEDS order.
 */
function pairOk(bySpeed, next) {
  const [ns, ne] = span(next);
  const danger0 = (v) => ns - (REACTION * v + 40);
  const safe = (o) => o.outcome === 'landed' && (o.landX > ne || o.landX <= danger0(o.landSpeed));
  const seen = (o) => ns - o.takeoffX <= VISIBLE_AHEAD;

  for (const opts of bySpeed) {
    const natural = opts.filter((o) => o.outcome !== 'crashFirst');
    if (!natural.length) continue; // the earlier hazard is judged on its own
    if (!natural.some(safe)) return false;
    if (!natural.every((o) => safe(o) || seen(o))) return false;
  }

  // Speeds between samples: the landing point slides continuously with speed,
  // so if the same reaction lands short of `next` at one speed and past it (or
  // on it) at the next, some speed in between lands right on it.
  const where = (o) => (o.outcome === 'landed' ? o.landX : o.outcome === 'crashLater' ? o.crashX : null);
  for (let i = 0; i + 1 < bySpeed.length; i++) {
    for (const a of bySpeed[i]) {
      const b = bySpeed[i + 1].find((o) => o.key === a.key);
      if (!b || seen(a) || seen(b)) continue;
      const xa = where(a), xb = where(b);
      if (xa === null || xb === null) continue;
      const lo = Math.min(xa, xb), hi = Math.max(xa, xb);
      if (hi > danger0(Math.max(a.v, b.v)) && lo <= ne) return false;
    }
  }
  return true;
}

/** Simulate with candidate rock `c` temporarily on the course. */
function withRock(world, c, fn) {
  world.rocks.push(c);
  try {
    return fn();
  } finally {
    world.rocks.pop();
  }
}

/**
 * Decide whether candidate rock `c` may be placed, given the previous accepted
 * hazard `prev` (or null) and the next chasm `nextGap` (or null).
 * A generator: it yields between simulations so the caller can spread the
 * work across frames; its return value is the verdict.
 */
export function* rockIsFair(world, c, prev, nextGap) {
  const own = [], fromPrev = [];
  for (const v of SPEEDS) {
    const o = withRock(world, c, () => jumpOptions(world, c, v));
    if (!o.some((x) => x.outcome === 'landed')) return false;
    own.push(o);
    yield;
    if (prev) {
      fromPrev.push(withRock(world, c, () => jumpOptions(world, prev, v)));
      yield;
    }
  }
  if (prev && !pairOk(fromPrev, c)) return false;
  if (nextGap && !pairOk(own, nextGap)) return false;
  return true;
}
