import { W, CELLS, FLOOR, CRATE, FUSE, BLAST_TIME, FROST_START, FROST_STEP, DIRS, idx, inside, ringOf, frostRings } from './config.js';
import { blastCells } from './sim.js';
import { isBlocked, speedOf } from './move.js';

const REACH = 14;
const SAFETY = 0.35;
const FROST_LOOKAHEAD = 4;

/** Seconds until each cell is hit by a pop (Infinity when safe), chains included. */
export function dangerMap(state, extraNut) {
  const danger = new Float32Array(CELLS).fill(Infinity);
  for (const blast of state.blasts) for (const cell of blast.cells) danger[cell] = 0;
  const nuts = (extraNut ? [...state.nuts, extraNut] : state.nuts)
    .map((n) => ({
      cell: idx(Math.round(n.x), Math.round(n.y)), fuse: n.fuse,
      cells: blastCells(state.grid, Math.round(n.x), Math.round(n.y), n.range),
    }));
  // The next to pop is always the one with the least time left, chains included.
  const timeOf = (nut) => Math.min(nut.fuse, danger[nut.cell]);
  for (let left = nuts; left.length;) {
    const next = left.reduce((a, b) => (timeOf(b) < timeOf(a) ? b : a));
    const time = timeOf(next);
    for (const cell of next.cells) danger[cell] = Math.min(danger[cell], time);
    left = left.filter((nut) => nut !== next);
  }
  return danger;
}

const crossable = (danger, arrival) =>
  arrival + SAFETY < danger || arrival > danger + BLAST_TIME + 0.15;

/** Breadth-first search over reachable cells, honouring pop timing. */
function explore(state, player, danger) {
  const start = idx(Math.round(player.x), Math.round(player.y));
  const pace = 1 / speedOf(player.skates, false);
  const came = new Map([[start, { from: -1, dir: 0, depth: 0 }]]);
  const order = [start];
  for (let head = 0; head < order.length; head++) {
    const cell = order[head];
    const { depth } = came.get(cell);
    if (depth >= REACH) continue;
    for (let dir = 1; dir <= 4; dir++) {
      const x = (cell % W) + DIRS[dir][0];
      const y = Math.floor(cell / W) + DIRS[dir][1];
      if (!inside(x, y) || came.has(idx(x, y)) || isBlocked(state.grid, state.nuts, x, y)) continue;
      if (!crossable(danger[idx(x, y)], (depth + 1) * pace)) continue;
      came.set(idx(x, y), { from: cell, dir, depth: depth + 1 });
      order.push(idx(x, y));
    }
  }
  return { came, order, start };
}

function firstStep({ came, start }, target) {
  let cell = target;
  let dir = 0;
  while (cell !== start) {
    const node = came.get(cell);
    dir = node.dir;
    cell = node.from;
  }
  return dir;
}

const isFrosty = (state, cell) =>
  ringOf(cell % W, Math.floor(cell / W)) <
  (state.t > FROST_START - FROST_STEP ? frostRings(state.t + FROST_LOOKAHEAD) : 0);

/** How useful a pop from this cell would be: crates opened plus rivals caught. */
function popValue(state, player, cell) {
  const cells = blastCells(state.grid, cell % W, Math.floor(cell / W), player.range);
  const crates = cells.filter((c) => state.grid[c] === CRATE).length;
  const rivals = state.players.filter((p) => p.alive && p.slot !== player.slot &&
    cells.includes(idx(Math.round(p.x), Math.round(p.y)))).length;
  return crates * 2 + rivals * 5;
}

function canEscape(state, player) {
  const nut = { x: Math.round(player.x), y: Math.round(player.y), fuse: FUSE, range: player.range };
  const danger = dangerMap(state, nut);
  const search = explore(state, player, danger);
  return search.order.some((c) => c !== search.start && danger[c] === Infinity && !isFrosty(state, c));
}

const nearestRival = (state, player) => state.players
  .filter((p) => p.alive && p.slot !== player.slot)
  .map((p) => ({ p, d: Math.abs(p.x - player.x) + Math.abs(p.y - player.y) }))
  .sort((a, b) => a.d - b.d)[0]?.p;

function bestTarget(state, player, danger, search) {
  const rival = nearestRival(state, player);
  let best = { cell: search.start, score: 0 };
  for (const cell of search.order) {
    if (danger[cell] !== Infinity || isFrosty(state, cell)) continue;
    const { depth } = search.came.get(cell);
    const approach = rival ? 3 / (2 + Math.abs(rival.x - (cell % W)) + Math.abs(rival.y - Math.floor(cell / W))) : 0;
    const gain = (state.items[cell] ? 9 : 0) + popValue(state, player, cell) + approach;
    const score = gain / (depth + 2.5);
    if (score > best.score) best = { cell, score };
  }
  return best;
}

/** Decide one bot's input. `random` adds hesitation so bots stay beatable. */
export function botInput(state, slot, random) {
  const player = state.players[slot];
  if (!player.alive) return { dir: 0, drop: false };
  const danger = dangerMap(state);
  const search = explore(state, player, danger);
  const here = search.start;

  if (danger[here] !== Infinity || isFrosty(state, here)) {
    const refuge = search.order.find((c) => danger[c] === Infinity && !isFrosty(state, c)) ??
      search.order.find((c) => danger[c] === Infinity);
    return { dir: refuge === undefined ? 0 : firstStep(search, refuge), drop: false };
  }

  const target = bestTarget(state, player, danger, search);
  if (target.cell !== here) return { dir: firstStep(search, target.cell), drop: false };
  const hasNut = state.nuts.filter((n) => n.owner === slot).length < player.nuts;
  const drop = hasNut && state.grid[here] === FLOOR && popValue(state, player, here) > 0 &&
    random() < 0.7 && canEscape(state, player);
  return { dir: 0, drop };
}
