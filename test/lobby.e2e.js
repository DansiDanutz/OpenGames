/* The list of all games, from every place where somebody plays: node test/lobby.e2e.js [webkit] [door|round|alone|match] */
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, webkit, devices } from 'playwright-core';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { startMatchServer } from '../server/match-server.js';
import { createPlay, joinPages } from '../server/play.js';

const ROOT = path.join(import.meta.dirname, '..'), isWebkit = process.argv.includes('webkit');
const has = (part) => !['door', 'round', 'alone', 'match'].some((p) => p !== part && process.argv.includes(p));   // one part alone, to save time
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
const live = await createLive({ games });
const server = await startMatchServer({ live, site: joinPages(live.pages, createPlay({ games })), limits: { pagesPerMinute: 5000 } });
const at = `http://127.0.0.1:${server.port}`;
const browser = await (isWebkit ? webkit.launch() : chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] }));
const DESKTOP = { viewport: { width: 1232, height: 880 } }, PHONE = { ...devices['iPhone 13'], deviceScaleFactor: 1 }, SMALL = { ...PHONE, viewport: { width: 320, height: 568 } }, SIDEWAYS = { ...PHONE, viewport: { width: 740, height: 360 } };
const ROMANIAN = { locale: 'ro-RO' }, ALL = games.length + 2;    // with Hot Chestnuts and Shikaku Quest
const errors = [];
/* isBare: without the arena, whose picture takes a computer without a graphics card minutes. */
async function open(device, where, more = {}, isBare = false) {
  const page = await (await browser.newContext({ locale: 'en-US', reducedMotion: 'reduce', ...device, ...more })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  if (isBare) await page.route('**/live/chestnuts-*.js', (route) => route.abort());
  await page.goto(at + where);
  return page;
}
const shot = (page, name) => process.env.SHOTS && page.waitForTimeout(400).then(() => page.screenshot({ path: path.join(process.env.SHOTS, `lobby-${name}.png`) }));
const list = async (page, button) => { await page.click(button); await page.waitForFunction((n) => document.querySelectorAll('#lobby[open] li').length === n, ALL); };
const pick = (page, name) => page.locator('#lobby li a').filter({ hasText: name }).click();
/* In the window, and nothing else of the same row lies over it. */
const isFree = async (page, id) => assert.ok(await page.evaluate((x) => {
  const node = document.getElementById(x), b = node.getBoundingClientRect(), top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
  return b.width >= 38 && b.height >= 40 && b.left >= 0 && b.top >= 0 && b.right <= innerWidth && node.contains(top) && document.documentElement.scrollWidth <= innerWidth;
}, id), `${id} can be tapped at ${page.viewportSize().width} px`);
const apart = async (page, selector) => assert.ok(await page.evaluate((s) => {
  const all = [...document.querySelectorAll(s)].map((n) => n.getBoundingClientRect()).filter((b) => b.width);
  return all.every((b, i) => b.right <= innerWidth + 1 && all.slice(i + 1).every((c) => b.right <= c.left + 1 || c.right <= b.left + 1 || b.bottom <= c.top + 1 || c.bottom <= b.top + 1));
}, selector), `${selector} lie apart at ${page.viewportSize().width} px`);
const playing = (page) => page.waitForFunction(() => document.body.dataset.screen === 'match' && ['Playing', 'Se joacă'].includes(document.getElementById('status').textContent), null, { timeout: 40_000 });
const step = (text) => console.log(`ok  ${text}`);

try {
  // An installed app has no address bar, so the page itself has to show the way.
  if (has('door')) for (const [name, device] of Object.entries({ computer: DESKTOP, phone: PHONE, small: SMALL, sideways: SIDEWAYS })) {
    const page = await open(device, '/live?game=chestnuts', ROMANIAN, !process.env.SHOTS);
    await page.waitForFunction(() => document.getElementById('games-home').textContent.trim() === 'Toate jocurile');
    await isFree(page, 'games-home');
    await apart(page, '#games-home,#home .mark,#home h1');
    await shot(page, `${name}-door`);
    await list(page, '#games-home');
    assert.equal(await page.locator('#lobby [aria-current]').count(), 1);
    await shot(page, `${name}-list`);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#lobby[open]').count(), 0);
    await list(page, '#games-home');
    await pick(page, 'Checkers');
    await page.waitForFunction(() => document.body?.dataset.screen === 'room' && document.getElementById('roomTitle')?.textContent === 'Checkers');
    await isFree(page, 'lobbyTop');
    await shot(page, `${name}-room`);
    await page.context().close();
  }
  if (has('door')) step('from the door of a live room to another game');

  if (has('round')) {
    const ann = await open(DESKTOP, '/live?game=tintar'), enter = async (page, name) => { await page.fill('#name', name); await page.click('#enter .main'); await page.waitForSelector('body[data-screen=game] #seats li'); };
    await enter(ann, 'Ann');
    await ann.waitForFunction(() => /\/live\/[A-Z0-9]{6}\//.test(location.pathname));
    const bob = await open(SMALL, new URL(ann.url()).pathname);
    await enter(bob, 'Bob');
    await ann.waitForFunction(() => document.querySelectorAll('#seats b').length > 1);
    await ann.click('#start');
    await bob.waitForSelector('#table iframe');
    for (const page of [ann, bob]) { await isFree(page, 'games-open'); await apart(page, '.tools button,#clock'); }
    await shot(bob, 'small-round'); await shot(ann, 'computer-round');
    await list(bob, '#games-open');
    assert.equal(await bob.textContent('#lobby .note'), 'Your game goes on while you look.');
    await pick(bob, 'Gemhold');
    assert.equal(await bob.textContent('#lobby .sure p'), 'You leave this room. Open Gemhold?');
    await shot(bob, 'small-sure');
    await bob.click('#lobby .choice button:first-child');
    assert.ok(await bob.locator('#table iframe').count(), 'the round goes on');
    assert.ok((await ann.locator('#seats b').allTextContents()).includes('Bob'));
    await list(bob, '#games-open'); await pick(bob, 'Gemhold'); await bob.click('#lobby .yes');
    await bob.waitForFunction(() => document.getElementById('roomTitle')?.textContent === 'Gemhold');
    await ann.waitForFunction(() => ![...document.querySelectorAll('#seats b')].some((b) => b.textContent === 'Bob'));
    step('out of a round of a live room, only after a yes');
  }

  if (has('alone')) for (const [name, device] of Object.entries({ computer: DESKTOP, phone: PHONE, small: SMALL })) {
    const page = await open(device, '/play/checkers', ROMANIAN);
    await page.click('#solo');
    await playing(page);
    await isFree(page, 'lobbyMatch');
    await apart(page, '#lobbyMatch,.player.p1,#leave');
    await shot(page, `${name}-match`);
    await list(page, '#lobbyMatch');
    await pick(page, 'Thin Ice');
    await page.click('#lobby .choice button:first-child');
    assert.equal(await page.evaluate(() => document.body.dataset.screen), 'match');
    await list(page, '#lobbyMatch');
    await pick(page, 'Checkers');                          // the game that is open: back to it
    assert.equal(await page.locator('#lobby[open]').count(), 0);
    if (name === 'phone') {
      await list(page, '#lobbyMatch');
      await page.goBack();
      await page.waitForFunction(() => !document.querySelector('#lobby[open]') && document.body.dataset.screen === 'match');
    }
    await list(page, '#lobbyMatch'); await pick(page, 'Hot Chestnuts'); await page.click('#lobby .yes');
    await page.waitForURL('**/live?game=chestnuts');
    await page.context().close();
  }
  if (has('alone')) step('out of a match against the computer');

  if (has('match')) {
    const cleo = await open(DESKTOP, '/play/flipside'), dan = await open(PHONE, '/play/flipside');
    await cleo.waitForFunction(() => /^[A-Z2-9]{8}$/.test(document.getElementById('code').textContent));
    await dan.fill('#joinCode', await cleo.textContent('#code')); await dan.click('#joinForm button');
    await dan.click('#termsYes', { timeout: 40_000 });
    await Promise.all([playing(cleo), playing(dan)]);
    await list(dan, '#lobbyMatch'); await pick(dan, 'Starfall');
    assert.equal(await dan.textContent('#lobby .sure p'), 'Your match is not finished, and leaving counts as giving up. Open Starfall?');
    await dan.click('#lobby .yes');
    await cleo.waitForFunction(() => /^You win\. The other player gave up\./.test(document.getElementById('status').textContent), null, { timeout: 10_000 });
    await dan.waitForFunction(() => document.body?.dataset.screen === 'room' && document.getElementById('roomTitle').textContent === 'Starfall');
    step('out of a match with somebody, who hears that it was given up');
    await list(cleo, '#lobbyMatch'); await pick(cleo, 'Shikaku Quest');
    await cleo.waitForURL('**/quest');
    step('after a match, without a question');
  }
  assert.deepEqual(errors, []);
  console.log('Every game is one tap away.');
} catch (error) {
  console.error(error, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
