/* Shikaku Quest: its boards, the board of the day, the streak and the points. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { readLibrary } from '../app/library.js';
import { generate, isSolved, solve } from '../games/shikaku/rules.js';
import { createPlay } from '../server/play.js';
import { countSolutions } from '../tools/build-quest.js';
import { BOARDS } from '../web/quest-boards.js';
import { LEVELS, TIERS, WORLDS, addDaily, better, daily, dayOf, daysBetween, pack, score, streakOn, unpack } from '../web/quest-levels.js';

const ROOT = path.join(import.meta.dirname, '..');
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));

test('108 different boards, each of its size, solvable, and as hard as it says', () => {
  assert.deepEqual([LEVELS.length, BOARDS.length, new Set(BOARDS).size, WORLDS.length], [108, 108, 108, 12]);
  LEVELS.forEach(({ size, tier }, i) => {
    const puzzle = unpack(BOARDS[i]), { min, max } = TIERS[tier], n = countSolutions(puzzle, max === Infinity ? min : max + 1);
    assert.equal(puzzle.length, size); assert.equal(pack(puzzle), BOARDS[i]);
    assert.ok(n >= min && n <= max, `level ${i}: ${n} solutions, ${tier}`);
    assert.ok(isSolved(puzzle, solve(puzzle)), `level ${i}`);
  });
});
test('the board of the day is the same for everyone and changes every day', () => {
  const days = Array.from({ length: 60 }, (_, i) => dayOf(new Date(2026, 11, 29 + i, 23, 59))), boards = days.map((d) => daily(d, generate));
  assert.deepEqual(daily(days[0], generate), boards[0]);
  assert.equal(new Set(boards.map((b) => pack(b.puzzle))).size, 60);
  for (const b of boards) { assert.ok([5, 6, 7].includes(b.size)); assert.ok(isSolved(b.puzzle, solve(b.puzzle))); }
  assert.ok(boards.every((b, i) => !i || b.size !== boards[i - 1].size));
});
test('a streak grows day by day, survives a new year and ends after a missed day', () => {
  let kept = {};
  for (const day of ['2026-12-30', '2026-12-31', '2027-01-01']) kept = addDaily(kept, day);
  assert.deepEqual(kept, { last: '2027-01-01', streak: 3, best: 3 });
  assert.equal(addDaily(kept, '2027-01-01'), kept);
  assert.equal(addDaily(kept, '2026-12-31'), kept);
  assert.deepEqual([streakOn(kept, '2027-01-02'), streakOn(kept, '2027-01-03'), streakOn({}, '2027-01-01'), streakOn(undefined, '2027-01-01')], [3, 0, 0, 0]);
  assert.deepEqual(addDaily(kept, '2027-01-05'), { last: '2027-01-05', streak: 1, best: 3 });
  assert.equal(daysBetween('2027-03-27', '2027-03-29'), 2);
});
test('fast and careful is worth three stars, hints cost, and nobody goes below one star', () => {
  const well = { size: 6, worth: 2, seconds: 40, moves: 9, blocks: 9, hints: 0 };
  assert.equal(score(well).stars, 3);
  assert.ok(score({ ...well, hints: 1 }).total < score(well).total);
  const badly = score({ ...well, seconds: 9999, moves: 200, hints: 9 });
  assert.deepEqual([badly.stars, badly.total], [1, 200]);
  assert.deepEqual(better({ points: 900, stars: 3, seconds: 50 }, { points: 700, stars: 2, seconds: 30 }), { points: 900, stars: 3, seconds: 30 });
});
test('the quest has its own page and preview, and is there only with its game', () => {
  const play = createPlay({ games }), page = play('/quest', { host: 'play.example.org' });
  assert.match(page.body.toString(), /og:title" content="Shikaku Quest"/);
  assert.match(page.headers['content-security-policy'], /script-src 'self';/);
  assert.match(play('/play').body.toString(), /href="\/quest"/);
  const without = createPlay({ games: games.filter((g) => g.id !== 'shikaku') });
  assert.equal(without('/quest'), null); assert.doesNotMatch(without('/play').body.toString(), /quest/i);
});
