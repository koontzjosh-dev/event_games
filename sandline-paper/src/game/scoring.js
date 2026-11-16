// Turns player events into points, combo chains and on-screen trick popups.

import { SCORE } from '../config.js';
import { UNITS_PER_METER } from '../config.js';

const FLIP_NAMES = ['', 'Backflip', 'Double Backflip', 'Triple Backflip'];

export class Scoring {
  constructor() {
    this.trickScore = 0;
    this.tricks = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.maxCombo = 0;
    this.coins = 0;
    this.bestTrick = null;
    this.popups = [];
  }

  get multiplier() {
    return Math.min(Math.max(this.combo, 1), SCORE.maxMultiplier);
  }

  update(dt, onGround) {
    if (onGround && this.combo > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 0;
    }
    for (const p of this.popups) p.life -= dt;
    this.popups = this.popups.filter((p) => p.life > 0);
  }

  handle(ev) {
    switch (ev.type) {
      case 'land': {
        if (ev.flips > 0) {
          const n = ev.flips;
          this._trick(FLIP_NAMES[n] || `${n}× Backflip`, (SCORE.flipBase * n * (n + 1)) / 2);
        }
        if (ev.airTime > SCORE.bigAirTime) {
          this._trick('Big Air', Math.round(SCORE.bigAir + 200 * (ev.airTime - SCORE.bigAirTime)));
        }
        if (ev.sketchy) this.popups.push({ text: 'Saved it!', pts: '', life: 1.1, max: 1.1, kind: 'bad' });
        else if (ev.perfect && (ev.flips > 0 || ev.airTime > 0.6)) this._trick('Perfect Landing', SCORE.perfect);
        break;
      }
      case 'grind':
        if (ev.dist > 60) this._trick('Grind', Math.round((ev.dist / UNITS_PER_METER) * SCORE.grindPerMeter));
        break;
      case 'bounce':
        this._trick('Bounce', SCORE.bounce);
        break;
      case 'coin':
        this.coins++;
        this.trickScore += SCORE.coin;
        break;
      case 'crash':
        if (this.combo > 1) this.popups.push({ text: 'Combo lost', pts: '', life: 1.2, max: 1.2, kind: 'bad' });
        this.combo = 0;
        break;
    }
  }

  _trick(name, base) {
    this.tricks++;
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.comboTimer = SCORE.comboWindow;
    const pts = Math.round(base * this.multiplier);
    this.trickScore += pts;
    if (!this.bestTrick || pts > this.bestTrick.pts) this.bestTrick = { name, pts };
    this.popups.push({ text: name, pts: `+${pts.toLocaleString()}`, life: 1.6, max: 1.6, kind: 'good' });
    if (this.popups.length > 4) this.popups.shift();
  }
}
