import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createAccounts } from '../server/accounts.js';
import { createIdentity, sign } from '../app/shell/session.js';
import { add, clean, join, missionsDone, overview, tellAccount } from '../app/shell/progress.js';

const GAMES = ['avioane', 'checkers', 'shikaku'].map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1) }));
const DAY_MS = 864e5, HOST = 'play.example.org', NOON = new Date(2027, 0, 4, 12).getTime(), TODAY = Math.floor(NOON / DAY_MS);
const WIN = { game: 'checkers', outcome: 'win' }, LOSS = { game: 'checkers', outcome: 'loss' };
const playOn = (days, state = null, game = LOSS) => days.reduce((s, day) => add(s, game, GAMES, day).state, state);
const told = (day, game = LOSS) => ({ withPeople: false, isHard: false, rounds: 1, key: null, ...game, day });
const tellAll = (list, state = { shared: true }) => list.reduce((s, x) => tellAccount(s, x, GAMES, TODAY + 1), clean(state));

/* ---- the rules */
test('the days of two devices make one row, whatever comes first', () => {
  const phone = playOn([100, 101, 102]), tablet = playOn([103, 104]);
  for (const [a, b] of [[phone, tablet], [tablet, phone]]) {
    const s = join(join({ shared: true }, a, GAMES), b, GAMES);
    assert.deepEqual([s.days, s.last, s.points], [5, 104, phone.points + tablet.points]);
  }
  // Saved before there was a list of days: only the row itself is known.
  const old = (s) => ({ points: s.points, days: s.days, last: s.last, rested: s.rested, seen: [], today: s.today });
  assert.deepEqual([join(old(phone), old(tablet), GAMES).days, join(old(tablet), old(phone), GAMES).days], [5, 5]);
});
test('joining never makes a row shorter and never loses a point', () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let n = 0; n < 3000; n++) {
    const [a, b] = [0, 1].map(() => playOn(Array.from({ length: 40 }, (_, i) => 200 + i).filter(() => random(8) > 0), null)), s = join({ ...a, shared: true }, b, GAMES), later = a.last >= b.last ? a : b;
    assert.ok(s.points >= a.points + b.points);
    assert.ok(s.last === later.last && s.days >= later.days, JSON.stringify([a, b, s]));
  }
});
test('two devices do a mission together, and its bonus comes once', () => {
  const state = tellAll([told(TODAY, { ...WIN, game: 'avioane' }), told(TODAY, { ...WIN, game: 'avioane' }), told(TODAY, { ...WIN, game: 'shikaku' }), told(TODAY, WIN)]);
  const { missions, all } = overview(state, GAMES, TODAY);
  assert.equal(new Set(state.today.paid).size, state.today.paid.length);
  assert.equal(state.today.plays, 4);
  assert.ok(missions.length === 3 && typeof all.isDone === 'boolean');
});
test('days that are told late still fill the row, each with its own missions', () => {
  const s = tellAll([told(TODAY - 4), told(TODAY, WIN), told(TODAY - 3), told(TODAY - 1), told(TODAY - 2)]);
  assert.deepEqual([s.days, s.last, s.today.day, s.today.plays], [5, TODAY, TODAY, 1]);
  assert.deepEqual(s.past.map((d) => d.day), [4, 3, 2, 1].map((n) => TODAY - n));
  const far = tellAccount(s, told(TODAY - 50, WIN), GAMES, TODAY);
  assert.deepEqual([far.points - s.points, far.days], [10, 5]);
});
test('only two weeks are remembered day by day, and the row goes on', () => {
  const s = tellAll(Array.from({ length: 60 }, (_, i) => told(TODAY - 59 + i)));
  assert.deepEqual([s.days, s.past.length], [60, 13]);
});
test('a day in the future and nonsense change nothing that lasts', () => {
  const s = tellAccount({ shared: true }, told(TODAY + 900), GAMES, TODAY + 1);
  assert.equal(s.last, TODAY + 1);
  const joined = tellAccount({ shared: true }, { state: { points: 9, days: 3, last: TODAY + 900, today: { day: TODAY + 900, plays: 1 }, past: [{ day: 8e9, plays: 1 }] } }, GAMES, TODAY + 1);
  assert.ok(joined.last <= TODAY + 1 && joined.today.day <= TODAY + 1 && joined.points === 9);
  for (const bad of [null, 7, [], {}, { game: 'x' }, told(TODAY, { game: '<b>', outcome: 'win' }), told(TODAY, { game: 'x', outcome: 'constructor' }), { ...told(TODAY), rounds: 1e9 }]) assert.deepEqual(tellAccount(s, bad, GAMES, TODAY), s);
  assert.equal(join({ points: 1e9 }, { points: 1e9, days: 1e12, last: 1e12 }, GAMES).points, 1e9);
});

test('the leaderboard of missions counts seven days, at most four a day, and only real missions', () => {
  const day = (n, ...paid) => ({ day: TODAY - n, plays: 1, paid }), state = { shared: true, days: 3, last: TODAY, today: day(0, 'plays', 'plays', 'all', 'friend', 'x'), past: [day(8, 'game'), day(7, 'game'), day(6, 'game'), day(1, 'different', 'plays', 'game', 'wins', 'hard', 'friend')] };
  assert.deepEqual(missionsDone(state, TODAY), { week: 7, today: 2, days: 3 });
  assert.deepEqual(missionsDone(state, TODAY - 1), { week: 6, today: 4, days: 3 });
  assert.deepEqual(missionsDone(null, TODAY), { week: 0, today: 0, days: 0 });
});
test('the leaderboard of missions follows the accounts', async () => {
  const mails = [], accounts = createAccounts({ file: ':memory:', host: () => HOST, clock: () => NOON, games: GAMES, mail: async (m) => { mails.push(m); } });
  const players = [];
  for (const [i, name] of ['Ann', 'Bob', 'Cat'].entries()) {
    const id = await createIdentity(), email = `${name}@example.org`.toLowerCase(), seqs = { first: 1 };
    const say = async (action, body = {}) => { const said = { ...body, pub: id.pub, at: NOON }, sig = await sign(id, { ...said, opengames: 'account', host: HOST, action }); return (await accounts.ask(action, { ...said, sig }, `${i}`)).body; };
    await say('start', { email });
    const me = await say('finish', { email, code: mails.at(-1).code, name });
    players.push({ id: me.id, say, play: (n, extra) => say('points', { book: `${i}`.repeat(32), first: (seqs.first += n) - n, told: Array.from({ length: n }, () => told(TODAY, extra)) }) });
  }
  const names = (ask) => accounts.missions(ask).players.map((p) => p.name), [ann, bob, cat] = players;
  assert.deepEqual(accounts.missions(), { players: [], total: 0, me: null });
  await ann.play(3); await bob.play(3, { ...WIN, withPeople: true }); await cat.play(1, { game: 'shikaku', outcome: 'loss' });
  assert.equal(names()[0], 'Bob');
  assert.equal(accounts.missions({ me: ann.id }).me?.name, 'Ann');
  assert.equal(accounts.missions({ me: 'f'.repeat(64) }).me, null);
  assert.deepEqual(Object.keys(accounts.missions().players[0]).sort(), ['days', 'name', 'place', 'pub', 'today', 'week']);
  await bob.say('name', { name: 'Bobby' });
  assert.equal(names({ day: TODAY })[0], 'Bobby');
  assert.deepEqual(names({ day: 0 }), [], 'only the days around today can be asked for');
  await bob.say('remove');
  assert.equal(names().includes('Bobby'), false);
  accounts.close();
});

/* ---- whole devices: the real client code, one device at a time, with a real server behind a bad line */
function store() {
  const all = new Map();
  return { getItem: (k) => all.get(k) ?? null, setItem: (k, v) => { all.set(k, String(v)); }, removeItem: (k) => { all.delete(k); } };
}
function keys() {
  let me;
  const answer = (result) => { const r = { result }; queueMicrotask(() => r.onsuccess?.()); return r; };
  return { open: () => answer({ transaction: () => ({ objectStore: () => ({ get: () => answer(me), put: (v) => { me = v; return answer(undefined); } }) }) }) };
}
const { earn, load, part, sync, useServer } = await import('../app/shell/points.js');
const { account, signed } = await import('../app/shell/store.js');
function world(t, file = ':memory:') {
  t.mock.method(console, 'info', () => {});
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  useServer(HOST, GAMES);
  const box = [], accounts = createAccounts({ file, host: () => HOST, mail: async (m) => { box.push(m); }, games: GAMES, limits: { startsPerHour: 999, codesPerHour: 99, codesPerDay: 999, mailsPerDay: 999 } });
  t.after(() => accounts.close());
  const device = () => {
    const d = { localStorage: store(), indexedDB: keys(), line: 'on' };
    d.use = () => { globalThis.localStorage = d.localStorage; globalThis.indexedDB = d.indexedDB; globalThis.desk = { account: d.account }; t.mock.timers.tick(1); };
    d.account = async (action, body) => {
      if (d.line === 'off') throw new Error('no internet');
      const { status, body: said } = await accounts.ask(action, JSON.parse(JSON.stringify(body)));
      if (d.line === 'cut') throw new Error('the answer got lost');
      return { ok: status === 200, body: JSON.parse(JSON.stringify(said)) };
    };
    d.ask = async (action, extra) => { d.use(); return (await d.account(action, await signed(HOST, action, extra))).body; };
    d.enter = async (email = 'ann@example.org') => {
      await d.ask('start', { email });
      const said = await d.ask('finish', { email, code: box.at(-1).code, name: 'Ann' });
      account.value = { id: said.id, email };
      await sync();
    };
    d.play = async (game = LOSS) => { d.use(); const gain = earn(game, GAMES); await sync(); return gain?.points; };
    d.sync = async () => { d.use(); await sync(); return load(); };
    d.leave = async () => { d.use(); await sync(); await d.ask('leave'); account.value = null; part(); };
    d.points = () => { d.use(); return load().points; };
    d.waiting = () => JSON.parse(d.localStorage.getItem('progress:account'))?.waiting.length;
    return d;
  };
  return { device, accounts, nextDay: () => t.mock.timers.tick(DAY_MS) };
}
test('what a guest has comes into the account once, and a second device gets it', async (t) => {
  const { device } = world(t), a = device(), b = device();
  await a.play(WIN); await a.play(WIN);
  const guest = a.points();
  assert.equal(a.waiting(), undefined);                  // a guest keeps no list and tells nothing
  await a.enter();
  assert.deepEqual([a.points(), a.waiting()], [guest, 0]);
  await b.enter();
  assert.equal(b.points(), guest);
  for (let i = 0; i < 3; i++) { await a.sync(); await b.sync(); }
  await b.play(LOSS);
  assert.equal((await a.sync()).points, b.points());
  assert.ok(b.points() > guest);
  assert.deepEqual(await a.sync(), await b.sync());
});
test('lost answers and offline games are counted exactly once', async (t) => {
  const { device } = world(t), a = device(), b = device();
  await a.play(WIN);
  a.line = 'cut';
  await a.enter().catch(() => {});                       // the code itself did not arrive
  a.line = 'on';
  await a.enter();
  a.line = 'cut';
  const before = a.points(), one = await a.play(WIN), two = await a.play(LOSS);
  assert.equal(a.waiting(), 2);
  a.line = 'off';
  const three = await a.play(LOSS);
  assert.equal(a.points(), before + one + two + three);  // offline the player sees them all
  a.line = 'on';
  assert.deepEqual([(await a.sync()).points, a.waiting()], [before + one + two + three, 0]);
  await b.enter();
  assert.equal(b.points(), a.points());
});
test('days offline on one device fill the row of the other', async (t) => {
  const { device, nextDay } = world(t), phone = device(), tablet = device();
  await phone.enter(); await tablet.enter();
  await phone.play();
  phone.line = 'off';
  for (let i = 0; i < 3; i++) { nextDay(); await phone.play(); }
  nextDay();
  await tablet.play();
  assert.equal((await tablet.sync()).days, 1);
  phone.line = 'on';
  await phone.sync();
  assert.equal((await tablet.sync()).days, 5);
});
test('signing out leaves the points with the account, and signing in again doubles nothing', async (t) => {
  const { device } = world(t), a = device();
  await a.play(WIN);
  await a.enter();
  const had = a.points();
  await a.leave();
  assert.equal(a.points(), 0);
  const more = await a.play(LOSS);
  await a.enter();
  assert.ok(a.points() >= had + 3 && a.points() <= had + more);
  // Somebody else on the same device brings nothing of Ann's.
  await a.leave();
  await a.enter('bob@example.org');
  assert.equal(a.points(), 0);
});
test('deleting the account removes the points from the server and leaves a copy here only', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-points-')), file = path.join(dir, 'a.db');
  const { device } = world(t, file), a = device(), b = device();
  t.after(() => fs.rmSync(dir, { recursive: true }));   // after the server has closed the file
  await a.play(WIN); await a.enter(); await b.enter();
  const had = a.points();
  await a.ask('remove');
  account.value = null; part({ isDeleted: true });
  assert.equal(a.points(), had);
  assert.equal((await b.sync()).points, 0);
  assert.equal(account.value, null);
  const db = new DatabaseSync(file, { readOnly: true });
  for (const table of ['points', 'books']) assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0);
  db.close();
  await a.enter(); await b.enter();
  assert.deepEqual([a.points(), b.points()], [had, had]);
});
test('points of an older version of the page are told, and a phone set back from a copy goes on', async (t) => {
  const { device } = world(t), a = device(), b = device();
  await a.enter(); await a.play(WIN);
  const { points, days, last, rested, seen, today } = load();
  a.localStorage.setItem('progress', JSON.stringify({ points: points + 7, days, last, rested, seen, today }));
  assert.equal((await a.sync()).points, points + 7);
  const copy = ['progress', 'progress:account'].map((k) => [k, a.localStorage.getItem(k)]);
  await a.play(); await a.play();
  const full = a.points();
  for (const [k, v] of copy) a.localStorage.setItem(k, v);
  assert.equal((await a.sync()).points, full);
  const more = await a.play();
  await b.enter();
  assert.equal(b.points(), full + more);
});
test('many devices, a bad line and many days end with the same sum everywhere', async (t) => {
  let seed = 11;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const { device, nextDay } = world(t), all = [device(), device(), device()];
  let games = 0;
  for (const d of all) { await d.play(); games += 1; await d.enter(); }
  for (let i = 0; i < 300; i++) {
    const d = all[random(3)];
    d.line = ['on', 'on', 'cut', 'off'][random(4)];
    if (random(12) === 0) nextDay();
    await d.play(random(2) ? WIN : LOSS);
    games += 1;
  }
  for (const d of all) { d.line = 'on'; await d.sync(); }
  const ends = [];
  for (const d of all) ends.push(await d.sync());
  assert.deepEqual(ends[0], ends[1]);
  assert.deepEqual(ends[0], ends[2]);
  assert.equal(all.every((d) => d.waiting() === 0), true);
  const inDays = [...ends[0].past, ends[0].today].reduce((n, d) => n + d.plays, 0);
  assert.ok(inDays <= games && ends[0].points >= 3 * games);
});
test('the server takes only a list of this account in good order', async (t) => {
  const { device } = world(t), a = device(), stranger = device(), book = 'a'.repeat(32);
  assert.equal((await stranger.ask('points', { book, first: 1, told: [] })).error, 'not_signed_in');
  await a.enter();
  for (const bad of [{ first: 1, told: [] }, { book: 'x', first: 1, told: [] }, { book, first: 0, told: [] }, { book, first: 1, told: 'x' }, { book, first: 1, told: Array(501).fill(1) }]) assert.equal((await a.ask('points', bad)).error, 'bad_request');
  const once = await a.ask('points', { book, first: 1, told: [told(TODAY), 7, told(TODAY)] });
  assert.equal(once.seq, 3);
  assert.deepEqual(await a.ask('points', { book, first: 1, told: [told(TODAY), 7, told(TODAY)] }), once);
  assert.equal((await a.ask('points', { book, first: 3, told: [told(TODAY), told(TODAY)] })).state.today.plays, 3);
});
