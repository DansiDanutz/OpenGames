// SPDX-License-Identifier: MIT
/* Țintar, also called nine men's morris. Players put nine stones each on the crossings, then move them along the
   lines. Three in a row, a mill, take a stone of the other player. Who has two stones left, or cannot move, loses. */
export const SIZE = 7, STONES = 9;
const QUIET = 60, WIN = 10000;
/* The 24 crossings, as row and column on a board of seven. */
export const POINTS = [[0, 0], [0, 3], [0, 6], [1, 1], [1, 3], [1, 5], [2, 2], [2, 3], [2, 4], [3, 0], [3, 1], [3, 2], [3, 4], [3, 5], [3, 6], [4, 2], [4, 3], [4, 4], [5, 1], [5, 3], [5, 5], [6, 0], [6, 3], [6, 6]];
export const MILLS = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [9, 10, 11], [12, 13, 14], [15, 16, 17], [18, 19, 20], [21, 22, 23],
  [0, 9, 21], [3, 10, 18], [6, 11, 15], [1, 4, 7], [16, 19, 22], [8, 12, 17], [5, 13, 20], [2, 14, 23]];
export const NEXT = POINTS.map((_, i) => MILLS.flatMap((m) => { const k = m.indexOf(i); return k < 0 ? [] : [m[k - 1], m[k + 1]].filter((x) => x !== undefined); }));
const MILLS_AT = POINTS.map((_, i) => MILLS.filter((m) => m.includes(i)));

export const stonesOf = ({ cells }, player) => cells.filter((x) => x === player).length;
export const isMill = (cells, i) => MILLS_AT[i].some((m) => m.every((k) => cells[k] === cells[i]));
export const canFly = (state, player) => state.fly && !state.hand[player] && stonesOf(state, player) === 3;
/* The stones a player may take: not from a mill, unless all of them are in one. */
export function takeable({ cells }, player) {
  const theirs = cells.flatMap((x, i) => (x === 1 - player ? [i] : [])), loose = theirs.filter((i) => !isMill(cells, i));
  return loose.length ? loose : theirs;
}
export const targets = (state, player, from) => (canFly(state, player) ? state.cells.map((_, i) => i) : NEXT[from]).filter((i) => state.cells[i] === -1);
export function choices(state, player) {
  if (state.isTaking) return takeable(state, player).map((take) => ({ take }));
  const { cells } = state;
  if (state.hand[player]) return cells.flatMap((x, to) => (x === -1 ? [{ to }] : []));
  return cells.flatMap((x, from) => (x === player ? targets(state, player, from).map((to) => ({ from, to })) : []));
}
export function setup({ options }) {
  return { cells: Array(POINTS.length).fill(-1), hand: [STONES, STONES], turn: 0, isTaking: false, fly: options.fly !== 'no', quiet: 0, last: null };
}
const isPoint = (i) => Number.isInteger(i) && i >= 0 && i < POINTS.length;
export function move(state, player, m) {
  if (player !== state.turn) throw new Error('it is not your turn');
  if (state.isTaking) {
    if (!isPoint(m?.take) || state.cells[m.take] !== 1 - player) throw new Error('take a stone of the other player');
    if (!takeable(state, player).includes(m.take)) throw new Error('that stone is safe in a mill');
    return after(state, player, { take: m.take });
  }
  if (!isPoint(m?.to) || state.cells[m.to] !== -1) throw new Error('put it on a free crossing');
  if (state.hand[player]) return after(state, player, { to: m.to });
  if (!isPoint(m.from) || state.cells[m.from] !== player) throw new Error('move a stone of your own');
  if (!targets(state, player, m.from).includes(m.to)) throw new Error('a stone moves along a line to the next crossing');
  return after(state, player, { from: m.from, to: m.to });
}
function after(state, player, m) {
  const cells = state.cells.slice(), last = { player, from: m.from ?? null, to: m.to ?? null, take: m.take ?? null };
  if (m.take !== undefined) {
    cells[m.take] = -1;
    return { ...state, cells, isTaking: false, turn: 1 - player, quiet: 0, last };
  }
  const isPlacing = m.from === undefined;
  if (!isPlacing) cells[m.from] = -1;
  cells[m.to] = player;
  const isTaking = isMill(cells, m.to);
  return { ...state, cells, hand: state.hand.map((x, p) => (isPlacing && p === player ? x - 1 : x)), isTaking, turn: isTaking ? player : 1 - player, quiet: isPlacing ? 0 : state.quiet + 1, last };
}
/* After sixty quiet moves more stones win, and then the player who went second. */
export function result(state) {
  if (state.isTaking) return null;
  const few = [0, 1].find((p) => !state.hand[p] && stonesOf(state, p) < 3);
  if (few !== undefined) return { winner: 1 - few, reason: 'stones' };
  if (!choices(state, state.turn).length) return { winner: 1 - state.turn, reason: 'stuck' };
  if (state.quiet < QUIET) return null;
  return { winner: stonesOf(state, 0) > stonesOf(state, 1) ? 0 : 1, reason: 'quiet' };
}

function worth(state, player) {
  const over = result(state);
  if (over) return over.winner === player ? WIN : -WIN;
  const side = (p) => {
    const free = state.cells.reduce((sum, x, i) => sum + (x === p ? NEXT[i].filter((k) => state.cells[k] === -1).length : 0), 0);
    const open = MILLS.reduce((sum, m) => { const own = m.filter((i) => state.cells[i] === p).length, none = m.filter((i) => state.cells[i] === -1).length; return sum + (own === 3 ? 4 : own === 2 && none === 1 ? 7 : 0); }, 0);
    return (stonesOf(state, p) + state.hand[p]) * 30 + free * 1.5 + open + (state.isTaking && state.turn === p ? 28 : 0);
  };
  return side(player) - side(1 - player);
}
function search(state, player, depth, low, high) {
  const list = depth && !result(state) ? choices(state, state.turn) : [];
  if (!list.length) return worth(state, player) * (1 + depth * 0.01);
  const isMine = state.turn === player;
  let best = isMine ? -Infinity : Infinity, a = low, b = high;
  for (const m of list) {
    const value = search(after(state, state.turn, m), player, depth - 1, a, b);
    if (isMine) { best = Math.max(best, value); a = Math.max(a, best); } else { best = Math.min(best, value); b = Math.min(b, best); }
    if (a >= b) break;
  }
  return best;
}
const CARELESS = { easy: 24, hard: 2 };
export function bot(state, player, random, own) {
  if (state.turn !== player) return null;
  const level = own?.options?.level === 'easy' ? 'easy' : 'hard', list = choices(state, player), depth = level === 'easy' ? 0 : state.hand[player] || list.length > 20 ? 1 : 2;
  const judged = list.map((m) => ({ m, value: search(after(state, player, m), player, depth, -Infinity, Infinity) + random() * CARELESS[level] }));
  return judged.reduce((a, b) => (b.value > a.value ? b : a)).m;
}
