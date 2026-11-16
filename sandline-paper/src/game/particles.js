// Lightweight particle pool in world space. `color` is a palette key
// (e.g. 'spray', 'accent') resolved at draw time so particles follow the
// day/night palette.

export class Particles {
  constructor(max = 700) {
    this.list = [];
    this.max = max;
  }

  emit(x, y, vx, vy, life, size, color, grav = 0, drag = 0) {
    if (this.list.length >= this.max) return;
    this.list.push({ x, y, vx, vy, life, max: life, size, color, grav, drag });
  }

  burst(x, y, n, { speed = 200, up = 0, life = 0.6, size = 3, color = 'spray', grav = 600, drag = 2 } = {}) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.7);
      this.emit(x, y, Math.cos(a) * s, Math.sin(a) * s - up, life * (0.6 + Math.random() * 0.6), size * (0.6 + Math.random() * 0.8), color, grav, drag);
    }
  }

  update(dt) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const p = L[i];
      p.life -= dt;
      if (p.life <= 0) {
        L[i] = L[L.length - 1];
        L.pop();
        continue;
      }
      p.vy += p.grav * dt;
      const k = Math.max(0, 1 - p.drag * dt);
      p.vx *= k;
      p.vy *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }
}
