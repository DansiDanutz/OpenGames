import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readLibrary } from '../app/library.js';
import * as avioane from '../games/avioane/rules.js';
import * as frogs from '../games/frog-bluff/rules.js';
import * as shikaku from '../games/shikaku/rules.js';
import { DT } from '../live/shared/config.js';
import { createCatalogue } from '../live/server/games.js';
import { choosePair } from '../live/server/pair.js';
import { cleanName, isRoomCode, makeRoomCode, parseMessage } from '../live/server/protocol.js';
import { Room } from '../live/server/room.js';

const ROOT = path.join(import.meta.dirname, '..');
const catalogue = await createCatalogue(readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit')));
const member = (n) => {
  const inbox = [];
  return { inbox, token: `member-token-number-${n}`, name: `P${n}`, send: (m) => inbox.push(m), last: (t) => inbox.findLast((m) => m.t === t), all: (t) => inbox.filter((m) => m.t === t) };
};
/* A room whose clock is the number of its ticks. */
function open(game, people = 1, options = {}) {
  const clock = { ms: 1e6 };
  const room = new Room('ABCDEF', { catalogue, game, now: () => clock.ms, ...options });
  const members = Array.from({ length: people }, (_, i) => member(i + 1));
  members.forEach((m) => room.join(m));
  const run = (seconds, until = () => false) => { for (let i = 0; i < seconds / DT && !until(); i++) { clock.ms += DT * 1000; room.tick(); } };
  return { room, members, run, clock };
}
const play = (room, slot, move) => room.handle(slot, { t: 'm', r: room.round, move });
const commit = (fleet, salt = 'ab'.repeat(16)) => ({ type: 'commit', hash: avioane.seal(fleet, salt), fleet, salt });

test('messages are validated', () => {
  for (const bad of ['nope', '{"t":{"toString":null}}', '{"t":[]}', 'null', '{"t":"constructor"}', '{"t":"i","q":1,"d":9}', '{"t":"bots","n":77}', '{"t":"m","r":1,"move":{"$":"resign","type":"x"}}', '{"t":"m","r":1,"move":[]}', '{"t":"game","id":"../x"}', '{"t":"quit"}']) assert.equal(parseMessage(bad), null, bad);
  assert.deepEqual(parseMessage('{"t":"i","q":1,"d":2,"b":1}'), { t: 'i', q: 1, d: 2, b: true });
  assert.deepEqual(parseMessage('{"t":"m","r":1,"move":{"cell":3}}').move, { cell: 3 }, 'a game names its moves as it likes');
  assert.equal(parseMessage('{"t":"join","room":"../x","name":"<b>Ană</b>"}').room, null);
  assert.equal(cleanName('<b>Ană</b>'), 'bAnăb');
  assert.ok(isRoomCode(makeRoomCode()));
});
test('the chestnut arena goes from countdown to play, result and the next round', () => {
  const { room, members: [ann], run } = open('chestnuts');
  room.handle(0, { t: 'start' });
  assert.equal(ann.last('round').grid.length, 221);
  run(4);
  assert.equal(room.phase, 'play');
  room.handle(0, { t: 'i', q: 7, d: 2, b: false });
  run(0.1);
  assert.equal(ann.last('s').p[0].at(-1), 7);
  run(200, () => room.phase === 'end');
  assert.deepEqual(ann.last('end').columns.map((c) => c.title), ['Lights', 'Knocked out']);
  run(8);
  assert.equal(room.round, 2);
});
test('people and bots are set apart, together at most six, and only the host sets them', () => {
  const { room } = open('chestnuts', 2);
  room.handle(0, { t: 'humans', n: 2 }); room.handle(0, { t: 'bots', n: 4 });
  assert.deepEqual([room.maxHumans, room.bots], [2, 4]);
  room.handle(0, { t: 'humans', n: 5 });
  assert.deepEqual([room.maxHumans, room.bots], [5, 1]);
  room.handle(1, { t: 'bots', n: 0 }); room.handle(1, { t: 'game', id: 'shikaku' });
  assert.deepEqual([room.bots, room.kind.id], [1, 'chestnuts']);
  room.handle(0, { t: 'humans', n: 1 });
  assert.equal(room.maxHumans, 2, 'nobody here is pushed out');
  assert.equal(room.join(member(3)), -1);
});
test('the host stops a round and changes the game in the middle of one', () => {
  const { room, members: [ann, bob] } = open('chestnuts', 2);
  room.handle(1, { t: 'start' });
  room.handle(1, { t: 'stop' });
  assert.equal(room.phase, 'count');
  room.handle(0, { t: 'stop' });
  assert.equal(room.phase, 'lobby');
  room.handle(0, { t: 'start' });
  room.handle(0, { t: 'game', id: 'shikaku' });
  assert.deepEqual([room.phase, bob.last('lobby').game, bob.last('lobby').options], ['lobby', 'shikaku', { size: '6', level: 'easy' }]);
  room.handle(0, { t: 'option', id: 'size', value: '10' }); room.handle(0, { t: 'option', id: 'size', value: '99' });
  room.handle(0, { t: 'start' });
  assert.equal(ann.last('round').view.puzzle.length, 10);
});
test('six people solve the same Shikaku; the server judges and everybody sees how far the others are', () => {
  const { room, members, run } = open('shikaku', 4);
  room.handle(0, { t: 'humans', n: 6 });
  for (const m of [member(5), member(6)]) { members.push(m); room.join(m); }
  room.handle(0, { t: 'start' });
  const boards = members.map((m) => JSON.stringify(m.last('round').view.puzzle));
  assert.equal(new Set(boards).size, 1);
  play(room, 3, { type: 'cover', cells: 18 });
  assert.deepEqual(members[0].last('scores').scores, ['0%', '0%', '0%', '50%', '0%', '0%']);
  assert.deepEqual(members[0].last('view').view.covered, [0, 18]);
  play(room, 2, { type: 'solve', rects: [] });
  assert.match(members[2].last('refused').error, /not solved/);
  play(room, 5, { type: 'solve', rects: shikaku.solve(JSON.parse(boards[0])) });
  run(0.1);
  assert.deepEqual([room.phase, room.wins[5], members[5].last('end').own.winner, members[0].last('end').own.winner], ['end', 1, 0, 1]);
});
test('a person alone races the bots, and one of them finishes', () => {
  const { room, members: [ann], run } = open('shikaku');
  room.handle(0, { t: 'start' });
  run(300, () => room.phase === 'end');
  assert.ok(ann.last('end').w > 0);
});
test('a friend joins a Shikaku race that is already running', () => {
  const { room } = open('shikaku');
  room.handle(0, { t: 'start' });
  const bob = member(2);
  room.join(bob);
  assert.deepEqual([bob.last('round').me, bob.last('round').view.covered[0]], [0, 0]);
});
test('Avioane: the server keeps the fleets, answers at once and nobody can answer for themselves', () => {
  const { room, members, run } = open('avioane', 2);
  room.handle(0, { t: 'start' });
  const fleets = [0, 1].map(() => avioane.randomFleet(10, Math.random));
  const [first, second] = room.game.pair;
  play(room, first, commit(fleets[0]));
  assert.match(JSON.stringify(members[first].last('view').view.mine), /plane/);
  assert.doesNotMatch(JSON.stringify(members[second].inbox), /plane/, 'the other fleet never leaves the server');
  play(room, second, { ...commit(fleets[1]), hash: 'a'.repeat(64) });
  assert.match(members[second].last('refused').error, /seal/);
  play(room, second, { type: 'commit', hash: 'a'.repeat(64) });
  assert.match(members[second].last('refused').error, /not a fleet/);
  play(room, second, commit(fleets[1]));
  play(room, second, { type: 'answer', says: 'miss' });
  assert.match(members[second].last('refused').error, /server answers/);
  const targets = fleets[1].flatMap((p) => (p.kind === 'plane' ? [avioane.cellsOf(10, p)[0]] : avioane.cellsOf(10, p)));
  const own = new Set(fleets[0].flatMap((p) => avioane.cellsOf(10, p)));
  const empty = Array.from({ length: 100 }, (_, i) => i).filter((i) => !own.has(i));
  targets.forEach((cell, n) => { play(room, first, { type: 'shoot', cell }); play(room, second, { type: 'shoot', cell: empty[n] }); });
  run(0.1);
  assert.deepEqual([room.phase, members[first].last('end').w, members[first].last('end').own.reason], ['end', first, 'fleet']);
});
test('Avioane: a newcomer never gets the fleet that somebody else hid', () => {
  const { room, members: [, bob] } = open('avioane', 2);
  room.handle(0, { t: 'start' });
  play(room, 1, commit(avioane.randomFleet(10, Math.random)));
  room.quitSeat(1, bob.send);
  const cleo = member(3);
  assert.equal(room.join(cleo), 2);
  assert.doesNotMatch(JSON.stringify(cleo.inbox), /plane/);
});
test('Avioane: a reloaded page gets its hidden fleet back', () => {
  const { room, members: [ann] } = open('avioane');
  room.handle(0, { t: 'start' });
  const fleet = avioane.randomFleet(10, Math.random);
  play(room, 0, commit(fleet));
  const again = { ...ann, inbox: [], send: (m) => again.inbox.push(m) };
  room.join(again);
  assert.deepEqual(again.inbox.findLast((m) => m.t === 'round').view.mine, fleet);
});
/* A choice for the frog of a seat, as its page sends it. */
function frogChoice(view, seat, n = 0) {
  const to = frogs.leaps(view, seat)[n], tongue = frogs.targets(view, seat, to)[0], choice = { to, tongue, salt: `${seat}${n}`.repeat(16) };
  return { type: 'seal', hash: frogs.seal(view, seat, choice), ...choice };
}
test('Frog Bluff: the server opens both choices at once, and nobody sees one before', () => {
  const { room, members } = open('frog-bluff', 2);
  room.handle(0, { t: 'start' });
  const slot = (seat) => room.game.pair[seat], view = () => room.game.match.view(0), sent = frogChoice(view(), 0);
  play(room, slot(0), sent);
  assert.doesNotMatch(JSON.stringify(members[slot(1)].inbox), /"to"|"tongue":|"salt"/);
  assert.deepEqual(members[slot(0)].last('view').view.mine, { to: sent.to, tongue: sent.tongue, salt: sent.salt });
  play(room, slot(0), frogChoice(view(), 0, 1));
  assert.ok(members[slot(0)].last('refused'), 'one choice a round');
  play(room, slot(1), { type: 'reveal', to: 0, tongue: 1, salt: 'a' });
  assert.match(members[slot(1)].last('refused').error, /server answers/);
  const good = frogChoice({ ...view(), turn: 1 }, 1);
  for (const bad of [{ to: 12 + 5 }, { tongue: 0.5 }, { tongue: good.to }, { salt: 'x' }, { hash: 'a'.repeat(64) }]) { play(room, slot(1), { ...good, ...bad }); assert.equal(view().seals[1], null, JSON.stringify(bad)); }
  play(room, slot(1), good);
  for (const m of members) { const { round, last, mine, seals } = m.last('view').view; assert.deepEqual([round, last.to[0], mine, seals], [1, sent.to, undefined, [null, null]]); }
});
test('Frog Bluff: a reloaded page gets its own choice back, and the round goes on', () => {
  const { room, members } = open('frog-bluff', 2);
  room.handle(0, { t: 'start' });
  const [first, second] = room.game.pair, sent = frogChoice(room.game.match.view(0), 0);
  play(room, first, sent);
  const again = { ...members[first], inbox: [], send: (m) => again.inbox.push(m) };
  room.join(again);
  assert.equal(again.inbox.findLast((m) => m.t === 'round').view.mine.to, sent.to);
  play(room, second, frogChoice(room.game.match.view(1), 1));
  assert.equal(again.inbox.findLast((m) => m.t === 'view').view.round, 1);
});
for (const id of ['avioane', 'frog-bluff', 'gemhold', 'thin-ice', 'supernova', 'flipside', 'starfall', 'tintar', 'checkers']) {
  test(`${id}: a bot takes the seat of somebody who left, and the game ends`, () => {
    const { room, members: [ann, bob], run } = open(id, 2);
    room.handle(0, { t: 'start' });
    room.quitSeat(1, bob.send);
    room.quitSeat(0, ann.send);
    run(900, () => room.phase === 'end');
    assert.equal(room.phase, 'end');
  });
}
test('in a game for two the winner stays, the others take turns, and bots step aside', () => {
  const { room, members } = open('gemhold', 3);
  assert.equal(members[0].last('lobby').seats.filter((s) => s?.bot).length, 0);
  room.handle(0, { t: 'start' });
  assert.deepEqual(room.game.pair.toSorted(), [0, 1]);
  assert.deepEqual([members[2].last('round').me, members[2].last('round').view], [-1, undefined]);
  play(room, 2, { type: 'place', rect: { r0: 0, c0: 0, r1: 0, c1: 0 } });
  assert.equal(members[2].last('refused'), undefined);
  const next = choosePair({ active: [true, true, true, false, false, false], isHuman: () => true, lastPlayed: [1, 1, 0, 0, 0, 0], winner: 1, round: 2 });
  assert.deepEqual(next.toSorted(), [1, 2]);
});
test('when somebody leaves, the others read the name of who plays now', () => {
  const { room, members: [ann, bob, cid], run } = open('checkers', 3);
  room.handle(0, { t: 'start' });
  run(4);
  assert.deepEqual(cid.last('round').players.toSorted(), ['P1', 'P2']);
  room.quitSeat(1, bob.send);
  const { players } = cid.last('players');
  assert.ok(players.includes('P1') && !players.includes('P2'));
  if (room.game.match.view(0).turn === room.game.pair.indexOf(1)) run(3);
  else { const me = room.game.pair.indexOf(0); play(room, 0, room.game.rules.bot(room.game.view(me), me, () => 0.5, { options: room.options, notes: {} })); }
  assert.deepEqual(ann.last('view').players, players);
  assert.equal(cid.all('players').length, 1, 'told once');
});
test('a stream of reactions is cut short, and the others may still react', () => {
  const { room, members: [ann], clock } = open('checkers', 2);
  for (let i = 0; i < 50; i++) room.handle(0, { t: 'emote', e: 1 });
  assert.equal(ann.all('emote').length, 5);
  room.handle(1, { t: 'emote', e: 2 });
  assert.equal(ann.all('emote').length, 6);
  clock.ms += 4001;
  room.handle(0, { t: 'emote', e: 1 });
  assert.equal(ann.all('emote').length, 7);
});
test('the first of two solutions in the same moment wins', () => {
  const { room, members: [ann], run } = open('shikaku', 2);
  room.handle(0, { t: 'start' });
  const rects = shikaku.solve(ann.last('round').view.puzzle);
  play(room, 1, { type: 'solve', rects }); play(room, 0, { type: 'solve', rects });
  run(0.1);
  assert.equal(ann.last('end').w, 1);
});
test('a page that reloads after the end still sees the board and the result', () => {
  const { room, members: [ann], run } = open('shikaku', 2);
  room.handle(0, { t: 'start' });
  play(room, 1, { type: 'solve', rects: shikaku.solve(ann.last('round').view.puzzle) });
  run(0.1);
  ann.inbox.length = 0;
  room.join(ann);
  assert.deepEqual([ann.last('round').phase, ann.last('end').w], ['end', 1]);
});
test('a page can ask for the whole round again', () => {
  const { room, members: [ann], run } = open('chestnuts');
  room.handle(0, { t: 'sync' });
  assert.equal(ann.last('round'), undefined);
  room.handle(0, { t: 'start' });
  run(10);
  ann.inbox.length = 0;
  room.handle(0, { t: 'sync' });
  assert.deepEqual(ann.last('round').grid, [...room.game.state.grid]);
});
test('a move of an earlier round is ignored', () => {
  const { room, members: [ann] } = open('shikaku');
  room.handle(0, { t: 'start' }); room.handle(0, { t: 'start' });
  room.handle(0, { t: 'm', r: 1, move: { type: 'cover', cells: 5 } });
  assert.equal(ann.last('view'), undefined);
});
test('somebody who loses the line keeps the seat for 45 seconds', () => {
  const { room, members: [ann, bob], run } = open('shikaku', 2);
  room.leave(1, bob.send);
  run(30);
  assert.equal(room.join(bob), 1);
  room.leave(1, bob.send);
  run(50);
  assert.equal(room.seats[1], null);
  assert.equal(ann.last('lobby').seats[1]?.bot, true);
});
test('one lone player without bots is told why a game for two does not start', () => {
  const { room, members: [ann] } = open('gemhold');
  room.handle(0, { t: 'bots', n: 0 }); room.handle(0, { t: 'start' });
  assert.equal(room.phase, 'lobby');
  assert.ok(ann.last('note'));
});
test('the end of a round says who really played, and against how many people', () => {
  const { room, members, run } = open('shikaku', 3);
  room.handle(0, { t: 'bots', n: 0 });
  room.handle(0, { t: 'start' });
  const { puzzle } = members[0].last('round').view, rects = shikaku.solve(puzzle);
  play(room, 1, { type: 'cover', cells: 3 });
  play(room, 0, { type: 'solve', rects });
  run(1, () => room.phase === 'end');
  assert.deepEqual(members.map((m) => [m.last('end').played, m.last('end').people]), [[true, 1], [true, 1], [false, 2]]);
  const { id } = members[0].last('end');
  room.handle(0, { t: 'sync' });
  assert.equal(members[0].last('end').id, id, 'told again, it is the same round');
  run(8, () => room.round === 2);
  play(room, 0, { type: 'solve', rects: shikaku.solve(members[0].last('round').view.puzzle) });
  run(1, () => room.phase === 'end');
  assert.notEqual(members[0].last('end').id, id);
  assert.deepEqual(members.map((m) => m.last('end').played), [true, false, false]);
});
const errors = (m) => m.all('error').map((e) => e.text);
test('the host who blocks somebody keeps the room, and the other one goes', () => {
  const { room, members: [ann, bob, cat] } = open('chestnuts', 3);
  room.handle(0, { t: 'start' });
  const { id } = ann.last('lobby').seats[1];
  room.handle(0, { t: 'block', id });
  assert.deepEqual(errors(bob), ['The host took you out of the room.']);
  assert.deepEqual([room.isHuman(0), room.isHuman(1), room.isHuman(2)], [true, false, true]);
  assert.ok(room.barred.has(bob.token));
  assert.equal(room.phase, 'count', 'the others play on');
  room.handle(0, { t: 'block', id });                    // somebody else may have the seat by now
  room.join(member(4));
  room.handle(0, { t: 'block', id });
  assert.equal(room.humans.length, 3);
  assert.deepEqual(errors(cat), []);
});
test('anybody else who blocks somebody leaves, and nobody can block a bot or themselves', () => {
  const { room, members: [ann, bob] } = open('checkers', 2);
  const [host, own] = ann.last('lobby').seats;
  room.handle(1, { t: 'block', id: own.id });
  room.handle(1, { t: 'block', id: 99 });
  assert.equal(room.humans.length, 2);
  room.handle(1, { t: 'block', id: host.id });
  assert.match(errors(bob)[0], /^You left the room/);
  assert.deepEqual([errors(ann).length, room.humans.length, room.barred.size], [0, 1, 0]);
});
test('whoever stands in for the host does not take the room away from them', () => {
  const { room, members: [ann, bob] } = open('checkers', 2), [host] = bob.last('lobby').seats;
  room.leave(0, ann.send);
  assert.equal(room.leader, 1);
  room.handle(1, { t: 'block', id: host.id });
  assert.deepEqual([room.isHuman(0), room.isHuman(1)], [true, false]);
});
