/* What one round of a live room means for the leaderboard. The people in it are fixed when it starts: whoever comes later,
   and every bot, plays along without counting. No imports of Node: without internet this runs in the browser, where nothing counts. */
const IDLE_MS = 60_000;
const NOTHING = { slots: [], why: 'few' };

/* A leaderboard that fails must not stop the party. */
function attempt(work, otherwise) {
  try { return work(); } catch (error) {
    console.error('The leaderboard failed:', error.message);
    return otherwise;
  }
}

export class Stake {
  /* people: [{ slot, pub, name, address, isDozing }], who chose to play for the leaderboard. */
  constructor({ ranks, game, round = null, people }) {
    Object.assign(this, { ranks, game, round });
    this.note = people.length > 1 ? attempt(() => ranks.check(game, people), NOTHING) : NOTHING;
    this.entrants = new Map(people.filter((p) => this.note.slots.includes(p.slot)).map((p) => [p.slot, { person: p, at: 0, isGone: false, hasLeft: false }]));
    this.changes = new Map();
  }

  /** The entrant who still sits here. The seat of one who has gone may have somebody else in it. */
  at(slot) { const e = this.entrants.get(slot); return e && !e.isGone ? e : null; }
  acted(slot, now) { const e = this.at(slot); if (e) e.at = now; }

  leave(slot, { isDone }) {
    const e = this.at(slot);
    if (!e) return;
    e.isGone = true;
    if (!isDone) this.unfinished(e);
  }

  /** Counts only when this player and another one had begun. */
  unfinished(e) {
    e.hasLeft = true;
    if (e.at && [...this.entrants.values()].some((other) => other !== e && other.at)) attempt(() => this.ranks.leave({ round: this.round, game: this.game, person: e.person }));
  }

  /** The host stopped a round of their own. Only when somebody else kept them waiting is it that player's. */
  breakOff(host, { now, isHere }) {
    const own = this.at(host);
    if (!own) return;
    const others = [...this.entrants].flatMap(([slot, e]) => (e !== own && !e.isGone ? [{ slot, e }] : []));
    const late = others.filter(({ slot, e }) => !isHere(slot) || (e.at < own.at && now - e.at > IDLE_MS)).map(({ e }) => e);
    for (const e of late.length ? late : [own]) this.unfinished(e);
  }

  /** Somebody who does nothing loses once, or waiting for a sure win would cost nothing. An open page nobody looks at goes on losing nothing. */
  hasPlayed(e) { return !e.hasLeft && (e.at > 0 || !e.person.isDozing); }
  /** Who did nothing in this round. */
  get dozing() { return [...this.entrants].flatMap(([slot, e]) => (e.isGone || e.at ? [] : [slot])); }

  /** `w` is the seat that won, or -1. When a bot or a late arrival won, nobody has beaten anybody. */
  finish(w, { canDraw }) {
    const played = [...this.entrants.values()].filter((e) => this.hasPlayed(e));
    const winner = w < 0 ? null : played.indexOf(this.at(w));
    if (played.length < 2 || winner === -1 || (winner === null && !(canDraw && played.length === 2))) return;
    this.changes = attempt(() => this.ranks.finish({ round: this.round, game: this.game, people: played.map((e) => e.person), winner }), new Map());
  }

  /** For the page: what this round did to the rating of who sits here, null when it was not about that. */
  changeOf(slot) { return this.at(slot) ? this.changes.get(slot) ?? { points: null } : null; }
}
