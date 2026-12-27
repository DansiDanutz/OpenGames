/* What the six games for taking turns have in common, and the rules that are special to each. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Match, createRandom } from '../kit/engine.js';
import { checkGame } from '../kit/check.js';
import * as ice from '../games/thin-ice/rules.js';
import * as nova from '../games/supernova/rules.js';
import * as flip from '../games/flipside/rules.js';
import * as fall from '../games/starfall/rules.js';
import * as mill from '../games/tintar/rules.js';
import * as men from '../games/checkers/rules.js';

const GAMES = path.join(import.meta.dirname, '../games'), RULES = { 'thin-ice': ice, supernova: nova, flipside: flip, starfall: fall, tintar: mill, checkers: men };
const seedOf = (i) => i.toString(16).padStart(32, '0');
const optionsOf = (id) => JSON.parse(fs.readFileSync(path.join(GAMES, id, 'game.json'), 'utf8')).options;
const setsOf = (id) => optionsOf(id).filter((o) => o.id !== 'level').reduce((list, o) => list.flatMap((x) => o.choices.map((c) => ({ ...x, [o.id]: c.id }))), [{}]);
const NONSENSE = [null, 7, 'x', [], {}, { to: -1 }, { to: 1.5 }, { cell: 999 }, { cell: '0' }, { col: 99 }, { col: 0.5 }, { from: 0, to: 0 }, { take: 0 }, { to: 3, crack: 3 }, { __proto__: null, cell: null }];

for (const [id, rules] of Object.entries(RULES)) {
  test(`${id}: every match ends with a winner, bots only play in their turn, and nonsense changes nothing`, () => {
    for (const options of setsOf(id)) for (let i = 0; i < 3; i++) {
      const m = new Match(rules, { seed: seedOf(i + 1), players: 2, options }), random = createRandom(seedOf(i + 90));
      for (let n = 0; !m.result(); n++) {
        assert.ok(n < 600, 'a match has to end');
        const { turn } = m.view(0), own = { options: { ...options, level: n % 3 ? 'easy' : 'hard' }, notes: {} };
        assert.equal(rules.bot(m.view(1 - turn), 1 - turn, random, own), null);
        const move = rules.bot(m.view(turn), turn, random, own);
        if (n < 4) {
          const before = m.fingerprint();
          for (const bad of NONSENSE) if (!m.play(1 - turn, bad).ok) assert.equal(m.fingerprint(), before);
          assert.match(m.play(1 - turn, move).error, /turn/);
          assert.equal(m.fingerprint(), before);
        }
        assert.ok(m.play(turn, move).ok, JSON.stringify(move));
      }
      assert.ok([0, 1].includes(m.result().winner));
    }
  });
  test(`${id}: the sharp computer beats the friendly one`, () => {
    const options = Object.fromEntries(optionsOf(id).map((o) => [o.id, o.default]));
    let sharp = 0;
    for (let i = 0; i < 12; i++) {
      const m = new Match(rules, { seed: seedOf(i + 1), players: 2, options }), random = createRandom(seedOf(i + 500));
      while (!m.result()) { const { turn } = m.view(0); m.play(turn, rules.bot(m.view(turn), turn, random, { options: { level: turn === i % 2 ? 'hard' : 'easy' }, notes: {} })); }
      sharp += m.result().winner === i % 2 ? 1 : 0;
    }
    assert.ok(sharp >= 7, `won ${sharp} of 12`);
  });
  test(`${id} passes the automatic check`, () => assert.ok(checkGame(path.join(GAMES, id)).matches > 0));
}

test('the holes in Thin Ice never touch a penguin, and there are as many as was agreed', () => {
  for (let i = 1; i < 30; i++) for (const size of ['6', '7']) for (const [holes, count] of [['few', 2], ['some', 4]]) {
    const s = ice.setup({ random: createRandom(seedOf(i)), options: { size, holes } });
    assert.equal(s.ice.filter((x) => !x).length, count);
    assert.deepEqual([0, 1].map((p) => ice.steps(s, p).length), [5, 5]);
    assert.equal(s.at[0] + s.at[1], s.ice.length - 1);
  }
});
test('a penguin steps one tile, and breaks neither its own tile nor the other penguin\u2019s', () => {
  const whole = ice.setup({ random: createRandom(seedOf(1)), options: { size: '7', holes: 'few' } }), s = { ...whole, ice: whole.ice.map(() => 1) }, [from, other] = s.at;
  assert.throws(() => ice.move(s, 0, { to: from - 14, crack: 0 }), /step/);
  for (const crack of [from - 7, other, 49]) assert.throws(() => ice.move(s, 0, { to: from - 7, crack }), /broken/);
  const next = ice.move(s, 0, { to: from - 7, crack: from });
  assert.deepEqual([next.at[0], next.ice[from], next.turn], [from - 7, 0, 1]);
  assert.throws(() => ice.move(next, 1, { to: other + 7, crack: from }), /broken/);
});
test('a full cell in Supernova sends one star to each neighbour and takes them over', () => {
  const s = nova.setup({ random: createRandom(seedOf(1)), options: { size: '5', holes: 'none' } });
  const put = (cells) => ({ ...s, played: 5, owner: s.owner.map((_, i) => cells[i]?.[0] ?? -1), count: s.count.map((_, i) => cells[i]?.[1] ?? 0) });
  const next = nova.move(put({ 0: [0, 1], 1: [1, 1], 20: [1, 1] }), 0, { cell: 0 });
  assert.deepEqual([next.owner[0], next.owner[1], next.count[1], next.owner[5], next.count[5]], [-1, 0, 2, 0, 1]);
  assert.throws(() => nova.move(put({ 1: [1, 1] }), 0, { cell: 1 }), /not yours/);
  const last = nova.move(put({ 0: [0, 1], 1: [1, 1] }), 0, { cell: 0 });
  assert.deepEqual(nova.result(last), { winner: 0, reason: 'burnt out' });
});
test('black holes in Supernova are the same from both sides and hold nothing', () => {
  for (let i = 1; i < 30; i++) for (const size of ['5', '6', '7']) {
    const s = nova.setup({ random: createRandom(seedOf(i)), options: { size, holes: 'some' } }), holes = s.owner.map((o) => o === nova.VOID);
    assert.deepEqual(holes, holes.toReversed());
    assert.equal(holes.filter(Boolean).length, 4);
    assert.ok(s.owner.every((o, k) => o === nova.VOID || nova.around(s, k).length >= 2));
    assert.throws(() => nova.move(s, 0, { cell: holes.indexOf(true) }), /black hole/);
  }
});
test('the small Flipside board starts with four more discs, placed by chance', () => {
  const starts = Array.from({ length: 12 }, (_, i) => flip.setup({ random: createRandom(seedOf(i + 1)), options: { size: '6' } }));
  for (const s of starts) assert.deepEqual([s.cells.filter((x) => x !== -1).length, flip.choices(s, s.turn).length > 0], [8, true]);
  assert.ok(new Set(starts.map((s) => s.cells.join())).size > 6);
});
test('Flipside turns every line that is closed, and passes over a player without a move', () => {
  const s = flip.setup({ options: { size: '8' } });
  assert.deepEqual(flip.choices(s, 0), [19, 26, 37, 44]);
  assert.throws(() => flip.move(s, 0, { cell: 27 }), /already/);
  assert.throws(() => flip.move(s, 0, { cell: 0 }), /nothing/);
  const next = flip.move(s, 0, { cell: 19 });
  assert.deepEqual([flip.discs(next, 0), flip.discs(next, 1), next.turn], [4, 1, 1]);
  const cells = Array(36).fill(-1);
  Object.assign(cells, { 0: 0, 1: 1, 3: 1, 6: 1 });
  const again = flip.move({ n: 6, cells, turn: 0, last: null }, 0, { cell: 2 });
  assert.equal(again.turn, 0);
});
test('Starfall: a star rests on the lowest free place, and four in a line win', () => {
  let s = fall.setup({ options: { meteors: 'none' } });
  for (const [player, col] of [[0, 0], [1, 1], [0, 0], [1, 1], [0, 0], [1, 1]]) s = fall.move(s, player, { col });
  assert.equal(s.cells[56], 0);
  assert.throws(() => fall.move(s, 0, { col: 1, meteor: true }), /no meteor/);
  s = fall.move(s, 0, { col: 0 });
  assert.deepEqual([fall.result(s), fall.line(s)], [{ winner: 0, reason: 'four' }, [32, 40, 48, 56]]);
});
test('a meteor burns only the other player\u2019s star on top, once', () => {
  let s = fall.setup({ options: { meteors: 'one' } });
  assert.throws(() => fall.move(s, 0, { col: 0, meteor: true }), /no star/);
  s = fall.move(s, 0, { col: 0 });
  assert.throws(() => fall.move({ ...s, turn: 0 }, 0, { col: 0, meteor: true }), /your own/);
  s = fall.move(s, 1, { col: 0, meteor: true });
  assert.deepEqual([s.cells[56], s.meteors, s.turn], [-1, [1, 0], 0]);
});
test('Țintar: a mill takes a loose stone, never one from a mill while others are loose', () => {
  const s = mill.setup({ options: { fly: 'yes' } }), cells = s.cells.map((_, i) => ({ 0: 0, 1: 0, 21: 1, 22: 1, 23: 1, 10: 1 })[i] ?? -1);
  const taking = mill.move({ ...s, cells, hand: [3, 3] }, 0, { to: 2 });
  assert.deepEqual([taking.isTaking, taking.turn, mill.takeable(taking, 0)], [true, 0, [10]]);
  assert.throws(() => mill.move(taking, 0, { take: 21 }), /safe/);
  assert.throws(() => mill.move(taking, 0, { take: 0 }), /other player/);
  assert.equal(mill.move(taking, 0, { take: 10 }).turn, 1);
});
test('Țintar: stones follow the lines, and the last three may fly when that was agreed', () => {
  const at = (fly) => ({ ...mill.setup({ options: { fly } }), hand: [0, 0], cells: Array.from({ length: 24 }, (_, i) => ([0, 4, 20].includes(i) ? 0 : [2, 9, 16, 23].includes(i) ? 1 : -1)) });
  assert.throws(() => mill.move(at('no'), 0, { from: 0, to: 11 }), /along a line/);
  assert.equal(mill.move(at('no'), 0, { from: 0, to: 1 }).cells[1], 0);
  assert.equal(mill.move(at('yes'), 0, { from: 0, to: 11 }).cells[11], 0);
});
test('Checkers: who can jump must, and goes on with the same piece', () => {
  const s = men.setup(), cells = Array(64).fill(0);
  assert.deepEqual([men.piecesOf(s, 0), men.piecesOf(s, 1)], [12, 12]);
  Object.assign(cells, { 42: men.MAN[0], 33: men.MAN[1], 17: men.MAN[1], 62: men.MAN[0], 7: men.MAN[1] });
  const jump = { ...s, cells };
  assert.throws(() => men.move(jump, 0, { from: 62, to: 53 }), /must/);
  const first = men.move(jump, 0, { from: 42, to: 24 });
  assert.deepEqual([first.chain, first.turn, first.cells[33]], [24, 0, 0]);
  assert.throws(() => men.move(first, 0, { from: 62, to: 53 }), /same piece/);
  const second = men.move(first, 0, { from: 24, to: 10 });
  assert.deepEqual([second.chain, second.turn, second.cells[17]], [null, 1, 0]);
});
test('Checkers: pieces that count the same leave the win to whoever went second', () => {
  const cells = Array(64).fill(0);
  Object.assign(cells, { 1: men.CROWN[0], 3: men.CROWN[0], 40: men.MAN[0], 42: men.MAN[0], 44: men.MAN[0], 17: men.MAN[1], 19: men.MAN[1], 21: men.MAN[1], 60: men.CROWN[1], 62: men.CROWN[1] });
  const even = { ...men.setup(), cells, quiet: 60 };
  assert.deepEqual(men.result(even), { winner: 1, reason: 'quiet' });
  assert.equal(men.result({ ...even, cells: cells.with(21, 0) }).winner, 0);
});
test('Checkers: a man on the far side is crowned and may go back', () => {
  const s = men.setup(), cells = Array(64).fill(0);
  Object.assign(cells, { 10: men.MAN[0], 40: men.MAN[1] });
  const next = men.move({ ...s, cells }, 0, { from: 10, to: 1 });
  assert.equal(next.cells[1], men.CROWN[0]);
  assert.deepEqual(men.reach(next, 1).steps.map((x) => x.to).sort((a, b) => a - b), [8, 10]);
});
