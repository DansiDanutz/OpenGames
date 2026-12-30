/* One leaderboard per game, and one of all games together. A match between two computers counts only when a referee has replayed the whole signed match;
   a round of a live room was run by this server, so its result is known (live, below).
   There is no money here: a place on the board is all there is to win. */
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { canonical, cleanTerms } from '../kit/engine.js';
import { shownName } from '../app/shell/safe.js';
import { cleanName } from '../app/shell/session.js';

const START = 1200, K = 32, DAY_MS = 24 * 60 * 60 * 1000;
const LIMITS = { perPairPerDay: 5, top: 50, queue: 40, refereeMs: 60_000, minFinished: 0.8, newPlayer: 5, rankSameAddress: false };
const MAX_ENTRIES = 6000;
const WIN = 3, DRAW = 1;                               // on the leaderboard of all games: a loss costs nothing
const isHex64 = (x) => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);

/* How many points the first player gains. `score` is 1 for a win, 0.5 for a draw, 0 for a loss. */
export const gain = (mine, theirs, score, k = K) => Math.round(k * (score - 1 / (1 + 10 ** ((theirs - mine) / 400))));

/* A referee runs in a thread of its own and is stopped when it takes too long. */
function askReferee(transcript, rules, ms) {
  return new Promise((resolve) => {
    const worker = new Worker(new URL('./referee.js', import.meta.url), { workerData: { transcript, rules }, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    const end = (out) => { clearTimeout(timer); worker.terminate(); resolve(out); };
    const timer = setTimeout(() => end({ ok: false, reason: 'the referee took too long' }), ms);
    worker.once('message', end);
    worker.once('error', (error) => end({ ok: false, reason: `the referee stopped: ${error.message}` }));
  });
}

const SAME_PERSON = 'both players are the same person';
/* library: [{ id, hash, options, rulesPath }], the approved games. owner: whose key this is (accounts.js). */
export function createLeaderboard({ file, library, limits = {}, referee = askReferee, owner = (pub) => pub }) {
  const L = { ...LIMITS, ...limits };
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS players (game TEXT, pub TEXT, name TEXT NOT NULL, rating INTEGER NOT NULL DEFAULT ${START}, wins INTEGER NOT NULL DEFAULT 0,
      losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0, unfinished INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, pub)) STRICT;
    CREATE TABLE IF NOT EXISTS matches (ticket TEXT PRIMARY KEY, game TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL, finished INTEGER NOT NULL, at INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS live (round TEXT NOT NULL, game TEXT NOT NULL, pub TEXT NOT NULL, gain INTEGER NOT NULL, wins INTEGER NOT NULL, losses INTEGER NOT NULL,
      draws INTEGER NOT NULL, unfinished INTEGER NOT NULL, at INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS live_pub ON live (pub);
    PRAGMA secure_delete = ON;
    CREATE INDEX IF NOT EXISTS matches_pair ON matches (game, a, b, at);`);
  const q = {
    add: db.prepare('INSERT INTO players (game, pub, name) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name'),
    addNew: db.prepare('INSERT INTO players (game, pub, name) VALUES (?, ?, ?) ON CONFLICT DO NOTHING'),
    get: db.prepare('SELECT rating FROM players WHERE game = ? AND pub = ?'),
    result: db.prepare('UPDATE players SET rating = rating + ?, wins = wins + ?, losses = losses + ?, draws = draws + ? WHERE game = ? AND pub = ?'),
    unfinished: db.prepare('UPDATE players SET unfinished = unfinished + ? WHERE game = ? AND pub = ?'),
    match: db.prepare('SELECT finished, a, b FROM matches WHERE ticket = ?'),
    save: db.prepare('INSERT INTO matches (ticket, game, a, b, finished, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (ticket) DO UPDATE SET a = excluded.a, b = excluded.b, finished = excluded.finished, at = excluded.at'),
    recent: db.prepare('SELECT count(*) AS n FROM matches WHERE game = ? AND a = ? AND b = ? AND finished = 1 AND at > ?'),
    move: db.prepare('UPDATE players SET pub = ? WHERE pub = ? AND game NOT IN (SELECT game FROM players WHERE pub = ?)'),
    rows: db.prepare('SELECT game, wins, losses, draws, unfinished FROM players WHERE pub = ?'),
    merge: db.prepare('UPDATE players SET wins = wins + ?, losses = losses + ?, draws = draws + ?, unfinished = unfinished + ? WHERE game = ? AND pub = ?'),
    matchesOf: db.prepare('SELECT ticket, a, b FROM matches WHERE a = ? OR b = ?'),
    rewrite: db.prepare('UPDATE matches SET a = ?, b = ? WHERE ticket = ?'),
    forget: db.prepare('DELETE FROM players WHERE pub = ?'),
    forgetA: db.prepare("UPDATE matches SET a = '' WHERE a = ?"),
    forgetB: db.prepare("UPDATE matches SET b = '' WHERE b = ?"),
    live: db.prepare('INSERT INTO live (round, game, pub, gain, wins, losses, draws, unfinished, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    liveKept: db.prepare('UPDATE live SET gain = 0 WHERE pub = ? AND game IN (SELECT game FROM players WHERE pub = ?)'),
    liveMove: db.prepare('UPDATE live SET pub = ? WHERE pub = ?'),
    liveForget: db.prepare('DELETE FROM live WHERE pub = ?'),
    players: db.prepare('SELECT count(*) AS n FROM players WHERE game = ? AND wins + losses + draws > 0'),
    everyone: db.prepare('SELECT count(DISTINCT pub) AS n FROM players WHERE wins + losses + draws > 0'),
    top: db.prepare(`SELECT pub, name, rating, wins, losses, draws, unfinished FROM players WHERE game = ? AND wins + losses + draws > 0
      AND (wins + losses + draws + unfinished < ? OR wins + losses + draws >= ? * (wins + losses + draws + unfinished)) ORDER BY rating DESC, wins DESC, pub LIMIT ?`),
  };
  /* Everybody once, with the results of all games together. The name is the one of the game somebody played most. */
  const EVERYBODY = `WITH one AS (SELECT pub, name, max(wins + losses + draws) AS most, sum(wins) AS wins, sum(losses) AS losses, sum(draws) AS draws,
      sum(wins + losses + draws) AS played, sum(unfinished) AS unfinished, sum(wins + losses + draws > 0) AS games FROM players GROUP BY pub),
    ranked AS (SELECT row_number() OVER (ORDER BY ${WIN} * wins + ${DRAW} * draws DESC, wins DESC, played, pub) AS place, count(*) OVER () AS total,
      pub, name, ${WIN} * wins + ${DRAW} * draws AS score, wins, losses, draws, games FROM one
      WHERE played > 0 AND (played + unfinished < ? OR played >= ? * (played + unfinished)))`;
  q.all = db.prepare(`${EVERYBODY} SELECT * FROM ranked WHERE place <= ? ORDER BY place`);
  q.place = db.prepare(`${EVERYBODY} SELECT * FROM ranked WHERE pub = ?`);
  let waiting = 0, chain = Promise.resolve();

  /* Why this is not a ranked match of this ticket, or '' when it is. */
  function problem(t, { ticket, key, pubs }) {
    const game = library.find((g) => g.id === t?.game && g.hash === t?.hash);
    if (!game || `${game.id}@${game.hash}` !== key) return 'not a game of this server';
    if (!Array.isArray(t.players) || t.players.length !== 2 || !t.players.every((p) => isHex64(p?.pub) && cleanName(p.name) === p.name) || t.players[0].pub === t.players[1].pub) return 'not two players';
    if (pubs?.length !== 2 || !t.players.every((p) => pubs.includes(p.pub))) return 'not the players this server introduced';
    if (owner(t.players[0].pub) === owner(t.players[1].pub)) return SAME_PERSON;
    if (!isHex64(t.seed) || !isHex64(t.match) || !Array.isArray(t.entries) || t.entries.length > MAX_ENTRIES) return 'not a match';
    try { if (canonical(cleanTerms(game.options, t.terms)) !== canonical(t.terms)) return 'the rules are not well formed'; } catch { return 'the rules are not well formed'; }
    return t.terms.ranked && t.terms.ticket === ticket ? '' : 'the players did not agree on a ranked match';
  }
  function write(t, ticket, result) {
    const [a, b] = t.players.map((p) => ({ name: p.name, pub: owner(p.pub) })), before = q.match.get(ticket);
    if (a.pub === b.pub) return { ok: false, error: SAME_PERSON };          // signed in while the referee was busy
    if (before?.finished || (before && !result)) return { ok: true, finished: !!before.finished, counted: false };
    const [x, y] = [a.pub, b.pub].sort(), now = Date.now();
    const isOften = !!result && q.recent.get(t.game, x, y, now - DAY_MS).n >= L.perPairPerDay;
    for (const p of [a, b]) q.add.run(t.game, p.pub, p.name);
    if (before) for (const pub of [before.a, before.b]) q.unfinished.run(-1, t.game, pub);   // whoever it was counted for
    q.save.run(ticket, t.game, x, y, result ? 1 : 0, now);
    if (!result) { for (const p of [a, b]) q.unfinished.run(1, t.game, p.pub); return { ok: true, finished: false, counted: true }; }
    if (isOften) return { ok: true, finished: true, counted: false };
    const won = result.winner === null ? 0.5 : 1 - result.winner;        // of the first player
    const points = gain(q.get.get(t.game, a.pub).rating, q.get.get(t.game, b.pub).rating, won);
    [[a, points, won], [b, -points, 1 - won]].forEach(([p, change, score]) => q.result.run(change, +(score === 1), +(score === 0), +(score === 0.5), t.game, p.pub));
    return { ok: true, finished: true, counted: true, points: [points, -points] };
  }
  function atOnce(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = work();
      db.exec('COMMIT');
      return out;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  /* Why a round between these two does not count, or '' when it does. */
  function hindrance(game, a, b, now = Date.now()) {
    const [x, y] = [owner(a.pub), owner(b.pub)].sort();
    if (x === y) return 'same';
    if (a.address === b.address && !L.rankSameAddress) return 'near';
    return q.recent.get(game, x, y, now - DAY_MS).n >= L.perPairPerDay ? 'often' : '';
  }
  /* Rounds of the live rooms. A person is { slot, pub, name, address }: the key was proved to this server, and the address is
     compared and never stored. What each round changed is written down in the table `live`, so it can be taken back (server/undo-live.js). */
  const live = {
    /* Whose results can count, and when nobody's can, why. */
    check(game, people) {
      const slots = new Set(), reasons = new Set();
      people.forEach((a, i) => people.slice(i + 1).forEach((b) => {
        const no = hindrance(game, a, b);
        if (no) reasons.add(no); else slots.add(a.slot).add(b.slot);
      }));
      return { slots: [...slots].sort(), why: slots.size ? null : ['often', 'near', 'same'].find((r) => reasons.has(r)) ?? 'few' };
    },
    /* The winner has beaten each of the others, and nothing is said about the others among themselves. All of them together move as
       much rating as one match does. `winner` is a place in `people`, or null for a draw between two. Returns slot -> { points, rating }. */
    finish: ({ round, game, people, winner }) => atOnce(() => {
      const now = Date.now(), first = people[winner ?? 0], met = new Set(), changes = new Map();
      const others = people.filter((p) => {
        const id = owner(p.pub);
        if (p === first || met.has(id) || hindrance(game, first, p, now)) return false;
        return met.add(id);
      });
      if (!others.length) return changes;
      const score = winner === null ? 0.5 : 1, ratingOf = (p) => q.get.get(game, owner(p.pub)).rating;
      for (const p of [first, ...others]) q.addNew.run(game, owner(p.pub), p.name);
      const mine = ratingOf(first), gains = others.map((p) => gain(mine, ratingOf(p), score, K / others.length));
      const write = (p, points, won) => {
        const counts = [+(won === 1), +(won === 0), +(won === 0.5)], id = owner(p.pub);
        q.result.run(points, ...counts, game, id);
        q.live.run(round, game, id, points, ...counts, 0, now);
        changes.set(p.slot, { points, rating: ratingOf(p) });
      };
      write(first, gains.reduce((sum, n) => sum + n, 0), score);
      others.forEach((p, i) => {
        write(p, -gains[i], 1 - score);
        q.save.run(`live:${round}:${i}`, game, ...[owner(first.pub), owner(p.pub)].sort(), 1, now);
      });
      return changes;
    }),
    /* Somebody left in the middle of a round. It costs no rating, but who does it often is not shown. */
    leave: ({ round, game, person }) => atOnce(() => {
      const id = owner(person.pub);
      q.addNew.run(game, id, person.name);
      q.unfinished.run(1, game, id);
      q.live.run(round, game, id, 0, 0, 0, 0, 1, Date.now());
    }),
  };
  async function judge({ transcript, ticket, key, pubs }) {
    const wrong = problem(transcript, { ticket, key, pubs });
    if (wrong) return { ok: false, error: wrong };
    const game = library.find((g) => g.id === transcript.game);
    const verdict = await referee(transcript, game.rulesPath, L.refereeMs);
    // An unfinished match counts as unfinished only when both players took part.
    const isLeft = verdict.unfinished === true && [0, 1].every((p) => transcript.entries.some((e) => e.player === p));
    if (!verdict.ok && !isLeft) return { ok: false, error: String(verdict.reason).slice(0, 200) };
    return atOnce(() => write(transcript, ticket, verdict.ok ? verdict.result : null));
  }
  return {
    live,
    isFull: () => waiting >= L.queue,
    submit(request) {
      waiting += 1;
      const out = chain.then(() => judge(request)).finally(() => { waiting -= 1; });
      chain = out.catch(() => {});
      return out;
    },
    top: (game) => q.top.all(game, L.newPlayer, L.minFinished, L.top).map((p) => ({ ...p, name: shownName(p.name) })),
    /* The best of all games together: { players, total, me }. me is the row of that player, also far down, or null. */
    overall(pub = null) {
      const clean = ({ total, ...p }) => ({ ...p, name: shownName(p.name) }), players = q.all.all(L.newPlayer, L.minFinished, L.top), me = pub && q.place.get(L.newPlayer, L.minFinished, pub);
      return { players: players.map(clean), total: players[0]?.total ?? 0, me: me ? clean(me) : null };
    },
    /* A device that signs in brings its points. Where the account already has some, its rating stays and the numbers are added. */
    move({ from, to }) {
      if (from === to) return;
      atOnce(() => {
        q.liveKept.run(from, to);                        // that rating is left behind, so there is nothing to take back
        q.liveMove.run(to, from);
        q.move.run(to, from, to);
        for (const r of q.rows.all(from)) q.merge.run(r.wins, r.losses, r.draws, r.unfinished, r.game, to);
        q.forget.run(from);
        for (const m of q.matchesOf.all(from, from)) {
          const [x, y] = [m.a, m.b].map((p) => (p === from ? to : p)).sort();
          q.rewrite.run(x, y, m.ticket);
        }
      });
    },
    /* Removes a person. The other players keep their results. */
    remove(id) {
      q.forget.run(id);
      q.forgetA.run(id);
      q.forgetB.run(id);
      q.liveForget.run(id);
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    },
    players: (game) => q.players.get(game).n,
    /* People with a ranked result in any game, each once. */
    everyone: () => q.everyone.get().n,
    close: () => db.close(),
  };
}
