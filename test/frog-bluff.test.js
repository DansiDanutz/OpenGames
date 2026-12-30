/* Frog Bluff: both choose at the same time, so most of this is about secrets, seals and what happens when they open. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { Match, Series, createRandom } from '../kit/engine.js';
import { checkGame } from '../kit/check.js';
import { createComputer } from '../kit/computer.js';
import * as frogs from '../games/frog-bluff/rules.js';
import { inRound, pair, until } from './helpers.js';

const seedOf = (i) => i.toString(16).padStart(32, '0'), SALT = ['a'.repeat(32), 'b'.repeat(32)];
const pond = (more = {}, options = { size: '5', goal: '7' }) => ({ ...frogs.setup({ random: createRandom(seedOf(1)), options }), ...more });
const sealed = (state, player, choice) => frogs.move(state, player, { type: 'seal', hash: frogs.seal(state, player, choice) });
/* One round, from [to, tongue] of both players. */
function round(state, a, b, first = 0) {
  const choices = [a, b].map(([to, tongue], p) => ({ to, tongue, salt: SALT[p] }));
  const both = choices.reduce((s, c, p) => sealed(s, p, c), state);
  return [first, 1 - first].reduce((s, p) => frogs.move(s, p, { type: 'reveal', ...choices[p] }), both);
}
/* The frogs stand at 11 and 13, in the middle row, two pads apart. */
const near = (more) => pond({ at: [11, 13], flies: [0, 4, 6, 20, 24], ...more });

test('passes the automatic check', () => assert.ok(checkGame(path.join(import.meta.dirname, '../games/frog-bluff')).matches > 0));
test('the seal is SHA-256', () => { for (const text of ['', 'abc', 'x'.repeat(200)]) assert.equal(frogs.sha256(text), createHash('sha256').update(text).digest('hex')); });
test('the pond is the same from both sides, and no firefly can be reached at once', () => {
  for (let i = 1; i < 40; i++) for (const [size, count] of [['5', 5], ['6', 6]]) {
    const s = frogs.setup({ random: createRandom(seedOf(i)), options: { size, goal: '5' } }), last = Number(size) ** 2 - 1;
    assert.equal(new Set(s.flies).size, count);
    assert.deepEqual(s.flies, s.flies.map((x) => last - x).sort((a, b) => a - b));
    assert.equal(s.at[0] + s.at[1], last);
    for (const p of [0, 1]) assert.ok(!frogs.leaps(s, p).some((x) => s.flies.includes(x)));
  }
});
test('a firefly is one point for its frog, and another one comes', () => {
  const s = round(near(), [6, 7], [14, 5]);
  assert.deepEqual([s.points, s.at, s.last.ate, s.last.caught, s.round], [[1, 0], [6, 14], [true, false], [false, false], 1]);
  assert.ok(!s.flies.includes(6));
  assert.equal(s.flies.length, 5);
  assert.ok(s.last.came.every((x) => s.at.every((p) => !frogs.around(5, p).includes(x) && p !== x)));
});
test('a frog that is caught gives one point, and keeps the firefly it landed on', () => {
  const s = round(near(), [6, 7], [14, 6]);
  assert.deepEqual([s.points, s.last.caught, s.last.won], [[1, 1], [true, false], [1, 1]]);
  assert.deepEqual(round(near(), [6, 14], [14, 5]).points, [2, 0]);
});
test('two frogs on one pad bump: nobody scores, both go back, and a firefly there is gone', () => {
  const s = round(near({ flies: [0, 4, 12, 20, 24] }), [12, 7], [12, 6]);
  assert.deepEqual([s.points, s.at, s.last.isBump, s.flies.includes(12)], [[0, 0], [11, 13], true, false]);
});
test('two frogs next to each other can change places', () => {
  const s = round(near({ at: [11, 12] }), [12, 11], [11, 7]);
  assert.deepEqual([s.at, s.points, s.last.isBump], [[12, 11], [1, 0], false]);
});
test('who opens first makes no difference', () => assert.deepEqual(round(near(), [6, 14], [14, 5], 0), round(near(), [6, 14], [14, 5], 1)));

test('moves at the wrong time and nonsense are refused', () => {
  const s = near(), choice = { to: 6, tongue: 7, salt: SALT[0] }, one = sealed(s, 0, choice);
  for (const bad of [null, 0, '', {}, [], { type: 'x' }, { type: 'seal' }, { type: 'seal', hash: 'A'.repeat(64) }, { type: 'seal', hash: ['a'.repeat(64)] }, { type: 'seal', hash: `${'a'.repeat(64)}\n` }]) assert.throws(() => frogs.move(s, 0, bad), JSON.stringify(bad));
  assert.throws(() => sealed(one, 0, choice), /already chosen/);
  assert.throws(() => frogs.move(one, 0, { type: 'reveal', ...choice }), /still choosing/);
  const both = sealed(one, 1, { to: 14, tongue: 5, salt: SALT[1] }), open = frogs.move(both, 0, { type: 'reveal', ...choice });
  assert.throws(() => frogs.move(open, 0, { type: 'reveal', ...choice }), /already open/);
  assert.throws(() => sealed(open, 1, choice), /already chosen/);
});
test('whoever opens something else than was sealed, or a move that is not allowed, loses', () => {
  const s = near(), honest = { to: 14, tongue: 5, salt: SALT[1] };
  const open = (choice, shown = choice) => frogs.move(sealed(sealed(s, 0, choice), 1, honest), 0, { type: 'reveal', ...shown });
  const good = { to: 6, tongue: 7, salt: SALT[0] };
  assert.equal(frogs.result(open(good)), null);
  const lost = { winner: 1, reason: 'unfair' };
  assert.deepEqual(frogs.result(open(good, { ...good, tongue: 14 })), lost, 'another choice');
  for (const bad of [{ to: 11 }, { to: 24 }, { to: 3 }, { to: 6.5 }, { to: '6' }, { to: null }, { tongue: 13 }, { tongue: 0 }, { tongue: 6 }, { salt: 'short' }, { salt: 5 }]) assert.deepEqual(frogs.result(open({ ...good, ...bad })), lost, JSON.stringify(bad));
});
test('nobody can send the other player\u2019s seal back, or an old one of their own', () => {
  const s = near(), choice = { to: 12, tongue: 7, salt: SALT[0] };
  assert.notEqual(frogs.seal(s, 0, choice), frogs.seal(s, 1, choice));
  assert.notEqual(frogs.seal(s, 0, choice), frogs.seal({ ...s, round: 1 }, 0, choice));
  const copied = frogs.move(sealed(s, 0, choice), 1, { type: 'seal', hash: frogs.seal(s, 0, choice) }), open = frogs.move(copied, 0, { type: 'reveal', ...choice });
  assert.deepEqual(frogs.result(frogs.move(open, 1, { type: 'reveal', ...choice })), { winner: 0, reason: 'unfair' });
});
test('nothing the other player sees tells what was chosen', () => {
  const m = new Match(frogs, { seed: seedOf(3), players: 2, options: { size: '5', goal: '7' } }), s = m.view(0), [to] = frogs.leaps(s, 0), [tongue] = frogs.targets(s, 0, to), before = m.view(1);
  const hash = frogs.seal(s, 0, { to, tongue, salt: SALT[0] });
  assert.ok(m.play(0, { type: 'seal', hash }).ok);
  assert.deepEqual(m.view(1), { ...before, seals: [hash, null] });
  assert.deepEqual([m.view(0).turn, m.view(1).turn], [1, 1], 'only the other one still has something to do');
});
test('the secrets of both decide where the next firefly comes', () => {
  const places = new Set();
  for (let i = 0; i < 40; i++) {
    const salts = [SALT[0], seedOf(i)], s = near(), choices = [{ to: 6, tongue: 7, salt: salts[0] }, { to: 14, tongue: 5, salt: salts[1] }];
    const both = choices.reduce((x, c, p) => sealed(x, p, c), s);
    places.add(choices.reduce((x, c, p) => frogs.move(x, p, { type: 'reveal', ...c }), both).last.came[0]);
  }
  assert.ok(places.size > 2, `only ${places.size}`);
});

test('the first to the goal wins, from either seat', () => {
  assert.deepEqual(frogs.result(round(near({ points: [6, 6] }), [6, 7], [14, 5])), { winner: 0, reason: 'points' });
  assert.deepEqual(frogs.result(round(near({ points: [6, 6] }), [6, 7], [14, 6])), null, 'both reach seven together, so they play on');
  assert.deepEqual(frogs.result(round(near({ points: [7, 7], flies: [0, 4, 8, 20, 24] }), [16, 7], [8, 5])), { winner: 1, reason: 'points' });
});
test('after forty rounds more points win, and as many are a draw', () => {
  const late = (points) => frogs.result(round(near({ round: frogs.MAX_ROUNDS - 1, points }), [16, 7], [14, 5]));
  assert.deepEqual([late([3, 2]), late([2, 3]), late([4, 4])], [{ winner: 0, reason: 'dawn' }, { winner: 1, reason: 'dawn' }, { winner: null, reason: 'dawn' }]);
});

const play = (i, options, levels) => {
  const m = new Match(frogs, { seed: seedOf(i), players: 2, options }), random = createRandom(seedOf(i + 700)), own = levels.map((level) => ({ options: { ...options, level }, notes: {} }));
  for (let n = 0; !m.result(); n++) {
    assert.ok(n < 400, 'a match has to end');
    for (const p of [0, 1]) { const move = m.result() ? null : frogs.bot(m.view(p), p, random, own[p]); if (move) assert.ok(m.play(p, move).ok, JSON.stringify(move)); }
  }
  return m.result().winner;
};
test('neither seat is better', () => {
  let first = 0;
  for (let i = 1; i <= 200; i++) first += play(i, { size: '5', goal: '5' }, ['easy', 'easy']) === 0 ? 1 : 0;
  assert.ok(first > 70 && first < 130, `the first seat won ${first} of 200`);
});
test('the sharp computer beats the friendly one from both seats', () => {
  let sharp = 0;
  for (let i = 1; i <= 40; i++) sharp += play(i, { size: '5', goal: '7' }, i % 2 ? ['hard', 'easy'] : ['easy', 'hard']) === (i % 2 ? 0 : 1) ? 1 : 0;
  assert.ok(sharp > 22, `won ${sharp} of 40`);
});
test('the computer cannot open a choice it did not make', () => {
  const s = sealed(sealed(near(), 0, { to: 6, tongue: 7, salt: SALT[0] }), 1, { to: 14, tongue: 5, salt: SALT[1] });
  assert.equal(frogs.bot(s, 0, createRandom(seedOf(1)), { options: {}, notes: {} }), null);
});
test('two players over a line: best of three with changed seats, signed and checked by both', async () => {
  const { host, guest } = await pair({ hostRules: frogs, guestRules: frogs, game: { id: 'frog-bluff', hash: 'c'.repeat(64) }, terms: { rounds: 3 } });
  assert.ok(host.table.match instanceof Series, host.failed);
  const sides = [host, guest].map((side, player) => ({ side, computer: createComputer(frogs, side.table.match, player, { options: { level: 'easy' }, seed: seedOf(player + 5) }) }));
  const end = Date.now() + 20_000, waits = new Set();
  while (!host.over || !guest.over) {
    assert.ok(Date.now() < end && !host.failed && !guest.failed, `${host.failed} ${guest.failed}`);
    for (const [player, { side, computer }] of sides.entries()) {
      // Once for every choice and once for opening it, as the page does.
      const { round: n, seals } = side.table.match.view(player), at = [player, side.table.match.round, n, seals.includes(null)].join();
      const move = side.over || waits.has(at) ? null : computer.move();
      if (move) { waits.add(at); side.session.play(inRound(side, move.move)); }
    }
    await new Promise((r) => { setTimeout(r, 40); });   // faster than people play, but not so fast that the line is cut off
  }
  await until(() => host.over && guest.over);
  assert.deepEqual(host.table.refusals.concat(guest.table.refusals), []);
  assert.equal(host.table.match.fingerprint(), guest.table.match.fingerprint());
  assert.equal(Math.max(...host.table.match.score), 2);
});
