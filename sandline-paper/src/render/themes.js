// Visual themes. A theme = background layer shapes + a set of time-of-day
// palettes (+ the cycle used by Endless). Rider looks live in SKINS.
// Future custom environments/characters/obstacles plug in here as data;
// the renderer only reads palette keys and layer definitions.

import { hexToRgb, lerp, rgb } from '../core/math.js';

const PALETTES = {
  dawn: {
    skyTop: '#33406e', skyBottom: '#f4b59a', sun: '#fff0d9', sunGlow: '#ffcfae',
    layer0: '#c4a0b4', layer1: '#9a7b98', layer2: '#6f5a7c',
    ground: '#3a2d4a', groundBand: '#4f3d61', groundEdge: '#a68bbb',
    rock: '#271d33', rockLight: '#5a4670', rider: '#1b1424', board: '#e9d7c3',
    accent: '#ff6f61', spray: '#d9c3d6', mote: '#fff3e6', coin: '#ffd36b',
    trunk: '#5c4566', trunkShade: '#33263f', frond: '#566a66', frondShade: '#3e4e50', cord: '#2e2238', paper: '#f6e9e6', hair: '#b8956a', lens: '#ff8f5a', balloon: '#ff8a7a',
    stars: 0.25, sunX: 0.24, sunY: 0.6, sunR: 0.05, glow: 0.75,
  },
  day: {
    skyTop: '#4fa9d8', skyBottom: '#fbe3c0', sun: '#fffaf0', sunGlow: '#fff1cf',
    layer0: '#ecd0ae', layer1: '#ddae7e', layer2: '#c98a58',
    ground: '#9b5a36', groundBand: '#b06d43', groundEdge: '#eab07a',
    rock: '#5e3420', rockLight: '#9a6040', rider: '#2c1a10', board: '#f6ead6',
    accent: '#e2463c', spray: '#f0cf9e', mote: '#fff8ea', coin: '#ffcf4a',
    trunk: '#8a5a36', trunkShade: '#5a361e', frond: '#5f8f3e', frondShade: '#3f6a2a', cord: '#3e2616', paper: '#fffaf1', hair: '#c79a55', lens: '#ff7a3d', balloon: '#e8584a',
    stars: 0, sunX: 0.62, sunY: 0.17, sunR: 0.045, glow: 0.55,
  },
  dusk: {
    skyTop: '#26204a', skyBottom: '#f28a5c', sun: '#ffd59a', sunGlow: '#ff9e6b',
    layer0: '#c06b72', layer1: '#8c4865', layer2: '#5a3152',
    ground: '#2b1c37', groundBand: '#3d2849', groundEdge: '#94608a',
    rock: '#1a1124', rockLight: '#4a2f52', rider: '#120b18', board: '#f3d6b8',
    accent: '#ffb347', spray: '#d79a9a', mote: '#ffd9b8', coin: '#ffc85a',
    trunk: '#3d2a44', trunkShade: '#1f1428', frond: '#33403d', frondShade: '#232d2d', cord: '#1a1020', paper: '#f3e2d8', hair: '#b58a52', lens: '#ffb347', balloon: '#ffb347',
    stars: 0.15, sunX: 0.72, sunY: 0.56, sunR: 0.06, glow: 0.95,
  },
  night: {
    skyTop: '#070b20', skyBottom: '#283869', sun: '#eef2ff', sunGlow: '#9fb4ff',
    layer0: '#35406e', layer1: '#28325a', layer2: '#1d2546',
    ground: '#10152c', groundBand: '#18203d', groundEdge: '#5568aa',
    rock: '#0a0d1e', rockLight: '#2c3762', rider: '#04060d', board: '#c8d4ff',
    accent: '#7fd1ff', spray: '#8ea2d8', mote: '#cfe0ff', coin: '#ffe08a',
    trunk: '#1f2646', trunkShade: '#0c1024', frond: '#1c2c3e', frondShade: '#121d2c', cord: '#6f7cb4', paper: '#8f99bf', hair: '#7c7058', lens: '#7fd1ff', balloon: '#c49bff',
    stars: 1, sunX: 0.8, sunY: 0.2, sunR: 0.035, glow: 0.45,
  },
};

export const THEMES = {
  desert: {
    id: 'desert',
    name: 'Dunes',
    // Far -> near. depth = parallax factor; base/amp are fractions of screen height.
    layers: [
      { kind: 'mountain', depth: 0.05, base: 0.6, amp: 0.26, seed: 11 },
      { kind: 'dune', depth: 0.14, base: 0.7, amp: 0.16, seed: 23 },
      { kind: 'dune', depth: 0.3, base: 0.8, amp: 0.14, seed: 37 },
    ],
    palettes: PALETTES,
    // Endless day/night cycle keyframes: [palette, position 0..1]
    cycle: [['dawn', 0], ['day', 0.12], ['day', 0.36], ['dusk', 0.5], ['night', 0.64], ['night', 0.86], ['dawn', 1]],
  },
};

export const SKINS = {
  classic: { hair: 'hair', lens: 'lens', board: 'board', body: 'rider' },
};

// ---------------------------------------------------------------- palettes

const parsed = new Map();
function parse(pal) {
  if (!parsed.has(pal)) {
    const out = {};
    for (const [k, v] of Object.entries(pal)) out[k] = typeof v === 'string' ? hexToRgb(v) : v;
    parsed.set(pal, out);
  }
  return parsed.get(pal);
}

function mix(a, b, t) {
  const out = {};
  for (const k in a) {
    const va = a[k], vb = b[k];
    out[k] = Array.isArray(va) ? [lerp(va[0], vb[0], t), lerp(va[1], vb[1], t), lerp(va[2], vb[2], t)] : lerp(va, vb, t);
  }
  return out;
}

/**
 * Returns { raw, css } for a theme at a time of day. timeOfDay is a palette
 * name, or 'cycle' with `phase` in 0..1.
 */
export function resolvePalette(theme, timeOfDay, phase = 0) {
  let raw;
  if (timeOfDay !== 'cycle') {
    raw = parse(theme.palettes[timeOfDay] || theme.palettes.day);
  } else {
    const c = theme.cycle;
    phase = ((phase % 1) + 1) % 1;
    let i = 0;
    while (i < c.length - 2 && phase > c[i + 1][1]) i++;
    const [na, pa] = c[i], [nb, pb] = c[i + 1];
    const t = pb > pa ? (phase - pa) / (pb - pa) : 0;
    const s = t * t * (3 - 2 * t);
    raw = mix(parse(theme.palettes[na]), parse(theme.palettes[nb]), s);
  }
  const css = {};
  for (const k in raw) css[k] = Array.isArray(raw[k]) ? rgb(raw[k]) : raw[k];
  return { raw, css };
}
