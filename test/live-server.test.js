import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { livePage } from '../live/server/pages.js';
import { startMatchServer } from '../server/match-server.js';
import { createPlay, joinPages } from '../server/play.js';

const ROOT = path.join(import.meta.dirname, '..');
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
const quiet = { warn() {}, error() {} };
async function start(t, options = {}) {
  const live = await createLive({ games, log: quiet, ...options });
  const server = await startMatchServer({ live, site: joinPages(live.pages, createPlay({ games })) });
  t.after(() => server.close());
  return { live, port: server.port, at: `http://127.0.0.1:${server.port}` };
}
async function connect(port, options = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/live/ws`, options), inbox = [];
  ws.on('message', (raw) => inbox.push(JSON.parse(raw)));
  await once(ws, 'open');
  const until = async (type) => { for (let i = 0; i < 200; i++) { const m = inbox.find((x) => x.t === type); if (m) return m; await new Promise((r) => setTimeout(r, 10)); } throw new Error(`no ${type}`); };
  return { ws, inbox, until, send: (m) => ws.send(JSON.stringify(m)) };
}
const join = (n, room = null, game = null) => ({ t: 'join', name: `P${n}`, token: `member-token-number-${n}`, room, game });

test('two people meet in a room by its link, and each gets the game of the room', async (t) => {
  const { port, at } = await start(t);
  const ann = await connect(port);
  ann.send(join(1, null, 'shikaku'));
  const { room } = await ann.until('hi');
  assert.deepEqual((await ann.until('games')).games.map((g) => g.id), ['chestnuts', 'avioane', 'checkers', 'flipside', 'frog-bluff', 'gemhold', 'shikaku', 'starfall', 'supernova', 'thin-ice', 'tintar']);
  const page = await (await fetch(`${at}/live/${room}`)).text();
  assert.match(page, /<title>Play Shikaku with me<\/title>/);
  assert.match(page, /data-game="shikaku"/);
  assert.doesNotMatch(page, /__[A-Z]+__|name="pick"/);
  // Whoever comes by the link can read the rules first, and again in the room.
  const [first] = games.find((g) => g.id === 'shikaku').howto;
  assert.ok(page.includes(`<li>${first}</li>`));
  assert.ok((await ann.until('games')).games.every((g) => g.howto.length > 1));
  const bob = await connect(port);
  bob.send(join(2, room, 'gemhold'));
  assert.equal((await bob.until('hi')).slot, 1);
  bob.send({ t: 'start' });
  assert.equal((await ann.until('round')).game, 'shikaku');
  bob.ws.close(); ann.ws.close();
});
test('a room waits for its people while they are in a chat, and the one who opened it is the host again', async (t) => {
  const clock = { ms: 1e6 }, { port, live } = await start(t, { now: () => clock.ms });
  const ticks = () => new Promise((r) => setTimeout(r, 100));
  const ann = await connect(port);
  ann.send(join(1, null, 'checkers'));
  const { room } = await ann.until('hi');
  ann.ws.close();
  while (live.hub.rooms.get(room).connected.length) await ticks();
  clock.ms += 50 * 60_000;
  await ticks();
  const bob = await connect(port);
  bob.send(join(2, room));
  assert.equal((await bob.until('lobby')).game, 'checkers');
  const back = await connect(port);
  back.send(join(1, room));
  const { slot } = await back.until('hi');
  assert.equal(live.hub.rooms.get(room).leader, slot);
  bob.ws.close(); back.ws.close();
  while (live.hub.rooms.get(room).connected.length) await ticks();
  clock.ms += 61 * 60_000;
  await ticks();
  assert.equal(live.hub.rooms.size, 0);
});
test('a round nobody came back to ends, and its room gives way when every place is taken', async (t) => {
  const clock = { ms: 1e6 }, { port, live } = await start(t, { now: () => clock.ms });
  const ann = await connect(port);
  ann.send(join(1, null, 'checkers'));
  const { room } = await ann.until('hi'), { rooms } = live.hub;
  ann.send({ t: 'start' });
  await ann.until('round');
  ann.ws.close();
  while (rooms.get(room).connected.length) await new Promise((r) => setTimeout(r, 5));
  for (let i = 0; rooms.size < 60; i++) assert.ok(live.hub.findRoom(null, 'shikaku', `10.0.0.${Math.floor(i / 6)}`));
  assert.equal(live.hub.findRoom(null, 'shikaku', '10.0.1.1'), null, 'nobody loses a room they just left');
  clock.ms += 121_000;
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(rooms.get(room).phase, 'lobby');
  assert.ok(live.hub.findRoom(null, 'shikaku', '10.0.1.1'));
  assert.equal(rooms.size, 60);
});
test('a link still opens its game when the room is gone, and shows the picture of that game', async (t) => {
  const { port, at } = await start(t), read = async (p) => (await fetch(at + p)).text();
  const gone = await read('/live/ABCDEF/checkers');
  assert.match(gone, /<title>Play Checkers with me<\/title>/);
  assert.match(gone, /data-game="checkers"/);
  assert.match(gone, /og:image" content="https:\/\/127\.0\.0\.1:\d+\/covers\/checkers"/);
  assert.match(await read('/live/ABCDEF/nothing'), /og:image" content="[^"]*\/live\/og\.jpg"/);
  const ann = await connect(port);
  ann.send(join(1, null, 'shikaku'));
  assert.match(await read(`/live/${(await ann.until('hi')).room}/checkers`), /Play Shikaku with me/, 'the room knows better than the link');
  ann.ws.close();
});
test('the page of a room says who invites, and shows no name as code', async (t) => {
  const { port, at } = await start(t), pageOf = async (code) => (await fetch(`${at}/live/${code}/checkers`)).text();
  const line = await connect(port);
  line.send({ ...join(1, 'ABCDEF', 'checkers'), name: '<b>Ann' });
  await line.until('lobby');
  const html = await pageOf('ABCDEF');
  assert.match(html, /<p class="invited">[^<]*Ann[^<]* invites you to play\.<\/p>/);
  assert.match(html, /<img class="cover" src="\/covers\/checkers"/);
  assert.match(await pageOf('ABCDEG'), /<p class="invited">A friend invites you to play\.<\/p>/);
  assert.doesNotMatch(await (await fetch(`${at}/live`)).text(), /class="invited"/);
  line.ws.close();
});
test('the first line of the match server still works beside the live rooms', async (t) => {
  const { port } = await start(t);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
  await once(ws, 'open');
  ws.close();
});
test('a page of another site cannot connect, and one address cannot take every place', async (t) => {
  const { port } = await start(t);
  await assert.rejects(connect(port, { origin: 'https://evil.example' }));
  const lines = await Promise.all(Array.from({ length: 20 }, () => connect(port)));
  await assert.rejects(connect(port));
  lines.forEach((l) => l.ws.close());
  await new Promise((r) => setTimeout(r, 50));
  (await connect(port)).ws.close();
});
test('somebody who sends too much is cut off, and the others play on', async (t) => {
  const { port } = await start(t);
  const ann = await connect(port), bob = await connect(port);
  for (let i = 0; i < 200; i++) ann.send({ t: 'ping', c: i });
  const [code] = await once(ann.ws, 'close');
  assert.equal(code, 1008);
  bob.send({ t: 'ping', c: 5 });
  assert.equal((await bob.until('pong')).c, 5);
  bob.ws.close();
});
test('a message made to break the server changes nothing', async (t) => {
  const { port } = await start(t);
  const ann = await connect(port);
  ann.ws.send('{"t":{"toString":null}}'); ann.ws.send('{"t":"m","r":1,"move":{"type":{"toString":null}}}');
  ann.send({ t: 'ping', c: 9 });
  assert.equal((await ann.until('pong')).c, 9);
  ann.ws.close();
});
test('an old tab has no say once the room is open in a new one', async (t) => {
  const { port, live } = await start(t);
  const old = await connect(port), now = await connect(port);
  old.send(join(1));
  const { room } = await old.until('hi');
  now.send(join(1, room));
  await old.until('moved');
  old.send({ t: 'bots', n: 0 }); old.send({ t: 'ping', c: 1 });
  await old.until('pong');
  assert.equal(live.hub.rooms.get(room).bots, 2);
  old.ws.close(); now.ws.close();
});
test('one address cannot open every room, and can still join one', async (t) => {
  const { port, live } = await start(t);
  const lines = await Promise.all(Array.from({ length: 8 }, () => connect(port)));
  for (const [i, line] of lines.slice(0, 7).entries()) { line.send(join(i)); await line.until(i < 6 ? 'hi' : 'error'); }
  assert.equal(live.hub.rooms.size, 6);
  lines[7].send(join(9, (await lines[0].until('hi')).room));
  assert.equal((await lines[7].until('hi')).slot, 1);
  lines.forEach((l) => l.ws.close());
});
test('who tries one game after another gets a new room, and loses the one left empty longest', async (t) => {
  const { port, live } = await start(t);
  const open = async (n) => { const line = await connect(port); line.send(join(n)); return { ...line, room: (await line.until('hi')).room }; };
  const leave = async (line) => { line.ws.close(); while (live.hub.rooms.get(line.room).connected.length) await new Promise((r) => setTimeout(r, 5)); };
  const lines = [];
  for (let n = 0; n < 6; n++) lines.push(await open(n));
  await leave(lines[3]);
  await new Promise((r) => setTimeout(r, 20));
  await leave(lines[1]);
  const next = await open(7);
  const left = [...live.hub.rooms.keys()];
  assert.equal(left.length, 6);
  assert.ok(!left.includes(lines[3].room), 'the room left first is gone');
  for (const line of [lines[0], lines[1], lines[2], lines[4], lines[5], next]) assert.ok(left.includes(line.room));
  [...lines, next].forEach((l) => l.ws.close());
});
test('a line that sits in no room is closed, one that plays is not', async (t) => {
  const { port } = await start(t, { joinMs: 200 });
  const idle = await connect(port), ann = await connect(port);
  ann.send(join(1));
  await once(idle.ws, 'close');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(ann.ws.readyState, WebSocket.OPEN);
  ann.ws.close();
});
test('a room that breaks is closed without touching the others', async (t) => {
  const { port, live } = await start(t);
  const ann = await connect(port), bob = await connect(port);
  ann.send(join(1)); bob.send(join(2));
  const { room } = await ann.until('hi');
  await bob.until('hi');
  live.hub.rooms.get(room).tick = () => { throw new Error('broken'); };
  assert.match((await ann.until('error')).text, /broke off/);
  assert.equal(live.hub.rooms.size, 1);
  ann.ws.close(); bob.ws.close();
});
test('live pages are locked up like the others', async (t) => {
  const { at } = await start(t);
  const get = (p) => fetch(at + p);
  const home = await get('/live'), csp = home.headers.get('content-security-policy');
  assert.match(csp, new RegExp(`connect-src 'self' wss://127.0.0.1:\\d+ ws://127.0.0.1`));
  assert.doesNotMatch(csp, /unsafe|WSHOST/);
  assert.match(await home.text(), /name="pick" value="avioane"/);
  for (const g of games) {
    const frame = await get(`/live/table/${g.id}/`);
    for (const rule of ['sandbox allow-scripts;', "connect-src 'none'", "frame-ancestors 'self'"]) assert.ok(frame.headers.get('content-security-policy').includes(rule), rule);
    assert.match(await frame.text(), /<script src="\/web\/game.js">/);
    const page = await (await get(`/live/table/${g.id}/page.js`)).text();
    assert.match(page, /'\/live\/table\.js'/);
    assert.doesNotMatch(page, /'\/kit\/(sound|turns)\.js'/, 'its sounds are made by the page around it');
  }
  for (const p of ['/live/og.jpg', '/live/app.js', '/live/table.js', '/live/sound.js', '/live/turns.js', '/live/ABCDEF']) assert.equal((await get(p)).status, 200, p);
  for (const p of ['/live/ABC', '/live/server/hub.js', '/live/table/shikaku/creator.json', '/live/table/shikaku/../../server/hub.js']) assert.equal((await get(p)).status, 404, p);
});
test('a game that changed so much that its live version no longer fits is noticed', () => {
  assert.throws(() => livePage('avioane', 'nothing of the old page'), /expected once/);
});
test('the built page of the live rooms is there', () => {
  const files = fs.readdirSync(path.join(ROOT, 'live/www'));
  assert.ok(files.includes('app.js') && files.includes('app.css') && files.some((f) => f.startsWith('chestnuts-')));
});
test('somebody who was blocked cannot come back to the room, and is known again in another one', async (t) => {
  const { port } = await start(t), ann = await connect(port), bob = await connect(port);
  ann.send(join(1, null, 'checkers'));
  const { room } = await ann.until('hi');
  bob.send(join(2, room));
  await bob.until('hi');
  const seat = ann.inbox.findLast((m) => m.t === 'lobby').seats[1];
  assert.match(seat.marks[0], /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(ann.inbox).includes(join(2).token), 'the key to the seat stays secret');
  ann.send({ t: 'block', id: seat.id });
  assert.equal((await bob.until('error')).text, 'The host took you out of the room.');
  const again = await connect(port);
  again.send(join(2, room));
  assert.equal((await again.until('error')).text, 'You cannot join this room.');
  again.send(join(2, null, 'checkers'));
  assert.deepEqual((await again.until('lobby')).seats[0].marks, seat.marks);
  for (const { ws } of [ann, bob, again]) ws.close();
});
