// One-button input: anything (touch, mouse, Space/Up/W) is "the button".
// The sim reads `held` and consumes queued presses once per tick, so a tap
// that starts and ends between two ticks is never lost.

const KEYS = new Set(['Space', 'ArrowUp', 'KeyW']);

export class Input {
  constructor(surface) {
    this.pointers = new Set();
    this.keyDown = false;
    this.queued = 0;
    this.active = false; // only swallow keys while a run is in progress

    surface.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      e.preventDefault();
      this.pointers.add(e.pointerId);
      try {
        surface.setPointerCapture(e.pointerId);
      } catch {}
      this.queued++;
    });
    const up = (e) => this.pointers.delete(e.pointerId);
    surface.addEventListener('pointerup', up);
    surface.addEventListener('pointercancel', up);
    surface.addEventListener('lostpointercapture', up);
    surface.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('keydown', (e) => {
      if (!this.active || !KEYS.has(e.code)) return;
      e.preventDefault();
      if (!e.repeat) {
        this.keyDown = true;
        this.queued++;
      }
    });
    window.addEventListener('keyup', (e) => {
      if (KEYS.has(e.code)) this.keyDown = false;
    });
    window.addEventListener('blur', () => this.reset());
  }

  get held() {
    return this.keyDown || this.pointers.size > 0;
  }

  consumePress() {
    if (this.queued > 0) {
      this.queued = 0;
      return true;
    }
    return false;
  }

  reset() {
    this.pointers.clear();
    this.keyDown = false;
    this.queued = 0;
  }
}
