// Web Audio engine: one-shot SFX, a speed-driven wind bed, a grind loop and
// gapless background music.
//
// Gapless looping: MP3s carry encoder padding, so looping the decoded file
// directly leaves a tiny gap. Instead we build the loop buffer ourselves:
// take `length` seconds from `start`, and blend the material that follows the
// loop end into the loop's first `xfade` seconds (equal-power). The last
// sample of the loop then flows straight into the first -> no seam, no click.
//
// Browsers only allow audio after a user gesture, so call unlock() from one.

import { Store } from '../game/storage.js';

const BASE = 'assets/audio/';

// File -> how it's used. Loops get start/length/xfade (seconds).
const SOUNDS = {
  // 16 bars at 80 BPM; start/length found by matching bar 1 against bar 17 (see README).
  music: { loop: { start: 3.2, length: 48, xfade: 3 }, gain: 0.5 },
  // Generated with ElevenLabs' seamless-loop option: loop the whole clip.
  wind: { loop: 'native', gain: 1 },
  grind: { loop: 'native', gain: 1 },
  // One-shots are levelled to a target loudness (dB RMS of the loudest
  // 150 ms), measured from the generated files; the music sits around -21 dB.
  // gain = 10^((target - measured) / 20)
  jump: { measured: -11.4, target: -31, lowpass: 1600 }, // soft, muffled whoosh
  land: { measured: -41.2, target: -30 },
  trick: { tonal: true, measured: -18.1, target: -25 },
  coin: { tonal: true, measured: -32.5, target: -29 },
  bounce: { measured: -50.6, target: -27 },
  crash: { measured: -29.2, target: -25 },
  tick: { tonal: true, measured: -23.1, target: -27 },
  go: { tonal: true, measured: -28.8, target: -25 },
  finish: { tonal: true, measured: -16.7, target: -23, shift: 2 }, // C/A gong -> D/B, in key
  ui: { tonal: true, measured: -55.8, target: -33 },
};
for (const d of Object.values(SOUNDS)) if (d.measured !== undefined) d.gain = Math.pow(10, (d.target - d.measured) / 20);

// The music is in D major (measured). Chimes are retuned so they always land
// on notes of that key:
//  - trick.mp3 is an A-minor chord (A C E). Shifting it by these semitones
//    gives B minor, E minor, F# minor, B minor (8va)... - all chords of D major,
//    climbing as the combo grows.
//  - coin.mp3 rings at C (+6 cents). +1.94 semitones puts it on D; runs climb
//    the D major pentatonic scale (D E F# A B).
const TRICK_STEPS = [2, 7, 9, 14, 19, 21, 26, 31];
const COIN_BASE = 1.94;
const COIN_SCALE = [0, 2, 4, 7, 9, 12, 14, 16];
const semis = (n) => Math.pow(2, n / 12);

/** Loop points for the music, chosen by analysing the generated track (see README). */
export const MUSIC_LOOP = SOUNDS.music.loop;

export function buildLoop(ctx, src, spec) {
  if (spec === 'native') return trimSilence(ctx, src);
  const { start, length, xfade } = spec;
  const sr = src.sampleRate;
  const a = Math.round(start * sr);
  const L = Math.min(Math.round(length * sr), src.length - a - 1);
  const X = Math.min(Math.round(xfade * sr), src.length - a - L);
  const out = ctx.createBuffer(src.numberOfChannels, L, sr);
  for (let ch = 0; ch < src.numberOfChannels; ch++) {
    const s = src.getChannelData(ch), o = out.getChannelData(ch);
    for (let i = 0; i < L; i++) o[i] = s[a + i];
    for (let i = 0; i < X; i++) {
      const t = i / X;
      o[i] = s[a + i] * Math.sin(t * Math.PI / 2) + s[a + L + i] * Math.cos(t * Math.PI / 2);
    }
  }
  return out;
}

/**
 * Clips made to loop natively just need any MP3 encoder padding removed
 * (Chrome strips it while decoding; some browsers leave a few ms of silence).
 */
function trimSilence(ctx, src) {
  const d = src.getChannelData(0), n = d.length;
  let a = 0, b = n - 1;
  while (a < n && Math.abs(d[a]) < 1e-4) a++;
  while (b > a && Math.abs(d[b]) < 1e-4) b--;
  if (a === 0 && b === n - 1) return src;
  const out = ctx.createBuffer(src.numberOfChannels, b - a + 1, src.sampleRate);
  for (let ch = 0; ch < src.numberOfChannels; ch++) out.getChannelData(ch).set(src.getChannelData(ch).subarray(a, b + 1));
  return out;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.buffers = {};
    this.ready = false;
    this.musicOn = Store.getSetting('music', true);
    this.sfxOn = Store.getSetting('sfx', true);
    this.loops = {};
    this.lastCoin = 0;
    this.coinStep = 0;
    this.prevCount = null;
    this.paused = false;
  }

  /** Call from a user gesture (tap/click/key). Safe to call repeatedly. */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.musicBus = this.ctx.createGain();
      this.sfxBus = this.ctx.createGain();
      this.musicBus.gain.value = this.musicOn ? 1 : 0;
      this.sfxBus.gain.value = this.sfxOn ? 1 : 0;
      this.musicBus.connect(this.master);
      this.sfxBus.connect(this.master);
      this._load();
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }

  async _load() {
    await Promise.all(Object.entries(SOUNDS).map(async ([name, def]) => {
      try {
        const res = await fetch(BASE + name + '.mp3');
        const raw = await this.ctx.decodeAudioData(await res.arrayBuffer());
        this.buffers[name] = def.loop ? buildLoop(this.ctx, raw, def.loop) : raw;
      } catch (e) {
        console.warn('audio: failed to load', name, e);
      }
    }));
    this.ready = true;
    this._startLoop('music', this.musicBus, SOUNDS.music.gain, 2.5);
    this._startLoop('wind', this.sfxBus, 0);
    this._startLoop('grind', this.sfxBus, 0);
  }

  _startLoop(name, bus, gain, fadeIn = 0) {
    const buf = this.buffers[name];
    if (!buf || this.loops[name]) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = this.ctx.createGain();
    const now = this.ctx.currentTime;
    g.gain.setValueAtTime(fadeIn ? 0 : gain, now);
    if (fadeIn) g.gain.linearRampToValueAtTime(gain, now + fadeIn);
    src.connect(g).connect(bus);
    src.start();
    this.loops[name] = { src, g };
  }

  _loopGain(name, value, tc = 0.08) {
    const l = this.loops[name];
    if (l) l.g.gain.setTargetAtTime(value, this.ctx.currentTime, tc);
  }

  play(name, { gain = 1, rate = 1, jitter } = {}) {
    if (!this.ready || !this.sfxOn || this.paused) return;
    const buf = this.buffers[name];
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    // Random pitch variation only on noisy sounds; tonal ones stay in key.
    if (jitter === undefined) jitter = SOUNDS[name]?.tonal ? 0 : 0.04;
    src.playbackRate.value = rate * semis(SOUNDS[name]?.shift || 0) * (1 + (Math.random() * 2 - 1) * jitter);
    const g = this.ctx.createGain();
    const def = SOUNDS[name] || {};
    g.gain.value = (def.gain ?? 1) * gain;
    let out = src.connect(g);
    if (def.lowpass) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = def.lowpass;
      out = out.connect(f);
    }
    out.connect(this.sfxBus);
    src.start();
  }

  setMusic(on) {
    this.musicOn = on;
    Store.setSetting('music', on);
    if (this.ctx) this.musicBus.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.15);
  }

  setSfx(on) {
    this.sfxOn = on;
    Store.setSetting('sfx', on);
    if (this.ctx) this.sfxBus.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.05);
  }

  setPaused(on) {
    this.paused = on;
    if (!this.ctx) return;
    // Duck the music while paused instead of stopping it.
    this._loopGain('music', SOUNDS.music.gain * (on ? 0.35 : 1), 0.2);
    if (on) {
      this._loopGain('wind', 0);
      this._loopGain('grind', 0);
    }
  }

  // ------------------------------------------------------------ game hooks

  /** Gameplay events from Game._onEvent. */
  onEvent(ev, game) {
    if (game.mode.kind === 'demo') return;
    switch (ev.type) {
      case 'jump':
        this.play('jump');
        break;
      case 'land':
        this.play('land', { gain: ev.airTime > 0.5 ? 1 : 0.6 });
        break;
      case 'trick': {
        // Pitch climbs with the combo chain.
        const steps = Math.min(game.scoring.combo - 1, 7);
        this.play('trick', { rate: semis(TRICK_STEPS[Math.max(0, steps)]), jitter: 0 });
        break;
      }
      case 'coin': {
        // Quick runs of coins rise like an arpeggio.
        const t = game.time;
        this.coinStep = t - this.lastCoin < 0.35 ? Math.min(this.coinStep + 1, 7) : 0;
        this.lastCoin = t;
        this.play('coin', { rate: semis(COIN_BASE + COIN_SCALE[this.coinStep]), jitter: 0 });
        break;
      }
      case 'bounce':
        this.play('bounce');
        break;
      case 'crash':
        this.play('crash');
        break;
    }
  }

  /** Per-frame: countdown blips, wind by speed, grind loop. */
  update(game) {
    if (!this.ready) return;
    const live = game.mode.kind !== 'demo' && game.state === 'running' && !game.paused && !this.paused;
    const p = game.player;

    if (game.state === 'countdown') {
      const n = Math.ceil(game.countdown);
      if (this.prevCount !== n) {
        this.play('tick');
        this.prevCount = n;
      }
    } else if (this.prevCount !== null) {
      if (game.state === 'running') this.play('go');
      this.prevCount = null;
    }

    const speed = p.state === 'air' ? Math.hypot(p.vx, p.vy) : p.speed;
    const windTarget = live && p.alive ? 0.06 + 0.3 * Math.min(1, Math.max(0, (speed - 350) / 800)) : game.mode.kind === 'demo' ? 0.05 : 0;
    this._loopGain('wind', windTarget, 0.25);
    this._loopGain('grind', live && p.state === 'grind' ? 0.5 : 0, 0.04);
  }
}
