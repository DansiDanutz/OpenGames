/* What a phone keeps for a day without internet. test/offline.e2e.js opens it in a browser. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { ARENA, DEFAULT_GAME } from '../live/server/arena.js';
import { Room } from '../live/server/room.js';
import { createOffline } from '../server/offline.js';
import { createPlay, joinPages } from '../server/play.js';

const ROOT = path.join(import.meta.dirname, '..');
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
const live = await createLive({ games }), play = createPlay({ games });
const worker = (pages) => pages('/sw.js').body.toString();
const listOf = (text) => JSON.parse(/^const FILES = (.*);$/m.exec(text)[1]);
const offline = createOffline({ play, live: live.pages }), all = joinPages(live.pages, play, offline);

test('every file of every game is kept, and the server has each of them', () => {
  const files = listOf(worker(offline)), names = files.map(([f]) => f);
  for (const g of games) for (const f of g.files.keys()) if (f !== 'LICENSE') assert.ok(names.includes(`/table/${g.id}/${f}`), `${g.id}/${f}`);
  for (const f of ['/web/play.html', '/web/frame.html', '/web/games.json', '/kit/three.js', '/live/saved.html', '/live/app.js']) assert.ok(names.includes(f), f);
  for (const [f, mark] of files) { const a = all(f); assert.equal(a?.status, 200, f); assert.equal(a.headers.etag, mark, f); }
  assert.ok(!names.some((f) => f.startsWith('/live/table/')));
});
test('a new version of one file makes a new worker, and nothing else does', () => {
  assert.equal(worker(createOffline({ play: createPlay({ games }), live: live.pages })), worker(offline));
  const [first, ...rest] = games, changed = { ...first, files: new Map([...first.files, ['art/new.png', Buffer.from('x')]]) };
  assert.notEqual(worker(createOffline({ play: createPlay({ games: [changed, ...rest] }), live: live.pages })), worker(offline));
});
test('notifications have a worker of their own, which waits for no file', () => {
  const alerts = offline('/alerts-sw.js');
  assert.equal(alerts.status, 200);
  assert.match(alerts.headers['content-type'], /javascript/);
  assert.doesNotMatch(alerts.body.toString(), /caches|fetch/);
  assert.doesNotMatch(worker(offline), /'push'/, 'one notification is shown once');
});
test('the page around a saved game has no network, and only the app may show it', () => {
  const policy = play('/web/frame.html').headers['content-security-policy'];
  for (const rule of ["default-src 'none'", "connect-src 'none'", "frame-src 'none'", "worker-src 'none'", "frame-ancestors 'self'"]) assert.ok(policy.includes(rule), rule);
  assert.doesNotMatch(play('/play').headers['content-security-policy'], /unsafe-inline/);
});
test('the arena plays a whole round with one person and bots', () => {
  const heard = [], room = new Room('ALONE', { catalogue: new Map([[DEFAULT_GAME, ARENA]]) });
  room.join({ token: 'alone', name: 'Ann', send: (m) => heard.push(m.t) });
  room.handle(0, { t: 'bots', n: 3 });
  room.handle(0, { t: 'start' });
  for (let n = 0; n < 30 * 200 && !heard.includes('end'); n++) room.tick();
  assert.ok(heard.includes('end'));
});
