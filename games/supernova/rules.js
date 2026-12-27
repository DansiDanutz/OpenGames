// SPDX-License-Identifier: MIT
/* Supernova. Players take turns adding a star to an empty cell or to one of their own. A cell with as many stars
   as it has neighbours explodes: one star flies to each neighbour, and every star there changes sides. That may
   set off the next one. Who has no stars left loses. */
const MAX_WAVES = 400, WIN = 1000;
export const VOID = 2;                                  // the owner of a black hole, where no star can be
const PAIRS = { none: 0, some: 2 };

export function around({ n, owner }, i) {
  return [i >= n ? i - n : -1, i < n * n - n ? i + n : -1, i % n > 0 ? i - 1 : -1, i % n < n - 1 ? i + 1 : -1].filter((j) => j >= 0 && owner[j] !== VOID);
}
export const isFree = ({ owner }, player, i) => owner[i] === -1 || owner[i] === player;
export const choices = (state, player) => state.owner.flatMap((_, i) => (isFree(state, player, i) ? [i] : []));
export const starsOf = ({ owner, count }, player) => count.reduce((sum, x, i) => sum + (owner[i] === player ? x : 0), 0);

/* Black holes stand the same way from both sides, and every other cell keeps at least two neighbours. */
export function setup({ random, options }) {
  const n = Number(options.size ?? 6), total = n * n, owner = Array(total).fill(-1);
  const half = Array.from({ length: Math.floor(total / 2) }, (_, i) => ({ i, by: random() })).sort((a, b) => a.by - b.by || a.i - b.i);
  let left = PAIRS[options.holes] ?? 0;
  for (const { i } of half) {
    if (!left) break;
    const pair = [i, total - 1 - i];
    for (const k of pair) owner[k] = VOID;
    if (owner.every((o, k) => o === VOID || around({ n, owner }, k).length > 1)) left -= 1;
    else for (const k of pair) owner[k] = -1;
  }
  return { n, owner, count: Array(total).fill(0), turn: 0, played: 0, last: null };
}
/* Everything one star sets off, wave by wave: [{ from, owner, count }]. The first has nothing in `from`. */
export function waves(state, player, cell) {
  const owner = state.owner.slice(), count = state.count.slice(), limits = owner.map((o, i) => (o === VOID ? 0 : around(state, i).length));
  owner[cell] = player; count[cell] += 1;
  const out = [{ from: [], owner: owner.slice(), count: count.slice() }];
  for (let k = 0; k < MAX_WAVES; k++) {
    const from = count.flatMap((x, i) => (owner[i] === player && limits[i] && x >= limits[i] ? [i] : []));
    if (!from.length) break;
    for (const i of from) { count[i] -= limits[i]; if (!count[i]) owner[i] = -1; }
    for (const i of from) for (const j of around(state, i)) { owner[j] = player; count[j] += 1; }
    out.push({ from, owner: owner.slice(), count: count.slice() });
    if (state.played > 0 && !owner.includes(1 - player)) break;
  }
  return out;
}
export function move(state, player, m) {
  if (player !== state.turn) throw new Error('it is not your turn');
  if (!Number.isInteger(m?.cell) || m.cell < 0 || m.cell >= state.owner.length) throw new Error('that is not on the board');
  if (!isFree(state, player, m.cell)) throw new Error(state.owner[m.cell] === VOID ? 'nothing stays in a black hole' : 'those stars are not yours');
  return after(state, player, m.cell);
}
function after(state, player, cell) {
  const { owner, count } = waves(state, player, cell).at(-1);
  return { ...state, owner, count, turn: 1 - player, played: state.played + 1, last: { player, cell } };
}
export function result(state) {
  if (state.played < 2) return null;
  const lost = [0, 1].find((p) => !state.owner.includes(p));
  return lost === undefined ? null : { winner: 1 - lost, reason: 'burnt out' };
}
/* Stars count, and so do cells about to explode, unless a neighbour of the other player explodes first. */
function worth(state, player) {
  const over = result(state);
  if (over) return over.winner === player ? WIN : -WIN;
  return state.count.reduce((sum, x, i) => {
    const who = state.owner[i];
    if (who !== 0 && who !== 1) return sum;
    const near = around(state, i), isReady = x === near.length - 1;
    const isInDanger = near.some((j) => state.owner[j] === 1 - who && state.count[j] === around(state, j).length - 1);
    const value = x + (isInDanger ? -(4 - near.length) - 1 : (4 - near.length) * 0.9 + (isReady ? 1.6 : 0));
    return sum + (who === player ? value : -value);
  }, 0);
}
const CARELESS = { easy: 7, hard: 0.5 }, LOOKED_AT = 7;
export function bot(state, player, random, own) {
  if (state.turn !== player) return null;
  const level = own?.options?.level === 'easy' ? 'easy' : 'hard';
  const ranked = choices(state, player).map((cell) => { const next = after(state, player, cell); return { cell, next, value: worth(next, player) + random() * CARELESS[level] }; }).sort((a, b) => b.value - a.value);
  if (level === 'easy' || ranked[0].value >= WIN) return { cell: ranked[0].cell };
  const judged = ranked.slice(0, LOOKED_AT).map(({ cell, next }) => ({ cell, value: Math.min(...choices(next, 1 - player).map((x) => worth(after(next, 1 - player, x), player))) + random() * CARELESS.hard }));
  return { cell: judged.reduce((a, b) => (b.value > a.value ? b : a)).cell };
}
