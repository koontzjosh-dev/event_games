// Ghost runs: we record the rider's pose (not inputs) at a fixed rate in sim
// time. Pose recording is robust across browsers/devices (no reliance on
// bit-identical floating point) and the data is small: ~70 KB for 120 s.
//
// Format v1: { v, levelId, duration, interval, score, meters, date, frames }
// frames is a flat int array, STRIDE values per sample:
//   x, y (world units), angle*1000, stateCode, score

import { STATE_CODE, CODE_STATE } from '../world/player.js';
import { lerp, lerpAngle } from '../core/math.js';

export const GHOST_VERSION = 3; // bump whenever course generation or physics changes
const STRIDE = 5;

export class GhostRecorder {
  constructor(interval = 1 / 30) {
    this.interval = interval;
    this.frames = [];
    this.nextT = 0;
  }

  sample(t, player, score) {
    while (t >= this.nextT) {
      this.frames.push(
        Math.round(player.x),
        Math.round(player.y),
        Math.round(player.angle * 1000),
        STATE_CODE[player.state] ?? 0,
        Math.round(score),
      );
      this.nextT += this.interval;
    }
  }

  finish(meta) {
    return { v: GHOST_VERSION, interval: this.interval, date: Date.now(), ...meta, frames: this.frames };
  }
}

export class GhostPlayer {
  constructor(data) {
    this.data = data;
    this.f = data.frames;
    this.count = Math.floor(this.f.length / STRIDE);
    this.interval = data.interval;
    this.out = { x: 0, y: 0, angle: 0, state: 'ground', score: 0, done: false };
  }

  static isValid(data) {
    return !!data && data.v === GHOST_VERSION && Array.isArray(data.frames) && data.frames.length >= STRIDE * 2;
  }

  /** Interpolated pose at sim time t. Returns a reused object. */
  at(t) {
    const f = this.f, o = this.out;
    const pos = Math.max(0, t / this.interval);
    let i = Math.floor(pos);
    if (i >= this.count - 1) {
      i = this.count - 1;
      const b = i * STRIDE;
      o.x = f[b]; o.y = f[b + 1]; o.angle = f[b + 2] / 1000; o.state = CODE_STATE[f[b + 3]]; o.score = f[b + 4];
      o.done = true;
      return o;
    }
    const k = pos - i, a = i * STRIDE, b = a + STRIDE;
    o.x = lerp(f[a], f[b], k);
    o.y = lerp(f[a + 1], f[b + 1], k);
    o.angle = lerpAngle(f[a + 2] / 1000, f[b + 2] / 1000, k);
    o.state = CODE_STATE[f[k < 0.5 ? a + 3 : b + 3]];
    o.score = k < 0.5 ? f[a + 4] : f[b + 4];
    o.done = false;
    return o;
  }
}
