// Follows the rider: locked horizontally (rider sits left of center so you
// can see what's coming), smoothed vertically with look-ahead at the terrain,
// and zooms out on big air and high speed.

import { clamp, lerp, damp } from '../core/math.js';

export class Camera {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.ySlow = 0;
    this.zoom = 1;
    this.game = null;
  }

  update(dt, game, px, py, view) {
    const p = game.player, w = game.world;
    const gy = w.groundY(px);
    const alt = gy === null ? 260 : Math.max(0, gy - py);
    const speed = p.state === 'air' ? Math.hypot(p.vx, p.vy) : p.speed;
    const tz = clamp(1.04 - alt / 1600 - Math.max(0, speed - 520) / 3000, 0.64, 1.04);
    const snap = this.game !== game;
    this.zoom = snap ? tz : this.zoom + (tz - this.zoom) * damp(1.8, dt);

    const s = view.baseScale * this.zoom;
    this.x = px + (view.W * 0.5 - view.W * 0.26) / s;

    if (p.state !== 'fallen') {
      const ahead = w.groundY(px + 380);
      const ty = (ahead === null ? py : lerp(py, ahead, 0.35)) - (view.H * 0.04) / s;
      if (snap) this.y = this.ySlow = ty;
      else this.y += (ty - this.y) * damp(4.5, dt);
      // Keep the rider comfortably in frame.
      const top = view.H * 0.16, bot = view.H * 0.8;
      const sy = (py - this.y) * s + view.H / 2;
      if (sy < top) this.y = py - (top - view.H / 2) / s;
      else if (sy > bot) this.y = py - (bot - view.H / 2) / s;
    }
    this.ySlow += (this.y - this.ySlow) * damp(0.5, dt);
    this.game = game;
    return s;
  }
}
