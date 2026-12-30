import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import WebSocket from 'ws';
import { readLibrary } from '../app/library.js';
import { createIdentity, sign } from '../app/shell/session.js';
import * as shikaku from '../games/shikaku/rules.js';
import { DT } from '../live/shared/config.js';
import { createCatalogue } from '../live/server/games.js';
import { createLive } from '../live/server/index.js';
import { Room } from '../live/server/room.js';
import { createLeaderboard } from '../server/leaderboard.js';
import { startMatchServer } from '../server/match-server.js';
import { undoLive } from '../server/undo-live.js';
import { until } from './helpers.js';

const ROOT = path.join(import.meta.dirname, '..');
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
const catalogue = await createCatalogue(games);
const pubOf = (n) => String(n).padStart(64, '0');
const person = (n, more = {}) => ({ slot: n, pub: pubOf(n), name: `P${n}`, address: `10.0.0.${n}`, ...more });
const people = (n) => Array.from({ length: n }, (_, i) => person(i));
const board = (options = {}) => createLeaderboard({ file: ':memory:', library: [], ...options });
const rows = (lb, game = 'shikaku') => lb.top(game).map((p) => [p.name, p.rating, p.wins, p.losses, p.draws, p.unfinished]);
let count = 0;
const finish = (lb, all, winner = 0, game = 'shikaku') => lb.live.finish({ round: `round-${++count}`, game, people: all, winner });

/* A room with a leaderboard. Everybody sits at another address, unless a test says otherwise. */
function open(game, n, { lb = board(), who = () => ({}), isRanked = () => true } = {}) {
  const clock = { ms: 1e6 }, room = new Room('ABCDEF', { catalogue, game, now: () => clock.ms, ranks: lb.live });
  const members = Array.from({ length: n }, (_, i) => {
    const inbox = [], send = (m) => inbox.push(m), m = { inbox, send, token: `member-token-number-${i}`, name: `P${i}`, last: (t) => inbox.findLast((x) => x.t === t) };
    m.enter = () => { const slot = room.join({ ...m, isRanked: isRanked(i) }); if (isRanked(i)) room.prove(slot, send, { pub: pubOf(i), address: `10.0.0.${i}`, ...who(i) }); return slot; };
    m.enter();
    return m;
  });
  const run = (seconds) => { for (let i = 0; i < seconds / DT; i++) { clock.ms += DT * 1000; room.tick(); } };
  const move = (slot, m) => room.handle(slot, { t: 'm', r: room.round, move: m });
  const cover = (slot) => move(slot, { type: 'cover', cells: 1 });
  const solve = (slot) => { move(slot, { type: 'solve', rects: shikaku.solve(room.game.board.puzzle) }); room.tick(); };
  room.handle(0, { t: 'bots', n: 0 });
  return { lb, room, members, run, clock, move, cover, solve };
}

test('a round for two moves as much as a match, and draws count', () => {
  const lb = board();
  assert.deepEqual([...finish(lb, people(2))], [[0, { points: 16, rating: 1216 }], [1, { points: -16, rating: 1184 }]]);
  assert.deepEqual(rows(lb), [['P0', 1216, 1, 0, 0, 0], ['P1', 1184, 0, 1, 0, 0]]);
  finish(lb, people(2), null);
  assert.deepEqual(rows(lb), [['P0', 1215, 1, 0, 1, 0], ['P1', 1185, 0, 1, 1, 0]]);
});
test('a group is not a faster way up: the winner gains about one match, and nothing is lost on the way', () => {
  for (const n of [3, 4, 6]) {
    const lb = board();
    finish(lb, people(n), 1);
    const all = rows(lb);
    assert.equal(all[0][0], 'P1');
    assert.ok(Math.abs(all[0][1] - 1216) <= 2, `${n} people: ${all[0][1]}`);
    assert.equal(all.reduce((sum, r) => sum + r[1], 0), n * 1200);
    assert.deepEqual(all.slice(1).map((r) => r[3]), Array(n - 1).fill(1));
  }
});
test('nobody gains from their own second device, or from somebody on the same connection', () => {
  const lb = board({ owner: (pub) => (pub === pubOf(1) ? pubOf(0) : pub) });
  assert.equal(finish(lb, people(2)).size, 0);
  const near = [person(2), person(3, { address: '10.0.0.2' })];
  assert.equal(finish(lb, near).size, 0);
  assert.deepEqual(rows(lb), []);
  assert.deepEqual(lb.live.check('shikaku', people(2)), { slots: [], why: 'same' });
  assert.deepEqual(lb.live.check('shikaku', near), { slots: [], why: 'near' });
  assert.deepEqual(lb.live.check('shikaku', [person(5)]), { slots: [], why: 'few' });
  // Two devices of one account that lost to somebody else lose once.
  assert.deepEqual([...finish(lb, [person(4), person(0), person(1)]).keys()], [4, 0]);
  assert.deepEqual(lb.live.check('shikaku', [...near, person(4)]).slots, [2, 3, 4], 'each of them can still play the third');
});
test('two people count five times a day in a game, whoever else is there', () => {
  const lb = board();
  for (let i = 0; i < 5; i++) finish(lb, people(2), i % 2);
  assert.equal(finish(lb, people(2)).size, 0);
  assert.deepEqual(lb.live.check('shikaku', people(2)), { slots: [], why: 'often' });
  assert.deepEqual([...finish(lb, people(3)).keys()], [0, 2], 'the third one is new');
  assert.equal(finish(lb, people(2), 0, 'chestnuts').size, 2, 'another game has a count of its own');
});
test('signing in takes live results along, and deleting the account removes them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-')), file = path.join(dir, 'leaderboard.db');
  const lb = createLeaderboard({ file, library: [] }), account = 'ab'.repeat(32);
  finish(lb, people(2));
  lb.move({ from: pubOf(0), to: account });
  assert.equal(lb.top('shikaku')[0].pub, account);
  lb.remove(account);
  lb.close();
  const db = new DatabaseSync(file);
  assert.deepEqual(db.prepare('SELECT pub FROM live').all().map((r) => r.pub), [pubOf(1)]);
  db.close();
  assert.ok(!fs.readFileSync(file).includes('10.0.0.'), 'no address is kept');
  fs.rmSync(dir, { recursive: true });
});

test('a database of the version before keeps its results, and everything live can be taken back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-')), file = path.join(dir, 'leaderboard.db'), old = new DatabaseSync(file);
  old.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE players (game TEXT, pub TEXT, name TEXT NOT NULL, rating INTEGER NOT NULL DEFAULT 1200, wins INTEGER NOT NULL DEFAULT 0,
      losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0, unfinished INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (game, pub)) STRICT;
    CREATE TABLE matches (ticket TEXT PRIMARY KEY, game TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL, finished INTEGER NOT NULL, at INTEGER NOT NULL) STRICT;
    CREATE INDEX matches_pair ON matches (game, a, b, at);
    INSERT INTO players VALUES ('shikaku', '${pubOf(0)}', 'Real Ann', 1300, 9, 2, 1, 1), ('shikaku', '${pubOf(7)}', 'Real Bob', 1100, 2, 9, 1, 0), ('gemhold', '${pubOf(3)}', 'Real Cat', 1216, 1, 0, 0, 0);
    INSERT INTO matches VALUES ('t1', 'shikaku', '${pubOf(0)}', '${pubOf(7)}', 1, 5);`);
  const read = () => { const db = new DatabaseSync(file), all = ['players', 'matches'].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all().map((r) => ({ ...r }))); db.close(); return all; };
  const before = read();
  old.close();
  const lb = createLeaderboard({ file, library: [] });
  assert.deepEqual(read(), before, 'opening changes nothing');
  assert.equal(finish(lb, [person(0), person(7), person(5)], 1).get(7).points > 16, true, 'who was behind gains more');
  assert.deepEqual(lb.top('shikaku').map((p) => p.name).includes('Real Ann'), true, 'the name from /play stays');
  finish(lb, people(4), 3, 'gemhold');
  lb.live.leave({ round: 'x', game: 'gemhold', person: person(6) });
  // A device whose rating is left behind for the one of its account.
  lb.move({ from: pubOf(5), to: pubOf(7) });
  lb.close();
  assert.notDeepEqual(read(), before);
  const { rounds, copy } = undoLive(file), after = read();
  assert.equal(rounds, 3);
  assert.ok(fs.existsSync(copy));
  assert.deepEqual(after, before);
  assert.throws(() => undoLive(path.join(dir, 'nothing.db')));
  fs.rmSync(dir, { recursive: true });
});

test('a Shikaku round counts, and each page hears what it did', () => {
  const { lb, room, members, cover, solve } = open('shikaku', 3);
  assert.deepEqual(members[0].last('lobby').rank, { slots: [0, 1, 2], why: null });
  room.handle(0, { t: 'start' });
  cover(0); cover(1); cover(2);
  room.quitSeat(2, members[2].send);
  solve(1);
  assert.deepEqual(rows(lb), [['P1', 1216, 1, 0, 0, 0], ['P0', 1184, 0, 1, 0, 0]]);
  assert.deepEqual(members[1].last('end').rank, { points: 16, rating: 1216 });
  members[1].enter();
  assert.deepEqual(members[1].last('end').rank, { points: 16, rating: 1216 }, 'told again after a lost line');
  assert.equal(rows(lb)[0][2], 1, 'and counted once');
});
test('who only watches loses once, and an open page nobody looks at loses no more', () => {
  const { lb, room, run, cover, solve } = open('shikaku', 2), losses = () => rows(lb).find((r) => r[0] === 'P1')[3];
  room.handle(0, { t: 'start' });
  solve(0);
  assert.equal(losses(), 1);
  run(8); solve(0);
  assert.equal(losses(), 1);
  run(8); cover(1); solve(0);
  assert.equal(losses(), 2, 'back at the table');
  run(8); solve(0);
  assert.equal(losses(), 3);
});
test('who did not choose it neither counts nor is counted, and bots never are', () => {
  const { lb, room, members, run, cover, solve } = open('shikaku', 2, { isRanked: (i) => i === 0 });
  assert.deepEqual(members[0].last('lobby').rank, { slots: [], why: 'few' });
  room.handle(0, { t: 'bots', n: 2 });
  room.handle(0, { t: 'start' });
  cover(0); cover(1); solve(0);
  assert.equal(members[0].last('end').rank, null);
  run(1);
  assert.deepEqual(rows(lb), []);
});
test('when a bot wins, nobody has beaten anybody', () => {
  const { lb, room, members, run, cover } = open('shikaku', 2);
  room.handle(0, { t: 'bots', n: 1 });
  room.handle(0, { t: 'start' });
  cover(0); cover(1);
  for (let i = 0; i < 600 && room.phase === 'play'; i++) run(1);
  assert.equal(room.phase, 'end');
  assert.equal(room.isHuman(room.winner), false);
  assert.deepEqual(members[0].last('end').rank, { points: null });
  assert.deepEqual(rows(lb), []);
});
test('leaving in the middle costs no rating but is remembered, and the other one does not win against a bot', () => {
  const { lb, room, members, cover, solve } = open('shikaku', 3);
  room.handle(0, { t: 'start' });
  cover(0); cover(1); cover(2);
  room.quitSeat(2, members[2].send);
  solve(0);
  assert.deepEqual(rows(lb), [['P0', 1216, 1, 0, 0, 0], ['P1', 1184, 0, 1, 0, 0]]);
  finish(lb, [person(2), person(4)]);
  assert.equal(rows(lb).find((r) => r[0] === 'P2')[5], 1);
});
test('somebody in the seat of a player who left is not that player', () => {
  const { lb, room, members, cover, solve } = open('shikaku', 2);
  room.handle(0, { t: 'start' });
  cover(0); cover(1);
  room.quitSeat(1, members[1].send);
  const inbox = [], send = (m) => inbox.push(m);
  const slot = room.join({ token: 'member-token-number-9', name: 'P9', send, isRanked: true });
  room.prove(slot, send, { pub: pubOf(9), address: '10.0.0.9' });
  assert.equal(slot, 1);
  solve(slot);
  assert.equal(inbox.findLast((m) => m.t === 'end').rank, null);
  assert.deepEqual(rows(lb), []);
});
test('a lost line keeps its place in the round for 45 seconds', () => {
  const { lb, room, members, run, cover, solve } = open('shikaku', 2);
  room.handle(0, { t: 'start' });
  cover(0); cover(1);
  room.leave(1, members[1].send);
  run(20);
  members[1].enter();
  solve(1);
  assert.deepEqual(rows(lb).map((r) => r[0]), ['P1', 'P0']);
  run(8);
  cover(0); cover(1);
  room.leave(1, members[1].send);
  run(50);
  solve(0);
  assert.deepEqual(rows(lb).map((r) => [r[0], r[2], r[5]]), [['P1', 1, 1], ['P0', 0, 0]]);
});
test('a host who stops a round in time leaves it, unless the other one kept them waiting', () => {
  const unfinished = (lb) => { finish(lb, people(2)); return Object.fromEntries(rows(lb).map((r) => [r[0], r[5]])); };
  const ways = { stop: { t: 'stop' }, start: { t: 'start' }, game: { t: 'game', id: 'checkers' } };
  for (const [way, message] of Object.entries(ways)) {
    const { lb, room, cover } = open('shikaku', 2);
    room.handle(0, { t: 'start' });
    cover(0); cover(1);
    room.handle(0, message);
    assert.deepEqual(unfinished(lb), { P0: 1, P1: 0 }, way);
  }
  const { lb, room, run, cover } = open('shikaku', 2);
  room.handle(0, { t: 'start' });
  cover(1); run(1); cover(0); run(61);
  room.handle(0, { t: 'stop' });
  assert.deepEqual(unfinished(lb), { P0: 0, P1: 1 });
  const early = open('shikaku', 2);
  early.room.handle(0, { t: 'start' });
  early.cover(0);
  early.room.handle(0, { t: 'stop' });
  assert.deepEqual(unfinished(early.lb), { P0: 0, P1: 0 }, 'nobody had begun');
});
test('in a game for two only the two at the table count', () => {
  const { lb, room, members, move } = open('checkers', 3);
  room.handle(0, { t: 'start' });
  assert.equal(members[0].last('lobby').rank.slots.length, 2);
  const [a, b] = room.game.pair;
  for (let i = 0; i < 400 && !room.game.over; i++) {
    for (const [seat, slot] of [[0, a], [1, b]]) {
      const next = room.game.over ? null : room.game.rules.bot(room.game.match.view(seat), seat, Math.random, { options: room.options, notes: {} });
      if (next) move(slot, next);
    }
  }
  room.tick();
  assert.equal(room.phase, 'end');
  assert.equal(lb.top('checkers').length, 2);
  assert.equal(members.find((_, i) => i !== a && i !== b).last('end').rank, null);
});
test('Hot Chestnuts: who was knocked out has lost and may go', () => {
  const { lb, room, members, run } = open('chestnuts', 2);
  room.handle(0, { t: 'start' });
  run(4);
  for (const slot of [0, 1]) room.handle(slot, { t: 'i', q: 1, d: 1, b: false });
  run(0.1);
  const { state } = room.game;
  room.game.state = { ...state, players: state.players.map((p) => (p.slot === 1 ? { ...p, alive: false } : p)) };
  room.quitSeat(1, members[1].send);
  run(1);
  assert.equal(room.phase, 'end');
  assert.deepEqual(rows(lb, 'chestnuts'), [['P0', 1216, 1, 0, 0, 0], ['P1', 1184, 0, 1, 0, 0]]);
});
test('a leaderboard that fails does not stop the party', (t) => {
  t.mock.method(console, 'error', () => {});
  const fail = () => { throw new Error('disk full'); };
  const { room, members, cover, solve } = open('shikaku', 2, { lb: { live: { check: () => ({ slots: [0, 1], why: null }), finish: fail, leave: fail } } });
  room.handle(0, { t: 'start' });
  cover(0); cover(1); solve(0);
  assert.deepEqual([room.phase, members[0].last('end').rank], ['end', { points: null }]);
});

/* Over the real line. */
async function start(t, limits = { rankSameAddress: true }) {
  const lb = board({ limits }), live = await createLive({ games, ranks: lb.live, log: { warn() {}, error() {} } });
  const server = await startMatchServer({ live, site: live.pages, leaderboard: lb });
  t.after(async () => { await server.close(); lb.close(); });
  return { lb, live, port: server.port, at: `http://127.0.0.1:${server.port}` };
}
async function connect(port, n, room = null, { ranked = true } = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/live/ws`), inbox = [], last = (type) => inbox.findLast((x) => x.t === type);
  ws.on('message', (raw) => inbox.push(JSON.parse(raw)));
  await once(ws, 'open');
  const send = (m) => ws.send(JSON.stringify(m)), me = await createIdentity();
  send({ t: 'join', name: `P${n}`, token: `member-token-number-${n}`, room, game: 'shikaku', ranked });
  await until(() => last('hi') && (!ranked || last('who')));
  const claim = async (said = {}, pub = me.pub) => send({ t: 'me', pub, sig: await sign(me, { opengames: 'live', host: `127.0.0.1:${port}`, room: last('hi').room, nonce: last('who')?.nonce ?? '0'.repeat(64), ...said }) });
  return { ws, last, send, me, claim, answered: async () => { send({ t: 'ping', c: ++count }); await until(() => last('pong')?.c === count); } };
}
test('a device proves its key, and the round is on the same leaderboard as a match', async (t) => {
  const { live, port, at } = await start(t);
  assert.match(await (await fetch(`${at}/live`)).text(), /id="ranked" checked/);
  const ann = await connect(port, 1), { room: code } = ann.last('hi'), bob = await connect(port, 2, code);
  await ann.claim(); await bob.claim();
  await until(() => ann.last('lobby').rank.slots.length === 2);
  ann.send({ t: 'start' });
  await until(() => bob.last('round'));
  const room = live.hub.rooms.get(code), move = (who, m) => who.send({ t: 'm', r: room.round, move: m });
  move(ann, { type: 'cover', cells: 2 });
  await ann.answered();
  move(bob, { type: 'solve', rects: shikaku.solve(room.game.board.puzzle) });
  await until(() => bob.last('end') && ann.last('end'));
  assert.equal(bob.last('end').rank.points, 16);
  const { players } = await (await fetch(`${at}/leaderboard?game=shikaku`)).json();
  assert.deepEqual(players.map((p) => [p.pub, p.rating]), [[bob.me.pub, 1216], [ann.me.pub, 1184]]);
});
test('nobody can play under the key of somebody else, or answer for another room', async (t) => {
  const { live, port } = await start(t), eve = await connect(port, 1), other = await createIdentity();
  const seat = () => live.hub.rooms.get(eve.last('hi').room).seats[0];
  await eve.claim({}, other.pub);
  await eve.answered(); await new Promise((r) => setTimeout(r, 50));
  assert.equal(seat().person, null);
  await eve.claim();
  await eve.answered(); await new Promise((r) => setTimeout(r, 50));
  assert.equal(seat().person, null, 'a question is asked once');
  for (const wrong of [{ room: 'AAAAAA' }, { host: 'evil.example' }, { nonce: '1'.repeat(64) }, { opengames: 'account' }]) {
    const line = await connect(port, ++count + 100);
    await line.claim(wrong);
    await line.answered(); await new Promise((r) => setTimeout(r, 50));
    assert.equal(live.hub.rooms.get(line.last('hi').room).seats[0].person, null, JSON.stringify(wrong));
    line.ws.close();
  }
});
test('two people behind one address are told why they do not count', async (t) => {
  const { port } = await start(t, {}), ann = await connect(port, 1), bob = await connect(port, 2, ann.last('hi').room);
  await ann.claim(); await bob.claim();
  await until(() => bob.last('lobby').rank.why === 'near');
});
test('a block costs the other one no points, and a key that was blocked does not come back with a new seat', () => {
  const { lb, room, members: [ann, bob], cover } = open('shikaku', 2);
  room.handle(0, { t: 'start' });
  cover(0); cover(1);
  const [, seat] = ann.last('lobby').seats;
  assert.equal(seat.marks[0], pubOf(1));
  room.handle(0, { t: 'block', id: seat.id });
  assert.deepEqual([room.phase, room.isHuman(1)], ['lobby', false]);
  assert.deepEqual(rows(lb).filter(([name]) => name === 'P1'), []);
  const slot = room.join({ token: 'another-token-number-1', name: 'P1', send: bob.send, isRanked: true });
  room.prove(slot, bob.send, { pub: pubOf(1), address: '10.0.0.1' });
  assert.equal(room.isHuman(slot), false);
});
test('who did not choose it is not asked, and a server without leaderboards says nothing about them', async (t) => {
  const { port } = await start(t), ann = await connect(port, 1, null, { ranked: false });
  await ann.answered();
  assert.equal(ann.last('who'), undefined);
  const live = await createLive({ games }), server = await startMatchServer({ live, site: live.pages });
  t.after(() => server.close());
  assert.doesNotMatch(await (await fetch(`http://127.0.0.1:${server.port}/live`)).text(), /id="ranked"|__RANKED__/);
  assert.equal(new Room('ABCDEF', { catalogue }).rankNote(), null);
});
