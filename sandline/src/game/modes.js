// Game modes decide the rules around a run: course seed, how a crash is
// handled, when the run ends, and whether a ghost is recorded/raced.
// The Game asks the mode; the mode never touches physics directly.
//
// Adding a new mode (e.g. distance challenge, daily seed) = a new class here.

import { randomSeed } from '../core/rng.js';

/** Classic endless slope run: random course, runs until you crash. */
export class EndlessMode {
  constructor() {
    this.kind = 'endless';
    this.key = 'endless';
    this.code = 1; // leaderboard level
    this.title = 'Endless';
    this.seed = randomSeed();
    this.theme = 'desert';
    this.timeOfDay = 'cycle';
    this.cycleOffset = 0.05;
    this.countdown = 0;
    this.recordGhost = false;
    this.ghostData = null;
  }
  update() {}
  isOver() {
    return false;
  }
  onCrash() {
    return 'end';
  }
}

/** Time-gated run on a fixed course: score as much as possible before time runs out. */
export class TimedMode {
  constructor(level, { ghostData = null } = {}) {
    this.kind = 'timed';
    this.level = level;
    this.key = `level.${level.id}`;
    this.code = level.code;
    this.title = level.name;
    this.seed = level.seed;
    this.theme = level.theme;
    this.timeOfDay = level.timeOfDay;
    this.duration = level.duration;
    this.timeLeft = level.duration;
    this.countdown = 3;
    this.recordGhost = true;
    this.ghostData = ghostData;
  }
  update(dt) {
    this.timeLeft = Math.max(0, this.timeLeft - dt);
  }
  isOver() {
    return this.timeLeft <= 0;
  }
  /** Crashing costs time (the tumble + respawn), not the run. */
  onCrash() {
    return 'respawn';
  }
}

/** Attract mode behind the menu: autopilot rides forever. */
export class DemoMode {
  constructor() {
    this.kind = 'demo';
    this.key = null;
    this.seed = randomSeed();
    this.theme = 'desert';
    this.timeOfDay = 'cycle';
    this.cycleOffset = 0.42;
    this.countdown = 0;
    this.recordGhost = false;
    this.ghostData = null;
    this.autopilot = true;
  }
  update() {}
  isOver() {
    return false;
  }
  onCrash() {
    return 'respawn';
  }
}
