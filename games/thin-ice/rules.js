// SPDX-License-Identifier: MIT
/* Thin Ice. Two penguins share a sheet of ice. On your turn your penguin takes one step, in any of eight
   directions, and then you break one free tile. Who cannot take a step loses. */
const FAR = 99, WIN = 1000;
const HOLES = { few: 2, some: 4 };                      // holes when the game begins

export function around(n, i) {
  const r = Math.floor(i / n), c = i % n, out = [];
  for (let a = Math.max(0, r - 1); a <= Math.min(n - 1, r + 1); a++) for (let b = Math.max(0, c - 1); b <= Math.min(n - 1, c + 1); b++) if (a !== r || b !== c) out.push(a * n + b);
  return out;
}
/* Where a penguin may step. */
export const steps = ({ n, ice, at }, player) => around(n, at[player]).filter((i) => ice[i] && !at.includes(i));
/* Which tiles may be broken after a step. */
export const isBreakable = ({ ice, at }, player, to, i) => ice[i] === 1 && i !== to && i !== at[1 - player];

/* The holes lie anywhere, but never next to a penguin. On ice that is the same from both sides, whoever goes second
   could copy every move and win. */
export function setup({ random, options }) {
  const n = Number(options.size ?? 7), total = n * n, start = (n - 1) * n + Math.floor(n / 2), at = [start, total - 1 - start];
  const isOpen = (i) => at.every((p) => i !== p && !around(n, p).includes(i));
  const open = Array.from({ length: total }, (_, i) => ({ i, by: random() })).filter(({ i }) => isOpen(i)).sort((a, b) => a.by - b.by || a.i - b.i);
  const holes = open.slice(0, HOLES[options.holes] ?? HOLES.few).map(({ i }) => i);
  return { n, ice: Array.from({ length: total }, (_, i) => (holes.includes(i) ? 0 : 1)), at, turn: 0, last: null };
}
export function move(state, player, m) {
  if (player !== state.turn) throw new Error('it is not your turn');
  if (!Number.isInteger(m?.to) || !steps(state, player).includes(m.to)) throw new Error('your penguin cannot step there');
  if (!Number.isInteger(m.crack) || !isBreakable(state, player, m.to, m.crack)) throw new Error('that tile cannot be broken');
  return after(state, player, m.to, m.crack);
}
const after = (state, player, to, crack) => ({
  ...state, ice: state.ice.map((x, i) => (i === crack ? 0 : x)), at: state.at.map((x, p) => (p === player ? to : x)), turn: 1 - player, last: { player, from: state.at[player], to, crack },
});
export const result = (state) => (steps(state, state.turn).length ? null : { winner: 1 - state.turn, reason: 'stuck' });

function distances({ n, ice, at }, player) {
  const far = Array(n * n).fill(FAR), queue = [at[player]];
  far[at[player]] = 0;
  for (let k = 0; k < queue.length; k++) for (const i of around(n, queue[k])) if (ice[i] && far[i] === FAR && i !== at[1 - player]) { far[i] = far[queue[k]] + 1; queue.push(i); }
  return far;
}
/* Good when more ice is nearer to this player, and there are more ways out. */
function worth(state, player) {
  const ways = [0, 1].map((p) => steps(state, p).length);
  if (!ways[state.turn]) return state.turn === player ? -WIN : WIN;
  const mine = distances(state, player), theirs = distances(state, 1 - player);
  const room = mine.reduce((sum, d, i) => sum + Math.sign(theirs[i] - d), 0);
  return room + (ways[player] - ways[1 - player]) * 1.6;
}
/* Breaking a tile far away from everybody changes little, so only the near ones are looked at. */
function plans(state, player) {
  return steps(state, player).flatMap((to) => {
    const near = [...new Set([state.at[1 - player], to].flatMap((p) => around(state.n, p)))].filter((i) => isBreakable(state, player, to, i));
    return (near.length ? near : state.ice.map((_, i) => i).filter((i) => isBreakable(state, player, to, i)).slice(0, 4)).map((crack) => ({ to, crack }));
  });
}
const CARELESS = { easy: 9, hard: 0.6 }, LOOKED_AT = 5;
export function bot(state, player, random, own) {
  if (state.turn !== player) return null;
  const level = own?.options?.level === 'easy' ? 'easy' : 'hard';
  const ranked = plans(state, player).map((plan) => ({ plan, value: worth(after(state, player, plan.to, plan.crack), player) + random() * CARELESS[level] })).sort((a, b) => b.value - a.value);
  if (level === 'easy' || ranked[0].value >= WIN) return ranked[0].plan;
  // The best few are judged by the best answer to them.
  const judged = ranked.slice(0, LOOKED_AT).map(({ plan }) => {
    const next = after(state, player, plan.to, plan.crack);
    return { plan, value: Math.min(...plans(next, 1 - player).map((x) => worth(after(next, 1 - player, x.to, x.crack), player))) + random() * CARELESS.hard };
  });
  return judged.reduce((a, b) => (b.value > a.value ? b : a)).plan;
}
