/* One party: up to six seats, one game at a time. The first person in leads: chooses the game, its options,
   how many people and bots there are, and stops a round. */
import { SLOTS, DT } from '../shared/config.js';
import { DEFAULT_GAME, usualOptions } from './arena.js';
import { choosePair } from './pair.js';
import { Stake } from './stake.js';

const RESULT_TIME = 7;
const AWAY_LIMIT_MS = 45_000;
const RING_MS = 60_000, MAX_RINGS = 10;
const EMOTE_MS = 4_000, MAX_EMOTES = 5;                 // for each person
const BOT_NAMES = ['Wick', 'Ember', 'Spark', 'Lamp', 'Firefly', 'Lantern'];

export class Room {
  constructor(code, { catalogue, game = DEFAULT_GAME, random = Math.random, now = Date.now, startClock = 0, ranks = null, ring = null }) {
    Object.assign(this, { code, catalogue, random, now, startClock, ranks, ring });
    this.alert = null;                                   // how to reach the host who looks at something else, if they asked for it
    this.seats = Array(SLOTS).fill(null);
    this.wins = Array(SLOTS).fill(0);
    this.lastPlayed = Array(SLOTS).fill(0);
    this.arrivals = 0;
    this.barred = new Set();                             // tokens and keys of people the host has blocked
    this.movers = new Set();                           // who did something in this round; the others only had the page open
    this.host = null;
    this.emotes = new Map();                             // slot -> when its last reactions were
    this.round = 0;
    this.left = 0;
    this.phase = 'lobby';
    this.game = null;
    this.stake = null;                                   // who plays this round for the leaderboard
    this.emptySince = now();
    this.choose(catalogue.has(game) ? game : DEFAULT_GAME);
  }

  choose(id) {
    this.kind = this.catalogue.get(id);
    this.options = usualOptions(this.kind);
    this.winner = -1;
    this.wins = Array(SLOTS).fill(0);
    this.maxHumans = Math.max(this.kind.humans, this.humans.length);
    this.bots = Math.min(this.kind.bots, SLOTS - this.maxHumans);
  }

  get humans() { return this.seats.filter(Boolean); }
  get connected() { return this.humans.filter((seat) => seat.send); }
  isHeldBy(slot, send) { return this.seats[slot]?.send === send; }
  isHuman(slot) { return Boolean(this.seats[slot]); }
  isConnected(slot) { return Boolean(this.seats[slot]?.send); }
  nameOf(slot) { return this.seats[slot]?.name ?? BOT_NAMES[slot]; }

  /** For the page of the invite. Null when the host chose no name, or is gone. */
  get hostName() {
    const name = this.seats.find((seat) => seat && seat.token === this.host)?.name;
    return name && !/^Player( \d+)?$/.test(name) ? name : null;
  }

  /** Whoever opened the room, also after a while away in a chat. Until then the earliest connected player. */
  get leader() {
    const host = this.seats.findIndex((seat) => seat?.send && seat.token === this.host);
    if (host >= 0) return host;
    const here = this.seats.flatMap((seat, slot) => (seat?.send ? [{ slot, order: seat.order }] : []));
    return here.sort((a, b) => a.order - b.order)[0]?.slot ?? -1;
  }

  join({ token, mark = null, name, send, isRanked = false, isHidden = false }) {
    const known = this.seats.findIndex((seat) => seat?.token === token);
    const isFull = known < 0 && this.humans.length >= this.maxHumans;
    const slot = known >= 0 ? known : isFull ? -1 : this.pickSlot();
    if (slot < 0) return -1;
    const previous = this.seats[slot];
    if (previous?.send && previous.send !== send) previous.send({ t: 'moved' });
    if (known < 0) {
      this.movers.delete(slot);
      this.wins[slot] = 0;
      this.lastPlayed[slot] = 0;
    }
    this.arrivals += 1;
    this.host ??= token;
    this.seats[slot] = { token, mark, name, send, isHidden, order: previous?.order ?? this.arrivals, awaySince: 0, person: isRanked ? previous?.person ?? null : null, isDozing: previous?.isDozing };
    this.setHumans(this.maxHumans);
    this.game?.arrive(slot, { isNew: known < 0 });
    send({ t: 'hi', slot, room: this.code });
    this.sendLobby();
    this.sendRound(slot);
    if (known < 0) this.callHost(slot);
    return slot;
  }

  /** Somebody new is here. The host hears it on their phone, unless they look at the page anyway. */
  callHost(slot) {
    const { alert } = this, now = this.now();
    if (!alert || !this.ring || this.seats[slot].token === this.host || this.seats.some((seat) => seat?.send && seat.token === this.host && !seat.isHidden)) return;
    if (now - alert.at < RING_MS || alert.count >= MAX_RINGS) return;
    this.alert = { ...alert, at: now, count: alert.count + 1 };
    const fill = (text) => text.replaceAll('%name%', () => this.nameOf(slot));
    this.ring(alert.to, { title: fill(alert.arrived.title), body: fill(alert.arrived.body), tag: 'room', url: `/live/${this.code}/${this.kind.id}#room` });
  }

  /** Only whoever opened the room is told. */
  setAlert(slot, alert) {
    if (this.seats[slot].token !== this.host) return;
    this.alert = alert && { at: -Infinity, count: 0, ...this.alert, ...alert };
  }

  /** Which device sits here, once it has proved that. It counts from the next round. */
  prove(slot, send, person) {
    if (!this.isHeldBy(slot, send)) return;
    this.seats[slot] = { ...this.seats[slot], person };
    if (this.barred.has(person.pub)) this.shutOut(slot);
    else this.sendLobby();
  }

  /** The people here who chose to play for the leaderboard. */
  ranked(isIn = () => true) {
    return this.seats.flatMap((seat, slot) => (seat?.send && seat.person && isIn(slot) ? [{ ...seat.person, slot, name: seat.name, isDozing: seat.isDozing === true }] : []));
  }

  /** What the page says about the leaderboard, or null where there is none. */
  rankNote() {
    if (!this.ranks) return null;
    return (this.stake ?? new Stake({ ranks: this.ranks, game: this.kind.id, people: this.ranked() })).note;
  }

  /** The whole round as it is now, with its result when it has just ended. */
  sendRound(slot) {
    if (!this.game) return;
    this.send(slot, this.roundFor(slot));
    if (this.phase === 'end') this.send(slot, this.endFor(slot));
  }

  /** Late arrivals take over a playing bot so they can play immediately. */
  pickSlot() {
    const free = this.seats.flatMap((seat, slot) => (seat ? [] : [slot]));
    const isRunning = this.phase === 'play' || this.phase === 'count';
    const open = isRunning ? [free.find((slot) => this.game.canTakeOver(slot)), free.find((slot) => !this.game.isPlaying(slot))] : [];
    return open.find((slot) => slot !== undefined) ?? free[0] ?? -1;
  }

  leave(slot, send) {
    if (this.seats[slot]?.send !== send) return;
    this.seats[slot] = { ...this.seats[slot], send: null, awaySince: this.now() };
    this.goneAway();
  }

  /** Leaving on purpose frees the seat at once; a bot finishes the round. */
  quitSeat(slot, send) {
    if (this.seats[slot]?.send !== send) return;
    if (this.seats[slot].token === this.host) this.host = this.alert = null;
    this.vacate(slot);
    this.seats[slot] = null;
    this.wins[slot] = 0;
    this.goneAway();
  }

  /** Two people of whom one has blocked the other do not stay in one room: the host keeps it, anybody else goes. */
  block(slot, id) {
    const other = this.seats.findIndex((seat) => seat?.order === id), { send } = this.seats[slot];
    if (other < 0 || other === slot) return;
    if (slot === this.leader && this.seats[other].token !== this.host) { this.shutOut(other); return; }
    this.quitSeat(slot, send);
    send({ t: 'error', text: 'You left the room, because you blocked somebody in it. You can unblock players on the page with all games.' });
  }

  /** For good. Nobody may lose points by it, so a round that counts for this person ends as when the host stops it. */
  shutOut(slot) {
    const { token, person, send } = this.seats[slot];
    if (this.phase === 'play' && this.stake?.at(slot) && !this.game.isOut?.(slot)) { this.breakOff(); this.toLobby(); }
    this.vacate(slot);
    this.barred.add(token);
    if (person) this.barred.add(person.pub);
    this.seats[slot] = null;
    this.wins[slot] = 0;
    send?.({ t: 'error', text: 'The host took you out of the room.' });
    this.goneAway();
  }

  /** Whoever is out of the arena has lost and may go, as may everybody after the end. Others leave the round unfinished. */
  vacate(slot) { this.stake?.leave(slot, { isDone: this.phase === 'end' || (this.game?.isOut?.(slot) ?? false) }); }

  noteDozing() {
    const { dozing = [], entrants } = this.stake ?? {};
    this.seats = this.seats.map((seat, slot) => (seat && entrants?.has(slot) ? { ...seat, isDozing: dozing.includes(slot) } : seat));
  }

  /** The host ends a round that others play for the leaderboard. */
  breakOff() { if (this.phase === 'play') this.stake?.breakOff(this.leader, { now: this.now(), isHere: (s) => this.isConnected(s) }); }

  goneAway() {
    if (!this.connected.length) this.emptySince = this.now();
    this.sendLobby();
  }

  /** Seats never exceed six: raising one number lowers the other when needed. */
  setHumans(count) {
    this.maxHumans = Math.min(SLOTS, Math.max(count, this.humans.length, 1));
    this.bots = Math.min(this.bots, SLOTS - this.maxHumans);
  }

  setBots(count) {
    this.bots = Math.min(count, this.kind.maxBots, SLOTS - Math.max(1, this.humans.length));
    this.maxHumans = Math.min(this.maxHumans, SLOTS - this.bots);
  }

  handle(slot, message) {
    if (!this.seats[slot]) return;
    if (message.t === 'i' || message.t === 'm') {
      if (this.phase !== 'play' || (message.t === 'm' && message.r !== this.round)) return;
      if (message.t === 'm' || message.d || message.b) { this.movers.add(slot); this.stake?.acted(slot, this.now()); }
      this.game.message(slot, message, this);
    } else if (message.t === 'start') {
      if (this.phase === 'lobby' || slot === this.leader) this.beginRound();
    } else if (message.t === 'alert') this.setAlert(slot, message.alert);
    else if (message.t === 'look') this.seats[slot].isHidden = message.isHidden;
    else if (message.t === 'sync') this.sendRound(slot);
    else if (message.t === 'emote') this.emote(slot, message.e);
    else if (message.t === 'block') this.block(slot, message.id);
    else if (slot === this.leader) this.lead(message);
  }

  /** A few reactions in a row are fun, a stream of them is not. */
  emote(slot, e) {
    const now = this.now(), recent = (this.emotes.get(slot) ?? []).filter((at) => now - at < EMOTE_MS);
    if (recent.length >= MAX_EMOTES) return;
    this.emotes.set(slot, [...recent, now]);
    this.broadcast({ t: 'emote', p: slot, e });
  }

  lead(message) {
    if (message.t === 'humans') this.setHumans(message.n);
    else if (message.t === 'bots') this.setBots(message.n);
    else if (message.t === 'option') this.setOption(message);
    else if (message.t === 'stop') { this.breakOff(); this.toLobby(); }
    else if (message.t === 'game' && this.catalogue.has(message.id) && message.id !== this.kind.id) {
      this.breakOff();
      this.choose(message.id);
      this.toLobby();
    }
    this.sendLobby();
  }

  setOption({ id, value }) {
    const isOffered = this.kind.options.find((o) => o.id === id)?.choices.some((c) => c.id === value);
    if (isOffered) this.options = { ...this.options, [id]: value };
  }

  /** In a game for two, bots step aside once two people are here. */
  activeSlots() {
    const bots = this.kind.kind === 'duel' && this.humans.length > 1 ? 0 : this.bots;
    const botSlots = this.seats.flatMap((seat, slot) => (seat ? [] : [slot])).slice(0, bots);
    return this.seats.map((seat, slot) => Boolean(seat) || botSlots.includes(slot));
  }

  beginRound() {
    this.breakOff();
    const active = this.activeSlots();
    if (active.filter(Boolean).length < this.kind.minPlayers) {
      this.broadcast({ t: 'note', text: 'One more player or a bot is needed to start.' });
      if (this.phase !== 'lobby') this.toLobby();
      return;
    }
    this.round += 1;
    this.roundId = crypto.randomUUID();                       // a room that is opened again counts its rounds from one
    this.movers = new Set();
    const pair = choosePair({ active, isHuman: (s) => this.isHuman(s), lastPlayed: this.lastPlayed, winner: this.winner, round: this.round });
    this.game = this.kind.create({ active, pair, round: this.round, options: this.options, random: this.random, now: this.now, startClock: this.startClock, nameOf: (s) => this.nameOf(s) });
    this.stake = this.ranks && new Stake({ ranks: this.ranks, game: this.kind.id, round: this.roundId, people: this.ranked((slot) => this.game.isPlaying(slot)) });
    this.lastPlayed = this.lastPlayed.map((r, slot) => (this.game.isPlaying(slot) ? this.round : r));
    this.phase = this.kind.countdown ? 'count' : 'play';
    this.left = this.kind.countdown;
    this.sendLobby();
    this.seats.forEach((seat, slot) => { if (seat) this.send(slot, this.roundFor(slot)); });
  }

  /** Called once per server tick. */
  tick() {
    this.dropAbsent();
    if (this.phase === 'lobby') return;
    if (this.phase === 'play') {
      if (this.game.tick(this)) this.endRound();
      return;
    }
    this.left -= DT;
    if (this.left > 0) return;
    if (this.phase === 'count') {
      this.phase = 'play';
      this.broadcast({ t: 'go' });
    } else if (this.connected.length) this.beginRound();
    else this.toLobby();
  }

  toLobby() {
    this.phase = 'lobby';
    this.game = null;
    this.stake = null;
    this.sendLobby();
  }

  dropAbsent() {
    const isExpired = (seat) => seat && !seat.send && this.now() - seat.awaySince > AWAY_LIMIT_MS;
    if (!this.seats.some(isExpired)) return;
    this.seats.forEach((seat, slot) => { if (isExpired(seat)) this.vacate(slot); });
    this.seats = this.seats.map((seat) => (isExpired(seat) ? null : seat));
    this.sendLobby();
  }

  endRound() {
    const { w } = this.game.result();
    this.winner = w;
    if (w >= 0) this.wins[w] += 1;
    this.stake?.finish(w, { canDraw: this.kind.kind === 'duel' });
    this.noteDozing();
    this.phase = 'end';
    this.left = RESULT_TIME;
    this.seats.forEach((seat, slot) => { if (seat) this.send(slot, this.endFor(slot)); });
    this.sendLobby();
  }

  sendLobby() {
    this.game?.tellNames?.(this);
    const active = this.game ? this.seats.map((_, slot) => this.game.isPlaying(slot)) : this.activeSlots();
    this.broadcast({
      t: 'lobby', phase: this.phase, game: this.kind.id, options: this.options, humans: this.maxHumans, bots: this.bots, present: this.humans.length,
      leader: this.leader, wins: this.wins, round: this.round, scores: this.game?.scores?.() ?? null, rank: this.rankNote(),
      seats: active.map((on, slot) => (on || this.seats[slot]
        ? { name: this.nameOf(slot), bot: !this.seats[slot], away: Boolean(this.seats[slot] && !this.seats[slot].send), ...this.whoIs(slot) } : null)),
    });
  }

  /** How to block a person: their number in this room, and what they are known by in others. */
  whoIs(slot) {
    const seat = this.seats[slot];
    return seat && { id: seat.order, marks: [seat.person?.pub, seat.mark].filter(Boolean) };
  }

  /** `played` and `people` (how many others played) are for the points a page keeps for its own player. */
  endFor(slot) {
    const isMover = (s) => this.game.isPlaying(s) && this.isHuman(s) && this.movers.has(s);
    const people = this.seats.filter((_, s) => s !== slot && isMover(s)).length;
    return { t: 'end', ...this.game.result(), wins: this.wins, own: this.game.finish(slot), id: this.roundId, played: isMover(slot), people, rank: this.stake?.changeOf(slot) ?? null };
  }
  roundFor(slot) { return { t: 'round', game: this.kind.id, phase: this.phase, left: this.left, round: this.round, ...this.game.start(slot) }; }

  send(slot, message) { this.seats[slot]?.send?.(message); }

  broadcast(message) {
    const text = JSON.stringify(message);
    for (const seat of this.connected) seat.send(message, text);
  }
}
