/* The pages of the app for Android phones on two phones' screens, without a server: node test/nearby.e2e.js [games | match]
   Bluetooth itself is played by test/air.js; android/ needs real phones. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'node:http';
import { chromium, devices } from 'playwright-core';
import { androidSite } from '../tools/android-site.js';
import { air } from './air.js';

const [part = null] = process.argv.slice(2);
/* Answers as android/src/live/opengames/app/Site.java does. */
let site;
let newest = null;                                       // what the website has, or no internet
const http = createServer((req, res) => {
  if (req.url === '/android/games.json' && newest) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(newest)); return; }
  const { pathname } = new URL(req.url, 'http://phone'), page = /^\/play(\/|$)/.test(pathname) ? 'play' : pathname === '/live' ? 'live' : pathname === '/quest' ? 'quest' : null;
  const file = site.index.files[page ? site.index.pages[page] : decodeURIComponent(pathname)];
  if (!file) { res.writeHead(404).end(); return; }
  res.writeHead(200, { ...file.headers, 'content-type': file.type + (file.charset ? `; charset=${file.charset}` : '') }).end(site.files.get(file.file));
});
await new Promise((done) => { http.listen(0, '127.0.0.1', done); });
const host = `127.0.0.1:${http.address().port}`;
site = await androidSite({ host });
const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
const sky = air({ ms: 15 }), errors = [];
const shot = (p, name) => process.env.SHOTS && p.screenshot({ path: path.join(process.env.SHOTS, `nearby-${name}.png`) });

async function open(id, name) {
  const context = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 }), page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
  const line = sky.phone(id);
  await page.exposeFunction('toPhone', (text) => line.send(JSON.parse(text)));
  await page.goto(`http://${host}/play`);
  await page.waitForSelector('#games li');
  await page.evaluate(() => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) => globalThis.toPhone(data);
    globalThis.fromPhone = (data) => port1.postMessage(data);
    dispatchEvent(new MessageEvent('message', { data: 'opengames-line', ports: [port2] }));
  });
  line.onEvent = (event) => page.evaluate((text) => globalThis.fromPhone(text), JSON.stringify(event)).catch(() => {});
  await page.fill('#name', name);
  await page.press('#name', 'Enter');
  return page;
}
const status = (p, pattern) => p.waitForFunction((text) => new RegExp(text).test(document.getElementById('status').textContent), pattern.source, { timeout: 20_000 })
  .catch(async () => { throw new Error(`waited for ${pattern}, it says: ${await p.textContent('#status')} / ${await p.textContent('#notice')} / ${errors.slice(-5).join(' | ')}`); });
const seat = async (p) => (await (await p.waitForSelector('iframe.game')).contentFrame());
async function tap(p, cell) {
  const spot = await (await seat(p)).evaluate((c) => document.getElementById('board').pointAt(c), cell), area = await p.locator('iframe.game').boundingBox();
  await p.touchscreen.tap(area.x + spot.x, area.y + spot.y);
}
const whose = async (p, text) => (await seat(p)).waitForFunction((t) => document.getElementById('whose').textContent === t, text, { timeout: 20_000 });

try {
  const ann = await open('00000001', 'Ann'), bob = await open('00000002', 'Bob');
  assert.equal(await ann.isVisible('#nearbyOpen'), true);
  assert.equal(await ann.isVisible('#androidApp'), false);
  await shot(ann, 'home');
  await ann.click('#nearbyOpen');
  await ann.waitForSelector('text=Looking for phones');
  await shot(ann, 'looking');
  await bob.click('#nearbyOpen');
  // Every game starts between two phones, with the rules read first.
  const ids = Object.values(await ann.evaluate(() => [...document.getElementById('nearbyGame').options].map((o) => o.value)));
  assert.equal(ids.length, 10);
  for (const id of part === 'match' ? [] : ids.filter((x) => x !== 'checkers')) {
    await ann.selectOption('#nearbyGame', id);
    await ann.click('text=Play with Bob');
    await bob.click('#termsYes');
    await Promise.all([status(ann, /^Playing$/), status(bob, /^Playing$/)]);
    await ann.click('#leave');
    await status(ann, /You gave up/); await status(bob, /You win/);
    await ann.click('#leave');
    await status(bob, /Ann left/);
    await bob.click('#leave');
    for (const p of [ann, bob]) await p.click('#nearbyOpen');
    console.log(id, 'ok');
  }
  if (part === 'games') { console.log('NEARBY OK (games)'); process.exit(); }
  // Checkers from its own room: moves, a cut line, and another match.
  await bob.click('#nearbyBack');
  await bob.click('[aria-label="Play Checkers"]');
  await bob.click('#nearbyRoom');
  assert.equal(await bob.inputValue('#nearbyGame'), 'checkers');
  await bob.waitForSelector('text=Play with Ann');
  await shot(bob, 'found');
  await bob.click('text=Play with Ann');
  await ann.waitForSelector('text=Bob organises this match');
  await shot(ann, 'asked');
  assert.equal(await ann.textContent('#notice'), '');      // nothing lies over the button
  await ann.click('#termsYes');
  await Promise.all([status(ann, /^Playing$/), status(bob, /^Playing$/)]);
  assert.equal(await bob.textContent('#mode'), 'Phone to phone');
  await whose(bob, 'Your turn');
  await bob.waitForTimeout(1500);
  await tap(bob, 40); await tap(bob, 33);
  await whose(ann, 'Your turn');
  sky.cut();
  await status(ann, /Connecting again/);
  await Promise.all([status(ann, /^Playing$/), status(bob, /^Playing$/)]);
  await ann.waitForTimeout(1500);
  await tap(ann, 17); await tap(ann, 24);
  await whose(bob, 'Your turn');
  await shot(ann, 'match');
  await bob.click('#leave');
  await status(ann, /You win/);
  await ann.click('#again'); await status(bob, /Ann wants to play again/); await bob.click('#again');
  await Promise.all([status(ann, /^Playing$/), status(bob, /^Playing$/)]);
  // The other phone goes away in the middle: this one stays, and can leave.
  sky.off('00000001');
  await status(bob, /Connecting again/);
  await bob.click('#leave');
  await status(bob, /You left while the connection was lost/);
  // No is an answer too, and what is missing is said.
  await bob.click('#leave');
  const cat = await open('00000003', 'Cat');
  await bob.click('#nearbyOpen'); await cat.click('#nearbyOpen');
  await cat.click('text=Play with Bob');
  await bob.click('#termsNo');
  await cat.waitForSelector('text=The other player left');
  await cat.click('#nearbyOpen');
  await cat.waitForSelector('text=Looking for phones');
  await cat.evaluate(() => globalThis.fromPhone(JSON.stringify({ t: 'state', isOn: false, needs: 'bluetooth' })));
  await cat.waitForSelector('text=Turn on Bluetooth');
  await shot(cat, 'bluetooth');
  await cat.click('#nearbyBack');
  assert.equal(await cat.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  // Alone also works, and a game never gets the line to the other phone.
  await cat.click('[aria-label="Play Checkers"]'); await cat.click('#solo'); await status(cat, /^Playing$/);
  const got = await (await seat(cat)).evaluate(() => { const ch = new MessageChannel(); parent.postMessage('opengames-line', '*', [ch.port2]); return new Promise((done) => { ch.port1.onmessage = () => done('reached'); setTimeout(() => done('nothing'), 500); }); });
  assert.equal(got, 'nothing');
  assert.deepEqual(errors.filter((e) => !/Failed to load resource|WebSocket|ERR_|focus-without-user-activation/.test(e)), []);
  // The website has newer games: the app says so. With the same ones it says nothing.
  const own = Object.fromEntries((await cat.evaluate(async () => (await fetch('/web/games.json')).json())).games.map((g) => [g.id, g.hash]));
  const again = async (games) => { newest = games; await cat.goto(`http://${host}/play`); await cat.waitForTimeout(600); };
  await again({ ...own, checkers: 'f'.repeat(64) });
  assert.equal(await cat.textContent('#androidApp'), 'This app is too old to play Checkers online. Get the new one');
  await shot(cat, 'old');
  await again({ ...own, checkers: 'f'.repeat(64), shikaku: 'f'.repeat(64) });
  assert.match(await cat.textContent('#androidApp'), /2 of the games online/);
  await again(own);
  assert.equal(await cat.isVisible('#androidApp'), false);
  console.log('NEARBY OK');
} finally {
  await browser.close();
  http.close();
}
process.exit(process.exitCode ?? 0);
