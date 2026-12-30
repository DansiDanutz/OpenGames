// SPDX-License-Identifier: MIT
/* Frog Bluff. Two frogs share a pond at night. In every round both players choose at the same time, in secret:
   the pad their frog leaps to, and the pad they expect the other frog to land on. That is where the tongue goes.
   Then both choices are shown. A firefly on your pad is one point, and so is a frog caught by the tongue. Two frogs on
   one pad bump into each other: both go back, nobody scores, and a firefly there is gone. (If it stayed, two frogs that
   both want it could bump into each other for ever.)

   Nobody has to trust the other computer. A player first sends only a seal (a hash) of the choice, and opens it when
   both seals are there. A choice that does not fit its seal is cheating and loses. The secrets of both players also
   decide where the next fireflies come, so nobody can know that beforehand. */
export const LIGHT = 1, CAUGHT = 1, MAX_ROUNDS = 40;
const FIREFLIES = { 5: 5, 6: 6 }, GOAL = 7;

export function around(n, i) {
  const r = Math.floor(i / n), c = i % n, out = [];
  for (let a = Math.max(0, r - 1); a <= Math.min(n - 1, r + 1); a++) for (let b = Math.max(0, c - 1); b <= Math.min(n - 1, c + 1); b++) if (a !== r || b !== c) out.push(a * n + b);
  return out;
}
/* Where a frog may leap: every pad next to its own, also the one of the other frog, who leaves it. */
export const leaps = ({ n, at }, player) => around(n, at[player]);
/* Where the tongue may go: where the other frog can land, but not on the pad of the own leap. */
export const targets = (state, player, to) => leaps(state, 1 - player).filter((i) => i !== to);

/* SHA-256 of plain text, as in games/avioane (same author and licence). Rules cannot use the computer's own functions. */
const K = [], START = [];
for (let n = 2; K.length < 64; n++) {
  let isPrime = true;
  for (let d = 2; d * d <= n; d++) if (n % d === 0) isPrime = false;
  if (!isPrime) continue;
  const part = (x) => Math.floor((x - Math.floor(x)) * 4294967296) | 0;
  if (START.length < 8) START.push(part(Math.sqrt(n)));
  K.push(part(Math.cbrt(n)));
}
export function sha256(text) {
  const bytes = [...text].map((ch) => ch.charCodeAt(0) & 255), bits = bytes.length * 8;
  bytes.push(128);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push(i > 3 ? 0 : (bits >>> (i * 8)) & 255);
  const turn = (x, n) => (x >>> n) | (x << (32 - n));
  let hash = [...START];
  for (let at = 0; at < bytes.length; at += 64) {
    const w = Array.from({ length: 16 }, (_, i) => (bytes[at + i * 4] << 24) | (bytes[at + i * 4 + 1] << 16) | (bytes[at + i * 4 + 2] << 8) | bytes[at + i * 4 + 3]);
    for (let i = 16; i < 64; i++) {
      const s0 = turn(w[i - 15], 7) ^ turn(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = turn(w[i - 2], 17) ^ turn(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w.push((w[i - 16] + s0 + w[i - 7] + s1) | 0);
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [a, b, c, d, e, f, g, h] = [(t1 + t2) | 0, a, b, c, (d + t1) | 0, e, f, g];
    }
    hash = [a, b, c, d, e, f, g, h].map((v, i) => (v + hash[i]) | 0);
  }
  return hash.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}
/* The seal names the player and the round, so nobody can send the other player's seal back as their own. */
export const seal = ({ round }, player, { to, tongue, salt }) => sha256(`frog-bluff|${player}|${round}|${to}|${tongue}|${salt}`);

const far = (n, a, b) => Math.max(Math.abs(Math.floor(a / n) - Math.floor(b / n)), Math.abs((a % n) - (b % n)));
/* A new firefly comes where no frog can be with its next leap, and about as far from both. */
function comeTo({ n, at, flies }, pick) {
  const free = Array.from({ length: n * n }, (_, i) => i).filter((i) => !flies.includes(i) && !at.includes(i));
  const away = free.filter((i) => at.every((p) => far(n, p, i) > 1)), even = away.filter((i) => Math.abs(far(n, at[0], i) - far(n, at[1], i)) <= 1);
  const list = [even, away, free].find((x) => x.length);
  return list[pick % list.length];
}

/* The pond is the same from both sides when a game begins. */
export function setup({ random, options }) {
  const n = Number(options.size ?? 5), last = n * n - 1, start = (n - 1) * n + Math.floor(n / 2), at = [start, last - start], flies = [];
  const isOpen = (i) => at.every((p) => far(n, p, i) > 1) && !flies.includes(i);
  if (n % 2) flies.push(last / 2);
  while (flies.length < FIREFLIES[n]) {
    const i = Math.floor(random() * (last + 1));
    if (isOpen(i) && i !== last - i) flies.push(i, last - i);
  }
  return { n, goal: Number(options.goal ?? GOAL), at, flies: flies.sort((a, b) => a - b), points: [0, 0], round: 0, seals: [null, null], open: [null, null], last: null, winner: null, reason: '' };
}

const put = (list, i, value) => list.map((x, k) => (k === i ? value : x));
const isOver = (state) => state.reason !== '';
/* Both choices are open: this is what happens. */
function play(state) {
  const { n, at, flies, open, round } = state, to = open.map((x) => x.to), isBump = to[0] === to[1];
  const caught = [0, 1].map((p) => !isBump && open[1 - p].tongue === to[p]);
  const ate = [0, 1].map((p) => !isBump && flies.includes(to[p]));
  const won = [0, 1].map((p) => (caught[1 - p] ? CAUGHT : 0) + (ate[p] ? LIGHT : 0)), points = state.points.map((x, p) => x + won[p]);
  const next = { ...state, at: isBump ? at : to, points, round: round + 1, seals: [null, null], open: [null, null], flies: flies.filter((i) => !to.includes(i)) };
  // Both secrets together: neither player can choose or know where the light goes.
  const chance = sha256(`${open[0].salt}|${open[1].salt}`), came = [];
  for (let k = 0; next.flies.length < FIREFLIES[n]; k++) {
    const i = comeTo(next, parseInt(chance.slice(k * 8, k * 8 + 8), 16));
    came.push(i); next.flies = [...next.flies, i];
  }
  next.flies.sort((a, b) => a - b);
  next.last = { from: at, to, tongue: open.map((x) => x.tongue), isBump, caught, ate, won, came };
  const [a, b] = points, best = a === b ? null : a > b ? 0 : 1;
  if (best !== null && points[best] >= state.goal) return { ...next, winner: best, reason: 'points' };
  return next.round >= MAX_ROUNDS ? { ...next, winner: best, reason: 'dawn' } : next;
}
export function move(state, player, m) {
  if (m?.type === 'seal') {
    if (state.seals[player]) throw new Error('you have already chosen');
    if (typeof m.hash !== 'string' || !/^[0-9a-f]{64}$/.test(m.hash)) throw new Error('that is not a seal');
    return { ...state, seals: put(state.seals, player, m.hash) };
  }
  if (m?.type !== 'reveal') throw new Error('unknown move');
  if (state.seals.includes(null)) throw new Error('the other player is still choosing');
  if (state.open[player]) throw new Error('your choice is already open');
  const { to, tongue, salt } = m;
  // Whoever sealed something else has cheated: there would be no other way out of this round.
  const isHonest = typeof salt === 'string' && /^[0-9a-f]{32}$/.test(salt) && leaps(state, player).includes(to) && targets(state, player, to).includes(tongue) && seal(state, player, { to, tongue, salt }) === state.seals[player];
  if (!isHonest) return { ...state, winner: 1 - player, reason: 'unfair' };
  const next = { ...state, open: put(state.open, player, { to, tongue, salt }) };
  return next.open.includes(null) ? next : play(next);
}
export const result = (state) => (isOver(state) ? { winner: state.winner, reason: state.reason } : null);
/* `turn` is the player's own number while there is something to choose. Nothing in the state is secret: seals say nothing. */
export const view = (state, player) => ({ ...state, turn: !isOver(state) && !state.seals[player] ? player : 1 - player });

/* ---- the computer. It only knows what a player sees; its own secrets are its notes. */
const hex32 = (random) => Array.from({ length: 32 }, () => Math.floor(random() * 16).toString(16)).join('');
const TURNS = 120, NEAR = 0.32, ROOM = 0.03, LEAN = 9;
/* What it is worth to stand somewhere: fireflies close by, and many ways out, so that it is hard to guess. */
const place = ({ n, flies }, i, taken) => flies.reduce((sum, f) => sum + (f === taken || f === i ? 0 : far(n, f, i) === 1 ? NEAR : 0), 0) + around(n, i).length * ROOM;
function pickOne(weights, random) {
  let left = random() * weights.reduce((a, b) => a + b, 0);
  const i = weights.findIndex((w) => { left -= w; return left < 0; });
  return i < 0 ? weights.length - 1 : i;
}
const plans = (state, player) => leaps(state, player).flatMap((to) => targets(state, player, to).map((tongue) => ({ to, tongue, own: state.flies.includes(to) ? LIGHT : 0, stand: place(state, to, to) })));
/* What plan a brings when the other side has plan b. */
function gain(a, b) {
  if (a.to === b.to) return 0;
  const hit = a.tongue === b.to, isHit = b.tongue === a.to;
  return (hit ? CAUGHT : 0) - (isHit ? CAUGHT : 0) + a.own - b.own + a.stand - b.stand;
}
/* Both sides learn from their regrets, again and again. What they do on average cannot be read by the other:
   how often each of my plans and each of theirs. */
function balance(table) {
  const regrets = [table.map(() => 0), table[0].map(() => 0)], sums = regrets.map((x) => x.slice());
  const now = (list) => { const good = list.map((x) => Math.max(0, x)), all = good.reduce((a, b) => a + b, 0); return all > 0 ? good.map((x) => x / all) : list.map(() => 1 / list.length); };
  for (let k = 0; k < TURNS; k++) {
    const mix = regrets.map(now), worth = [mix[0].map(() => 0), mix[1].map(() => 0)];
    for (let i = 0; i < table.length; i++) for (let j = 0; j < table[i].length; j++) { worth[0][i] += table[i][j] * mix[1][j]; worth[1][j] -= table[i][j] * mix[0][i]; }
    worth.forEach((list, side) => {
      const usual = list.reduce((sum, x, i) => sum + x * mix[side][i], 0);
      list.forEach((x, i) => { regrets[side][i] = Math.max(0, regrets[side][i] + x - usual); sums[side][i] += mix[side][i] * k; });
    });
  }
  return sums.map((list) => { const all = list.reduce((a, b) => a + b, 0); return list.map((x) => x / all); });
}
/* The sharp one also watches how often the other player goes for the light, and leans on that habit. */
function sharp(state, player, random, notes) {
  const mine = plans(state, player), theirs = plans(state, 1 - player), table = mine.map((a) => theirs.map((b) => gain(a, b))), [own, other] = balance(table);
  const { seen = 0, lit = 0, usual = 0 } = notes, isLit = theirs.map((x) => x.own > 0), share = other.reduce((sum, x, j) => sum + (isLit[j] ? x : 0), 0);
  notes.before = { round: state.round, canLight: isLit.includes(true), share };
  if (seen < 1 || share < 0.02 || share > 0.98) return mine[pickOne(own, random)];
  // The habit counts more the longer it has been watched.
  const habit = Math.max(0.02, Math.min(0.98, share + ((lit - usual) / seen) * (seen / (seen + 2)))), guess = other.map((x, j) => x * (isLit[j] ? habit / share : (1 - habit) / (1 - share)));
  const worth = table.map((row) => row.reduce((sum, x, j) => sum + x * guess[j], 0)), top = Math.max(...worth);
  return mine[pickOne(worth.map((x, i) => Math.exp((x - top) * LEAN) + own[i] * 0.5), random)];
}
function watch(state, player, notes) {
  const { before } = notes;
  if (!before || before.round !== state.round - 1 || !before.canLight) return;
  const flew = notes.flies.includes(state.last.to[1 - player]);
  Object.assign(notes, { seen: (notes.seen ?? 0) + 1, lit: (notes.lit ?? 0) + (flew ? 1 : 0), usual: (notes.usual ?? 0) + before.share });
}
/* The friendly one likes light too much, which a person soon sees, and it guesses without much thought. */
function careless(state, player, random) {
  const anyOf = (list) => list[Math.floor(random() * list.length)], ways = leaps(state, player), lit = ways.filter((i) => state.flies.includes(i));
  const closer = ways.filter((i) => around(state.n, i).some((k) => state.flies.includes(k)));
  const to = lit.length && random() < 0.75 ? anyOf(lit) : closer.length && random() < 0.6 ? anyOf(closer) : anyOf(ways);
  return { to, tongue: anyOf(targets(state, player, to)) };
}
export function bot(state, player, random, own) {
  const notes = own?.notes ?? {};
  if (isOver(state)) return null;
  if (!state.seals[player]) {
    if (notes.round !== state.round) {
      watch(state, player, notes);
      Object.assign(notes, { round: state.round, sealed: {}, flies: state.flies });
    }
    const { to, tongue } = (own?.options?.level === 'hard' ? sharp : careless)(state, player, random, notes), choice = { to, tongue, salt: hex32(random) }, hash = seal(state, player, choice);
    notes.sealed[hash] = choice;
    return { type: 'seal', hash };
  }
  if (state.seals.includes(null) || state.open[player]) return null;
  // On one phone this is asked about a person, whose secret it does not have.
  const choice = notes.sealed?.[state.seals[player]];
  return choice ? { type: 'reveal', ...choice } : null;
}
/* It opens its choice at once, and never looks as if it waited for the other player. */
export const pace = (state, player, random) => (state.seals.includes(null) ? 700 + Math.floor(random() * 900) : 150);
