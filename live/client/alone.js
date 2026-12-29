/* The arena without internet: the room of the server, run by this page, with one person and bots. Same shape as Net. */
import { DT, TICK_RATE } from '../shared/config.js';
import { ARENA, DEFAULT_GAME, describe } from '../server/arena.js';
import { Room } from '../server/room.js';

const BOTS = 3, LATE_MS = 1000;
const catalogue = new Map([[DEFAULT_GAME, ARENA]]);

export class Alone {
  constructor({ onMessage }) { this.onMessage = onMessage; this.room = null; this.table = null; }

  join({ name }) {
    this.stop();
    const room = this.table = new Room('ALONE', { catalogue, game: DEFAULT_GAME });
    this.onMessage({ t: 'games', games: describe(catalogue) });
    // As over a line: what arrives is a copy, and nothing answers in the middle of a step.
    room.join({ token: 'alone', name, send: (message, text = JSON.stringify(message)) => queueMicrotask(() => { if (this.table === room) this.onMessage(JSON.parse(text)); }) });
    room.handle(0, { t: 'humans', n: 1 });
    room.handle(0, { t: 'bots', n: BOTS });
    let due = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      if (document.hidden || now - due > LATE_MS) due = now;      // a phone that was asleep goes on where it was
      for (; due <= now && !document.hidden; due += DT * 1000) room.tick();
    }, 1000 / TICK_RATE / 2);
  }

  send(message) {
    if (!this.table || message.t === 'ping') return;
    if (message.t === 'leave') { this.stop(); return; }
    this.table.handle(0, message.t === 'i' ? { ...message, b: message.b === 1 } : message);
  }

  stop() {
    clearInterval(this.timer);
    this.table = null;
  }
}
