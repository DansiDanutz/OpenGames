/* A game for two in a live room. The server plays the rules, so a page sees only what its player may see.
   With more people in the room the winner stays, the others take turns, and everybody else waits for a place. */
import { randomBytes } from 'node:crypto';
import { Match } from '../../kit/engine.js';

const BOT_FIRST_MS = 1200;
const BOT_MS = 1800;
const FAIR = (match) => match;

export class DuelGame {
  constructor({ rules, referee = {}, pair, options, random, now, nameOf }) {
    Object.assign(this, { rules, referee, pair, options, random, now, nameOf });
    this.match = new Match(rules, { seed: randomBytes(32).toString('hex'), players: 2, options });
    this.notes = [{}, {}];
    this.isHidden = [false, false];                    // whether a person hid something from everybody else
    this.nextAt = now() + BOT_FIRST_MS;
    this.over = null;
  }

  isPlaying(slot) { return this.pair.includes(slot); }
  /** What a person hid stays hidden: a bot plays it to the end. */
  canTakeOver(slot) { return this.isPlaying(slot) && !this.isHidden[this.pair.indexOf(slot)]; }
  arrive() {}
  view(seat) { return (this.referee.view ?? FAIR)(this.match.view(seat), this.notes[seat]); }
  scores() { return null; }

  start(slot) {
    const me = this.pair.indexOf(slot);
    const players = this.pair.map((s) => this.nameOf(s));
    return me < 0 ? { me, players } : { me, view: this.view(me), options: this.options, players };
  }

  message(slot, message, room) {
    const seat = this.pair.indexOf(slot);
    if (message.t !== 'm' || seat < 0 || this.over) return;
    try {
      this.play(seat, message.move, room);
      this.isHidden[seat] ||= Object.keys(this.notes[seat]).length > 0;
    } catch (error) {
      room.send(slot, { t: 'refused', error: error.message, view: this.view(seat) });
    }
  }

  play(seat, move, room) {
    const own = this.notes[seat];
    const { move: clean, notes = own } = this.referee.receive?.(this.match.view(seat), move, own) ?? { move };
    this.apply(seat, clean);
    this.notes[seat] = notes;
    let by = seat;
    // What the referee can answer itself never waits for a player's computer.
    for (let next = this.reply(); next; next = this.reply()) {
      this.apply(next.seat, next.move);
      if (next.move.type === 'answer') by = next.seat;
    }
    this.pair.forEach((slot, i) => room.send(slot, { t: 'view', view: this.view(i), by }));
    this.over = this.match.result();
    this.nextAt = this.now() + BOT_MS;
  }

  reply() { return this.match.result() ? null : this.referee.reply?.(this.match.view(0), this.notes) ?? null; }

  apply(seat, move) {
    const out = this.match.play(seat, move);
    if (!out.ok) throw new Error(out.error);
  }

  tick(room) {
    if (!this.over && this.now() >= this.nextAt) this.pair.forEach((slot, seat) => { if (!room.isHuman(slot)) this.botMove(seat, room); });
    return Boolean(this.over);
  }

  botMove(seat, room) {
    if (this.over) return;
    const own = { options: this.options, notes: this.notes[seat] };
    const move = this.rules.bot(this.match.view(seat), seat, this.random, own);
    if (move) this.play(seat, this.referee.fromBot?.(move, own.notes) ?? move, room);
  }

  finish(slot) {
    const me = this.pair.indexOf(slot);
    return me < 0 ? {} : { me, view: this.view(me), winner: this.over.winner, reason: this.over.reason };
  }

  result() { return { w: this.over.winner === null ? -1 : this.pair[this.over.winner], columns: [] }; }
}

/** Who plays next: the last winner stays, then whoever has waited longest. */
export function choosePair({ active, isHuman, lastPlayed, winner, round }) {
  const slots = active.flatMap((on, slot) => (on ? [slot] : []));
  const rank = (slot) => [isHuman(slot) ? 0 : 1, slot === winner ? 0 : 1, lastPlayed[slot], slot];
  const compare = (a, b) => rank(a).map((v, i) => v - rank(b)[i]).find(Boolean) ?? 0;
  const pair = slots.toSorted(compare).slice(0, 2).toSorted((a, b) => a - b);
  return round % 2 ? pair : pair.toReversed();
}
