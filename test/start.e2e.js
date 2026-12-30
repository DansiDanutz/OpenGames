/* From the tap on an invite in a chat to the first move, on a phone: node test/start.e2e.js */
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, devices } from 'playwright-core';
import { readLibrary } from '../app/library.js';
import { inviteLink } from '../app/shell/invite.js';
import { createLive } from '../live/server/index.js';
import { startMatchServer } from '../server/match-server.js';
import { createPlay, joinPages } from '../server/play.js';

const ROOT = path.join(import.meta.dirname, '..');
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit')), gemhold = games.find((g) => g.id === 'gemhold');
const live = await createLive({ games });
const server = await startMatchServer({ live, site: joinPages(live.pages, createPlay({ games })), limits: { opensPerMinute: 500 } });
const at = `http://127.0.0.1:${server.port}`;
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const PHONE = { ...devices['Pixel 7'], deviceScaleFactor: 1, locale: 'en-US' }, errors = [];
/* What the browser inside a chat app says it is, and what it lacks. */
const IN_CHAT = {
  android: { ...PHONE, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36' },
  iphone: { ...devices['iPhone 13'], deviceScaleFactor: 1, locale: 'ro-RO', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' },
};
const without = (...names) => names.map((name) => `delete globalThis.${name};`).join('') + 'delete Navigator.prototype.serviceWorker;';
async function open(context, where, script = '') {
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  if (script) await page.addInitScript(script);
  await page.goto(at + where);
  return page;
}
const visit = async (device, where, script) => open(await browser.newContext(device), where, script);
const playing = (...pages) => Promise.all(pages.map((page) => page.waitForFunction(() => document.body.dataset.screen === 'match' && /^(Playing|Joacă|Se joacă)/.test(document.getElementById('status').innerText), null, { timeout: 30_000 })));
async function host() {
  const page = await visit(PHONE, '/play/gemhold');
  await page.waitForFunction(() => /^[A-Z2-9]{8}$/.test(document.getElementById('code').textContent));
  const link = new URL(inviteLink({ game: gemhold, code: await page.textContent('#code'), server: 'https://x.example', terms: { rounds: 1, ranked: true }, name: 'Ann' }));
  return { page, link: link.pathname + link.hash };
}
const step = (text) => console.log(`ok  ${text}`);

try {
  {
    // The code of the page is held back, as on a slow line.
    const { page: ann, link } = await host(), context = await browser.newContext(PHONE);
    let letGo;
    const held = new Promise((r) => { letGo = r; });
    await context.route('**/app/shell/shell.js', async (route) => { await held; await route.continue(); });
    const bob = await context.newPage();
    bob.on('pageerror', (e) => errors.push(e.message));
    await bob.goto(at + link, { waitUntil: 'commit' });
    await bob.waitForSelector('#invitedYes', { state: 'visible' });
    assert.equal(await bob.isVisible('#library'), false);
    assert.equal(await bob.innerText('#invitedTitle'), gemhold.name);
    await bob.tap('#invitedYes');
    assert.equal(await bob.innerText('#invitedYes'), 'Connecting');
    letGo();
    await bob.waitForSelector('#termsYes', { state: 'visible' });      // the rules were not there to read yet
    await bob.tap('#termsYes');
    await playing(ann, bob);
    step('the invite is there before the code, and an early tap counts');

    // Closed in the middle, and the same invite tapped again.
    const again = await open(context, link);
    await bob.close();
    await again.tap('#invitedYes');
    await again.waitForSelector('#again', { state: 'visible', timeout: 20_000 });
    await ann.waitForSelector('#again', { state: 'visible', timeout: 20_000 });
    await again.tap('#again');
    await ann.tap('#again');
    await playing(ann, again);
    step('the same invite leads back to the friend');
    await again.tap('#leave');
    await again.waitForSelector('#leave:has-text("Back to games")');
    await again.tap('#leave');
    const third = await open(context, link);
    await third.tap('#invitedYes');
    await third.waitForFunction(() => /no longer open/.test(document.getElementById('roomText').textContent));
    step('a seat that was given up is gone');
    await context.close(); await ann.context().close();
  }
  {
    // The game is fetched while the friend reads, and only once.
    const { page: ann, link } = await host(), bob = await visit(PHONE, link), asked = [];
    await bob.waitForSelector('iframe.game.away', { state: 'attached' });
    assert.equal(await bob.innerText('#invitedText'), 'Ann invites you to play.');
    assert.equal(await bob.isVisible('iframe.game'), false);
    await bob.waitForTimeout(1500);
    bob.on('request', (r) => asked.push(new URL(r.url()).pathname));
    await bob.tap('#invitedYes');
    await playing(ann, bob);
    assert.deepEqual(asked.filter((p) => p.startsWith('/table/')), []);
    assert.equal(await bob.locator('iframe.game').count(), 1);
    assert.ok((await bob.locator('iframe.game').boundingBox()).x >= 0);
    await ann.context().close(); await bob.context().close();
    const { page: cleo, link: other } = await host(), dan = await visit(PHONE, other);
    await dan.waitForSelector('iframe.game.away', { state: 'attached' });
    await dan.tap('#invitedNo');
    assert.equal(await dan.locator('iframe.game').count(), 0);
    assert.equal(await dan.isVisible('#library'), true);
    await dan.context().close(); await cleo.context().close();
    step('the game is fetched ahead, once, and not kept after Not now');
  }
  {
    // Another language, or the page loaded again: the invite is still there, until it is answered.
    const { page: ann, link } = await host(), bob = await visit(PHONE, link);
    await bob.locator('[data-language]', { hasText: 'RO' }).tap();
    await bob.waitForFunction(() => document.documentElement.lang === 'ro' && document.getElementById('invitedText').innerText === 'Ann te invită la joacă.');
    await bob.reload();
    await bob.tap('#invitedYes');
    await playing(ann, bob);
    assert.equal(new URL(bob.url()).pathname + new URL(bob.url()).hash, '/play');
    await ann.context().close(); await bob.context().close();
    step('the other language keeps the invite');
  }
  {
    // The first request for the list of games never comes back, as when a phone changes networks: it is asked for again.
    const { page: ann, link } = await host(), context = await browser.newContext(PHONE);
    let requests = 0;
    await context.route('**/web/games.json', (route) => (++requests === 1 ? undefined : route.continue()));
    const bob = await open(context, link);
    await bob.tap('#invitedYes');
    await bob.waitForSelector('#termsYes', { state: 'visible', timeout: 20_000 });
    await bob.tap('#termsYes');
    await playing(ann, bob);
    assert.equal(requests, 2);
    await ann.context().close(); await context.close();
    step('a request that never comes back does not hold the invite');
  }
  for (const [name, device] of Object.entries(IN_CHAT)) {
    const { page: ann, link } = await host(), bob = await visit(device, link, without('RTCPeerConnection', 'webkitRTCPeerConnection', 'Notification', 'PushManager'));
    await bob.tap('#invitedYes');
    await playing(ann, bob);
    await ann.context().close(); await bob.context().close();
    step(`the browser inside a chat app, ${name}`);
  }
  {
    const { page: ann, link } = await host(), bob = await visit(PHONE, link, 'crypto.subtle.generateKey = async () => { throw new DOMException("no", "NotSupportedError"); };');
    await bob.tap('#invitedYes');
    await bob.waitForFunction(() => /too old/.test(document.getElementById('notice').textContent));
    await ann.context().close(); await bob.context().close();
    step('a browser that is too old says so');
  }
  {
    const ann = await visit(PHONE, '/live?game=gemhold');
    await ann.fill('#name', 'Ann');
    await ann.tap('#enter .main');
    await ann.waitForFunction(() => /\/live\/[A-Z0-9]{6}\/gemhold$/.test(location.pathname));
    assert.equal(await ann.locator('#table iframe').count(), 0, 'a host alone fetches nothing yet');
    const link = await ann.evaluate(() => location.pathname), bob = await visit(PHONE, link), asked = [];
    assert.equal(await bob.innerText('#home .invited'), 'Ann invites you to play.');
    await bob.waitForSelector('#table.is-ahead iframe', { state: 'attached' });
    await bob.fill('#name', 'Bob');
    await bob.waitForTimeout(1200);
    assert.equal(await bob.evaluate(() => document.activeElement.id), 'name', 'the game takes no focus');
    await bob.tap('#enter .main');
    await bob.waitForSelector('body.panel-open.is-guest #start:visible');
    assert.equal(await bob.isVisible('#game'), false, 'settings a guest cannot change');
    await ann.waitForSelector('#table.is-ahead iframe', { state: 'attached' });
    bob.on('request', (r) => asked.push(new URL(r.url()).pathname));
    await bob.tap('#start');
    for (const page of [ann, bob]) {
      await page.waitForSelector('#table:not(.is-ahead) iframe');
      assert.ok((await page.locator('#table iframe').boundingBox()).x >= 0);
      const frame = await (await page.$('#table iframe')).contentFrame();
      await frame.waitForFunction(() => /turn|Ann|Bob/i.test(document.body.innerText));
    }
    assert.deepEqual(asked.filter((p) => p.startsWith('/live/table/')), []);
    // Stopped in the middle, the next round gets a fresh page.
    await ann.tap('#menu'); await ann.evaluate(() => { const stop = document.getElementById('stop'); stop.click(); stop.click(); });
    await bob.waitForSelector('body.panel-open #start:visible');
    await bob.tap('#start');
    await bob.waitForSelector('#table:not(.is-ahead) iframe');
    await (await (await bob.$('#table iframe')).contentFrame()).waitForFunction(() => /turn|Ann|Bob/i.test(document.body.innerText));
    step('a live room: who invites, one button, and the game is there');
  }
  assert.deepEqual(errors, []);
  console.log('Invites start fast.');
} catch (error) {
  console.error(error, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
