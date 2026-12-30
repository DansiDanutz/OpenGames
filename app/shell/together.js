/* Two people on one phone, without a server. Each has a page of the game of their own, as in a match between two
   phones, so a page never shows one player what only the other may see. Every move goes to both pages, and both
   check it by the rules. Never ranked. */
import { cleanTerms } from '../../kit/engine.js';
import { cleanName } from './session.js';

const LOOK_MS = 1700, PAUSE_MS = 4500;                  // to see what a move did; to see how a game ended
/* Both solve at the same time, so there is no phone to pass. */
const RACES = ['shikaku'];
/* The page shows something the other player must not see, so the phone is handed over face down. */
const SECRET = ['avioane', 'frog-bluff'];
export const canShare = (game) => !RACES.includes(game.id);
export const isSecret = (game) => SECRET.includes(game.id);
const randomHex = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');

/* tables: one for each player, as in table.js.
   on: { started, turn, ended, over, failed }; `turn` says who gets the phone now. */
export class Together {
  #tables; #on; #terms; #names; #lookMs; #pauseMs; #queue = Promise.resolve(); #timer = null; #holder = null; #done = false;

  constructor({ tables, game, names, on, terms = {}, lookMs = LOOK_MS, pauseMs = PAUSE_MS }) {
    this.#tables = tables; this.#on = on; this.#names = names.map(cleanName); this.#lookMs = lookMs; this.#pauseMs = pauseMs;
    this.#terms = cleanTerms(game.options ?? [], { ...terms, ranked: false, ticket: null });
  }

  /* Who has the phone. */
  get holder() { return this.#holder; }

  open() {
    return this.#run(async () => {
      const seed = randomHex(), players = this.#names.map((name) => ({ name })), terms = this.#terms;
      // `solo` makes a page able to say what the other player could do; that is how we know whose turn it is.
      const prints = await Promise.all(this.#tables.map((table, me) => table.start({ seed, me, players, terms, sound: false, solo: true })));
      if (this.#done) return;
      if (prints[0] !== prints[1]) throw new Error('The two boards are not the same.');
      this.#on.started?.({ players, terms });
      await this.#pass(0);
    });
  }

  play(player, move) {
    return this.#run(async () => {
      const outs = await Promise.all(this.#tables.map((table) => table.tryMove(player, move)));
      if (this.#done) return;
      const [out, other] = outs;
      if (out.ok !== other.ok || (out.ok && out.fingerprint !== other.fingerprint)) throw new Error('The two boards are not the same.');
      if (!out.ok) { this.#tables[player].refused(out.error); return; }
      if (out.score) this.#on.ended?.({ score: out.score });
      if (out.result) { this.close(); this.#on.over?.({ result: out.result }); return; }
      if (out.score) this.#later(() => this.#pass(0), this.#pauseMs);
      else await this.#pass(this.#lookMs);
    });
  }
  giveUp() { return this.play(this.#holder ?? 0, { $: 'resign' }); }
  close() { this.#done = true; clearTimeout(this.#timer); }

  #run(step) {
    this.#queue = this.#queue.then(() => (this.#done ? undefined : step())).catch((error) => this.#fail(error.message));
    return this.#queue;
  }
  #later(step, ms) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#run(step), ms);
  }
  /* The rules say who can move: a bot answers null when it is not its turn. A page asks it for the other seat. */
  async #pass(ms) {
    const [second, first] = await Promise.all(this.#tables.map((table) => table.think()));
    if (this.#done) return;
    clearTimeout(this.#timer);
    const can = [first, second].flatMap(({ move }, player) => (move ? [player] : []));
    if (!can.length || can.includes(this.#holder)) return;
    const give = () => { this.#holder = can[0]; this.#on.turn?.({ player: can[0] }); };
    if (ms) this.#later(async () => give(), ms); else give();
  }
  #fail(reason) {
    if (this.#done) return;
    this.close();
    this.#on.failed?.(reason);
  }
}
