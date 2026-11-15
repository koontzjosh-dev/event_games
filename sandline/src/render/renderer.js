// Canvas renderer. Draws purely from game state + the active palette; it
// never changes gameplay. Swap shapes here (or route them through SKINS /
// theme data) to customise the rider, obstacles and scenery.

import { Camera } from './camera.js';
import { THEMES, resolvePalette } from './themes.js';
import { clamp, lerp, lerpAngle, easeOutBack, TAU, rgb, hexToRgb } from '../core/math.js';
import { RNG } from '../core/rng.js';
import { DT, DAY_CYCLE_SECONDS, UNITS_PER_METER } from '../config.js';

// Party-light bulb colours, cycled along each string.
const BULBS = ['#ffcf5a', '#ff7a6b', '#7fe0c2', '#8fc4ff', '#ff9fd6'].map(hexToRgb);

const HAIR_SEGMENTS = 7;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.camera = new Camera();
    this.time = 0;
    this.hair = [];
    this.crouch = 0.3;
    this.lastPos = null;
    this.layerFns = new Map();
    const r = new RNG(99);
    this.stars = Array.from({ length: 150 }, () => ({
      x: r.float(0, 1), y: Math.pow(r.float(0, 1), 1.5) * 0.72, s: r.float(0.5, 1.7), tw: r.float(0.8, 3.5), ph: r.float(0, TAU),
    }));
    this.motes = Array.from({ length: 34 }, () => ({
      x: r.float(0, 1), y: r.float(0.1, 1), d: r.float(0.3, 1), s: r.float(0.8, 2.2), ph: r.float(0, TAU), v: r.float(4, 14),
    }));
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth, H = window.innerHeight;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.canvas.style.width = W + 'px';
    this.canvas.style.height = H + 'px';
    this.dpr = dpr;
    this.W = W;
    this.H = H;
    this.baseScale = Math.min(H / 760, W / 900);
  }

  paletteFor(game) {
    const m = game.mode;
    const theme = THEMES[m.theme] || THEMES.desert;
    const phase = (m.cycleOffset || 0) + game.time / DAY_CYCLE_SECONDS;
    game.palette = resolvePalette(theme, m.timeOfDay, phase);
    return theme;
  }

  draw(game, alpha, frameDt) {
    const { ctx, W, H } = this;
    this.time += frameDt;
    const theme = this.paletteFor(game);
    const pal = game.palette.css, raw = game.palette.raw;
    const p = game.player;
    const px = lerp(p.px, p.x, alpha), py = lerp(p.py, p.y, alpha), pa = lerpAngle(p.pangle, p.angle, alpha);
    const cam = this.camera;
    const s = cam.update(frameDt, game, px, py, this);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this._sky(pal, raw);
    this._layers(theme, pal, cam);

    // ---- world space
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(s, s);
    ctx.translate(-cam.x, -cam.y);
    const view = {
      left: cam.x - W / 2 / s - 60,
      right: cam.x + W / 2 / s + 60,
      top: cam.y - H / 2 / s - 60,
      bottom: cam.y + H / 2 / s + 60,
    };
    const w = game.world;
    this._rails(w, pal, view);
    this._rocks(w, pal, raw, view);
    this._ground(w, pal, view);
    this._coins(w, pal, view);
    this._balloons(w, pal, view);

    const renderTime = game.time - DT + alpha * DT;
    if (game.ghost && game.ghostState) this._ghost(game, renderTime, pal);
    this._rider(game, px, py, pa, pal, frameDt);
    this._particles(game, pal);
    ctx.restore();

    // ---- screen space
    this._motes(pal, raw, cam);
    if (game.ghost && game.ghostState) this._ghostIndicator(game, cam, s, pal);
    this._popups(game, pal);
    if (game.state === 'countdown') this._countdown(game);
    this._vignette();
  }

  // ------------------------------------------------------------------ sky

  _sky(pal, raw) {
    const { ctx, W, H } = this;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, pal.skyTop);
    g.addColorStop(1, pal.skyBottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    if (raw.stars > 0.02) {
      ctx.fillStyle = '#fff';
      for (const st of this.stars) {
        const a = raw.stars * (0.45 + 0.55 * Math.sin(this.time * st.tw + st.ph));
        if (a <= 0.02) continue;
        ctx.globalAlpha = a;
        ctx.fillRect(st.x * W, st.y * H, st.s, st.s);
      }
      ctx.globalAlpha = 1;
    }

    const sx = raw.sunX * W, sy = raw.sunY * H, sr = raw.sunR * H;
    const glow = ctx.createRadialGradient(sx, sy, sr * 0.5, sx, sy, H * 0.55);
    glow.addColorStop(0, rgb(raw.sunGlow, 0.55 * raw.glow));
    glow.addColorStop(0.35, rgb(raw.sunGlow, 0.18 * raw.glow));
    glow.addColorStop(1, rgb(raw.sunGlow, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = pal.sun;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, TAU);
    ctx.fill();
  }

  _layerFn(def) {
    if (this.layerFns.has(def)) return this.layerFns.get(def);
    const r = new RNG(def.seed);
    const p = [r.float(0, TAU), r.float(0, TAU), r.float(0, TAU)];
    const ridge = (v) => 1 - Math.abs(Math.sin(v));
    const fn = def.kind === 'mountain'
      ? (u) => 0.55 * ridge(u * 1.1 + p[0]) + 0.3 * ridge(u * 2.3 + p[1]) + 0.15 * (0.5 + 0.5 * Math.sin(u * 5.7 + p[2]))
      : (u) => {
          const v = u * 1.6 + p[0];
          return 0.55 * (0.5 + 0.5 * Math.sin(v + 0.45 * Math.sin(v))) + 0.3 * (0.5 + 0.5 * Math.sin(u * 3.1 + p[1])) + 0.15 * (0.5 + 0.5 * Math.sin(u * 7.3 + p[2]));
        };
    this.layerFns.set(def, fn);
    return fn;
  }

  _layers(theme, pal, cam) {
    const { ctx, W, H } = this;
    const step = 6;
    theme.layers.forEach((def, i) => {
      const fn = this._layerFn(def);
      const off = clamp((cam.y - cam.ySlow) * this.baseScale * def.depth * 0.6, -H * 0.08, H * 0.08);
      const shift = cam.x * this.baseScale * def.depth;
      ctx.fillStyle = pal['layer' + i];
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let sx = 0; sx <= W + step; sx += step) {
        const u = (shift + sx - W / 2) / H;
        ctx.lineTo(sx, H * (def.base - def.amp * fn(u)) - off);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fill();
    });
  }

  // ---------------------------------------------------------------- world

  _ground(w, pal, view) {
    const ctx = this.ctx;
    const step = 10;
    const xs = [];
    for (let x = Math.floor(view.left / step) * step; x <= view.right + step; x += step) xs.push(x);
    for (const g of w.gaps) {
      if (g.x1 < view.left || g.x0 > view.right) continue;
      xs.push(g.x0 - 0.01, g.x1 + 0.01);
    }
    xs.sort((a, b) => a - b);

    // Chasm depth: darken what shows through the gap.
    for (const g of w.gaps) {
      if (g.x1 < view.left || g.x0 > view.right) continue;
      const grad = ctx.createLinearGradient(0, g.y - 40, 0, g.y + 420);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(8,4,16,0.55)');
      ctx.fillStyle = grad;
      ctx.fillRect(g.x0, g.y - 40, g.x1 - g.x0, view.bottom - g.y + 40);
    }

    // Jagged cliff face down from a chasm lip (dir: +1 = gap is to the right).
    const wall = (x, yTop, dir) => {
      const j = (n) => ((Math.sin(x * 0.37 + n * 12.9) * 43758.5) % 1) * 0.5 + 0.5;
      return [
        [x, yTop], [x - dir * (4 + 6 * j(1)), yTop + 34], [x + dir * (2 + 8 * j(2)), yTop + 90],
        [x - dir * (6 + 10 * j(3)), yTop + 170], [x + dir * (4 * j(4)), yTop + 260], [x - dir * 12, view.bottom],
      ];
    };

    const fill = new Path2D(), edge = new Path2D();
    let run = null;
    const close = (atGap) => {
      if (!run) return;
      if (atGap) for (const [px, py] of wall(run.lx, run.ly, 1).slice(1)) fill.lineTo(px, py);
      else fill.lineTo(run.lx, view.bottom);
      fill.lineTo(run.x0, view.bottom);
      fill.closePath();
      run = null;
    };
    let afterGap = false;
    for (const x of xs) {
      const y = w.groundY(x);
      if (y === null) {
        if (run) close(true);
        afterGap = true;
        continue;
      }
      if (!run) {
        run = { x0: x, lx: x, ly: y };
        if (afterGap) {
          const pts = wall(x, y, -1).reverse();
          fill.moveTo(pts[0][0], pts[0][1]);
          for (const [px, py] of pts.slice(1)) fill.lineTo(px, py);
          run.x0 = pts[0][0];
        } else {
          fill.moveTo(x, view.bottom);
          fill.lineTo(x, y);
        }
        edge.moveTo(x, y);
      } else {
        fill.lineTo(x, y);
        edge.lineTo(x, y);
      }
      run.lx = x;
      run.ly = y;
      afterGap = false;
    }
    close(false);

    ctx.fillStyle = pal.ground;
    ctx.fill(fill);
    ctx.save();
    ctx.clip(fill);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = pal.groundBand;
    ctx.lineWidth = 34;
    ctx.stroke(edge);
    ctx.restore();
    ctx.strokeStyle = pal.groundEdge;
    ctx.lineWidth = 2.5;
    ctx.stroke(edge);
  }

  _rocks(w, pal, raw, view) {
    const ctx = this.ctx;
    for (const r of w.rocks) {
      if (r.x < view.left || r.x > view.right) continue;
      ctx.save();
      ctx.translate(r.x, r.y + 4);
      ctx.rotate(r.ang * 0.6);
      const n = r.shape.length;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const a = Math.PI + (i / (n - 1)) * Math.PI;
        const rr = r.r * r.shape[i];
        const x = Math.cos(a) * rr * 1.2, y = Math.sin(a) * rr * 1.15 - r.r * 0.15;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath();
      const g = ctx.createLinearGradient(-r.r, -r.r * 1.3, r.r * 0.6, 0);
      g.addColorStop(0, rgb(raw.rockLight));
      g.addColorStop(0.55, pal.rock);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.restore();
    }
  }

  /**
   * Grind rails are drawn as a string of party lights tied between two palm
   * trees. The rider grinds along the taut cord; a second, looser strand swags
   * below it for decoration. Bulbs glow more as the sky darkens.
   */
  _rails(w, pal, view) {
    const ctx = this.ctx;
    const glow = 0.25 + 0.75 * pal.stars;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const rail of w.rails) {
      if (rail.x1 + 90 < view.left || rail.x0 - 90 > view.right) continue;
      const len = Math.hypot(rail.x1 - rail.x0, rail.y1 - rail.y0);
      const ux = (rail.x1 - rail.x0) / len, uy = (rail.y1 - rail.y0) / len;
      const at = (d) => [rail.x0 + ux * d, rail.y0 + uy * d];
      const groundAt = (x, y) => w.groundY(x) ?? y + 90;

      // Palm trees at both ends, leaning in toward the lights.
      const [ax, ay] = at(-10), [bx, by] = at(len + 10);
      this._palm(ax, ay, groundAt(ax - 26, ay), -1, pal, rail.x0);
      this._palm(bx, by, groundAt(bx + 26, by), 1, pal, rail.x1);

      // Loose decorative strand swagging below the grind cord.
      const sag = Math.min(46, len * 0.08);
      const swag = (t) => {
        const x = ax + (bx - ax) * t, y = ay + 8 + (by - ay) * t;
        return [x, y + Math.sin(Math.PI * t) * sag];
      };
      ctx.strokeStyle = pal.cord;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let k = 0; k <= 24; k++) ctx[k ? 'lineTo' : 'moveTo'](...swag(k / 24));
      ctx.stroke();

      // The grind cord itself, taut along the rail.
      ctx.strokeStyle = pal.cord;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();

      // Bulbs: hanging from the cord, and along the swag.
      const bulbs = [];
      let i = 0;
      for (let d = 16; d < len; d += 32, i++) bulbs.push([...at(d), i]);
      const n = Math.max(3, Math.round(len / 46));
      for (let k = 1; k < n; k++, i++) bulbs.push([...swag(k / n), i]);
      for (const [x, y, k] of bulbs) {
        const col = BULBS[k % BULBS.length];
        const tw = 0.75 + 0.25 * Math.sin(this.time * 3.1 + k * 1.9 + rail.x0 * 0.01);
        ctx.fillStyle = rgb(col, 0.07 * glow * tw);
        ctx.beginPath();
        ctx.arc(x, y + 7.5, 13, 0, TAU);
        ctx.fill();
        ctx.fillStyle = rgb(col, 0.2 * glow * tw);
        ctx.beginPath();
        ctx.arc(x, y + 7.5, 7.5, 0, TAU);
        ctx.fill();
        ctx.fillStyle = pal.cord;
        ctx.fillRect(x - 1.6, y, 3.2, 3.5);
        ctx.fillStyle = rgb(col, 0.65 + 0.35 * tw);
        ctx.beginPath();
        ctx.ellipse(x, y + 7.5, 3.8, 5, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = `rgba(255,255,255,${0.55 * tw})`;
        ctx.beginPath();
        ctx.arc(x - 1.1, y + 6.2, 1.3, 0, TAU);
        ctx.fill();
      }
    }
  }

  /** A palm whose crown sits at (tx, ty), rooted at ground height gy, leaning toward the line. */
  _palm(tx, ty, gy, side, pal, seed) {
    const ctx = this.ctx;
    const crownY = ty - 34;
    const bx = tx + side * 26, by = gy + 6;
    const cx = tx + side * 2, cy = crownY;
    const mx = (bx + cx) / 2 + side * 14, my = (by + cy) / 2;
    const pt = (t) => {
      const u = 1 - t;
      return [u * u * bx + 2 * u * t * mx + t * t * cx, u * u * by + 2 * u * t * my + t * t * cy];
    };
    // Trunk: tapering, with ring marks.
    const steps = 14;
    for (let k = 0; k < steps; k++) {
      const [x0, y0] = pt(k / steps), [x1, y1] = pt((k + 1) / steps);
      ctx.strokeStyle = pal.trunk;
      ctx.lineWidth = 12 - 5 * (k / steps);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    ctx.strokeStyle = pal.trunkShade;
    ctx.lineWidth = 1.6;
    const ringN = Math.max(4, Math.round((by - cy) / 10));
    for (let k = 1; k < ringN; k++) {
      const t = k / ringN;
      const [x, y] = pt(t), [x2, y2] = pt(Math.min(1, t + 0.02));
      const nx = -(y2 - y), ny = x2 - x, nl = Math.hypot(nx, ny) || 1;
      const hw = (12 - 5 * t) / 2;
      ctx.beginPath();
      ctx.moveTo(x - (nx / nl) * hw, y - (ny / nl) * hw);
      ctx.lineTo(x + (nx / nl) * hw * 0.3, y + (ny / nl) * hw * 0.3 + 2);
      ctx.stroke();
    }
    // Fronds: drooping leaves fanned around the crown, swaying gently.
    const sway = Math.sin(this.time * 1.4 + seed * 0.013) * 0.06;
    const fronds = [-2.75, -2.25, -1.8, -1.35, -0.85, -0.4, 0.05];
    for (let f = 0; f < fronds.length; f++) {
      const a = fronds[f] + sway * (1 + f * 0.2);
      const L = 58 + (f % 3) * 8;
      const ex = cx + Math.cos(a) * L, ey = cy + Math.sin(a) * L * 0.6 + 16 + Math.abs(Math.cos(a)) * 10;
      const qx = cx + Math.cos(a) * L * 0.5, qy = cy + Math.sin(a) * L * 0.7 - 6;
      const nx = -(ey - cy) / L, ny = (ex - cx) / L;
      ctx.fillStyle = f % 2 ? pal.frondShade : pal.frond;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.quadraticCurveTo(qx + nx * 12, qy + ny * 12, ex, ey);
      ctx.quadraticCurveTo(qx - nx * 5, qy - ny * 5, cx, cy);
      ctx.fill();
    }
    ctx.fillStyle = pal.trunkShade;
    for (const [ox, oy] of [[-4, 4], [3, 5], [0, 8]]) {
      ctx.beginPath();
      ctx.arc(cx + ox, cy + oy, 4, 0, TAU);
      ctx.fill();
    }
  }

  _coins(w, pal, view) {
    const ctx = this.ctx;
    for (const c of w.coins) {
      if (c.taken || c.x < view.left || c.x > view.right) continue;
      const spin = Math.max(0.18, Math.abs(Math.cos(this.time * 3 + c.x * 0.01)));
      ctx.fillStyle = pal.coin;
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, 8 * spin, 8, 0, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.ellipse(c.x - 2 * spin, c.y - 2.5, 2.4 * spin, 2.4, 0, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  _balloons(w, pal, view) {
    const ctx = this.ctx;
    for (const b of w.balloons) {
      if (b.popped || b.x < view.left || b.x > view.right) continue;
      const y = b.y + Math.sin(this.time * 2 + b.phase) * 5;
      ctx.strokeStyle = pal.rider;
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(b.x, y + 24);
      ctx.quadraticCurveTo(b.x + 6 * Math.sin(this.time * 3 + b.phase), y + 44, b.x, y + 62);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = pal.balloon;
      ctx.beginPath();
      ctx.ellipse(b.x, y, 19, 23, 0, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(b.x - 4, y + 25);
      ctx.lineTo(b.x + 4, y + 25);
      ctx.lineTo(b.x, y + 21);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.ellipse(b.x - 7, y - 8, 4, 7, -0.4, 0, TAU);
      ctx.fill();
    }
  }

  _particles(game, pal) {
    const ctx = this.ctx;
    for (const q of game.particles.list) {
      ctx.globalAlpha = clamp(q.life / q.max, 0, 1) * 0.9;
      ctx.fillStyle = pal[q.color] || q.color;
      ctx.beginPath();
      ctx.arc(q.x, q.y, q.size, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- rider

  _rider(game, x, y, ang, pal, dt) {
    const p = game.player, ctx = this.ctx;
    const target =
      p.state === 'air' ? (p.flipping ? 0.75 : 0.08)
      : p.state === 'crashed' || p.state === 'fallen' ? 0.9
      : 0.32 + p.landPulse * 0.55;
    this.crouch += (target - this.crouch) * (1 - Math.exp(-14 * dt));
    const c = this.crouch;
    if (!p.alive) {
      // Tumble around the body's centre so the rider doesn't sink into the sand.
      const cy = y - 22;
      x = x - 22 * Math.sin(ang);
      y = cy + 22 * Math.cos(ang);
    }

    // Ponytail: chain of points trailing the back of the head in world space.
    const nlx = -1 + c * 5, nly = -52 + c * 13;
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const nx = x + nlx * cos - nly * sin, ny = y + nlx * sin + nly * cos;
    let mvx = 1, mvy = 0;
    if (this.lastPos) {
      const dx = x - this.lastPos.x, dy = y - this.lastPos.y, m = Math.hypot(dx, dy);
      if (m > 0.01 && m < 200) { mvx = dx / m; mvy = dy / m; }
    }
    this.lastPos = { x, y };
    if (this.hairGame !== game) {
      this.hair = Array.from({ length: HAIR_SEGMENTS }, (_, i) => ({ x: nx - i * 4, y: ny + i * 2 }));
      this.hairGame = game;
    }
    const seg = 4.2;
    this.hair[0].x = nx;
    this.hair[0].y = ny;
    for (let i = 1; i < HAIR_SEGMENTS; i++) {
      const prev = this.hair[i - 1], pt = this.hair[i];
      const f = i / HAIR_SEGMENTS;
      // Streams back from the motion with a soft S-wave and a droop toward the tip.
      const wave = Math.sin(this.time * 9 - i * 1.25) * (0.8 + 2.2 * f);
      const tx = prev.x - mvx * seg - mvy * wave, ty = prev.y - mvy * seg + mvx * wave + 1.1 + 1.4 * f;
      const k = 1 - Math.exp(-22 * dt);
      pt.x += (tx - pt.x) * k;
      pt.y += (ty - pt.y) * k;
      const dx = pt.x - prev.x, dy = pt.y - prev.y, d = Math.hypot(dx, dy);
      if (d > seg * 1.12) { pt.x = prev.x + (dx / d) * seg * 1.12; pt.y = prev.y + (dy / d) * seg * 1.12; }
    }

    const blink = p.invuln > 0 && Math.sin(this.time * 28) > 0 ? 0.35 : 1;
    ctx.globalAlpha = blink;
    if (p.state === 'fallen' && p.crashTimer > 0.8) ctx.globalAlpha = 0;

    if (p.boostTimer > 0) {
      const g = ctx.createRadialGradient(x, y - 24, 4, x, y - 24, 46);
      g.addColorStop(0, rgb(game.palette.raw.accent, 0.35));
      g.addColorStop(1, rgb(game.palette.raw.accent, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y - 24, 46, 0, TAU);
      ctx.fill();
    }

    // Ponytail: a tapered lock, thick at the tie and thin at the tip.
    ctx.strokeStyle = pal.hair;
    ctx.lineCap = 'round';
    for (let i = 1; i < HAIR_SEGMENTS; i++) {
      ctx.lineWidth = 5.6 * Math.sin(Math.PI * (0.25 + 0.75 * (1 - i / HAIR_SEGMENTS))) + 0.8;
      ctx.beginPath();
      ctx.moveTo(this.hair[i - 1].x, this.hair[i - 1].y);
      ctx.lineTo(this.hair[i].x, this.hair[i].y);
      ctx.stroke();
    }
    drawRider(ctx, x, y, ang, c, pal.rider, pal.board, { hair: pal.hair, lens: pal.lens });
    ctx.globalAlpha = 1;
  }

  _ghost(game, t, pal) {
    const g = game.ghost.at(Math.max(0, t));
    const ctx = this.ctx;
    const c = g.state === 'air' ? 0.1 : 0.32;
    ctx.globalAlpha = 0.32;
    drawRider(ctx, g.x, g.y, g.angle, c, '#ffffff', '#ffffff');
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = '#fff';
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('BEST', g.x, g.y - 68);
    ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- overlay

  _motes(pal, raw, cam) {
    const { ctx, W, H } = this;
    ctx.fillStyle = pal.mote;
    for (const m of this.motes) {
      let x = (m.x * W - cam.x * this.baseScale * 0.5 * m.d + this.time * m.v) % W;
      if (x < 0) x += W;
      const y = m.y * H + Math.sin(this.time * 0.6 + m.ph) * 12;
      ctx.globalAlpha = 0.18 + 0.2 * Math.sin(this.time * 0.9 + m.ph) ** 2;
      ctx.beginPath();
      ctx.arc(x, y, m.s, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  _ghostIndicator(game, cam, s, pal) {
    const g = game.ghostState;
    const { ctx, W, H } = this;
    const sx = (g.x - cam.x) * s + W / 2;
    if (sx > 30 && sx < W - 30) return;
    const ahead = sx >= W - 30;
    const sy = clamp((g.y - 30 - cam.y) * s + H / 2, 70, H - 70);
    const x = ahead ? W - 22 : 22;
    const meters = Math.abs(Math.round((g.x - game.player.x) / UNITS_PER_METER));
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    const d = ahead ? 1 : -1;
    ctx.moveTo(x + 8 * d, sy);
    ctx.lineTo(x - 6 * d, sy - 9);
    ctx.lineTo(x - 6 * d, sy + 9);
    ctx.closePath();
    ctx.fill();
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = ahead ? 'right' : 'left';
    ctx.fillText(`BEST ${meters}m`, x - 12 * d, sy + 4);
    ctx.globalAlpha = 1;
  }

  _popups(game, pal) {
    const { ctx, W, H } = this;
    const list = game.scoring.popups;
    ctx.textAlign = 'center';
    list.forEach((p, i) => {
      const age = p.max - p.life;
      const t = clamp(age / 0.22, 0, 1);
      const scale = easeOutBack(t);
      const a = Math.min(1, p.life / 0.4);
      // Newest on top, older ones stack below it.
      const y = H * 0.2 + (list.length - 1 - i) * clamp(H * 0.075, 42, 60);
      ctx.save();
      ctx.translate(W / 2, y);
      ctx.scale(scale, scale);
      ctx.globalAlpha = a;
      ctx.shadowColor = 'rgba(0,0,0,0.25)';
      ctx.shadowBlur = 12;
      ctx.fillStyle = p.kind === 'bad' ? 'rgba(255,255,255,0.75)' : '#fff';
      ctx.font = `600 ${Math.round(clamp(H * 0.042, 20, 34))}px "Avenir Next", system-ui, sans-serif`;
      ctx.fillText(p.text, 0, 0);
      if (p.pts) {
        ctx.font = `500 ${Math.round(clamp(H * 0.026, 13, 20))}px "Avenir Next", system-ui, sans-serif`;
        ctx.fillStyle = pal.coin;
        ctx.fillText(p.pts, 0, clamp(H * 0.034, 18, 28));
      }
      ctx.restore();
    });
  }

  _countdown(game) {
    const { ctx, W, H } = this;
    const n = Math.ceil(game.countdown);
    const frac = game.countdown - Math.floor(game.countdown);
    const scale = 1 + frac * 0.4;
    ctx.save();
    ctx.translate(W / 2, H * 0.4);
    ctx.scale(scale, scale);
    ctx.globalAlpha = Math.min(1, frac * 2.5);
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(0,0,0,0.3)';
    ctx.shadowBlur = 20;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `300 ${Math.round(H * 0.16)}px "Avenir Next", system-ui, sans-serif`;
    ctx.fillText(String(n), 0, 0);
    ctx.restore();
  }

  _vignette() {
    const { ctx, W, H } = this;
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.max(W, H) * 0.8);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(10,5,20,0.28)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
}

/** Rider in local space: origin = board contact point, -y = up. c = crouch 0..1. */
export function drawRider(ctx, x, y, ang, c, body, board, look = null) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.strokeStyle = board;
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.moveTo(-25, -5);
  ctx.quadraticCurveTo(-23, -2, -17, -2);
  ctx.lineTo(17, -2);
  ctx.quadraticCurveTo(23, -2, 25, -5.5);
  ctx.stroke();

  const hipY = -24 + c * 8, shY = -40 + c * 12, headY = -48.5 + c * 13;
  const lean = 2 + c * 5;
  ctx.strokeStyle = body;
  ctx.fillStyle = body;
  ctx.lineWidth = 5.5;
  ctx.beginPath();
  ctx.moveTo(-8, -5);
  ctx.lineTo(-9 - c * 2, -14 + c * 2);
  ctx.lineTo(lean * 0.3 - 1, hipY);
  ctx.moveTo(8, -5);
  ctx.lineTo(10 + c * 3, -14 + c * 2);
  ctx.lineTo(lean * 0.3 + 1, hipY);
  ctx.stroke();

  ctx.lineWidth = 7.5;
  ctx.beginPath();
  ctx.moveTo(lean * 0.3, hipY);
  ctx.lineTo(lean, shY);
  ctx.stroke();

  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(lean, shY + 2);
  ctx.lineTo(lean - 12, shY + 9 + c * 3);
  ctx.moveTo(lean, shY + 2);
  ctx.lineTo(lean + 12, shY + 8 - c * 2);
  ctx.stroke();

  const hx = lean + 2;
  ctx.beginPath();
  ctx.arc(hx, headY, 6.3, 0, TAU);
  ctx.fill();
  if (look) {
    // Hair: swept over the top and back of the head, gathered into the tie.
    ctx.fillStyle = look.hair;
    ctx.beginPath();
    ctx.arc(hx, headY, 6.9, Math.PI * 0.82, Math.PI * 1.88);
    ctx.quadraticCurveTo(hx + 1, headY - 2.5, hx - 4, headY - 1);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(hx - 5.6, headY - 3.4, 2.1, 0, TAU); // the tie
    ctx.fillStyle = body;
    ctx.fill();
    // Off-road goggles: strap round the head, tinted lens at the front, glint.
    ctx.strokeStyle = body;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(hx - 6.6, headY - 0.6);
    ctx.lineTo(hx + 3, headY - 0.9);
    ctx.stroke();
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.roundRect(hx + 1.2, headY - 3.6, 7.4, 5.4, 2.2);
    ctx.fill();
    ctx.fillStyle = look.lens;
    ctx.beginPath();
    ctx.roundRect(hx + 2.4, headY - 2.6, 5.4, 3.4, 1.5);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillRect(hx + 5.6, headY - 2.2, 1.2, 1.2);
  }
  ctx.restore();
}
