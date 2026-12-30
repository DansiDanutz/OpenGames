/* The whole app on a phone after the internet is gone: node test/offline.e2e.js [webkit] [alone | together | fleet | arena | quest]
   The server is really switched off, so the phone still believes it is online, as in an airplane with a dead Wi-Fi. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, webkit, devices } from 'playwright-core';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { startMatchServer } from '../server/match-server.js';
import { createOffline } from '../server/offline.js';
import { createPlay, joinPages } from '../server/play.js';
import { createSite } from '../server/site.js';

const ROOT = path.join(import.meta.dirname, '..'), args = process.argv.slice(2), isWebkit = args.includes('webkit');
const PARTS = ['alone', 'together', 'fleet', 'arena', 'quest'], asked = args.filter((x) => PARTS.includes(x)), has = (part) => !asked.length || asked.includes(part);
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
const live = await createLive({ games }), play = createPlay({ games });
const server = await startMatchServer({ live, site: joinPages(live.pages, createSite({ games }), play, createOffline({ play, live: live.pages })) });
const at = `http://127.0.0.1:${server.port}`;
const PHONE = isWebkit ? devices['iPhone 13'] : { ...devices['Pixel 7'], deviceScaleFactor: 1 };
const browser = await (isWebkit ? webkit.launch() : chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] }));
const errors = [];
let isOn = true;
const shot = (p, name) => process.env.SHOTS && p.screenshot({ path: path.join(process.env.SHOTS, `offline-${name}.png`) });
async function status(p, pattern) {
  try {
    await p.waitForFunction((text) => new RegExp(text).test(document.getElementById('status').textContent), pattern.source, { timeout: 20_000 });
  } catch { throw new Error(`waited for ${pattern}, it says: ${await p.textContent('#status')} / ${await p.textContent('#notice')} / ${errors.slice(-5).join(' | ')}`); }
}
/* The games themselves: the frames inside web/frame.html, first player first. */
async function inner(p) {
  const frames = await Promise.all((await p.$$('iframe.game')).map((x) => x.contentFrame()));
  return frames.map((f) => f.childFrames()[0]);
}
async function enter(p, id, how) { await p.goto(`${at}/play/${id}`); await p.click(how); }
async function giveUp(p) { await p.click('#leave'); await p.waitForFunction(() => document.getElementById('leave').textContent === 'Back to games'); }
/* Taps a cell of the board of whoever has the phone. */
async function tap(p, frame, id, cell) {
  const spot = await frame.evaluate(([board, c]) => {
    const el = document.getElementById(board);
    if (el.pointAt) return el.pointAt(c);
    const { n } = document.getElementById('mine').inspect();
    return el.pointOf(Math.floor(c / n), c % n);
  }, [id, cell]);
  const area = await p.locator('iframe.game:not(.away)').boundingBox();
  await p.touchscreen.tap(area.x + spot.x, area.y + spot.y);
}

try {
  const context = await browser.newContext(PHONE), page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${at}/play`);
  await page.waitForSelector('text=Saved on this device', { timeout: 30_000 });
  await shot(page, 'saved');
  await server.close();
  isOn = false;

  // Shikaku Quest: a hint, a board drawn by hand, the board of the day, and what is kept after a reload.
  if (has('quest')) {
    await page.goto(`${at}/play`); await page.click('a[href="/quest"]');
    await page.waitForSelector('.level'); await shot(page, 'quest-map');
    assert.equal(await page.locator('.level').count(), 108);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the map fits a phone');
    const solveBy = async (first) => {
      if (first) await page.click('#hint');
      const blocks = await page.evaluate(async () => (await import('/table/shikaku/rules.js')).solve(document.getElementById('board').inspect().puzzle));
      for (const x of blocks) {
        const { isPlaying, rects } = await page.evaluate(() => document.getElementById('board').inspect());
        if (!isPlaying) break;
        if (rects.some((y) => JSON.stringify(y) === JSON.stringify(x))) continue;
        const [a, b] = await page.evaluate(({ r0, c0, r1, c1 }) => { const el = document.getElementById('board'); return [el.pointOf(r0, c0), el.pointOf(r1, c1)]; }, x);
        await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 3 }); await page.mouse.up();
      }
      await page.waitForSelector('#won[open]');
    };
    await page.click('#next'); await solveBy(true);
    await page.waitForTimeout(1200); await shot(page, 'quest-won');
    assert.match(await page.textContent('#points'), /Hints/);
    assert.match(await page.textContent('#earned'), /^\+\d+ points/);
    const total = () => page.evaluate(() => JSON.parse(localStorage.getItem('progress')).points), first = await total();
    await page.click('#again'); await solveBy(false);
    assert.deepEqual([await page.isVisible('#earned'), await total()], [false, first], 'the same board brings points once');
    await page.click('#onward'); assert.match(await page.textContent('#name'), /^Zen Garden 2/);
    await page.click('#leave'); await page.click('.level >> nth=40'); await page.click('#hint'); await page.click('#hint'); await page.waitForTimeout(400); await shot(page, 'quest-board');
    // Back goes to the boards and not off the page. The board waits as it was left, also after the page was closed.
    await page.goBack(); await page.waitForSelector('#map:not([hidden])');
    assert.match(await page.getAttribute('.level >> nth=40', 'class'), /is-open/);
    await page.goto(`${at}/quest`); await page.click('.level >> nth=40');
    assert.equal(await page.evaluate(() => document.getElementById('board').inspect().rects.length), 2);
    // The number of cells is shown while the finger covers them.
    const [a, b] = await page.evaluate(() => { const el = document.getElementById('board'); return [el.pointOf(0, 0), el.pointOf(1, 1)]; });
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 3 });
    assert.equal(await page.textContent('#board .preview b'), '4'); await shot(page, 'quest-drag');
    await page.mouse.up();
    await page.click('#leave'); await page.click('#day'); await solveBy(false);
    assert.match(await page.textContent('#wonTitle'), /streak/);
    assert.ok(await total() >= first + 10);
    await page.goto(`${at}/quest`);
    await page.waitForSelector('.level.is-done');
    assert.match(await page.textContent('#dayText'), /comes tomorrow/);
    assert.match(await page.textContent('#total'), /^1 of 108/);
    await page.click('#endless'); assert.match(await page.textContent('#name'), /^Endless, board 1/);
    // The keys alone are enough: one block of one cell, then taken off again.
    await page.focus('#board'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Space'); await page.keyboard.press('Space');
    assert.equal(await page.evaluate(() => document.getElementById('board').inspect().rects.length), 1);
    await page.keyboard.press('Backspace');
    assert.equal(await page.evaluate(() => document.getElementById('board').inspect().rects.length), 0);
    console.log('quest: ok');
  }

  // Alone, every game, locked as with internet.
  for (const g of has('alone') ? games : []) {
    const from = Date.now();
    await enter(page, g.id, '#solo');
    await status(page, /^Playing$/);
    const [frame] = await inner(page);
    const inside = await frame.evaluate(async () => {
      const tries = { origin, rtc: typeof RTCPeerConnection, parent: 'reached', storage: 'reached', net: 'reached' };
      try { void top.document; } catch { tries.parent = 'blocked'; }
      try { void localStorage; } catch { tries.storage = 'blocked'; }
      try { await fetch(new URL('/web/games.json', document.baseURI)); } catch { tries.net = 'blocked'; }
      return tries;
    });
    assert.deepEqual(inside, { origin: 'null', rtc: 'undefined', parent: 'blocked', storage: 'blocked', net: 'blocked' }, g.id);
    await page.waitForTimeout(700);
    assert.match(await frame.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family).join()), /Gabarito/, `${g.id} has its letters without internet`);
    await shot(page, `alone-${g.id}`);
    await giveUp(page);
    console.log(g.id, 'alone', Date.now() - from, 'ms');
  }

  // Back in the middle of a game stays in it and says how to stop. After the game it goes to the list, and only then away.
  if (has('alone')) {
    await enter(page, 'checkers', '#solo');
    await status(page, /^Playing$/);
    for (let i = 0; i < 2; i++) {
      await page.waitForFunction(() => history.state?.guard);
      await page.goBack();
      await page.waitForSelector('text=Tap Give up to stop');
      assert.equal(await page.evaluate(() => document.body.dataset.screen), 'match');
    }
    await page.waitForFunction(() => history.state?.guard);
    await giveUp(page);
    await page.goBack();
    await page.waitForFunction(() => document.body.dataset.screen !== 'match');
    console.log('back: ok');
  }

  // Two people, one phone.
  const me = await page.evaluate(() => JSON.parse(localStorage.getItem('name')));
  if (has('together')) {
    await page.goto(`${at}/play/shikaku`);
    await page.waitForSelector('#solo');
    assert.equal(await page.isVisible('#together'), false);
  }
  for (const { id } of games.filter((g) => has('together') && !['shikaku', 'avioane', 'frog-bluff'].includes(g.id))) {
    await enter(page, id, '#together');
    await status(page, new RegExp(`^${me}, it is your turn`));
    assert.equal(await page.locator('iframe.game:not(.away)').count(), 1);
    if (id === 'checkers') {
      const [first, second] = await inner(page);
      await page.waitForTimeout(1500);
      await tap(page, first, 'board', 40);
      await tap(page, first, 'board', 33);
      await status(page, /^Player 2, it is your turn/);
      await page.waitForTimeout(1500);
      assert.equal(await second.evaluate(() => document.getElementById('whose').textContent), 'Your turn');
      await shot(page, 'together-checkers');
      await tap(page, second, 'board', 17);
      await tap(page, second, 'board', 24);
      await status(page, new RegExp(`^${me}, it is your turn`));
    } else await shot(page, `together-${id}`);
    await giveUp(page);
    assert.match(await page.textContent('#status'), /^Player 2 wins/);
    assert.equal(await page.isVisible('#earned'), false);
    console.log(id, 'together');
  }
  // Hidden fleets: nobody sees a sea while the phone changes hands.
  if (has('fleet')) {
    await enter(page, 'avioane', '#together');
    const handed = async (name) => {
      await page.waitForSelector(`text=Pass the phone to ${name}`, { timeout: 20_000 });
      assert.equal(await page.locator('iframe.game:not(.away)').count(), 0);
      if (name === 'Player 2') await shot(page, 'pass');
      await page.click('#coverGo');
      assert.equal(await page.locator('iframe.game:not(.away)').count(), 1);
    };
    await handed(me);
    const seas = await inner(page);
    await seas[0].click('#go');
    await handed('Player 2');
    await seas[1].click('#go');
    await handed(me);
    await page.waitForTimeout(2500);
    await tap(page, seas[0], 'theirs', 55);
    await page.waitForTimeout(900);
    await shot(page, 'together-avioane');
    await handed('Player 2');
    const views = await Promise.all(seas.map((f) => f.evaluate(() => { const { view, fleet } = document.getElementById('mine').inspect(); return { log: view.log, fleet }; })));
    assert.deepEqual(views[0].log, views[1].log);
    assert.equal(views[0].log[1].length, 1);
    assert.notDeepEqual(views[0].fleet, views[1].fleet);
    await giveUp(page);                                  // by the second player, so the owner of the phone has won
    assert.match(await page.textContent('#earned'), /^\+\d+ points .*Mission done: Play with another person/);
    await shot(page, 'together-points');
  }

  // The first page of the site leads to the games, and the arena is played against bots.
  if (has('arena')) {
    await page.goto(`${at}/`);
    await page.waitForSelector('#games li');
    assert.equal(new URL(page.url()).pathname, '/play');
    await page.click('[href="/live?game=chestnuts"]');
    await page.click('#enter .main');
    await page.waitForFunction(() => document.body.classList.contains('is-alone') && document.body.dataset.screen === 'game');
    await page.waitForTimeout(500);
    await shot(page, 'arena-lobby');
    assert.equal(await page.isVisible('#whatsapp'), false);
    await page.click('#start');
    await page.waitForFunction(() => /^2:[012]\d$/.test(document.getElementById('clock').textContent), null, { timeout: 60_000 });
    await shot(page, 'arena');
    await page.goto(`${at}/live?game=checkers`);
    await page.click('#enter .main');
    await page.waitForSelector('text=There is no internet');
  }

  assert.deepEqual(errors.filter((e) => !/Content.Security.Policy|connect-src|Failed to load resource|Fetch API|WebSocket|Refused|access control|Failed to read a named property|sandboxed|focus-without-user-activation/i.test(e)), []);
  console.log(`OFFLINE OK (${isWebkit ? 'webkit' : 'chrome'})`);
} finally {
  await browser.close();
  if (isOn) await server.close();
}
process.exit(process.exitCode ?? 0);
