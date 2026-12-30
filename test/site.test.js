import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readLibrary } from '../app/library.js';
import { meet } from '../app/shell/wire.js';
import { startMatchServer } from '../server/match-server.js';
import { createSite, escape } from '../server/site.js';
import { createStats } from '../server/stats.js';
import { createLeaderboard } from '../server/leaderboard.js';
import { until } from './helpers.js';

const ROOT = path.join(import.meta.dirname, '..');
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
const keyOf = (id) => { const g = games.find((x) => x.id === id); return `${g.id}@${g.hash}`; };
const DAY = 24 * 60 * 60 * 1000, NOW = Date.UTC(2026, 10, 25, 12);
const stats = (extra = {}) => createStats({ file: ':memory:', library: games, clock: () => NOW, ...extra });
const today = (s, id = 'shikaku') => s.of(id).days.at(-1).matches;

test('a match between two addresses is counted for its game and day', () => {
  const s = stats();
  assert.equal(s.played(keyOf('shikaku'), ['1.1.1.1', '2.2.2.2']), true);
  assert.equal(today(s), 1);
  assert.equal(today(s, 'gemhold'), 0);
  assert.deepEqual([s.of('shikaku').total, s.of('shikaku').days.length, s.of('shikaku').days.at(-1).day], [1, 30, '2026-11-25']);
});
test('one address, other versions and unknown games are not counted', () => {
  const s = stats();
  assert.equal(s.played(keyOf('shikaku'), ['1.1.1.1', '1.1.1.1']), false);
  assert.equal(s.played(`shikaku@${'a'.repeat(64)}`, ['1.1.1.1', '2.2.2.2']), false);
  assert.equal(s.played('nothing', ['1.1.1.1', '2.2.2.2']), false);
  assert.equal(s.of('shikaku').total, 0);
});
test('one address can only add a few matches a day to a game', () => {
  let now = NOW;
  const s = stats({ clock: () => now, limits: { perAddressPerDay: 2 } });
  const add = (other) => s.played(keyOf('shikaku'), ['1.1.1.1', other]);
  assert.deepEqual(['2', '3', '4'].map(add), [true, true, false]);
  assert.equal(s.played(keyOf('gemhold'), ['1.1.1.1', '4']), true);
  now += DAY;
  assert.equal(add('4'), true);
});
test('a large IPv6 network is one address', () => {
  const s = stats();
  assert.equal(s.played(keyOf('shikaku'), ['2001:db8:1:1', '2001:db8:1:2']), false);
  assert.equal(s.played(keyOf('shikaku'), ['2001:db8:1:1', '2001:db8:2:1']), true);
});
test('the memory for addresses is limited', () => {
  const s = stats({ limits: { addresses: 2 } });
  assert.deepEqual([s.played(keyOf('shikaku'), ['1', '2']), s.played(keyOf('shikaku'), ['3', '4'])], [true, false]);
});
test('days before counting began are unknown, not zero, and the start is remembered', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opengames-stats-')), file = path.join(dir, 'stats.db');
  const first = stats({ file });
  first.played(keyOf('shikaku'), ['1', '2']);
  first.close();
  const later = stats({ file, clock: () => NOW + 2 * DAY });
  assert.equal(later.since, '2026-11-25');
  assert.deepEqual(later.of('shikaku').days.slice(-4).map((d) => d.matches), [null, 1, 0, 0]);
  later.close();
  fs.rmSync(dir, { recursive: true });
});
test('nothing about players is stored', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opengames-stats-')), s = stats({ file: path.join(dir, 'stats.db') });
  s.played(keyOf('shikaku'), ['203.0.113.77', '198.51.100.88']);
  s.close();
  for (const f of fs.readdirSync(dir)) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'latin1'), /203\.0\.113|198\.51\.100/);
  fs.rmSync(dir, { recursive: true });
});

async function playFor(playedMs, waitMs, addresses = ['10.0.0.1', '10.0.0.2']) {
  const counted = [];
  const s = await startMatchServer({ proxies: 1, limits: { playedMs }, stats: { played: (...x) => counted.push(x) } });
  const { WebSocket: Socket } = await import('ws');
  const join = (ask, ip) => {
    const c = {};
    Object.assign(c, meet({ url: `ws://127.0.0.1:${s.port}`, key: keyOf('shikaku'), ask, Socket: class extends Socket { constructor(url) { super(url, { headers: { 'x-forwarded-for': ip } }); } }, on: { code: (m) => { c.code = m.code; }, paired: (m) => { c.paired = m; } } }));
    return c;
  };
  const a = join({ t: 'create' }, addresses[0]);
  await until(() => a.code);
  const b = join({ t: 'join', code: a.code }, addresses[1]);
  await until(() => a.paired && b.paired);
  await new Promise((r) => { setTimeout(r, waitMs); });
  b.cancel();
  await new Promise((r) => { setTimeout(r, 120); });
  a.cancel();
  await s.close();
  return counted;
}
test('the match server counts a match that lasts, once', async () => {
  assert.deepEqual(await playFor(30, 90), [[keyOf('shikaku'), ['10.0.0.1', '10.0.0.2']]]);
});
test('a match somebody leaves at once is not counted', async () => {
  assert.deepEqual(await playFor(100, 5), []);
});

const evil = { ...games[0], author: 'A & "B" <script>', name: '<img src=x>', summary: '"><b>', support: 'https://ko-fi.com/ann', sponsor: { name: '<i>Shop</i>', text: "it's", url: 'https://shop.example/?a=1&b=2' } };
const bodyOf = (site, p) => site(p).body.toString();
test('every page is there, and nothing else is', () => {
  const site = createSite({ games, stats: stats(), ranked: () => 3 });
  for (const p of ['/', '/creators', '/android', '/site.css', '/icon.svg', '/creators/DansiDanutz', ...games.flatMap((g) => [`/games/${g.id}`, `/games/${g.id}/icon`])]) assert.equal(site(p).status, 200, p);
  for (const p of ['/games/nothing', '/games/nothing/icon', '/creators/nobody', '/creators/%', '/creators/__proto__']) assert.equal(site(p).status, 404, p);
  for (const p of ['/leaderboard', '/result', '/health', '/games', '/games/shikaku/rules.js', '/games/../package.json']) assert.equal(site(p), null, p);
});
test('the list on the first page starts with the game that lives in live rooms, then has every approved game', () => {
  const list = /<ul class="games">(.*?)<\/ul>/s.exec(bodyOf(createSite({ games }), '/'))[1];
  assert.deepEqual([...list.matchAll(/<li><a href="([^"]+)">/g)].map((m) => m[1]), ['/live?game=chestnuts', ...games.map((g) => `/games/${g.id}`)]);
  assert.match(list, /<b>POC! Hot Chestnuts<\/b>/);
});
test('every game has a picture on the first page, and a game without one shows its icon', () => {
  const site = createSite({ games }), body = bodyOf(site, '/'), shown = [...body.matchAll(/src="(\/covers\/[^"]+)"/g)].map((m) => m[1]);
  for (const id of ['chestnuts', ...games.map((g) => g.id)]) assert.ok(shown.includes(`/covers/${id}`), id);
  for (const url of shown) { const a = site(url); assert.deepEqual([a.status, a.headers['content-type'], a.body[0]], [200, 'image/jpeg', 0xff], url); }
  assert.equal(site('/covers/nothing').status, 404);
  assert.match(bodyOf(createSite({ games: [{ ...games[0], id: 'brand-new' }] }), '/'), /src="\/games\/brand-new\/icon"/);
});
test('the page of a game has one way to play, and it opens that game', () => {
  const play = (site, id) => [...bodyOf(site, `/games/${id}`).matchAll(/class="go" href="([^"]+)"/g)].map((m) => m[1]);
  for (const g of games) assert.deepEqual(play(createSite({ games }), g.id), [`/play/${g.id}`]);
  assert.doesNotMatch(bodyOf(createSite({ games: [{ ...games[0], id: 'brand-new' }] }), '/games/brand-new'), /group/, 'a game without rooms for a group');
});
test('a wrong link shows a person a page with a way on, and a program a short answer', async () => {
  const server = await startMatchServer({ site: createSite({ games }) }), at = `http://127.0.0.1:${server.port}`;
  try {
    const seen = await fetch(`${at}/live/NOROOM`, { headers: { accept: 'text/html,*/*' } });
    assert.deepEqual([seen.status, seen.headers.get('content-type')], [404, 'text/html; charset=utf-8']);
    assert.match(await seen.text(), /<a href="\/">See the games<\/a>/);
    const asked = await fetch(`${at}/nothing`);
    assert.deepEqual([asked.status, await asked.json()], [404, { error: 'not_found' }]);
  } finally { await server.close(); }
});
test('names from a game cannot become markup', () => {
  const site = createSite({ games: [evil], stats: stats(), ranked: () => 0 });
  for (const p of ['/', '/creators', `/games/${evil.id}`, `/creators/${encodeURIComponent(evil.author)}`]) {
    const body = bodyOf(site, p);
    assert.equal(site(p).status, 200, p);
    assert.doesNotMatch(body, /<script|<img src=x|<i>Shop|"><b>/, p);
  }
  assert.equal(escape(`<&>"'`), '&#60;&#38;&#62;&#34;&#39;');
});
test('pages run no scripts, and an icon opened alone is locked up', () => {
  const site = createSite({ games, stats: stats() });
  const page = site('/').headers['content-security-policy'], icon = site(`/games/${games[0].id}/icon`).headers['content-security-policy'];
  assert.match(page, /default-src 'none'/);
  assert.doesNotMatch(page, /script-src|unsafe/);
  assert.match(icon, /sandbox/);
});
test('a dashboard shows the matches of its creator only', () => {
  const s = stats();
  const other = { ...games[1], author: 'Ann' };
  s.played(keyOf('shikaku'), ['1', '2']);
  const site = createSite({ games: [games.find((g) => g.id === 'shikaku'), other], stats: s, ranked: () => 1 });
  const mine = bodyOf(site, '/creators/DansiDanutz'), theirs = bodyOf(site, '/creators/Ann');
  assert.match(mine, /25 Nov: 1 match</);
  assert.match(mine, /1 ranked player</);
  assert.doesNotMatch(theirs, /Shikaku/);
  assert.match(theirs, /25 Nov: 0 matches</);
  assert.match(theirs, /Counted since 25 Nov 2026/);
});
test('support and sponsor links say what they are', () => {
  const body = bodyOf(createSite({ games: [evil] }), `/games/${evil.id}`);
  assert.match(body, /href="https:\/\/ko-fi\.com\/ann" rel="noopener noreferrer nofollow"/);
  assert.match(body, /rel="noopener noreferrer nofollow sponsored"/);
  assert.match(body, /Sponsor, paid to the creator/);
});
test('without statistics the pages still work', () => {
  assert.match(bodyOf(createSite({ games }), '/creators/DansiDanutz'), /does not count matches/);
});
test('the best players of all games are on the first page and on their own page', () => {
  const players = Array.from({ length: 6 }, (_, i) => ({ place: i + 1, name: i ? `P${i}` : '<Play>', score: 9 - i, wins: 2, losses: 1, draws: 0 }));
  const site = createSite({ games, overall: () => ({ players, total: 60 }) });
  assert.match(site('/').body, /Best players[\s\S]*<span translate="no">&#60;Play&#62;<\/span>[\s\S]*P4<[\s\S]*href="\/players">See all/);
  assert.doesNotMatch(site('/').body, />P5</);
  assert.match(site('/players').body, />P5<[\s\S]*The first 6 of 60 players\./);
  for (const none of [createSite({ games }), createSite({ games, overall: () => ({ players: [], total: 0 }) })]) {
    assert.doesNotMatch(none('/').body, /Best players/);
    assert.match(none('/players').body, /Nobody is on it yet/);
  }
});
test('the page of players counts missions by the day in Romania, also just after midnight there', (t) => {
  const asked = [], site = createSite({ games, overall: () => ({ players: [], total: 0 }), missions: (ask) => { asked.push(new Date(ask.day * 86_400_000).toISOString().slice(0, 10)); return { players: [], total: 0 }; } });
  t.mock.timers.enable({ apis: ['Date'] });
  for (const now of ['2026-12-30T21:59:00Z', '2026-12-30T22:01:00Z', '2027-07-01T21:01:00Z']) { t.mock.timers.setTime(Date.parse(now)); site('/players'); }
  assert.deepEqual(asked, ['2026-12-30', '2026-12-31', '2027-07-02']);
});
test('the server serves the pages beside the leaderboards, within its limits', async () => {
  const leaderboard = createLeaderboard({ file: ':memory:', library: games.map((g) => ({ ...g, rulesPath: path.join(g.dir, g.rules) })) });
  const s = await startMatchServer({ leaderboard, site: createSite({ games, stats: stats(), ranked: leaderboard.players }), limits: { pagesPerMinute: 3 } });
  const get = (p, init) => fetch(`http://127.0.0.1:${s.port}${p}`, init);
  const page = await get('/creators/DansiDanutz');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.match(await page.text(), /0 ranked players/);
  assert.deepEqual(await (await get('/leaderboard?game=shikaku')).json(), { players: [] });
  assert.equal((await get('/', { method: 'POST' })).status, 404);
  assert.deepEqual(await (await get('/health')).json(), { ok: true });
  assert.equal((await get('/site.css')).status, 200);
  assert.equal((await get('/')).status, 200);
  assert.equal((await get('/')).status, 429);
  await s.close();
  leaderboard.close();
});
test('a link to a game opens the iPhone app, and the way back from Google does not', () => {
  const { status, headers, body } = createSite({ games })('/.well-known/apple-app-site-association'), [{ appIDs, components }] = JSON.parse(body).applinks.details;
  assert.deepEqual([status, headers['content-type']], [200, 'application/json']);
  const bundle = /PRODUCT_BUNDLE_IDENTIFIER = ([\w.]+);/.exec(fs.readFileSync(path.join(ROOT, 'ios/OpenGames.xcodeproj/project.pbxproj'), 'utf8'))[1];
  assert.match(appIDs[0], new RegExp(`^[A-Z0-9]{10}\\.${bundle}$`));
  assert.deepEqual(components[0], { '/': '/play', '#': 'google=*', exclude: true });
  assert.ok(!components.some((c) => c['/'] === '*' || c['/'] === '/live/*'));
});
test('the privacy page says that visits are counted, as one number per day', () => {
  const body = bodyOf(createSite({ games, contact: 'Write to privacy@example.org' }), '/privacy');
  assert.match(body, /<li>We count visits to each page, as one number per day\.<\/li>/);
});
test('the creators page asks for a star, explains each step and the Creators room', () => {
  const body = bodyOf(createSite({ games }), '/creators');
  assert.match(body, /<a class="go" href="https:\/\/github\.com\/DansiDanutz\/OpenGames" rel="noopener noreferrer nofollow">Star OpenGames on GitHub<\/a>/);
  assert.match(body, /Sign in to GitHub/);
  assert.match(body, /press <b>Star<\/b> at the top right/);
  assert.match(body, /new players and creators find/);
  for (const step of ['git clone', 'fork', 'make a game', 'publish my game', 'pull request', 'maintainer reads', 'goes live']) assert.match(body, new RegExp(step), step);
  assert.match(body, /<h2[^>]*>The Creators room<\/h2>/);
  assert.match(body, /private room on GitHub/);
  assert.match(body, /not a promise of money/);
  assert.doesNotMatch(body, /guarantee|you will earn/i);
  assert.ok(body.indexOf('Star OpenGames') < body.indexOf('Creator dashboards'));
  assert.match(createSite({ games })('/creators').headers['content-security-policy'], /default-src 'none'/);
  assert.doesNotMatch(body, /<script/);
});
test('the Android app is offered on the first page, and its page links to the newest build', () => {
  const site = createSite({ games });
  assert.match(bodyOf(site, '/'), /href="\/android"/);
  assert.match(bodyOf(site, '/android'), /href="https:\/\/github\.com\/DansiDanutz\/OpenGames\/releases\/latest\/download\/OpenGames\.apk"/);
  assert.doesNotMatch(bodyOf(site, '/android'), /<script/);
  assert.deepEqual(JSON.parse(bodyOf(site, '/android/games.json')), Object.fromEntries(games.map((g) => [g.id, g.hash])));
});
