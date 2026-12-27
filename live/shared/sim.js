import {
  CELLS, SLOTS, DT, FLOOR, WALL, CRATE, ITEM, ITEM_TABLE, FUSE, BLAST_TIME, CHAIN_DELAY, KICK_SPEED,
  MAX_NUTS, MAX_RANGE, MAX_SKATES, SHIELD_GRACE, FROST_LIMIT, ROUND_TIME, DIRS, idx, inside, ringOf, frostRings,
} from './config.js';
import { buildArena } from './arenas.js';
import { movePos, speedOf, isBlocked } from './move.js';

/** mulberry32: returns [value in 0..1, next seed]. */
export function nextRandom(seed) {
  const next = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(next ^ (next >>> 15), 1 | next);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, next];
}

export function createRandom(seed) {
  let current = seed;
  return () => {
    const [value, next] = nextRandom(current);
    current = next;
    return value;
  };
}

const cellOf = (body) => idx(Math.round(body.x), Math.round(body.y));

export function createGame({ arena, seed, active }) {
  const { grid, spawns } = buildArena(arena, createRandom(seed));
  const order = active.flatMap((on, slot) => (on ? [slot] : []));
  const players = Array.from({ length: SLOTS }, (_, slot) => {
    const [x, y] = spawns[Math.max(0, order.indexOf(slot))];
    return {
      slot, on: Boolean(active[slot]), alive: Boolean(active[slot]), x, y, dir: 3, moving: false,
      nuts: 1, range: 2, skates: 0, mitten: false, hat: false, grace: 0, cold: 0, kills: 0,
    };
  });
  return {
    arena, t: 0, seed: seed ^ 0x5f3759df, grid, players,
    items: new Uint8Array(CELLS), glow: new Int8Array(CELLS).fill(-1),
    nuts: [], blasts: [], nextId: 1, over: false, winner: -1,
  };
}

/** Cells reached by a chestnut's cross-shaped pop; crates absorb it, obstacles stop it. */
export function blastCells(grid, cx, cy, range) {
  const cells = [idx(cx, cy)];
  for (const [dx, dy] of DIRS.slice(1)) {
    for (let reach = 1; reach <= range; reach++) {
      const x = cx + dx * reach;
      const y = cy + dy * reach;
      if (!inside(x, y) || grid[idx(x, y)] === WALL) break;
      cells.push(idx(x, y));
      if (grid[idx(x, y)] === CRATE) break;
    }
  }
  return cells;
}

export const glowCount = (state, slot) => state.glow.reduce((sum, owner) => sum + (owner === slot ? 1 : 0), 0);

/** One private working copy per step; callers never see their state change. */
const draftOf = (state) => ({
  ...state,
  grid: state.grid.slice(), items: state.items.slice(), glow: state.glow.slice(),
  players: state.players.map((p) => ({ ...p })),
  nuts: state.nuts.map((n) => ({ ...n })),
  blasts: state.blasts.map((b) => ({ ...b })),
});

function dropNut(draft, player, events) {
  const x = Math.round(player.x);
  const y = Math.round(player.y);
  const mine = draft.nuts.filter((n) => n.owner === player.slot).length;
  const occupied = draft.nuts.some((n) => cellOf(n) === idx(x, y));
  if (mine >= player.nuts || occupied || draft.grid[idx(x, y)] !== FLOOR) return;
  draft.nuts.push({ id: draft.nextId++, x, y, vx: 0, vy: 0, fuse: FUSE, owner: player.slot, range: player.range });
  events.push({ k: 'place', p: player.slot, x, y });
}

const isNutStopped = (draft, nut, x, y) =>
  isBlocked(draft.grid, draft.nuts.filter((n) => n !== nut), x, y) ||
  draft.players.some((p) => p.alive && Math.round(p.x) === x && Math.round(p.y) === y);

function kickNut(draft, player, events) {
  const [dx, dy] = DIRS[player.dir];
  const x = Math.round(player.x);
  const y = Math.round(player.y);
  const reached = (player.x - x) * dx + (player.y - y) * dy >= -0.05;
  const nut = draft.nuts.find((n) => !n.vx && !n.vy && n.x === x + dx && n.y === y + dy);
  if (!reached || !nut || isNutStopped(draft, nut, nut.x + dx, nut.y + dy)) return;
  nut.vx = dx;
  nut.vy = dy;
  events.push({ k: 'kick', p: player.slot, x: nut.x, y: nut.y });
}

const UPGRADES = {
  [ITEM.NUT]: (p) => ({ nuts: Math.min(MAX_NUTS, p.nuts + 1) }),
  [ITEM.CHILI]: (p) => ({ range: Math.min(MAX_RANGE, p.range + 1) }),
  [ITEM.SKATES]: (p) => ({ skates: Math.min(MAX_SKATES, p.skates + 1) }),
  [ITEM.MITTEN]: () => ({ mitten: true }),
  [ITEM.HAT]: () => ({ hat: true }),
};

function collectItem(draft, player, events) {
  const cell = cellOf(player);
  const item = draft.items[cell];
  if (!item) return;
  draft.items[cell] = ITEM.NONE;
  Object.assign(player, UPGRADES[item](player));
  events.push({ k: 'pick', p: player.slot, i: item, x: Math.round(player.x), y: Math.round(player.y) });
}

function stepPlayer(draft, player, input, events) {
  player.grace = Math.max(0, player.grace - DT);
  player.moving = input.dir > 0;
  if (input.dir > 0) {
    player.dir = input.dir;
    const speed = speedOf(player.skates, draft.glow[cellOf(player)] === player.slot);
    const next = movePos(player, input.dir, speed * DT, (x, y) => isBlocked(draft.grid, draft.nuts, x, y));
    player.x = next.x;
    player.y = next.y;
    if (player.mitten) kickNut(draft, player, events);
  }
  if (input.drop) dropNut(draft, player, events);
  collectItem(draft, player, events);
}

function stepNuts(draft) {
  for (const nut of draft.nuts) {
    nut.fuse -= DT;
    if (!nut.vx && !nut.vy) continue;
    const cx = Math.round(nut.x);
    const cy = Math.round(nut.y);
    const passedCentre = (nut.x - cx) * nut.vx + (nut.y - cy) * nut.vy >= 0;
    if (passedCentre && isNutStopped(draft, nut, cx + nut.vx, cy + nut.vy)) {
      Object.assign(nut, { x: cx, y: cy, vx: 0, vy: 0 });
      continue;
    }
    nut.x += nut.vx * KICK_SPEED * DT;
    nut.y += nut.vy * KICK_SPEED * DT;
  }
}

function rollItem(draft) {
  const [roll, seed] = nextRandom(draft.seed);
  draft.seed = seed;
  let threshold = 0;
  for (const [item, chance] of ITEM_TABLE) {
    threshold += chance;
    if (roll < threshold) return item;
  }
  return ITEM.NONE;
}

function popNut(draft, nut, events) {
  const x = Math.round(nut.x);
  const y = Math.round(nut.y);
  const cells = blastCells(draft.grid, x, y, nut.range);
  const crates = cells.filter((c) => draft.grid[c] === CRATE);
  for (const cell of cells) {
    draft.glow[cell] = nut.owner;
    if (draft.grid[cell] === CRATE) {
      draft.grid[cell] = FLOOR;
      draft.items[cell] = rollItem(draft);
    } else {
      draft.items[cell] = ITEM.NONE;
    }
  }
  for (const other of draft.nuts) {
    if (cells.includes(cellOf(other))) other.fuse = Math.min(other.fuse, CHAIN_DELAY);
  }
  draft.blasts.push({ cells, owner: nut.owner, left: BLAST_TIME });
  events.push({ k: 'boom', p: nut.owner, x, y, cells, crates });
}

function stepBlasts(draft, events) {
  for (const blast of draft.blasts) blast.left -= DT;
  draft.blasts = draft.blasts.filter((b) => b.left > 0);
  const ready = draft.nuts.filter((n) => n.fuse <= 0);
  draft.nuts = draft.nuts.filter((n) => n.fuse > 0);
  for (const nut of ready) popNut(draft, nut, events);
}

function knockOut(draft, player, by, events) {
  player.alive = false;
  player.moving = false;
  if (by >= 0 && by !== player.slot) draft.players[by].kills += 1;
  events.push({ k: 'out', p: player.slot, by, x: player.x, y: player.y });
}

function applyDamage(draft, events) {
  const rings = frostRings(draft.t);
  for (const player of draft.players) {
    if (!player.alive) continue;
    const cell = cellOf(player);
    const blast = draft.blasts.find((b) => b.cells.includes(cell));
    if (blast && player.grace <= 0) {
      if (!player.hat) {
        knockOut(draft, player, blast.owner, events);
        continue;
      }
      player.hat = false;
      player.grace = SHIELD_GRACE;
      events.push({ k: 'hat', p: player.slot, x: player.x, y: player.y });
    }
    const freezing = ringOf(Math.round(player.x), Math.round(player.y)) < rings;
    player.cold = freezing ? player.cold + DT : Math.max(0, player.cold - DT * 2);
    if (player.cold >= FROST_LIMIT) knockOut(draft, player, -1, events);
  }
}

/** Highest score wins; an exact tie is a draw (-1). */
function leaderOf(state, candidates) {
  const ranked = candidates
    .map((p) => ({ slot: p.slot, score: glowCount(state, p.slot) * 100 + p.kills }))
    .sort((a, b) => b.score - a.score);
  if (!ranked.length || (ranked[1] && ranked[1].score === ranked[0].score)) return -1;
  return ranked[0].slot;
}

function settle(draft, events) {
  const alive = draft.players.filter((p) => p.alive);
  if (alive.length > 1 && draft.t < ROUND_TIME) return;
  draft.over = true;
  draft.winner = leaderOf(draft, alive);
  events.push({ k: 'over', w: draft.winner });
}

/** Ends a round early (used when only bots are left) by lit-tile count. */
export function finishEarly(state) {
  return { ...state, over: true, winner: leaderOf(state, state.players.filter((p) => p.alive)) };
}

/** Pure tick: (state, inputs[slot] = {dir, drop}) -> { state, events }. */
export function step(state, inputs) {
  if (state.over) return { state, events: [] };
  const draft = draftOf(state);
  const events = [];
  const ringsBefore = frostRings(draft.t);
  draft.t += DT;
  if (frostRings(draft.t) > ringsBefore) events.push({ k: 'frost', n: frostRings(draft.t) });
  for (const player of draft.players) {
    if (player.alive) stepPlayer(draft, player, inputs[player.slot] ?? { dir: 0, drop: false }, events);
  }
  stepNuts(draft);
  stepBlasts(draft, events);
  applyDamage(draft, events);
  settle(draft, events);
  return { state: draft, events };
}
