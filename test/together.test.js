/* Two people on one phone: two pages of the same match, and the phone goes to whoever can move. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { readLibrary } from '../app/library.js';
import { Together, canShare } from '../app/shell/together.js';
import { createComputer } from '../kit/computer.js';
import { Series } from '../kit/engine.js';
import { until } from './helpers.js';

const ROOT = path.join(import.meta.dirname, '..');
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));

/* One page, as kit/ui.js makes it for somebody who plays alone. */
function page(rules) {
  const t = { refusals: [] };
  t.start = async ({ seed, me, terms, solo }) => {
    assert.equal(solo, true);
    t.series = new Series(rules, { seed, terms });
    t.other = createComputer(rules, t.series, 1 - me, { options: terms.options, seed: `${me}a`.repeat(32) });
    return t.series.fingerprint();
  };
  t.tryMove = async (player, move) => { const { ended, ...out } = t.series.play(player, move); return { ...out, ...(ended ? { score: ended.score } : {}) }; };
  t.think = async () => ({ move: t.other.move(), ms: 1 });
  t.refused = (error) => t.refusals.push(error);
  return t;
}
async function open(game, terms = {}) {
  const rules = await import(pathToFileURL(path.join(game.dir, game.rules)).href), tables = [page(rules), page(rules)], m = { rules, tables, turns: [], scores: [], over: null, failed: null };
  m.session = new Together({ tables, game, names: ['Ann', 'Bob'], terms, lookMs: 1, pauseMs: 1, on: {
    started: (x) => { m.started = x; }, turn: ({ player }) => m.turns.push(player), ended: ({ score }) => m.scores.push(score), over: ({ result }) => { m.over = result; }, failed: (r) => { m.failed = r; } } });
  await m.session.open();
  return m;
}

for (const game of games.filter(canShare)) {
  test(`${game.id}: two people on one phone play a best of three to its end`, async () => {
    const easy = Object.fromEntries((game.options ?? []).flatMap((o) => (o.id === 'level' ? [['level', 'easy']] : o.id === 'size' ? [['size', o.choices[0].id]] : [])));
    const m = await open(game, { options: easy, rounds: 3, ranked: true });
    assert.equal(m.started.terms.ranked, false);
    const people = [0, 1].map((p) => createComputer(m.rules, m.tables[p].series, p, { options: m.started.terms.options, seed: `${p}b`.repeat(32) }));
    const isPageMove = (move) => ['answer', 'reveal'].includes(move.move.type);
    for (let n = 0; n < 6000 && !m.over && !m.failed; n++) {
      for (const p of [0, 1]) {
        // Only the one with the phone moves by hand; a page may answer by itself, as in Avioane.
        const move = m.over ? null : people[p].move();
        if (move && (p === m.session.holder || isPageMove(move))) await m.session.play(p, move);
      }
      await new Promise((r) => setTimeout(r, 1));
    }
    assert.equal(m.failed, null);
    assert.ok(m.over, `no end, the phone is with ${m.session.holder}`);
    assert.ok(m.turns.includes(0) && m.turns.includes(1));
    assert.ok(m.turns.every((p, i) => p !== m.turns[i - 1]), 'the phone only goes to the other player');
    assert.deepEqual(m.tables.map((t) => t.refusals), [[], []]);
  });
}
test('a race is not for one phone', () => { assert.deepEqual(games.filter((g) => !canShare(g)).map((g) => g.id), ['shikaku']); });
test('whoever has the phone gives up, and a wrong move changes nothing', async () => {
  const m = await open(games.find((g) => g.id === 'checkers'));
  await m.session.play(1, { round: 0, move: { from: 17, to: 24 } });
  assert.deepEqual([m.tables[1].refusals.length, m.tables[0].refusals.length, m.over], [1, 0, null]);
  await m.session.giveUp();
  assert.deepEqual([m.over.winner, m.over.reason], [1, 'resigned']);
});
test('two pages that do not agree end the match', async () => {
  const m = await open(games.find((g) => g.id === 'checkers')), real = m.tables[1].tryMove;
  m.tables[1].tryMove = async (...x) => ({ ...await real(...x), fingerprint: '0'.repeat(16) });
  await m.session.play(0, { round: 0, move: { from: 40, to: 33 } });
  await until(() => m.failed);
  assert.match(m.failed, /not the same/);
});
