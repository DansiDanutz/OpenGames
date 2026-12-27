// SPDX-License-Identifier: MIT
/* Starfall. Stars fall to the bottom of a column. Four of yours in a line win: across, down or slanting. With
   meteors each player also has one: it burns away the top star of a column. When the sky is full, the player who
   went second wins. */
const WAYS = [[0, 1], [1, 0], [1, 1], [1, -1]], GOAL = 4, WIN = 100000;
const SIZE = 8;                                         // on a board of seven, whoever goes first wins far more often

/* Every line of four there is on a board. */
export function lines(n) {
  const out = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) for (const [dr, dc] of WAYS) {
    const a = r + dr * (GOAL - 1), b = c + dc * (GOAL - 1);
    if (a < n && b >= 0 && b < n) out.push(Array.from({ length: GOAL }, (_, k) => (r + dr * k) * n + c + dc * k));
  }
  return out;
}
/* The row where a star comes to rest in a column, or -1 when it is full. */
export function rowOf({ n, cells }, col) {
  for (let r = n - 1; r >= 0; r--) if (cells[r * n + col] === -1) return r;
  return -1;
}
/* The four that won, or null. */
export const line = ({ n, cells }) => lines(n).find((x) => cells[x[0]] !== -1 && x.every((i) => cells[i] === cells[x[0]])) ?? null;
export function problem(state, player, m) {
  if (!Number.isInteger(m?.col) || m.col < 0 || m.col >= state.n) return 'that is not a column';
  const row = rowOf(state, m.col);
  if (m.meteor !== true) return row < 0 ? 'that column is full' : '';
  if (!state.meteors[player]) return 'you have no meteor left';
  if (row === state.n - 1) return 'there is no star to burn';
  return state.cells[(row + 1) * state.n + m.col] === player ? 'that star is your own' : '';
}
export function setup({ options }) {
  const n = SIZE, each = options.meteors === 'one' ? 1 : 0;
  return { n, cells: Array(n * n).fill(-1), meteors: [each, each], turn: 0, last: null };
}
export function move(state, player, m) {
  if (player !== state.turn) throw new Error('it is not your turn');
  const wrong = problem(state, player, m);
  if (wrong) throw new Error(wrong);
  return after(state, player, m.col, m.meteor === true);
}
function after(state, player, col, isMeteor) {
  const cell = (rowOf(state, col) + (isMeteor ? 1 : 0)) * state.n + col, cells = state.cells.slice();
  cells[cell] = isMeteor ? -1 : player;
  return { ...state, cells, meteors: state.meteors.map((x, p) => (isMeteor && p === player ? x - 1 : x)), turn: 1 - player, last: { player, cell, isMeteor } };
}
export function result(state) {
  const four = line(state);
  if (four) return { winner: state.cells[four[0]], reason: 'four' };
  return state.cells.includes(-1) ? null : { winner: 1, reason: 'full' };
}

const VALUE = [0, 1, 6, 40, WIN];
function worth(cells, all, player) {
  let sum = 0;
  for (const four of all) {
    let mine = 0, theirs = 0;
    for (const i of four) { if (cells[i] === player) mine += 1; else if (cells[i] !== -1) theirs += 1; }
    if (!theirs) sum += VALUE[mine]; else if (!mine) sum -= VALUE[theirs];
  }
  return sum;
}
/* The middle first: the search then leaves out more. */
const inOrder = (n) => Array.from({ length: n }, (_, c) => c).sort((a, b) => Math.abs(a - (n - 1) / 2) - Math.abs(b - (n - 1) / 2));
function search(state, all, player, depth, low, high) {
  const now = worth(state.cells, all, player);
  if (Math.abs(now) > WIN / 2) return now * (depth + 1);
  const list = depth ? inOrder(state.n).filter((c) => state.cells[c] === -1) : [];
  if (!list.length) return now;
  const isMine = state.turn === player;
  let best = isMine ? -Infinity : Infinity, a = low, b = high;
  for (const col of list) {
    const value = search(after(state, state.turn, col, false), all, player, depth - 1, a, b);
    if (isMine) { best = Math.max(best, value); a = Math.max(a, best); } else { best = Math.min(best, value); b = Math.min(b, best); }
    if (a >= b) break;
  }
  return best;
}
const CARELESS = { easy: 25, hard: 2 }, DEPTH = { easy: 1, hard: 3 }, KEEP = 45;
export function bot(state, player, random, own) {
  if (state.turn !== player) return null;
  const level = own?.options?.level === 'easy' ? 'easy' : 'hard', all = lines(state.n);
  const tries = inOrder(state.n).flatMap((col) => [{ col }, { col, meteor: true }]).filter((m) => !problem(state, player, m));
  // A meteor is kept until it is worth more than a star.
  const judged = tries.map((m) => ({ m, value: search(after(state, player, m.col, m.meteor === true), all, player, DEPTH[level], -Infinity, Infinity) + random() * CARELESS[level] - (m.meteor ? KEEP : 0) }));
  return judged.reduce((a, b) => (b.value > a.value ? b : a)).m;
}
