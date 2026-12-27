/* Shikaku in a live room: everybody solves the same board at the same time. The server keeps the board and
   checks every solution. A page shows two boards, so each player sees the best of the others beside their own. */
import { SLOTS } from '../shared/config.js';

export class RaceGame {
  constructor({ rules, active, options, random, now, nameOf }) {
    Object.assign(this, { rules, options, random, now, nameOf });
    const { puzzle, level } = rules.setup({ random, options });
    this.board = { puzzle, level };
    this.total = puzzle.length ** 2;
    this.active = [...active];
    this.covered = Array(SLOTS).fill(0);
    this.winner = -1;
    this.nextAt = Array.from({ length: SLOTS }, () => now() + this.pause());
  }

  pause() { return this.rules.pace(null, 0, this.random); }
  isPlaying(slot) { return this.active[slot]; }
  canTakeOver(slot) { return this.active[slot]; }

  /** A race can be joined at any time, with an empty board. */
  arrive(slot, { isNew }) {
    this.active[slot] = true;
    if (isNew) this.covered[slot] = 0;
  }

  rivalOf(slot) {
    const others = this.active.flatMap((on, i) => (on && i !== slot ? [i] : []));
    return others.sort((a, b) => this.covered[b] - this.covered[a])[0] ?? -1;
  }

  view(slot) { return { ...this.board, covered: [this.covered[slot], this.covered[this.rivalOf(slot)] ?? 0], winner: null }; }

  players(slot) {
    const rival = this.rivalOf(slot);
    return [this.nameOf(slot), rival < 0 ? 'Nobody yet' : this.nameOf(rival)];
  }

  start(slot) { return { me: 0, view: this.view(slot), options: this.options, players: this.players(slot), scores: this.scores() }; }

  scores() { return this.covered.map((n, slot) => (this.active[slot] ? `${Math.round((n / this.total) * 100)}%` : null)); }

  message(slot, message, room) {
    if (message.t !== 'm' || !this.active[slot] || this.winner >= 0) return;
    try {
      this.play(slot, message.move, room);
    } catch (error) {
      room.send(slot, { t: 'refused', error: error.message, view: this.view(slot) });
    }
  }

  /** The game's own rules judge the move, on a board for one. */
  play(slot, move, room) {
    const { covered, winner } = this.rules.move({ ...this.board, covered: [this.covered[slot], 0], winner: null }, 0, move);
    this.covered[slot] = covered[0];
    if (winner === 0) this.winner = slot;
    this.active.forEach((on, i) => { if (on) room.send(i, { t: 'view', view: this.view(i), by: i === slot ? 0 : 1, players: this.players(i) }); });
    room.broadcast({ t: 'scores', scores: this.scores() });
  }

  tick(room) {
    for (let slot = 0; slot < SLOTS && this.winner < 0; slot++) {
      if (!this.active[slot] || room.isHuman(slot) || this.now() < this.nextAt[slot]) continue;
      this.nextAt[slot] = this.now() + this.pause();
      this.play(slot, this.rules.bot({ ...this.board, covered: [this.covered[slot], 0] }, 0, this.random), room);
    }
    return this.winner >= 0;
  }

  finish(slot) { return this.active[slot] ? { me: 0, view: this.view(slot), winner: this.winner === slot ? 0 : 1, reason: 'solved' } : {}; }

  result() { return { w: this.winner, columns: [{ title: 'Covered', values: this.scores().map((s) => s ?? '') }] }; }
}
