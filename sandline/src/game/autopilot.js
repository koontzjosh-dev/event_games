// Simple bot used for the menu's attract mode (and handy for testing).
// Implements the same interface as Input: `held` + `consumePress()`.

import { DT, PHYS } from '../config.js';
import { TAU } from '../core/math.js';

export class Autopilot {
  constructor(game, { flips = true } = {}) {
    this.game = game;
    this.holdT = 0;
    this.flips = flips;
    this.flipWanted = false;
  }

  get held() {
    const p = this.game.player;
    if (this.flipWanted && p.state === 'air') return p.rotAccum < TAU - 0.7;
    return this.holdT > 0;
  }

  consumePress() {
    const p = this.game.player, w = this.game.world;
    this.holdT = Math.max(0, this.holdT - DT);
    if (p.state !== 'ground' && p.state !== 'grind') return false;
    this.flipWanted = false;

    const look = p.speed * 0.2 + 30;
    for (const r of w.rocks) {
      const d = r.x - p.x;
      if (d > 20 && d < look) return this._jump(0.1, this._canFlip());
    }
    for (const g of w.gaps) {
      const d = g.x0 - p.x;
      if (d > 0 && d < p.speed * 0.06) return this._jump(0.16, this._canFlip());
    }
    return false;
  }

  /** Predict airtime of a jump from here; only flip when there's room. */
  _canFlip() {
    if (!this.flips) return false;
    const p = this.game.player, w = this.game.world;
    let x = p.x, y = p.y, vx = p.vx, vy = p.vy - PHYS.jumpImpulse;
    for (let t = 0; t < 3; t += DT * 4) {
      vy += PHYS.gravity * DT * 4;
      x += vx * DT * 4;
      y += vy * DT * 4;
      const gy = w.groundY(x);
      if (gy !== null && y >= gy) return t > 0.95;
    }
    return false;
  }

  _jump(hold, flip) {
    this.holdT = hold;
    this.flipWanted = flip;
    return true;
  }
}
