import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { readLibrary } from '../app/library.js';
import { createPlay, gamePage, joinPages, swap } from '../server/play.js';

const ROOT = path.join(import.meta.dirname, '..');
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
const play = createPlay({ games, stunPort: 3478 });
const policy = (p, host = 'play.example.org') => play(p, { host }).headers['content-security-policy'];

test('the app, the kit and every game are there, and nothing else is', () => {
  for (const p of ['/play', '/app/shell/shell.js', '/app/shell/invite.js', '/kit/ui.js', '/web/desk.js', '/web/back.js', '/web/icon-192.png', '/web/icon-full.png', ...games.flatMap((g) => [`/icons/${g.id}`, `/table/${g.id}/${g.page}`, `/table/${g.id}/${g.rules}`])]) assert.equal(play(p).status, 200, p);
  for (const p of ['/app/main.js', '/app/shell/../main.js', '/server/main.js', '/package.json', '/kit/check.js', '/table/shikaku/', '/table/shikaku/../gemhold/rules.js', '/table/shikaku/creator.json', '/web/', '/__proto__', '/leaderboard']) assert.equal(play(p), null, p);
});
test('the list of games has what the app needs and no files', () => {
  const list = JSON.parse(play('/web/games.json').body);
  assert.equal(list.stunPort, 3478);
  assert.deepEqual(list.games.map((g) => [g.id, g.hash]), games.map((g) => [g.id, g.hash]));
  for (const g of list.games) assert.deepEqual([g.files, g.dir], [undefined, undefined]);
});
test('a game is locked up: no origin, no network, no frames', () => {
  for (const g of games) {
    const csp = policy(`/table/${g.id}/${g.page}`);
    for (const rule of ['sandbox allow-scripts;', "connect-src 'none'", "frame-src 'none'", "worker-src 'none'", "form-action 'none'", "frame-ancestors 'self'"]) assert.ok(csp.includes(rule), rule);
    assert.doesNotMatch(csp, /allow-same-origin|unsafe-eval/);
    assert.ok(play(`/table/${g.id}/${g.page}`).body.toString().indexOf('/web/game.js') < play(`/table/${g.id}/${g.page}`).body.toString().indexOf('page.js'));
  }
});
test('a game names its host with a scheme, or no game starts in newer versions of Safari', () => {
  const g = games[0], rules = policy(`/table/${g.id}/${g.page}`).split('; ');
  for (const kind of ['script-src', 'style-src', 'img-src', 'font-src', 'media-src']) assert.match(rules.find((r) => r.startsWith(`${kind} `)), /^\S+ 'self' https:\/\/play\.example\.org http:\/\/play\.example\.org\b/);
});
test('a game names every script it needs at once, and only scripts there are', () => {
  for (const g of games) {
    const named = [...play(`/table/${g.id}/${g.page}`).body.toString().matchAll(/rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]);
    for (const p of [`/table/${g.id}/page.js`, `/table/${g.id}/${g.rules}`, '/kit/ui.js', '/kit/engine.js']) assert.ok(named.includes(p), `${g.id}: ${p}`);
    for (const p of named) assert.equal(play(p)?.status, 200, `${g.id}: ${p}`);
    assert.equal(new Set(named).size, named.length);
  }
});
test('the app page runs its own scripts only and cannot be framed', () => {
  assert.match(policy('/play'), /script-src 'self';/);
  assert.match(policy('/play'), /frame-ancestors 'none'/);
  assert.match(policy('/play'), /connect-src 'self' wss:\/\/play\.example\.org/);
});
test('a strange host name adds nothing to the rules', () => {
  for (const host of ["evil.example; script-src *", '*', 'a b', '']) assert.match(policy('/play', host), /connect-src 'self';/);
});
test('answers are compressed, and not sent twice', () => {
  const first = play('/kit/three.js', { 'accept-encoding': 'gzip, br' });
  assert.equal(first.headers['content-encoding'], 'gzip');
  assert.deepEqual(gunzipSync(first.body), play('/kit/three.js').body);
  const again = play('/kit/three.js', { 'if-none-match': first.headers.etag });
  assert.deepEqual([again.status, again.body], [304, '']);
});
test('every page of a game is locked, and its pictures run nothing', () => {
  const extra = { ...games[0], files: new Map([...games[0].files, ['more.html', Buffer.from('<p>x')], ['deep/x.svg', Buffer.from('<svg/>')], ['poză 1#2.svg', Buffer.from('<svg/>')]]) };
  const other = createPlay({ games: [extra] });
  const page = other(`/table/${extra.id}/more.html`, {}), picture = other(`/table/${extra.id}/deep/x.svg`, {});
  assert.match(page.body.toString(), /^<script src="\/web\/game\.js">/);
  assert.match(page.headers['content-security-policy'], /sandbox allow-scripts;.*connect-src 'none'/);
  assert.equal(other(`/table/${extra.id}/${encodeURIComponent('poză 1#2.svg')}`).status, 200);
  assert.equal(other('/table/%'), null);
  assert.match(picture.headers['content-security-policy'], /default-src 'none'.*sandbox$/);
  assert.doesNotMatch(picture.headers['content-security-policy'], /allow-scripts/);
});
test('what locks a game runs before anything of the game, however its page is written', () => {
  for (const html of ['<!DOCTYPE html>\n<HTML><HEAD lang=en><script src=x.js></script>', '<script src=x.js></script>', '']) {
    const page = gamePage(Buffer.from(html));
    assert.match(page, /^(<!doctype html>)?<script src="\/web\/game\.js"><\/script>/i);
    assert.ok(page.endsWith(html.replace(/^<!doctype html>/i, '')));
  }
});
test('it can be installed on a phone', () => {
  const m = JSON.parse(play('/web/manifest.json').body);
  assert.deepEqual([m.display, m.start_url, m.icons.map((i) => [i.sizes, i.purpose])], ['standalone', '/play', [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]]);
  for (const i of m.icons) assert.equal(play(i.src).status, 200);
});
test('sets of pages are joined, and a missing piece stops the start', () => {
  const pages = joinPages(Object.assign(() => 'a', { has: (p) => p === '/a' }), Object.assign(() => 'b', { has: (p) => p === '/b' }));
  assert.deepEqual([pages('/a'), pages('/b'), pages('/c'), pages.has('/b'), pages.has('/c')], ['a', 'b', null, true, false]);
  assert.throws(() => swap('abab', 'a', ''), /expected once/);
});
test('an invite shows the name and the picture of its game in a chat', () => {
  const site = createPlay({ games }), read = (p, host = 'play.example.org') => site(p, { host })?.body.toString();
  const page = read('/play/checkers');
  assert.match(page, /og:title" content="Play Checkers with me"/);
  assert.match(page, /og:image" content="https:\/\/play\.example\.org\/covers\/checkers"/);
  assert.match(site('/play/checkers', { host: 'play.example.org' }).headers['content-security-policy'], /script-src 'self';/);
  assert.match(read('/play'), /og:image" content="https:\/\/play\.example\.org\/live\/og\.jpg"/);
  assert.doesNotMatch(read('/play', '"><script>'), /og:image"|"><script>/);
  for (const p of ['/play/nothing', '/play/', '/play/checkers/x']) assert.equal(site.has(p), false, p);
});
test('the page of an invite has its game before any code runs, and hears of its code at once', () => {
  const page = (address, headers) => play(address, headers).body.toString(), html = page('/play/checkers');
  assert.match(html, /<h1 id="invitedTitle" tabindex="-1">Checkers<\/h1>/);
  assert.match(html, /id="invitedCover" class="cover" alt="" src="\/covers\/checkers"/);
  assert.ok(html.indexOf('/web/first.js') < html.indexOf('</head>'));
  const ahead = [...html.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]);
  for (const address of ahead) assert.ok(play.has(address), address);
  for (const address of ['/app/shell/shell.js', '/app/shell/wire.js', '/kit/engine.js', '/web/desk.js']) assert.ok(ahead.includes(address), address);
  assert.match(page('/play'), /<h1 id="invitedTitle" tabindex="-1"><\/h1>/);
  assert.doesNotMatch(html, /words-ro/);
  assert.match(page('/play/checkers', { 'x-shown-language': 'ro' }), /rel="preload" as="script" href="\/web\/words-ro.js"/);
});
test('the letters and the pictures of the games are there, and are kept for a phone without internet', () => {
  const kept = new Set(play.saved.map(([address]) => address)), css = play('/app/shell/shell.css').body.toString();
  const letters = [...css.matchAll(/url\("([^"]+\.woff2)"\)/g)].map((m) => m[1]);
  assert.equal(letters.length, 4);
  for (const address of letters) { assert.equal(play(address).headers['content-type'], 'font/woff2', address); assert.ok(kept.has(address), address); }
  for (const { id } of games) { assert.equal(play(`/covers/${id}`).headers['content-type'], 'image/jpeg', id); assert.ok(kept.has(`/covers/${id}`), id); }
});
