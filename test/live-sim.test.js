import test from 'node:test';
import assert from 'node:assert/strict';
import { W, H, CELLS, WALL, CRATE, FLOOR, ITEM, FUSE, DT, FROST_START, ROUND_TIME, idx, frostRings } from '../live/shared/config.js';
import { ARENAS, buildArena } from '../live/shared/arenas.js';
import { createGame, step, createRandom, blastCells, glowCount, finishEarly } from '../live/shared/sim.js';
import { movePos } from '../live/shared/move.js';
import { botInput, dangerMap } from '../live/shared/bot.js';

const TWO = [true, true, false, false, false, false];
const open = (over = {}) => {
  const game = createGame({ arena: 0, seed: 1, active: TWO });
  const players = game.players.map((p) => ({ ...p, ...(p.slot === 0 ? { x: 5, y: 5 } : { x: 16, y: 12 }) }));
  return { ...game, grid: new Uint8Array(CELLS), players, ...over };
};
const patch = (game, slot, props) => ({ ...game, players: game.players.map((p) => (p.slot === slot ? { ...p, ...props } : p)) });
const withCell = (game, key, cell, value) => ({ ...game, [key]: game[key].map((v, i) => (i === cell ? value : v)) });
const run = (game, seconds, inputs = []) => {
  let state = game;
  const events = [];
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    const next = step(state, inputs);
    state = next.state;
    events.push(...next.events);
  }
  return { state, events };
};

test('every arena is the right size and all open cells are connected from spawn', () => {
  ARENAS.forEach((arena, i) => {
    assert.equal(arena.quarter.length, 7);
    arena.quarter.forEach((row) => assert.equal(row.length, 9));
    const { grid, spawns } = buildArena(i, () => 0);
    assert.equal(spawns.length, 6);
    const seen = new Set([idx(...spawns[0])]);
    for (const cell of seen) {
      const x = cell % W;
      const y = Math.floor(cell / W);
      for (const [a, b] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (a >= 0 && b >= 0 && a < W && b < H && grid[idx(a, b)] !== WALL) seen.add(idx(a, b));
      }
    }
    assert.equal(seen.size, grid.filter((c) => c !== WALL).length, `${arena.id} has sealed cells`);
  });
});

test('step never changes the state it receives', () => {
  const game = open();
  const before = structuredClone(game);
  step(game, [{ dir: 2, drop: true }]);
  assert.deepEqual(game, before);
});

test('movement stops at walls and slides round corners', () => {
  const wall = (x, y) => x === 6 && y === 5;
  assert.deepEqual(movePos({ x: 5, y: 5 }, 2, 0.2, wall), { x: 5, y: 5 });
  assert.ok(movePos({ x: 5, y: 5.3 }, 2, 0.1, wall).y > 5.3);
  assert.equal(movePos({ x: 5, y: 5.05 }, 1, 0.05, () => false).x, 5);
});

test('a pop is absorbed by the first crate and stopped by walls', () => {
  const grid = new Uint8Array(CELLS);
  grid[idx(6, 5)] = CRATE;
  grid[idx(7, 5)] = CRATE;
  grid[idx(5, 4)] = WALL;
  const cells = blastCells(grid, 5, 5, 3);
  assert.ok(cells.includes(idx(6, 5)));
  assert.ok(!cells.includes(idx(7, 5)) && !cells.includes(idx(5, 4)));
});

test('a chestnut pops after its fuse, lights tiles, opens crates and knocks out', () => {
  const placed = step(withCell(open(), 'grid', idx(7, 5), CRATE), [{ dir: 0, drop: true }]).state;
  assert.equal(placed.nuts.length, 1);
  const { state, events } = run(placed, FUSE + 0.1);
  assert.equal(state.grid[idx(7, 5)], FLOOR);
  assert.ok(glowCount(state, 0) > 4);
  assert.equal(state.players[0].alive, false);
  assert.ok(events.some((e) => e.k === 'boom') && events.some((e) => e.k === 'out'));
  assert.equal(state.winner, 1);
});

test('chestnut limit holds and chestnuts chain', () => {
  const first = step(open(), [{ dir: 0, drop: true }]).state;
  assert.equal(step(patch(first, 0, { x: 7 }), [{ dir: 0, drop: true }]).state.nuts.length, 1);
  const second = { id: 99, x: 6, y: 5, vx: 0, vy: 0, fuse: 60, owner: 1, range: 2 };
  const game = patch({ ...first, nuts: [...first.nuts, second] }, 0, { x: 0, y: 0 });
  assert.equal(run(game, FUSE + 0.3).state.nuts.length, 0);
});

test('the hat absorbs one pop', () => {
  const game = step(patch(open(), 0, { hat: true }), [{ dir: 0, drop: true }]).state;
  const { state } = run(game, FUSE + 0.6);
  assert.equal(state.players[0].alive, true);
  assert.equal(state.players[0].hat, false);
});

test('items upgrade the player', () => {
  const cases = [[ITEM.NUT, 'nuts', 2], [ITEM.CHILI, 'range', 3], [ITEM.SKATES, 'skates', 1],
    [ITEM.MITTEN, 'mitten', true], [ITEM.HAT, 'hat', true]];
  for (const [item, key, value] of cases) {
    const { state } = step(withCell(open(), 'items', idx(5, 5), item), []);
    assert.equal(state.players[0][key], value);
    assert.equal(state.items[idx(5, 5)], 0);
  }
});

test('the mitten kicks a chestnut until something blocks it', () => {
  const nut = { id: 1, x: 6, y: 5, vx: 0, vy: 0, fuse: 2, owner: 1, range: 2 };
  const game = withCell(patch(open({ nuts: [nut] }), 0, { mitten: true }), 'grid', idx(10, 5), WALL);
  const { state } = run(game, 1, [{ dir: 2, drop: false }]);
  assert.equal(state.nuts[0].x, 9);
  assert.equal(state.nuts[0].vx, 0);
});

test('the blizzard closes in and knocks out whoever lingers', () => {
  assert.equal(frostRings(0), 0);
  assert.equal(frostRings(FROST_START), 1);
  const { state } = run(open({ t: FROST_START }), 2.2);
  assert.equal(state.players[1].alive, false);
  assert.equal(state.winner, 0);
});

test('time out is decided by lit tiles and ties are draws', () => {
  const late = open({ t: ROUND_TIME });
  assert.equal(step(late, []).state.winner, -1);
  const lit = { ...late, glow: late.glow.map((_, i) => (i < 9 ? 1 : -1)) };
  assert.equal(step(lit, []).state.winner, 1);
  assert.equal(finishEarly(lit).winner, 1);
  const done = step(lit, []).state;
  assert.equal(step(done, []).state, done);
});

test('danger map covers active pops and chains', () => {
  const nuts = [{ x: 5, y: 5, fuse: 1, range: 2 }, { x: 7, y: 5, fuse: 2, range: 2 }];
  const danger = dangerMap(open({ nuts, blasts: [{ cells: [3], owner: 0, left: 0.2 }] }));
  assert.equal(danger[3], 0);
  assert.equal(danger[idx(9, 5)], 1);
});

test('bots finish whole rounds, open crates and rarely pop themselves', (t) => {
  let selfOuts = 0;
  let outs = 0;
  const lengths = [];
  for (let seed = 1; seed <= 12; seed++) {
    const random = createRandom(seed);
    let state = createGame({ arena: seed, seed, active: Array(6).fill(true) });
    const crates = state.grid.filter((c) => c === CRATE).length;
    let ticks = 0;
    while (!state.over && ticks++ < 5000) {
      const next = step(state, state.players.map((p) => botInput(state, p.slot, random)));
      for (const e of next.events.filter((e) => e.k === 'out')) {
        outs++;
        if (e.by === e.p) selfOuts++;
      }
      state = next.state;
    }
    lengths.push(Math.round(state.t));
    assert.ok(state.over);
    assert.ok(state.grid.filter((c) => c === CRATE).length < crates * 0.8, `seed ${seed} left crates`);
  }
  t.diagnostic(`outs ${outs}, self ${selfOuts}, lengths ${lengths}`);
  assert.ok(selfOuts / outs < 0.45, `self knock-outs ${selfOuts}/${outs}`);
});

test('danger follows a chain that comes back to an earlier chestnut', () => {
  const game = createGame({ arena: 0, seed: 1, active: TWO });
  const nut = (x, fuse) => ({ id: x, x, y: 5, fuse, owner: 0, range: 2 });
  const state = { ...game, grid: new Uint8Array(CELLS).fill(FLOOR), blasts: [], nuts: [nut(5, 0.2), nut(7, 2), nut(9, 1)] };
  assert.ok(Math.abs(dangerMap(state)[idx(11, 5)] - 0.2) < 1e-6);
});
