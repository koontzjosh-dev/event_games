// Torn watercolour-paper helpers for the paper renderer.
//
// Every visible shape is a "sheet": a white under-sheet whose torn edge peeks
// out around a coloured sheet. Edges are driven by cheap value noise keyed by a
// stable coordinate (world x, or arc length for small shapes), so a tear never
// shimmers as the camera moves. Colour is applied per frame (the palette
// changes through the day/night cycle); texture comes from one pre-made,
// colour-neutral pattern laid over the colour.

const hash = (i, s) => {
  const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** Smooth 1D value noise in -1..1. */
export function noise(x, s = 0) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return (hash(i, s) * (1 - u) + hash(i + 1, s) * u) * 2 - 1;
}

/** The coloured sheet's torn edge: fine jaggies + a slower wobble. */
export const jag = (k, s) => noise(k / 2.2, s) * 0.45 + noise(k / 6, s + 7) * 0.8 + noise(k / 23, s + 13) * 1.1;

/** How far the white under-sheet shows past the colour (always >= ~0): a thin
 *  fibrous rim that widens where the rip wandered. */
export function rim(k, s, amp, base, wide) {
  const r = Math.max(0, noise(k / 60, s + 3) * 1.3);
  return base + wide * Math.pow(r, 1.3) + amp * (Math.abs(jag(k, s + 50)) * 0.9 + noise(k / 1.1, s + 9) * 0.5);
}

/**
 * A closed torn shape from raw outline points [x, y, key] (key = stable position
 * along the edge). Returns Path2Ds for the under-sheet and the coloured sheet.
 */
export function tornShape(raw, seed, { amp = 1.2, base = 1.2, wide = 4, step = 2.5 } = {}) {
  const pts = [];
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i], b = raw[(i + 1) % raw.length];
    const m = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let j = 0; j < m; j++) {
      const t = j / m;
      pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sgn = area > 0 ? 1 : -1;
  const under = new Path2D(), top = new Path2D();
  pts.forEach((p, i) => {
    const a = pts[(i - 1 + pts.length) % pts.length], b = pts[(i + 1) % pts.length];
    let nx = b[1] - a[1], ny = -(b[0] - a[0]);
    const l = Math.hypot(nx, ny) || 1;
    nx = (nx / l) * sgn;
    ny = (ny / l) * sgn;
    const ou = rim(p[2], seed, amp, base, wide), ot = amp * jag(p[2], seed);
    under[i ? 'lineTo' : 'moveTo'](p[0] + nx * ou, p[1] + ny * ou);
    top[i ? 'lineTo' : 'moveTo'](p[0] + nx * ot, p[1] + ny * ot);
  });
  under.closePath();
  top.closePath();
  return { under, top };
}

export function circlePts(r, n = 40, sy = 1) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([Math.cos(a) * r, Math.sin(a) * r * sy, a * r]);
  }
  return out;
}

/**
 * Draw one sheet: a soft offset shadow, the white under-sheet, the colour, an
 * optional second-colour blend, then the paper/watercolour texture.
 */
export function drawSheet(ctx, s, color, paper, tex, depth = 1, blend = null) {
  if (depth > 0) {
    ctx.save();
    ctx.fillStyle = 'rgba(14,6,26,0.22)';
    ctx.translate(1.2 * depth, 2.8 * depth);
    ctx.fill(s.under);
    ctx.restore();
  }
  ctx.fillStyle = paper;
  ctx.fill(s.under);
  ctx.fillStyle = color;
  ctx.fill(s.top);
  if (blend) {
    ctx.fillStyle = blend;
    ctx.fill(s.top);
  }
  if (tex) {
    ctx.fillStyle = tex;
    ctx.fill(s.top);
  }
}

/**
 * A tileable, colour-neutral watercolour-paper texture: horizontal brush
 * strokes (lighter and darker), granulation speckle and fine laid lines.
 * Laid over any colour with normal blending, so it works through the
 * day/night cycle without re-rendering.
 */
export function makeTexture(size = 384, seed = 7) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  let a = seed >>> 0;
  const r = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const wrap = (fn) => {
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) fn(ox, oy);
  };
  // brush strokes: long soft horizontal smears
  for (let i = 0; i < 70; i++) {
    const px = r() * size, py = r() * size, rad = 10 + r() * 34;
    const sx = 3.5 + r() * 4, sy = 0.35 + r() * 0.35;
    const light = r() < 0.5;
    const al = light ? 0.025 + r() * 0.035 : 0.04 + r() * 0.06;
    wrap((ox, oy) => {
      x.save();
      x.translate(px + ox, py + oy);
      x.scale(sx, sy);
      const g = x.createRadialGradient(0, 0, 0, 0, 0, rad);
      const col = light ? '255,255,255' : '20,8,30';
      g.addColorStop(0, `rgba(${col},${al})`);
      g.addColorStop(0.6, `rgba(${col},${al * 0.5})`);
      g.addColorStop(1, `rgba(${col},0)`);
      x.fillStyle = g;
      x.fillRect(-rad, -rad, rad * 2, rad * 2);
      x.restore();
    });
  }
  // tide lines where a wash dried
  x.lineWidth = 1;
  for (let i = 0; i < 6; i++) {
    const y0 = r() * size, ph = r() * 10;
    x.strokeStyle = `rgba(20,8,30,${0.04 + r() * 0.04})`;
    x.beginPath();
    for (let px = 0; px <= size; px += 8) x.lineTo(px, y0 + 6 * Math.sin((px / size) * Math.PI * 2 * 2 + ph));
    x.stroke();
  }
  // laid lines (paper texture)
  for (let y = 0; y < size; y += 3) {
    x.fillStyle = `rgba(255,255,255,${0.012 + r() * 0.018})`;
    x.fillRect(0, y, size, 1);
  }
  // granulation
  for (let i = 0; i < size * size * 0.03; i++) {
    x.fillStyle = r() < 0.7 ? `rgba(20,8,30,${0.08 + r() * 0.12})` : `rgba(255,255,255,${0.04 + r() * 0.05})`;
    x.fillRect(r() * size, r() * size, 1, 1);
  }
  return c;
}
