import { DT, idx } from '../shared/config.js';
import { movePos, speedOf, isBlocked } from '../shared/move.js';

const MIN_DELAY = 0.09;
const MAX_DELAY = 0.28;
const HISTORY = 14;
const ERROR_FADE = 12;
const SNAP_DISTANCE = 1.5;

export const unpackPlayer = (p) => p && ({
  x: p[0], y: p[1], dir: p[2], moving: p[3] === 1, alive: p[4] === 1, mitten: (p[5] & 1) > 0, hat: (p[5] & 2) > 0, grace: (p[5] & 4) > 0,
  cold: p[6], nuts: p[7], range: p[8], skates: p[9], kills: p[10], ack: p[11],
});
export const unpackNut = (n) => ({ id: n[0], x: n[1], y: n[2], fuse: n[3], owner: n[4], range: n[5] });
const mix = (a, b, k) => a + (b - a) * k;

/** Client copy of the round: smooth playback of others, instant response for you. */
export class WorldState {
  constructor() {
    this.slot = -1;
    this.history = [];
    this.pending = [];
    this.sequence = 0;
    this.error = { x: 0, y: 0 };
    this.delay = MIN_DELAY;
    this.arrivedAt = 0;
  }

  load(message) {
    this.grid = Uint8Array.from(message.grid);
    this.items = Uint8Array.from(message.items);
    this.glow = Int8Array.from(message.glow);
    this.history = [];
    this.pending = [];
    this.clock = message.c;
    this.push(message);
    const me = this.players[this.slot];
    this.current = me ? { x: me.x, y: me.y } : null;
    this.previous = this.current;
    this.myDir = me?.dir ?? 3;
    this.isWalking = false;
    this.error = { x: 0, y: 0 };
  }

  /** Mobile networks deliver in bursts: widen the playback buffer fast, shrink it slowly. */
  measure() {
    const now = performance.now() / 1000;
    const gap = Math.min(MAX_DELAY, now - this.arrivedAt);
    this.arrivedAt = now;
    const wanted = Math.max(MIN_DELAY, gap + 0.04);
    this.delay = wanted > this.delay ? wanted : this.delay + (wanted - this.delay) * 0.006;
  }

  push({ c, p, n }) {
    this.players = p.map(unpackPlayer);
    this.nuts = n.map(unpackNut);
    this.time = c;
    this.history = [...this.history.slice(1 - HISTORY), { time: c, players: this.players, nuts: this.nuts }];
  }

  apply(message) {
    this.measure();
    this.push(message);
    for (const [cell, grid, item, glow] of message.g) {
      this.grid[cell] = grid;
      this.items[cell] = item;
      this.glow[cell] = glow;
    }
    this.reconcile();
  }

  walk(from, dir) {
    const me = this.players[this.slot];
    const onGlow = this.glow[idx(Math.round(from.x), Math.round(from.y))] === this.slot;
    return movePos(from, dir, speedOf(me.skates, onGlow) * DT, (x, y) => isBlocked(this.grid, this.nuts, x, y));
  }

  /** Rebuild my position from the server's truth plus inputs it has not seen yet. */
  reconcile() {
    const me = this.players[this.slot];
    if (!me?.alive || !this.current) return;
    this.pending = this.pending.filter((input) => input.q > me.ack);
    const replayed = this.pending.reduce((position, input) => this.walk(position, input.d), { x: me.x, y: me.y });
    const dx = this.current.x - replayed.x;
    const dy = this.current.y - replayed.y;
    const isJump = Math.hypot(dx, dy) > SNAP_DISTANCE;
    this.error = isJump ? { x: 0, y: 0 } : { x: this.error.x + dx, y: this.error.y + dy };
    this.previous = { x: this.previous.x - dx, y: this.previous.y - dy };
    this.current = replayed;
  }

  /** One fixed tick of local input; returns the message to send. */
  predict({ dir, drop }) {
    const input = { t: 'i', q: ++this.sequence, d: dir, b: drop ? 1 : 0 };
    if (this.players[this.slot]?.alive && this.current) {
      this.pending = [...this.pending.slice(-60), input];
      this.previous = this.current;
      this.current = this.walk(this.current, dir);
      this.isWalking = dir > 0;
      if (dir) this.myDir = dir;
    }
    return input;
  }

  advance(dt) {
    const target = this.time - this.delay;
    const drift = target - this.clock;
    this.clock = Math.abs(drift) > 0.5 ? target : this.clock + dt + drift * Math.min(1, dt * 2);
    const keep = Math.exp(-dt * ERROR_FADE);
    this.error = { x: this.error.x * keep, y: this.error.y * keep };
  }

  /** Positions to draw this frame. */
  view(alpha) {
    const after = this.history.find((s) => s.time >= this.clock) ?? this.history.at(-1);
    const before = this.history.findLast((s) => s.time <= this.clock) ?? after;
    const k = after.time > before.time ? (this.clock - before.time) / (after.time - before.time) : 0;
    const players = after.players.map((p, slot) => {
      const from = before.players[slot];
      return p && from ? { ...p, x: mix(from.x, p.x, k), y: mix(from.y, p.y, k) } : p;
    });
    const me = this.players[this.slot];
    if (me && this.current) {
      players[this.slot] = {
        ...me, dir: this.myDir, moving: this.isWalking,
        x: mix(this.previous.x, this.current.x, alpha) + this.error.x,
        y: mix(this.previous.y, this.current.y, alpha) + this.error.y,
      };
    }
    return { players, nuts: this.nuts };
  }
}
