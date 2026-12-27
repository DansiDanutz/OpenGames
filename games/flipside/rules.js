// SPDX-License-Identifier: MIT
/* Flipside, the old game of reversi. A new disc must close a straight line of the other player's discs between
   itself and one of your own; all of those turn over. Most discs at the end win. */
const WAYS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const WIN = 10000;

/* The discs that turn over when a player puts one here. None means that it is not allowed. */
export function flips({ n, cells }, player, i) {
  if (cells[i] !== -1) return [];
  const r = Math.floor(i / n), c = i % n, out = [];
  for (const [dr, dc] of WAYS) {
    let a = r + dr, b = c + dc, k = 0;
    while (a >= 0 && b >= 0 && a < n && b < n && cells[a * n + b] === 1 - player) { a += dr; b += dc; k += 1; }
    if (k && a >= 0 && b >= 0 && a < n && b < n && cells[a * n + b] === player) for (let x = 1; x <= k; x++) out.push((r + dr * x) * n + c + dc * x);
  }
  return out;
}
export const choices = (state, player) => state.cells.flatMap((_, i) => (flips(state, player, i).length ? [i] : []));
export const discs = ({ cells }, player) => cells.filter((x) => x === player).length;

/* On the small board four discs are placed by chance first. Without that, one side wins far more often. */
const BY_CHANCE = { 6: 4 };
export function setup({ random, options }) {
  const n = Number(options.size ?? 8), h = n / 2, cells = Array(n * n).fill(-1);
  cells[(h - 1) * n + h - 1] = cells[h * n + h] = 1;
  cells[(h - 1) * n + h] = cells[h * n + h - 1] = 0;
  let state = { n, cells, turn: 0, last: null };
  for (let k = 0; k < (BY_CHANCE[n] ?? 0); k++) { const list = choices(state, state.turn); state = after(state, state.turn, list[Math.floor(random() * list.length)]); }
  return { ...state, last: null };
}
export function move(state, player, m) {
  if (player !== state.turn) throw new Error('it is not your turn');
  if (!Number.isInteger(m?.cell) || m.cell < 0 || m.cell >= state.cells.length) throw new Error('that is not on the board');
  if (state.cells[m.cell] !== -1) throw new Error('there is a disc already');
  if (!flips(state, player, m.cell).length) throw new Error('that turns nothing over');
  return after(state, player, m.cell);
}
/* A player without a move is passed over. */
function after(state, player, cell) {
  const turned = flips(state, player, cell), cells = state.cells.slice();
  for (const i of [cell, ...turned]) cells[i] = player;
  const next = { ...state, cells, last: { player, cell, turned } };
  return { ...next, turn: choices(next, 1 - player).length ? 1 - player : player };
}
/* With as many discs each, the player who went second wins. */
export function result(state) {
  if (choices(state, state.turn).length) return null;
  return { winner: discs(state, 0) > discs(state, 1) ? 0 : 1, reason: 'full' };
}

/* Corners are worth most, the cells beside an empty corner least. */
function weight(n, cells, i) {
  const r = Math.floor(i / n), c = i % n, a = Math.min(r, n - 1 - r), b = Math.min(c, n - 1 - c);
  if (a + b === 0) return 60;
  const corner = (r < n / 2 ? 0 : n - 1) * n + (c < n / 2 ? 0 : n - 1);
  if (a < 2 && b < 2) return cells[corner] === -1 ? (a + b === 2 ? -28 : -12) : 4;
  return a === 0 || b === 0 ? 6 : 0;
}
function worth(state, player) {
  const { n, cells } = state, mine = choices(state, player).length, theirs = choices(state, 1 - player).length;
  if (!mine && !theirs) return (discs(state, player) - discs(state, 1 - player) || (player ? 1 : -1)) * WIN;
  let sum = (mine - theirs) * 5;
  cells.forEach((x, i) => { if (x !== -1) sum += (x === player ? 1 : -1) * weight(n, cells, i); });
  return sum;
}
function search(state, player, depth, low, high) {
  const list = depth ? choices(state, state.turn) : [];
  if (!list.length) return worth(state, player);
  const isMine = state.turn === player;
  let best = isMine ? -Infinity : Infinity, a = low, b = high;
  for (const cell of list) {
    const value = search(after(state, state.turn, cell), player, depth - 1, a, b);
    if (isMine) { best = Math.max(best, value); a = Math.max(a, best); } else { best = Math.min(best, value); b = Math.min(b, best); }
    if (a >= b) break;
  }
  return best;
}
const CARELESS = { easy: 45, hard: 3 }, DEPTH = { easy: 0, hard: 2 };
export function bot(state, player, random, own) {
  if (state.turn !== player) return null;
  const level = own?.options?.level === 'easy' ? 'easy' : 'hard';
  const judged = choices(state, player).map((cell) => ({ cell, value: search(after(state, player, cell), player, DEPTH[level], -Infinity, Infinity) + random() * CARELESS[level] }));
  return { cell: judged.reduce((a, b) => (b.value > a.value ? b : a)).cell };
}
