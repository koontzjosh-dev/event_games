// Central tuning knobs. Everything gameplay-related lives here so feel can be
// adjusted without touching systems code.

export const SIM_HZ = 120;
export const DT = 1 / SIM_HZ;
export const UNITS_PER_METER = 40;

export const PHYS = {
  gravity: 1900,

  // Jump: tap for a hop, hold briefly for a higher jump.
  jumpImpulse: 660,
  jumpHoldTime: 0.18,
  jumpHoldGravity: 0.5,
  jumpBuffer: 0.14,

  // Ground speed model. The rider never stops (momentum runner): slopes add speed,
  // drag pulls back toward cruise speed.
  cruiseSpeed: 440,
  cruiseAccel: 300,
  minSpeed: 340,
  maxSpeed: 1000,
  slopeGain: 0.5,
  drag: 0.55,
  airDrag: 0.05,

  // Trick boost after landing flips.
  boostSpeed: 240,
  boostAccel: 520,
  boostTime: 1.4,
  boostKick: 140,

  // Backflips (hold in the air).
  flipSpeed: 10.5,
  flipAccel: 90,
  flipDecel: 160, // how fast the spin stops when you let go
  // After letting go, swing back toward the landing slope.
  recoverGain: 11, // rad/s of correction per rad of error
  recoverSpeed: 10, // max correction speed (rad/s)

  // Landing: angle difference (radians) between rider and surface.
  landTolerance: 0.95, // clean landing, either direction (~54°)
  landToleranceBack: 1.35, // leaning back up to ~77°: "Saved it!", slower, no boost
  sketchySpeedLoss: 0.4,
  perfectTolerance: 0.22,

  bounceImpulse: 1050,
  respawnInvuln: 1.8,
  crashDuration: 1.3,
};

export const SCORE = {
  comboWindow: 2.4, // seconds on the ground before a combo chain expires
  flipBase: 400, // 1 flip = 400, 2 = 1200, 3 = 2400 ...
  perfect: 200,
  bigAirTime: 1.1,
  bigAir: 150,
  grindPerMeter: 30,
  bounce: 200,
  coin: 10,
  maxMultiplier: 10,
};

export const DAY_CYCLE_SECONDS = 240;
