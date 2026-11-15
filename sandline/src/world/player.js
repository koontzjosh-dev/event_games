// Rider physics. One button: tap to jump, hold in the air to backflip.
// States: ground -> air -> (ground | grind | crashed | fallen).
// The player emits gameplay events (land, grind, bounce, coin, crash) that
// scoring and effects consume; it knows nothing about score or rendering.

import { PHYS } from '../config.js';
import { clamp, wrapAngle, lerpAngle, approach, damp, TAU } from '../core/math.js';

export const STATE_CODE = { ground: 0, air: 1, grind: 2, crashed: 3, fallen: 4 };
export const CODE_STATE = Object.keys(STATE_CODE);

export class Player {
  constructor(world, x = 0) {
    this.events = [];
    this.respawn(world, x, 0);
  }

  respawn(world, x, invuln = PHYS.respawnInvuln) {
    x = world.safeX(x);
    this.x = x;
    this.y = world.groundY(x) ?? 0;
    this.angle = Math.atan(world.slope(x));
    this.speed = PHYS.cruiseSpeed;
    this.vx = this.speed * Math.cos(this.angle);
    this.vy = this.speed * Math.sin(this.angle);
    this.state = 'ground';
    this.angVel = 0;
    this.rotAccum = 0;
    this.airTime = 0;
    this.jumpTimer = 99;
    this.jumpHeld = false;
    this.bufferT = 0;
    this.flipping = false;
    this.boostTimer = 0;
    this.invuln = invuln;
    this.crashTimer = 0;
    this.rail = null;
    this.grindDist = 0;
    this.landPulse = 0;
    this.prevGap = null;
    this.px = this.x;
    this.py = this.y;
    this.pangle = this.angle;
  }

  get alive() {
    return this.state !== 'crashed' && this.state !== 'fallen';
  }

  update(dt, input, world) {
    this.px = this.x;
    this.py = this.y;
    this.pangle = this.angle;
    this.invuln = Math.max(0, this.invuln - dt);
    this.boostTimer = Math.max(0, this.boostTimer - dt);
    this.landPulse = Math.max(0, this.landPulse - dt * 4);

    switch (this.state) {
      case 'ground': this._ground(dt, input, world); break;
      case 'grind': this._grind(dt, input, world); break;
      case 'air': this._air(dt, input, world); break;
      case 'crashed': this._tumble(dt, world); break;
      case 'fallen':
        this.crashTimer += dt;
        this.vy += PHYS.gravity * dt;
        this.y += this.vy * dt;
        this.angle += 4 * dt;
        break;
    }
    if (this.alive) this._collide(world);
  }

  // ------------------------------------------------------------------ states

  _ground(dt, { pressed }, world) {
    let th = Math.atan(world.slope(this.x));
    let v = this.speed + PHYS.gravity * Math.sin(th) * PHYS.slopeGain * dt;
    if (v < PHYS.cruiseSpeed) v += PHYS.cruiseAccel * dt;
    else v -= (v - PHYS.cruiseSpeed) * PHYS.drag * dt;
    if (this.boostTimer > 0) v += PHYS.boostAccel * dt;
    v = clamp(v, PHYS.minSpeed, this._maxSpeed());
    this.speed = v;

    const nx = this.x + v * Math.cos(th) * dt;
    const gy = world.groundY(nx);
    if (gy === null) {
      // Rode off the lip of a chasm.
      this.x = nx;
      this.y += v * Math.sin(th) * dt;
      this._launch(v * Math.cos(th), v * Math.sin(th));
      return;
    }
    this.x = nx;
    this.y = gy;
    th = Math.atan(world.slope(nx));
    this.angle = lerpAngle(this.angle, th, damp(18, dt));
    this.vx = v * Math.cos(th);
    this.vy = v * Math.sin(th);

    if (pressed) return this._jump();
    // Crest launch: leave the ground when gravity can't bend our path enough.
    const u = this.vx;
    if (world.curvature(nx) * u * u > PHYS.gravity) this._launch(this.vx, this.vy);
  }

  _grind(dt, { pressed }, world) {
    const r = this.rail;
    const th = Math.atan2(r.y1 - r.y0, r.x1 - r.x0);
    let v = this.speed + PHYS.gravity * Math.sin(th) * 0.5 * dt;
    if (v < PHYS.cruiseSpeed) v += PHYS.cruiseAccel * dt;
    v = clamp(v, PHYS.minSpeed, this._maxSpeed());
    this.speed = v;
    this.x += v * Math.cos(th) * dt;
    this.grindDist += v * dt;
    this.angle = lerpAngle(this.angle, th, damp(18, dt));
    this.vx = v * Math.cos(th);
    this.vy = v * Math.sin(th);
    if (this.x >= r.x1) {
      this.y = r.y1;
      this._endGrind();
      this._launch(this.vx, this.vy);
      return;
    }
    this.y = world.railY(r, this.x);
    if (pressed) {
      this._endGrind();
      this._jump();
    }
  }

  _air(dt, { pressed, held }, world) {
    this.airTime += dt;
    this.jumpTimer += dt;
    this.bufferT = pressed ? PHYS.jumpBuffer : Math.max(0, this.bufferT - dt);
    if (!held) this.jumpHeld = false;

    const boosting = this.jumpHeld && this.jumpTimer < PHYS.jumpHoldTime && this.vy < 0;
    this.vy += PHYS.gravity * (boosting ? PHYS.jumpHoldGravity : 1) * dt;
    this.vx -= this.vx * PHYS.airDrag * dt;

    // Holding past the jump window (or pressing again in the air) flips.
    this.flipping = held && !(this.jumpHeld && this.jumpTimer < PHYS.jumpHoldTime);
    if (this.flipping) {
      this.angVel = approach(this.angVel, -PHYS.flipSpeed, PHYS.flipAccel * dt);
    } else {
      // Let go -> the rider swings back toward the slope they're about to land
      // on (shortest way round, so past halfway it finishes the flip).
      const ahead = this.x + this.vx * 0.15;
      const gy = world.groundY(ahead);
      const target = gy !== null && gy - this.y < 500
        ? Math.atan(world.slope(ahead))
        : clamp(Math.atan2(this.vy, this.vx), -0.35, 0.35);
      const diff = wrapAngle(target - this.angle);
      const want = clamp(diff * PHYS.recoverGain, -PHYS.recoverSpeed, PHYS.recoverSpeed);
      this.angVel = approach(this.angVel, want, PHYS.flipDecel * dt);
    }
    this.angle = wrapAngle(this.angle + this.angVel * dt);
    this.rotAccum -= this.angVel * dt;

    const prevX = this.x, prevY = this.y;
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    // Rails: catch them from above while falling.
    if (this.vy >= 0) {
      for (const rail of world.rails) {
        if (this.x < rail.x0 || this.x > rail.x1 - 10) continue;
        const ry = world.railY(rail, this.x);
        const pry = world.railY(rail, clamp(prevX, rail.x0, rail.x1));
        if (prevY <= pry + 4 && this.y >= ry) {
          this.y = ry;
          this.rail = rail;
          this.grindDist = 0;
          this._land(Math.atan2(rail.y1 - rail.y0, rail.x1 - rail.x0), 'rail');
          return;
        }
      }
    }

    const gy = world.groundY(this.x);
    if (gy !== null && this.y >= gy) {
      if (this.prevGap && this.y - gy > 24) {
        // Slammed into the far wall of a chasm.
        this._fall(this.prevGap);
        return;
      }
      this.y = gy;
      this._land(Math.atan(world.slope(this.x)), 'ground');
      return;
    }
    this.prevGap = gy === null ? world.gapAt(this.x) : null;
    if (this.prevGap && this.y > this.prevGap.y + 240) this._fall(this.prevGap);
  }

  _tumble(dt, world) {
    this.crashTimer += dt;
    this.vx *= Math.exp(-1.6 * dt);
    this.vy += PHYS.gravity * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.angVel *= Math.exp(-1.2 * dt);
    this.angle += this.angVel * dt;
    const gy = world.groundY(this.x);
    if (gy !== null && this.y >= gy) {
      this.y = gy;
      this.vy = -Math.abs(this.vy) * 0.3;
    } else if (gy === null) {
      const gap = world.gapAt(this.x);
      if (gap && this.y > gap.y + 240) this._fall(gap);
    }
  }

  // ------------------------------------------------------------ transitions

  _maxSpeed() {
    return PHYS.maxSpeed + (this.boostTimer > 0 ? PHYS.boostSpeed : 0);
  }

  _launch(vx, vy) {
    this.state = 'air';
    this.vx = vx;
    this.vy = vy;
    this.airTime = 0;
    this.rotAccum = 0;
    this.angVel = 0;
    this.jumpTimer = 99;
    this.jumpHeld = false;
    this.rail = null;
  }

  _jump() {
    this._launch(this.vx, this.vy - PHYS.jumpImpulse);
    this.jumpTimer = 0;
    this.jumpHeld = true;
    this.events.push({ type: 'jump', x: this.x, y: this.y });
  }

  _land(surfaceAngle, surface) {
    // diff < 0: nose up / leaning back. diff > 0: nose down.
    const diff = wrapAngle(this.angle - surfaceAngle);
    const ad = Math.abs(diff);
    const tolerance = diff < 0 ? PHYS.landToleranceBack : PHYS.landTolerance;
    if (ad > tolerance) return this._crash('landing');

    // Leaning back past the clean range: you ride it out, but it costs speed.
    const sketchy = ad > PHYS.landTolerance;
    const flips = Math.max(0, Math.round(this.rotAccum / TAU));
    const perfect = ad < PHYS.perfectTolerance;
    let v = this.vx * Math.cos(surfaceAngle) + this.vy * Math.sin(surfaceAngle);
    v *= sketchy ? 1 - PHYS.sketchySpeedLoss : 1 - 0.25 * (ad / PHYS.landTolerance);
    if (flips > 0 && !sketchy) {
      this.boostTimer = PHYS.boostTime * Math.min(flips, 3);
      v += PHYS.boostKick;
    }
    this.speed = clamp(v, PHYS.minSpeed, PHYS.maxSpeed + PHYS.boostSpeed);
    this.events.push({ type: 'land', flips, perfect, sketchy, airTime: this.airTime, surface, x: this.x, y: this.y });

    this.state = surface === 'rail' ? 'grind' : 'ground';
    this.angVel = 0;
    this.rotAccum = 0;
    this.airTime = 0;
    this.flipping = false;
    this.prevGap = null;
    this.landPulse = 1;
    // A tap just before touchdown jumps right away (input buffering).
    if (this.bufferT > 0 && surface === 'ground') {
      this.bufferT = 0;
      this.vx = this.speed * Math.cos(surfaceAngle);
      this.vy = this.speed * Math.sin(surfaceAngle);
      this._jump();
    }
  }

  _endGrind() {
    this.events.push({ type: 'grind', dist: this.grindDist, x: this.x, y: this.y });
    this.grindDist = 0;
  }

  _crash(reason) {
    this.state = 'crashed';
    this.crashTimer = 0;
    this.angVel = 9;
    this.vx *= 0.6;
    this.vy = -260;
    this.boostTimer = 0;
    this.events.push({ type: 'crash', reason, x: this.x, y: this.y });
  }

  _fall(gap) {
    if (this.state !== 'crashed') this.events.push({ type: 'crash', reason: 'chasm', x: this.x, y: this.y });
    this.state = 'fallen';
    this.fellInto = gap;
    this.x = Math.min(this.x, gap.x1 - 6);
    this.vx = 0;
    this.crashTimer = Math.max(this.crashTimer, 0);
  }

  // ------------------------------------------------------------- collisions

  _collide(world) {
    const bx = this.x + Math.sin(this.angle) * 24;
    const by = this.y - Math.cos(this.angle) * 24;

    if (this.invuln <= 0 && this.state !== 'grind') {
      for (const rock of world.rocks) {
        if (Math.abs(rock.x - this.x) > 90) continue;
        const rx = rock.x, ry = rock.y - rock.r * 0.5, rr = rock.r * 0.85;
        if (dist2(this.x, this.y - 6, rx, ry) < (rr + 6) ** 2 || dist2(bx, by, rx, ry) < (rr + 12) ** 2) {
          this._crash('rock');
          return;
        }
      }
    }

    if (this.probe) return; // fairness probes don't collect or pop anything

    for (const c of world.coins) {
      if (c.taken || Math.abs(c.x - this.x) > 60) continue;
      if (dist2(bx, by, c.x, c.y) < 38 * 38) {
        c.taken = true;
        this.events.push({ type: 'coin', x: c.x, y: c.y });
      }
    }

    for (const b of world.balloons) {
      if (b.popped || Math.abs(b.x - this.x) > 70) continue;
      if (dist2(bx, by, b.x, b.y) < 44 * 44) {
        b.popped = true;
        if (this.state === 'grind') this._endGrind();
        const keep = this.state === 'air' ? { air: this.airTime, rot: this.rotAccum, ang: this.angVel } : null;
        this._launch(Math.max(this.vx, PHYS.cruiseSpeed), -PHYS.bounceImpulse);
        if (keep) {
          this.airTime = keep.air;
          this.rotAccum = keep.rot;
          this.angVel = keep.ang;
        }
        this.events.push({ type: 'bounce', x: b.x, y: b.y });
      }
    }
  }
}

const dist2 = (ax, ay, bx, by) => (ax - bx) ** 2 + (ay - by) ** 2;
