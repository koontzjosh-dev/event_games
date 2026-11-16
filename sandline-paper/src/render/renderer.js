// Canvas renderer. Draws purely from game state + the active palette; it
// never changes gameplay. Swap shapes here (or route them through SKINS /
// theme data) to customise the rider, obstacles and scenery.

import { Camera } from './camera.js';
import { THEMES, resolvePalette } from './themes.js';
import { clamp, lerp, lerpAngle, easeOutBack, TAU, rgb, hexToRgb } from '../core/math.js';
import { RNG } from '../core/rng.js';
import { DT, DAY_CYCLE_SECONDS, UNITS_PER_METER } from '../config.js';
import { noise, jag, rim, tornShape, circlePts, drawSheet, makeTexture } from './paper.js';

const mixRgb = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Torn-paper clouds: position (0..1 of a wrapped span), height, size, parallax.
const CLOUDS = [
  { x: 0.08, y: 0.16, w: 210, h: 16, depth: 0.03 },
  { x: 0.46, y: 0.09, w: 150, h: 12, depth: 0.02 },
  { x: 0.78, y: 0.26, w: 190, h: 15, depth: 0.04 },
];

// Party-light bulb colours, cycled along each string.
const BULBS = ['#ffcf5a', '#ff7a6b', '#7fe0c2', '#8fc4ff', '#ff9fd6'].map(hexToRgb);

const HAIR_SEGMENTS = 7;

/** Cache keyed by objects (weakly, so dropped world objects are freed) or by strings. */
class WeakMapOrMap {
  constructor() { this.w = new WeakMap(); this.m = new Map(); }
  get(k) { return typeof k === 'object' ? this.w.get(k) : this.m.get(k); }
  set(k, v) { typeof k === 'object' ? this.w.set(k, v) : this.m.set(k, v); }
}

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
    this.shapes = new WeakMapOrMap();
    this.texPattern = this.ctx.createPattern(makeTexture(), 'repeat');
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
    // Paper art is soft, so 1.5x is plenty and keeps phones fast.
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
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
    this._sky(pal, raw, cam);
    this._layers(theme, pal, raw, cam);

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
    this._rails(w, pal, raw, view);
    this._rocks(w, pal, raw, view);
    this._ground(w, pal, raw, view);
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

  // ------------------------------------------------------------------ paper

  /** Cached torn shape (key -> {under, top}). */
  _shape(key, make) {
    let s = this.shapes.get(key);
    if (!s) {
      s = make();
      this.shapes.set(key, s);
    }
    return s;
  }

  /** The paper texture as a pattern, anchored so it moves with what it's on. */
  _tex(ox = 0, oy = 0, scale = 1) {
    const t = this.texPattern;
    t.setTransform(new DOMMatrix([scale, 0, 0, scale, ox, oy]));
    return t;
  }

  /** A sheet's colour, blending wet-in-wet into a second colour in broad soft
   *  horizontal bands (one opaque gradient, so it costs a single fill). */
  _wash(x0, x1, key0, keyScale, base, other, seed, strength = 0.7) {
    const g = this.ctx.createLinearGradient(x0, 0, x1, 0);
    const n = 12;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const v = 0.5 + 0.5 * noise((key0 + (x1 - x0) * t) / keyScale, seed);
      const a = clamp((v - 0.42) / 0.3, 0, 1);
      g.addColorStop(t, rgb(mixRgb(base, other, a * a * (3 - 2 * a) * strength)));
    }
    return g;
  }

  // ------------------------------------------------------------------ sky

  _sky(pal, raw, cam) {
    const { ctx, W, H } = this;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, pal.skyTop);
    g.addColorStop(1, pal.skyBottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = this._tex(-(cam.x * this.baseScale * 0.01) % 384, 0);
    ctx.fillRect(0, 0, W, H);

    if (raw.stars > 0.02) {
      ctx.fillStyle = pal.paper;
      for (const st of this.stars) {
        const a = raw.stars * (0.45 + 0.55 * Math.sin(this.time * st.tw + st.ph));
        if (a <= 0.02) continue;
        ctx.globalAlpha = a;
        ctx.fillRect(st.x * W, st.y * H, st.s + 0.4, st.s + 0.4);
      }
      ctx.globalAlpha = 1;
    }

    const sx = raw.sunX * W, sy = raw.sunY * H, sr = raw.sunR * H;
    const glow = ctx.createRadialGradient(sx, sy, sr * 0.5, sx, sy, H * 0.5);
    glow.addColorStop(0, rgb(raw.sunGlow, 0.4 * raw.glow));
    glow.addColorStop(0.35, rgb(raw.sunGlow, 0.12 * raw.glow));
    glow.addColorStop(1, rgb(raw.sunGlow, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // Sun / moon: a torn paper disc.
    const sun = this._shape('sun', () => tornShape(circlePts(40, 56), 31, { amp: 1.1, base: 1.2, wide: 5 }));
    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(sr / 40, sr / 40);
    drawSheet(ctx, sun, pal.sun, pal.paper, this._tex(0, 0, 40 / sr), 0.6);
    ctx.restore();

    // Torn-paper clouds drifting slowly with the camera.
    const cloudCol = (raw.stars > 0.5 ? mixRgb(raw.layer0, [255, 255, 255], 0.25) : mixRgb(raw.skyBottom, [255, 255, 255], 0.35));
    const blendCol = raw.stars > 0.5 ? raw.layer0 : raw.sun;
    const span = W + 600;
    CLOUDS.forEach((c, i) => {
      const s = this._shape('cloud' + i, () => {
        const ww = c.w, hh = c.h;
        return tornShape([[0, 0, 0], [ww * 0.5, -hh * 0.6, ww * 0.5], [ww, 0, ww], [ww * 0.6, hh, ww * 1.6], [ww * 0.1, hh * 0.7, ww * 2.2]], 21 + i, { amp: 1.1, base: 0.9, wide: 3 });
      });
      const sc = Math.max(0.7, this.baseScale * 1.3);
      let x = (c.x * span - cam.x * this.baseScale * c.depth) % span;
      if (x < 0) x += span;
      x -= 300;
      ctx.save();
      ctx.translate(x, c.y * H);
      ctx.scale(sc, sc);
      drawSheet(ctx, s, this._wash(0, c.w, i * 300, 120, cloudCol, blendCol, 60 + i, 0.6), pal.paper, this._tex(), 0.4);
      ctx.restore();
    });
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

  /** Background dunes: each a torn paper strip, blended toward the layer behind it. */
  _layers(theme, pal, raw, cam) {
    const { ctx, W, H } = this;
    const step = 3;
    const k = Math.max(0.8, this.baseScale * 1.2);
    theme.layers.forEach((def, i) => {
      const fn = this._layerFn(def);
      const off = clamp((cam.y - cam.ySlow) * this.baseScale * def.depth * 0.6, -H * 0.08, H * 0.08);
      const shift = cam.x * this.baseScale * def.depth;
      const seed = 41 + i;
      const under = new Path2D(), top = new Path2D(), edge = new Path2D();
      under.moveTo(-10, H + 10);
      top.moveTo(-10, H + 10);
      for (let sx = -6; sx <= W + step + 6; sx += step) {
        const u = (shift + sx - W / 2) / H;
        const y = H * (def.base - def.amp * fn(u)) - off;
        const key = (shift + sx) / k;
        const ty = y + 1.3 * k * jag(key, seed);
        under.lineTo(sx, y - k * rim(key, seed, 1.3, 1.4, 6));
        top.lineTo(sx, ty);
        edge[sx > -6 ? 'lineTo' : 'moveTo'](sx, ty + 1.6 * k);
      }
      under.lineTo(W + 10, H + 10);
      top.lineTo(W + 10, H + 10);
      under.closePath();
      top.closePath();
      const behind = i === 0 ? raw.skyBottom : raw['layer' + (i - 1)];
      drawSheet(ctx, { under, top }, this._wash(0, W, shift, H * 0.7, raw['layer' + i], behind, seed, 0.65), pal.paper,
        this._tex(-shift % 384, -off), 0.6 + i * 0.25);
      this._edgeShade(edge, raw['layer' + i], k);
    });
  }

  /** Watercolour pools darker at the edge of a wash, and soaks into the torn fibres. */
  _edgeShade(edge, col, k) {
    const ctx = this.ctx;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = rgb(col.map((v) => v * 0.7), 0.35);
    ctx.lineWidth = 3 * k;
    ctx.stroke(edge);
  }

  // ---------------------------------------------------------------- world

  /**
   * The riding slope as three stacked torn sheets: a pale ridge (the line you
   * ride), the sand body just below it, and a deep-shade sheet further down.
   * Chasm walls cut through all three.
   */
  _ground(w, pal, raw, view) {
    const ctx = this.ctx;
    const step = 4;
    const xs = [];
    for (let x = Math.floor(view.left / step) * step; x <= view.right + step; x += step) xs.push(x);
    for (const g of w.gaps) {
      if (g.x1 < view.left || g.x0 > view.right) continue;
      xs.push(g.x0 - 0.01, g.x1 + 0.01);
    }
    xs.sort((a, b) => a - b);
    const gs = xs.map((x) => w.groundY(x));

    // Chasm depth: darken what shows through the gap.
    for (const g of w.gaps) {
      if (g.x1 < view.left || g.x0 > view.right) continue;
      const grad = ctx.createLinearGradient(0, g.y - 40, 0, g.y + 420);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(8,4,16,0.5)');
      ctx.fillStyle = grad;
      ctx.fillRect(g.x0, g.y - 40, g.x1 - g.x0, view.bottom - g.y + 40);
    }

    const wall = (x, yTop, dir, out) => {
      const j = (n) => ((Math.sin(x * 0.37 + n * 12.9) * 43758.5) % 1) * 0.5 + 0.5;
      return [
        [x + dir * out, yTop], [x - dir * (4 + 6 * j(1)) + dir * out, yTop + 34], [x + dir * (2 + 8 * j(2)) + dir * out, yTop + 90],
        [x - dir * (6 + 10 * j(3)) + dir * out, yTop + 170], [x + dir * (4 * j(4)) + dir * out, yTop + 260], [x - dir * 12 + dir * out, view.bottom],
      ];
    };
    // Build one sheet's outline. yOff(x) = offset from the ground line; `out` pushes chasm walls outward (under-sheet).
    // thick > 0: the sheet stops `thick` below the ground line (the next sheet covers the rest).
    const build = (yOff, out, thick) => {
      const fill = new Path2D(), edge = new Path2D();
      let run = null, afterGap = false;
      const close = (atGap) => {
        if (!run) return;
        if (atGap) for (const [px, py] of wall(run.lx, run.ly, 1, out).slice(1)) fill.lineTo(px, py);
        else fill.lineTo(run.lx, view.bottom);
        if (thick) {
          fill.lineTo(run.lx, Math.min(view.bottom, run.lg + thick));
          for (let k = run.pts.length - 1; k >= 0; k--) fill.lineTo(run.pts[k][0], Math.min(view.bottom, run.pts[k][1] + thick));
          fill.lineTo(run.x0, Math.min(view.bottom, run.pts[0][1] + thick));
        } else fill.lineTo(run.x0, view.bottom);
        fill.lineTo(run.x0, view.bottom);
        fill.closePath();
        run = null;
      };
      for (let i = 0; i < xs.length; i++) {
        const x = xs[i], g = gs[i];
        if (g === null) {
          if (run) close(true);
          afterGap = true;
          continue;
        }
        const y = g + yOff(x);
        if (!run) {
          run = { x0: x, lx: x, ly: y, lg: g, pts: [] };
          if (afterGap) {
            const pts = wall(x, y, -1, out).reverse();
            fill.moveTo(pts[0][0], pts[0][1]);
            for (const [px, py] of pts.slice(1)) fill.lineTo(px, py);
            run.x0 = pts[0][0];
          } else {
            fill.moveTo(x, view.bottom);
            fill.lineTo(x, y);
          }
          edge.moveTo(x, y + 1.6);
        } else {
          fill.lineTo(x, y);
          edge.lineTo(x, y + 1.6);
        }
        run.lx = x;
        run.ly = y;
        run.lg = g;
        if (thick && (run.pts.length === 0 || x - run.pts[run.pts.length - 1][0] >= 24)) run.pts.push([x, g]);
        afterGap = false;
      }
      close(false);
      return { fill, edge };
    };

    const sheets = [
      { dy: () => 0, col: 'groundEdge', blend: raw.layer0, seed: 61, depth: 1.2, thick: 40 },
      { dy: (x) => 14 + 3 * noise(x / 70, 2), col: 'groundBand', blend: raw.layer2, seed: 62, depth: 1.4, thick: 90 },
      { dy: (x) => 70 + 6 * noise(x / 90, 3), col: 'ground', blend: raw.groundBand, seed: 63, depth: 1.6, thick: 0 },
    ];
    for (const sh of sheets) {
      const under = build((x) => sh.dy(x) - rim(x, sh.seed, 1.3, 1.4, 6), 2.5, sh.thick);
      const top = build((x) => sh.dy(x) + 1.3 * jag(x, sh.seed), 0, sh.thick);
      drawSheet(ctx, { under: under.fill, top: top.fill }, this._wash(view.left, view.right, view.left, 500, raw[sh.col], sh.blend, sh.seed, 0.55),
        pal.paper, this._tex(), sh.depth);
      this._edgeShade(top.edge, raw[sh.col], 1);
    }
  }

  _rocks(w, pal, raw, view) {
    const ctx = this.ctx;
    for (const r of w.rocks) {
      if (r.x < view.left || r.x > view.right) continue;
      const s = this._shape(r, () => {
        const n = r.shape.length, pts = [];
        for (let i = 0; i < n; i++) {
          const a = Math.PI + (i / (n - 1)) * Math.PI;
          const rr = r.r * r.shape[i];
          pts.push([Math.cos(a) * rr * 1.2, Math.sin(a) * rr * 1.15 - r.r * 0.15, i * 12]);
        }
        pts.push([r.r * 0.9, r.r * 0.3, n * 12 + 10], [-r.r * 0.9, r.r * 0.3, n * 12 + 40]);
        return tornShape(pts, 81 + (r.x | 0) % 97, { amp: 1, base: 1, wide: 2.5 });
      });
      ctx.save();
      ctx.translate(r.x, r.y + 4);
      ctx.rotate(r.ang * 0.6);
      const g = ctx.createLinearGradient(-r.r, -r.r * 1.3, r.r * 0.6, 0);
      g.addColorStop(0, rgb(mixRgb(raw.rock, raw.rockLight, 0.7)));
      g.addColorStop(0.6, pal.rock);
      drawSheet(ctx, s, g, pal.paper, this._tex(), 1);
      ctx.restore();
    }
  }

  /**
   * Grind rails: a string of party lights tied between two paper palm trees.
   * The rider grinds along the taut cord; a looser strand swags below it.
   */
  _rails(w, pal, raw, view) {
    const ctx = this.ctx;
    const glow = 0.25 + 0.75 * raw.stars;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const bulb = this._shape('bulb', () => tornShape(circlePts(4.2, 18, 1.25), 300, { amp: 0.35, base: 0.9, wide: 0.6, step: 1.5 }));
    for (const rail of w.rails) {
      if (rail.x1 + 90 < view.left || rail.x0 - 90 > view.right) continue;
      const len = Math.hypot(rail.x1 - rail.x0, rail.y1 - rail.y0);
      const ux = (rail.x1 - rail.x0) / len, uy = (rail.y1 - rail.y0) / len;
      const at = (d) => [rail.x0 + ux * d, rail.y0 + uy * d];
      const groundAt = (x, y) => w.groundY(x) ?? y + 90;
      const [ax, ay] = at(-10), [bx, by] = at(len + 10);
      const palms = this._shape(rail, () => [
        this._palmShapes(ax, ay, groundAt(ax - 26, ay), -1, rail.x0 | 0),
        this._palmShapes(bx, by, groundAt(bx + 26, by), 1, rail.x1 | 0),
      ]);
      for (const pm of palms) this._palm(pm, pal);

      const sag = Math.min(46, len * 0.08);
      const swag = (t) => [ax + (bx - ax) * t, ay + 8 + (by - ay) * t + Math.sin(Math.PI * t) * sag];
      ctx.strokeStyle = pal.cord;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let k = 0; k <= 24; k++) ctx[k ? 'lineTo' : 'moveTo'](...swag(k / 24));
      ctx.stroke();
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();

      const bulbs = [];
      let i = 0;
      for (let d = 16; d < len; d += 32, i++) bulbs.push([...at(d), i]);
      const n = Math.max(3, Math.round(len / 46));
      for (let k = 1; k < n; k++, i++) bulbs.push([...swag(k / n), i]);
      for (const [x, y, k] of bulbs) {
        const col = BULBS[k % BULBS.length];
        const tw = 0.75 + 0.25 * Math.sin(this.time * 3.1 + k * 1.9 + rail.x0 * 0.01);
        ctx.fillStyle = rgb(col, 0.08 * glow * tw);
        ctx.beginPath();
        ctx.arc(x, y + 8, 14, 0, TAU);
        ctx.fill();
        ctx.fillStyle = rgb(col, 0.2 * glow * tw);
        ctx.beginPath();
        ctx.arc(x, y + 8, 8, 0, TAU);
        ctx.fill();
        ctx.fillStyle = pal.cord;
        ctx.fillRect(x - 1.6, y, 3.2, 3.5);
        ctx.save();
        ctx.translate(x, y + 8);
        ctx.rotate(k * 0.9);
        drawSheet(ctx, bulb, rgb(col, 0.7 + 0.3 * tw), pal.paper, null, 0.3);
        ctx.restore();
      }
    }
  }

  /** Torn-paper geometry for one palm (built once per rail). */
  _palmShapes(tx, ty, gy, side, seed) {
    const crownY = ty - 34;
    const bx = tx + side * 26, by = gy + 8;
    const cx = tx + side * 2, cy = crownY;
    const mx = (bx + cx) / 2 + side * 14, my = (by + cy) / 2;
    const pt = (t) => {
      const u = 1 - t;
      return [u * u * bx + 2 * u * t * mx + t * t * cx, u * u * by + 2 * u * t * my + t * t * cy];
    };
    const L = [], R = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16, [x, y] = pt(t), [x2, y2] = pt(Math.min(1, t + 0.01));
      let nx = -(y2 - y), ny = x2 - x;
      const l = Math.hypot(nx, ny) || 1;
      nx /= l;
      ny /= l;
      const hw = 6.5 - 2.8 * t;
      L.push([x + nx * hw, y + ny * hw, i * 10]);
      R.unshift([x - nx * hw, y - ny * hw, 400 - i * 10]);
    }
    const trunk = tornShape([...L, ...R], seed, { amp: 0.8, base: 1, wide: 2.5 });
    // Fronds in crown-local space, so they can sway as a whole.
    const fronds = [-2.75, -2.25, -1.8, -1.35, -0.85, -0.4, 0.05].map((a, f) => {
      const Lf = 58 + (f % 3) * 8;
      const ex = Math.cos(a) * Lf, ey = Math.sin(a) * Lf * 0.6 + 16 + Math.abs(Math.cos(a)) * 10;
      const qx = Math.cos(a) * Lf * 0.5, qy = Math.sin(a) * Lf * 0.7 - 6;
      const nx = -ey / Lf, ny = ex / Lf;
      const q = (t, wd) => {
        const u = 1 - t;
        return [2 * u * t * (qx + nx * wd) + t * t * ex, 2 * u * t * (qy + ny * wd) + t * t * ey];
      };
      const pts = [];
      for (let i = 0; i <= 10; i++) pts.push([...q(i / 10, 13), i * 9]);
      for (let i = 10; i >= 0; i--) pts.push([...q(i / 10, -4), 200 - i * 9]);
      return tornShape(pts, seed * 10 + f, { amp: 1, base: 1, wide: 2 });
    });
    const nuts = tornShape(circlePts(4, 16), seed + 5, { amp: 0.4, base: 0.8, wide: 0.6, step: 1.5 });
    return { trunk, fronds, nuts, cx, cy, seed };
  }

  _palm(pm, pal) {
    const ctx = this.ctx;
    const tex = this._tex();
    drawSheet(ctx, pm.trunk, pal.trunk, pal.paper, tex, 1);
    const sway = Math.sin(this.time * 1.4 + pm.seed * 0.013) * 0.06;
    ctx.save();
    ctx.translate(pm.cx, pm.cy);
    pm.fronds.forEach((f, i) => {
      ctx.save();
      ctx.rotate(sway * (1 + i * 0.2));
      drawSheet(ctx, f, i % 2 ? pal.frondShade : pal.frond, pal.paper, tex, 0.7);
      ctx.restore();
    });
    for (const [ox, oy] of [[-4, 4], [3, 5], [0, 8]]) {
      ctx.save();
      ctx.translate(ox, oy);
      drawSheet(ctx, pm.nuts, pal.trunkShade, pal.paper, null, 0.3);
      ctx.restore();
    }
    ctx.restore();
  }

  _coins(w, pal, view) {
    const ctx = this.ctx;
    const coin = this._shape('coin', () => tornShape(circlePts(8, 24), 100, { amp: 0.5, base: 1.1, wide: 1, step: 1.5 }));
    for (const c of w.coins) {
      if (c.taken || c.x < view.left || c.x > view.right) continue;
      const spin = Math.max(0.18, Math.abs(Math.cos(this.time * 3 + c.x * 0.01)));
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.scale(spin, 1);
      drawSheet(ctx, coin, pal.coin, pal.paper, null, 0.5);
      ctx.restore();
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.ellipse(c.x - 2 * spin, c.y - 2.5, 2.2 * spin, 2.2, 0, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  _balloons(w, pal, view) {
    const ctx = this.ctx;
    const shape = this._shape('balloon', () => {
      const pts = circlePts(20, 40, 1.15);
      return tornShape(pts, 91, { amp: 0.8, base: 1.2, wide: 3 });
    });
    for (const b of w.balloons) {
      if (b.popped || b.x < view.left || b.x > view.right) continue;
      const y = b.y + Math.sin(this.time * 2 + b.phase) * 5;
      ctx.strokeStyle = pal.cord;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(b.x, y + 24);
      ctx.quadraticCurveTo(b.x + 6 * Math.sin(this.time * 3 + b.phase), y + 44, b.x, y + 62);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.save();
      ctx.translate(b.x, y);
      drawSheet(ctx, shape, pal.balloon, pal.paper, this._tex(), 0.9);
      ctx.restore();
      ctx.fillStyle = pal.balloon;
      ctx.beginPath();
      ctx.moveTo(b.x - 4, y + 25);
      ctx.lineTo(b.x + 4, y + 25);
      ctx.lineTo(b.x, y + 21);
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

    // Paper cut-out: a soft shadow, then a white border, then the rider.
    const hairPass = (col, extra) => {
      ctx.strokeStyle = col;
      ctx.lineCap = 'round';
      for (let i = 1; i < HAIR_SEGMENTS; i++) {
        ctx.lineWidth = 5.6 * Math.sin(Math.PI * (0.25 + 0.75 * (1 - i / HAIR_SEGMENTS))) + 0.8 + extra;
        ctx.beginPath();
        ctx.moveTo(this.hair[i - 1].x, this.hair[i - 1].y);
        ctx.lineTo(this.hair[i].x, this.hair[i].y);
        ctx.stroke();
      }
    };
    const a0 = ctx.globalAlpha;
    ctx.save();
    ctx.translate(2, 4);
    ctx.globalAlpha = a0 * 0.18;
    hairPass('#0e061a', 5);
    drawRider(ctx, x, y, ang, c, '#0e061a', '#0e061a', null, 5);
    ctx.restore();
    ctx.globalAlpha = a0;
    hairPass(pal.paper, 5);
    drawRider(ctx, x, y, ang, c, pal.paper, pal.paper, null, 5);
    hairPass(pal.hair, 0);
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
export function drawRider(ctx, x, y, ang, c, body, board, look = null, widen = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.strokeStyle = board;
  ctx.lineWidth = 4.5 + widen;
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
  ctx.lineWidth = 5.5 + widen;
  ctx.beginPath();
  ctx.moveTo(-8, -5);
  ctx.lineTo(-9 - c * 2, -14 + c * 2);
  ctx.lineTo(lean * 0.3 - 1, hipY);
  ctx.moveTo(8, -5);
  ctx.lineTo(10 + c * 3, -14 + c * 2);
  ctx.lineTo(lean * 0.3 + 1, hipY);
  ctx.stroke();

  ctx.lineWidth = 7.5 + widen;
  ctx.beginPath();
  ctx.moveTo(lean * 0.3, hipY);
  ctx.lineTo(lean, shY);
  ctx.stroke();

  ctx.lineWidth = 3.5 + widen;
  ctx.beginPath();
  ctx.moveTo(lean, shY + 2);
  ctx.lineTo(lean - 12, shY + 9 + c * 3);
  ctx.moveTo(lean, shY + 2);
  ctx.lineTo(lean + 12, shY + 8 - c * 2);
  ctx.stroke();

  const hx = lean + 2;
  ctx.beginPath();
  ctx.arc(hx, headY, 6.3 + widen / 2, 0, TAU);
  ctx.fill();
  if (look && !widen) {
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
    ctx.lineWidth = 2 + widen;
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
