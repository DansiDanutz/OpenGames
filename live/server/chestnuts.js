/* POC! Hot Chestnuts in a live room: the server runs the arena 30 times a second. */
import { SLOTS } from '../shared/config.js';
import { ARENAS } from '../shared/arenas.js';
import { createGame, step, finishEarly, glowCount } from '../shared/sim.js';
import { botInput } from '../shared/bot.js';
import { packPlayer, packNut, diffCells } from '../shared/pack.js';

const MAX_QUEUE = 6;
const BOT_THINK_TICKS = 3;
const IDLE = Object.freeze({ dir: 0, drop: false });
const FRESH = Object.freeze({ queue: [], ack: 0, dir: 0 });

export class ChestnutGame {
  constructor({ active, round, random, startClock = 0 }) {
    this.random = random;
    this.arena = round % ARENAS.length;
    this.state = { ...createGame({ arena: this.arena, seed: Math.floor(random() * 2 ** 31), active }), t: startClock };
    this.controls = Array(SLOTS).fill(FRESH);
    this.plans = Array(SLOTS).fill(IDLE);
    this.ticks = 0;
  }

  isPlaying(slot) { return this.state.players[slot].on; }
  canTakeOver(slot) { return this.state.players[slot].alive; }
  /** Knocked out: the others play on, and this player has lost already. */
  isOut(slot) { return this.state.players[slot].on && !this.state.players[slot].alive; }
  arrive(slot) { this.controls[slot] = FRESH; }

  message(slot, message) {
    const control = this.controls[slot];
    if (message.t === 'i' && control.queue.length < MAX_QUEUE) this.controls[slot] = { ...control, queue: [...control.queue, message] };
  }

  inputFor(slot, isConnected) {
    if (!isConnected) return this.botPlan(slot);
    const control = this.controls[slot];
    const [next, ...rest] = control.queue;
    if (!next) return { dir: control.dir, drop: false };
    // Trim a backlog after a network hiccup, but never lose a chestnut press.
    const skipped = rest.length > 3 ? rest.slice(0, 2) : [];
    const last = skipped.at(-1) ?? next;
    this.controls[slot] = { queue: rest.slice(skipped.length), ack: last.q, dir: last.d };
    return { dir: last.d, drop: next.b || skipped.some((m) => m.b) };
  }

  botPlan(slot) {
    if (!this.state.players[slot].alive) return IDLE;
    if ((this.ticks + slot) % BOT_THINK_TICKS) return { ...this.plans[slot], drop: false };
    this.plans[slot] = botInput(this.state, slot, this.random);
    return this.plans[slot];
  }

  packed() { return this.state.players.map((p) => (p.on ? packPlayer(p, this.controls[p.slot].ack) : 0)); }

  /** One step of the arena; true when the round is over. */
  tick(room) {
    this.ticks += 1;
    const before = this.state;
    const { state, events } = step(before, before.players.map((p) => this.inputFor(p.slot, room.isConnected(p.slot))));
    this.state = state;
    const hadHuman = before.players.some((p) => p.on && room.isHuman(p.slot));
    const humanAlive = state.players.some((p) => p.alive && room.isHuman(p.slot));
    if (!state.over && hadHuman && !humanAlive) this.state = finishEarly(state);
    room.broadcast({ t: 's', c: Math.round(state.t * 1000) / 1000, p: this.packed(), n: state.nuts.map(packNut), g: diffCells(before, state), e: events });
    return this.state.over;
  }

  start() {
    const { state } = this;
    return { arena: state.arena, c: state.t, grid: [...state.grid], items: [...state.items], glow: [...state.glow], p: this.packed(), n: state.nuts.map(packNut) };
  }

  finish() { return {}; }

  result() {
    return { w: this.state.winner, columns: [
      { title: 'Lights', values: this.state.players.map((p) => glowCount(this.state, p.slot)) },
      { title: 'Knocked out', values: this.state.players.map((p) => p.kills) },
    ] };
  }
}
