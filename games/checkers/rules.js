// SPDX-License-Identifier: MIT
/* Checkers, on the dark cells of a board. Men go forward, crowned pieces go both ways, always one cell. A piece
   jumps over one of the other player and takes it; whoever can jump must, and goes on while the same piece can.
   Who has no move left loses. */
const SIZE = 8, ROWS = 3, QUIET = 60, WIN = 10000;
export const MAN = [1, 2], CROWN = [3, 4];              // on the board: 0 is empty
export const ownerOf = (x) => (x ? (x - 1) % 2 : -1);
export const isCrowned = (x) => x > 2;
const forward = (player) => (player ? 1 : -1);
const isDark = (n, i) => (Math.floor(i / n) + (i % n)) % 2 === 1;

/* What one piece may do: steps, and jumps with the cell they take. */
export function reach({ n, cells }, i) {
  const x = cells[i], player = ownerOf(x), r = Math.floor(i / n), c = i % n, steps = [], jumps = [];
  for (const dr of isCrowned(x) ? [-1, 1] : [forward(player)]) for (const dc of [-1, 1]) {
    const a = r + dr, b = c + dc, inside = (p, q) => p >= 0 && q >= 0 && p < n && q < n;
    if (!inside(a, b)) continue;
    const near = a * n + b;
    if (!cells[near]) steps.push({ from: i, to: near });
    else if (ownerOf(cells[near]) === 1 - player && inside(a + dr, b + dc) && !cells[(a + dr) * n + b + dc]) jumps.push({ from: i, to: (a + dr) * n + b + dc, take: near });
  }
  return { steps, jumps };
}
export function choices(state, player) {
  if (state.chain !== null) return reach(state, state.chain).jumps;
  const all = state.cells.flatMap((x, i) => (ownerOf(x) === player ? [reach(state, i)] : [])), jumps = all.flatMap((x) => x.jumps);
  return jumps.length ? jumps : all.flatMap((x) => x.steps);
}
export const piecesOf = ({ cells }, player) => cells.filter((x) => ownerOf(x) === player).length;

export function setup() {
  const n = SIZE;
  const cells = Array.from({ length: n * n }, (_, i) => { const r = Math.floor(i / n); return !isDark(n, i) ? 0 : r < ROWS ? MAN[1] : r >= n - ROWS ? MAN[0] : 0; });
  return { n, cells, turn: 0, chain: null, quiet: 0, last: null };
}
export function move(state, player, m) {
  if (player !== state.turn) throw new Error('it is not your turn');
  const list = choices(state, player), found = list.find((x) => x.from === m?.from && x.to === m?.to);
  if (found) return after(state, player, found);
  if (state.chain !== null) throw new Error('the same piece must jump again');
  throw new Error(list[0].take === undefined ? 'that piece cannot go there' : 'you can jump, so you must');
}
/* A man that reaches the far side is crowned, and its turn ends there. */
function after(state, player, { from, to, take }) {
  const { n } = state, cells = state.cells.slice(), row = Math.floor(to / n), was = cells[from];
  const isNew = !isCrowned(was) && row === (player ? n - 1 : 0);
  cells[from] = 0; cells[to] = isNew ? CROWN[player] : was;
  if (take !== undefined) cells[take] = 0;
  const next = { ...state, cells, chain: null, quiet: take === undefined && isCrowned(was) ? state.quiet + 1 : 0, last: { player, from, to, take: take ?? null, isNew } };
  return take !== undefined && !isNew && reach(next, to).jumps.length ? { ...next, chain: to } : { ...next, turn: 1 - player };
}
const strength = (state, player) => state.cells.reduce((sum, x) => sum + (ownerOf(x) === player ? (isCrowned(x) ? 1.6 : 1) : 0), 0);
/* After sixty moves of crowned pieces only, the stronger side wins, and then the player who went second. */
export function result(state) {
  if (!choices(state, state.turn).length) return { winner: 1 - state.turn, reason: piecesOf(state, state.turn) ? 'stuck' : 'pieces' };
  if (state.quiet < QUIET) return null;
  return { winner: strength(state, 0) > strength(state, 1) ? 0 : 1, reason: 'quiet' };
}

function worth(state, player) {
  const over = result(state);
  if (over) return over.winner === player ? WIN : -WIN;
  const { n } = state;
  return state.cells.reduce((sum, x, i) => {
    if (!x) return sum;
    const who = ownerOf(x), r = Math.floor(i / n), c = i % n, gone = who ? r : n - 1 - r, middle = Math.min(c, n - 1 - c, r, n - 1 - r);
    const value = isCrowned(x) ? 165 + middle * 5 : 100 + gone * 3 + (gone === 0 ? 9 : 0) + middle * 2;
    return sum + (who === player ? value : -value);
  }, 0);
}
/* Goes on while somebody must jump, so that it never stops in the middle of an exchange. */
function search(state, player, depth, low, high) {
  const list = choices(state, state.turn), isLoud = list[0]?.take !== undefined;
  if (!list.length || state.quiet >= QUIET || (depth <= 0 && !(isLoud && depth > -6))) return worth(state, player) * (1 + Math.max(0, depth) * 0.01);
  const isMine = state.turn === player;
  let best = isMine ? -Infinity : Infinity, a = low, b = high;
  for (const m of list) {
    const value = search(after(state, state.turn, m), player, depth - 1, a, b);
    if (isMine) { best = Math.max(best, value); a = Math.max(a, best); } else { best = Math.min(best, value); b = Math.min(b, best); }
    if (a >= b) break;
  }
  return best;
}
const CARELESS = { easy: 70, hard: 4 }, DEPTH = { easy: 0, hard: 3 };
export function bot(state, player, random, own) {
  if (state.turn !== player) return null;
  const level = own?.options?.level === 'easy' ? 'easy' : 'hard';
  const judged = choices(state, player).map((m) => ({ m, value: search(after(state, player, m), player, DEPTH[level], -Infinity, Infinity) + random() * CARELESS[level] }));
  const { from, to } = judged.reduce((a, b) => (b.value > a.value ? b : a)).m;
  return { from, to };
}
