// A single run. Owns the world, rider, scoring, effects, ghost record/playback,
// and the fixed-timestep loop. Rendering is optional so the sim can run
// headless (tests, bots, future server-side validation).

import { DT, PHYS, UNITS_PER_METER } from '../config.js';
import { World } from '../world/world.js';
import { Player } from '../world/player.js';
import { Scoring } from './scoring.js';
import { Particles } from './particles.js';
import { GhostRecorder, GhostPlayer } from './ghost.js';
import { Autopilot } from './autopilot.js';

export class Game {
  constructor({ mode, input = null, renderer = null, audio = null, onFinish = null }) {
    this.mode = mode;
    this.renderer = renderer;
    this.audio = audio;
    this.onFinish = onFinish;
    this.world = new World(mode.seed);
    this.world.ensure(0);
    this.player = new Player(this.world, 0);
    this.startX = this.player.x;
    this.maxX = this.startX;
    this.scoring = new Scoring();
    this.particles = new Particles();
    this.input = mode.autopilot || !input ? new Autopilot(this) : input;
    this.recorder = mode.recordGhost ? new GhostRecorder() : null;
    this.ghost = GhostPlayer.isValid(mode.ghostData) ? new GhostPlayer(mode.ghostData) : null;
    this.ghostState = this.ghost ? this.ghost.at(0) : null;
    this.time = 0;
    this.acc = 0;
    this.paused = false;
    this.state = mode.countdown > 0 ? 'countdown' : 'running';
    this.countdown = mode.countdown;
    this.crashes = 0;
    this.jumps = 0;
    this.flipsLanded = 0;
    this._tick = 0;
  }

  get meters() {
    return Math.max(0, (this.maxX - this.startX) / UNITS_PER_METER);
  }

  get score() {
    return this.scoring.trickScore + Math.floor(this.meters);
  }

  /** Called once per animation frame with real elapsed seconds. */
  frame(dt) {
    if (!this.paused) {
      if (this.state === 'countdown') {
        this.countdown -= dt;
        this.input.consumePress();
        if (this.countdown <= 0) this.state = 'running';
      } else if (this.state === 'running') {
        this.acc += Math.min(dt, 0.25);
        let steps = 0;
        while (this.acc >= DT && steps++ < 40 && this.state === 'running') {
          this.step(DT);
          this.acc -= DT;
        }
      }
    }
    if (this.audio) this.audio.update(this);
    const alpha = this.state === 'running' && !this.paused ? this.acc / DT : 1;
    if (this.renderer) this.renderer.draw(this, alpha, this.paused ? 0 : dt);
  }

  step(dt) {
    this.time += dt;
    const p = this.player;
    p.update(dt, { pressed: this.input.consumePress(), held: this.input.held }, this.world);
    for (const ev of p.events) this._onEvent(ev);
    p.events.length = 0;
    if (p.alive) this.maxX = Math.max(this.maxX, p.x);

    this.world.ensure(p.x);
    if (++this._tick % 60 === 0) this.world.prune(p.x);
    this.scoring.update(dt, p.state === 'ground');
    this._ambient();
    this.particles.update(dt);
    this.mode.update(dt, this);

    if (!p.alive && p.crashTimer > PHYS.crashDuration) {
      if (this.mode.onCrash(this) === 'end') return this._finish();
      const x = p.state === 'fallen' && p.fellInto ? p.fellInto.x1 + 90 : p.x + 40;
      p.respawn(this.world, x);
      this.particles.burst(p.x, p.y - 20, 24, { color: 'mote', speed: 160, grav: -40, life: 0.9 });
    }

    if (this.recorder) this.recorder.sample(this.time, p, this.score);
    if (this.ghost) this.ghostState = this.ghost.at(this.time);
    if (this.mode.isOver(this)) this._finish();
  }

  _onEvent(ev) {
    const tricksBefore = this.scoring.tricks;
    this.scoring.handle(ev);
    if (this.audio) {
      this.audio.onEvent(ev, this);
      if (this.scoring.tricks > tricksBefore) this.audio.onEvent({ type: 'trick' }, this);
    }
    const fx = this.particles;
    switch (ev.type) {
      case 'jump':
        this.jumps++;
        fx.burst(ev.x, ev.y, 8, { speed: 120, up: 60, life: 0.45 });
        break;
      case 'land':
        if (ev.flips > 0) this.flipsLanded++;
        fx.burst(ev.x, ev.y, ev.flips ? 22 : 10, { speed: ev.flips ? 260 : 150, up: 80, life: 0.55 });
        break;
      case 'coin':
        fx.burst(ev.x, ev.y, 8, { color: 'coin', speed: 140, grav: 0, drag: 4, life: 0.4, size: 2.5 });
        break;
      case 'bounce':
        fx.burst(ev.x, ev.y, 26, { color: 'balloon', speed: 320, grav: 500, life: 0.7, size: 3.5 });
        break;
      case 'crash':
        this.crashes++;
        fx.burst(ev.x, ev.y - 10, 30, { speed: 300, up: 120, life: 0.8, size: 4 });
        break;
    }
  }

  _ambient() {
    const p = this.player, fx = this.particles;
    if ((p.state === 'ground' || p.state === 'grind') && Math.random() < 0.6) {
      const s = p.speed;
      fx.emit(p.x - 18, p.y - 2, -s * 0.15 + (Math.random() - 0.5) * 60, -40 - Math.random() * 120 * (s / 600), 0.5, 1.5 + Math.random() * 2.2, p.state === 'grind' ? 'coin' : 'spray', 500, 1.5);
    }
    if (p.boostTimer > 0 && Math.random() < 0.7) {
      fx.emit(p.x - 10, p.y - 24 + (Math.random() - 0.5) * 30, -80 - Math.random() * 80, (Math.random() - 0.5) * 40, 0.6, 1.5 + Math.random() * 2, 'accent', 0, 1);
    }
  }

  _finish() {
    if (this.state === 'over') return;
    this.state = 'over';
    const summary = {
      mode: this.mode,
      score: this.score,
      meters: Math.floor(this.meters),
      coins: this.scoring.coins,
      maxCombo: this.scoring.maxCombo,
      bestTrick: this.scoring.bestTrick,
      crashes: this.crashes,
      secs: Math.round(this.time * 10) / 10,
      ghost: this.recorder
        ? this.recorder.finish({ levelId: this.mode.level?.id, duration: this.mode.duration, score: this.score, meters: Math.floor(this.meters) })
        : null,
    };
    if (this.onFinish) this.onFinish(summary);
  }
}
