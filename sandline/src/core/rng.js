// Small seeded PRNG (mulberry32). The same seed always produces the same
// course, which is what makes time-trial levels and ghosts comparable.

export class RNG {
  constructor(seed) {
    this.state = seed >>> 0;
  }

  next() {
    let a = (this.state = (this.state + 0x6d2b79f5) | 0);
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  float(a = 0, b = 1) {
    return a + (b - a) * this.next();
  }

  int(a, b) {
    return Math.floor(this.float(a, b + 1));
  }

  chance(p) {
    return this.next() < p;
  }

  /** entries: [[value, weight], ...] */
  weighted(entries) {
    let total = 0;
    for (const [, w] of entries) total += Math.max(0, w);
    let r = this.next() * total;
    for (const [v, w] of entries) {
      r -= Math.max(0, w);
      if (r <= 0) return v;
    }
    return entries[entries.length - 1][0];
  }
}

export const randomSeed = () => (Math.random() * 2 ** 31) | 0;
