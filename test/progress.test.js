import test from 'node:test';
import assert from 'node:assert/strict';
import { add, clean, dayOf, levelOf, overview, tell } from '../app/shell/progress.js';

const GAMES = ['avioane', 'checkers', 'shikaku'].map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) }));
const DAY = 20_400;                                      // an even day that three divides: 3 games, Avioane, the hard computer
const what = (gain) => gain.parts.map((p) => [p.what, p.points]);
/* Plays games one after another: [day, game]. */
const play = (list, state = null) => list.reduce(({ state: s, gains }, [day, game]) => { const out = add(s, { game: 'checkers', outcome: 'loss', ...game }, GAMES, day); return { state: out.state, gains: [...gains, out.gain] }; }, { state, gains: [] });

test('a win is worth more than a draw or a loss, and most against a person', () => {
  const first = (game) => what(play([[DAY + 1, game]]).gains[0])[0][1];
  assert.deepEqual(['win', 'draw', 'loss'].map((outcome) => first({ outcome })), [10, 5, 3]);
  assert.deepEqual(['win', 'draw', 'loss'].map((outcome) => first({ outcome, withPeople: true })), [25, 15, 10]);
  assert.equal(first({ outcome: 'win', isHard: true }), 15);
  assert.equal(first({ outcome: 'win', isHard: true, withPeople: true }), 25);      // between people "hard" often changes nothing
  assert.deepEqual([3, 5].map((rounds) => first({ outcome: 'win', rounds })), [20, 30]);
});
test('three missions bring their bonus once, and all of them one more', () => {
  const { state, gains } = play([[DAY, { game: 'avioane' }], [DAY, { outcome: 'win', isHard: true }], [DAY, {}], [DAY, { game: 'avioane', outcome: 'win', isHard: true }]]);
  assert.deepEqual(gains.map(what), [[['game', 3], ['days', 5], ['mission', 20]], [['game', 15], ['mission', 20]], [['game', 3], ['mission', 20], ['all', 40]], [['game', 15]]]);
  const now = overview(state, GAMES, DAY);
  assert.deepEqual(now.missions.map((m) => [m.id, m.have, m.isDone]), [['plays', 3, true], ['game', 1, true], ['hard', 1, true]]);
  assert.deepEqual([now.points, now.all.isDone, now.friend.isDone], [141, true, false]);
});
test('the next day has new missions, and every game gets its day', () => {
  const { state } = play([[DAY, { game: 'avioane' }]]), days = [0, 1, 2].map((n) => overview(state, GAMES, DAY + n));
  assert.deepEqual(days.map((d) => d.missions[1].game), ['avioane', 'checkers', 'shikaku']);
  assert.deepEqual(days.map((d) => d.missions.filter((m) => m.isDone).length), [1, 0, 0]);
  assert.deepEqual(overview(null, [...GAMES].reverse(), DAY).missions, overview(null, GAMES, DAY).missions);
});
test('the first game of a day with a person brings a bonus', () => {
  const { gains } = play([[DAY + 1, { withPeople: true }], [DAY + 1, { withPeople: true }]]);
  assert.deepEqual(gains[0].parts.at(-1), { what: 'mission', text: 'Play with another person', points: 30 });
  assert.equal(gains[1].parts.some((p) => p.what === 'mission' && p.points === 30), false);
});
test('days in a row grow, survive one day off in seven, and begin again after that', () => {
  const daysAfter = (...days) => play(days.map((d) => [DAY + d, {}])).state.days;
  assert.equal(daysAfter(0, 0, 1, 2), 3);
  assert.equal(daysAfter(0, 1, 3), 3);
  assert.equal(daysAfter(0, 1, 3, 5), 1);
  assert.equal(daysAfter(0, 1, 3, 4, 5, 6, 7, 8, 10), 9);
  assert.equal(daysAfter(0, 1, 4), 1);
  const { state } = play([[DAY, {}], [DAY + 1, {}]]);
  assert.deepEqual([1, 2, 3, 4].map((d) => overview(state, GAMES, DAY + d).days), [2, 2, 2, 0]);
  assert.equal(play(Array.from({ length: 12 }, (_, i) => [DAY + i, {}])).gains.at(-1).parts[1].points, 35);
});
test('a round that is told twice counts once', () => {
  const round = { game: 'checkers', outcome: 'win', key: 'a' }, { state } = add(null, round, GAMES, DAY);
  assert.equal(add(state, round, GAMES, DAY), null);
  assert.ok(add(state, { ...round, key: 'b' }, GAMES, DAY));
});
test('a clock that goes back brings no second bonus, and one that was far ahead is forgotten', () => {
  const { state } = play([[DAY, { game: 'avioane' }]]);
  assert.deepEqual(what(add(state, { game: 'avioane', outcome: 'loss' }, GAMES, DAY - 1).gain), [['game', 3]]);
  const back = add(state, { game: 'checkers', outcome: 'loss' }, GAMES, DAY - 900);
  assert.equal(back.state.today.day, DAY - 900);
  assert.equal(back.state.days, 2);
});
test('without the list of games the bonus for all missions waits for the game of the day', () => {
  let state = null, parts = [];
  for (let n = 0; n < 4; n++) { const out = add(state, { game: 'chestnuts', outcome: 'win', isHard: true }, [], DAY); state = out.state; parts = [...parts, ...out.gain.parts]; }
  assert.equal(parts.some((p) => p.what === 'all'), false);
  assert.deepEqual(what(add(state, { game: 'avioane', outcome: 'loss' }, GAMES, DAY).gain), [['game', 3], ['mission', 20], ['all', 40]]);
});
test('levels need more and more points', () => {
  assert.deepEqual([0, 99, 100, 299, 300, 1000].map((p) => levelOf(p).level), [1, 1, 2, 2, 3, 5]);
  assert.equal(levelOf(1e6).name, 'Legend');
  const { gain } = add({ points: 95 }, { game: 'checkers', outcome: 'win' }, GAMES, DAY);
  assert.deepEqual(tell(gain), { points: '+15 points', notes: 'Level 2: Player!' });
});
test('what makes no sense in the storage is an empty start', () => {
  for (const raw of [null, 7, 'x', [], { points: -5, days: '9', seen: 4, today: { games: [1], plays: NaN } }]) assert.deepEqual(clean(raw), clean(null));
  assert.equal(overview({ points: 1e400 }, [], DAY).missions.length, 2);
});
test('the day is that of the player', () => {
  assert.equal(dayOf(new Date(2026, 0, 2, 0, 1)) - dayOf(new Date(2026, 0, 1, 23, 59)), 1);
});
