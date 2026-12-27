const KEYS = { ArrowUp: 1, KeyW: 1, ArrowRight: 2, KeyD: 2, ArrowDown: 3, KeyS: 3, ArrowLeft: 4, KeyA: 4 };
const DROP_KEYS = new Set(['Space', 'Enter', 'KeyX']);
const STICK_RADIUS = 46;
const DEAD_ZONE = 11;
const AXIS_BIAS = 1.18;
const PAD_DIRECTIONS = [[12, 1], [15, 2], [13, 3], [14, 4]];

/** Snap a vector to four directions, favouring the current one to avoid flicker. */
function snap(dx, dy, dead, current) {
  if (Math.hypot(dx, dy) < dead) return 0;
  const isHorizontal = current === 2 || current === 4;
  const horizontal = Math.abs(dx) * (isHorizontal ? AXIS_BIAS : 1) > Math.abs(dy) * (current && !isHorizontal ? AXIS_BIAS : 1);
  if (horizontal) return dx > 0 ? 2 : 4;
  return dy > 0 ? 3 : 1;
}

export class Input {
  constructor({ pad, stick, drop, onEmote }) {
    this.held = [];
    this.touchDir = 0;
    this.padDir = 0;
    this.wantsDrop = false;
    this.wasPadPressed = false;
    this.pointer = null;
    this.stick = stick;
    addEventListener('keydown', (event) => this.keyDown(event, onEmote));
    addEventListener('keyup', (event) => { this.held = this.held.filter((code) => code !== event.code); });
    addEventListener('blur', () => this.release());
    pad.addEventListener('pointerdown', (event) => this.touchStart(event, pad));
    pad.addEventListener('pointermove', (event) => this.touchMove(event));
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(name, (event) => this.touchEnd(event));
    // Stops iOS from turning held or repeated touches into zoom, magnifier or page swipes.
    for (const node of [pad, drop]) node.addEventListener('touchstart', (event) => { if (event.cancelable) event.preventDefault(); }, { passive: false });
    drop.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      this.wantsDrop = true;
    });
  }

  keyDown(event, onEmote) {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || document.body.dataset.game !== 'chestnuts') return;
    const isButton = event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement;
    if (KEYS[event.code]) {
      event.preventDefault();
      if (!this.held.includes(event.code)) this.held = [event.code, ...this.held];
    } else if (DROP_KEYS.has(event.code) && !isButton) {
      event.preventDefault();
      if (!event.repeat) this.wantsDrop = true;
    } else if (/^Digit[1-6]$/.test(event.code)) {
      onEmote(Number(event.code.at(-1)) - 1);
    }
  }

  touchStart(event, pad) {
    if (this.pointer) return;
    event.preventDefault();
    pad.setPointerCapture(event.pointerId);
    this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    this.stick.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`;
    this.stick.classList.add('is-on');
  }

  touchMove(event) {
    if (event.pointerId !== this.pointer?.id) return;
    const dx = event.clientX - this.pointer.x;
    const dy = event.clientY - this.pointer.y;
    const length = Math.hypot(dx, dy);
    this.touchDir = snap(dx, dy, DEAD_ZONE, this.touchDir);
    const k = length > STICK_RADIUS ? STICK_RADIUS / length : 1;
    this.stick.firstElementChild.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    // The base trails the thumb, so turning back always answers immediately.
    if (length > STICK_RADIUS) {
      this.pointer = { ...this.pointer, x: event.clientX - dx * k, y: event.clientY - dy * k };
      this.stick.style.transform = `translate(${this.pointer.x}px, ${this.pointer.y}px)`;
    }
  }

  touchEnd(event) {
    if (event.pointerId === this.pointer?.id) this.dropStick();
  }

  dropStick() {
    this.pointer = null;
    this.touchDir = 0;
    this.stick.classList.remove('is-on');
    this.stick.firstElementChild.style.transform = '';
  }

  release() {
    this.held = [];
    this.wantsDrop = false;
    this.padDir = 0;
    this.dropStick();
  }

  readPad() {
    const gamepad = navigator.getGamepads?.().find(Boolean);
    if (!gamepad) {
      this.padDir = 0;
      this.wasPadPressed = false;
      return;
    }
    const button = PAD_DIRECTIONS.find(([index]) => gamepad.buttons[index]?.pressed);
    this.padDir = button ? button[1] : snap(gamepad.axes[0] ?? 0, gamepad.axes[1] ?? 0, 0.4, this.padDir);
    const isPressed = Boolean(gamepad.buttons[0]?.pressed);
    if (isPressed && !this.wasPadPressed) this.wantsDrop = true;
    this.wasPadPressed = isPressed;
  }

  /** Read once per game tick; a drop press is reported exactly once. */
  sample() {
    this.readPad();
    const drop = this.wantsDrop;
    this.wantsDrop = false;
    return { dir: this.touchDir || (this.held.length ? KEYS[this.held[0]] : 0) || this.padDir, drop };
  }
}
