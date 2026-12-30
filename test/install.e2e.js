/* The card that offers the app to somebody who came by an invite, after a match: node test/install.e2e.js [webkit] [play|live] */
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, webkit, devices } from 'playwright-core';
import { readLibrary } from '../app/library.js';
import { inviteLink } from '../app/shell/invite.js';
import { createLive } from '../live/server/index.js';
import { createLeaderboard } from '../server/leaderboard.js';
import { startMatchServer } from '../server/match-server.js';
import { createOffline } from '../server/offline.js';
import { createPlay, joinPages } from '../server/play.js';

const ROOT = path.join(import.meta.dirname, '..'), isWebkit = process.argv.includes('webkit');
const has = (part) => !['play', 'live'].some((p) => p !== part && process.argv.includes(p));   // one part alone, to save time
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit')), checkers = games.find((g) => g.id === 'checkers');
const leaderboard = createLeaderboard({ file: ':memory:', library: games.map((g) => ({ ...g, rulesPath: path.join(g.dir, g.rules) })) });
const live = await createLive({ games, ranks: leaderboard.live });
const play = createPlay({ games });
const server = await startMatchServer({ live, leaderboard, site: joinPages(live.pages, play, createOffline({ play, live: live.pages })), limits: { rankSameAddress: true, pagesPerMinute: 5000 } });
const at = `http://127.0.0.1:${server.port}`;
const browser = await (isWebkit ? webkit.launch() : chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] }));
const IPHONE = { ...devices['iPhone 13'], deviceScaleFactor: 1 }, ANDROID = { ...devices['Pixel 7'], deviceScaleFactor: 1 }, SMALL = { ...IPHONE, viewport: { width: 320, height: 568 } }, DESKTOP = { viewport: { width: 1280, height: 800 } };
const errors = [], CARD = '#getApp';
async function open(device, where, more = {}) {
  const page = await (await browser.newContext({ locale: 'en-US', reducedMotion: 'reduce', ...device, ...more })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { globalThis.lines = []; const Real = globalThis.WebSocket; globalThis.WebSocket = class extends Real { constructor(...x) { super(...x); globalThis.lines.push(this); } }; });
  // Android's own question is Chrome's; Safari's engine stands in for the rest of that phone.
  if (isWebkit && /Android/.test(device.userAgent)) await page.addInitScript(() => { globalThis.onbeforeinstallprompt = null; });
  await page.goto(at + where);
  return page;
}
const shot = (page, name) => process.env.SHOTS && page.waitForTimeout(500).then(() => page.screenshot({ path: path.join(process.env.SHOTS, `install-${name}.png`) }));
/* What Chrome on Android does when a site can be installed. The test answers for the person. */
const canInstall = (page, outcome) => page.evaluate((said) => {
  dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => { globalThis.prompted = (globalThis.prompted ?? 0) + 1; }, userChoice: Promise.resolve({ outcome: said }) }));
}, outcome);
const playing = (page) => page.waitForFunction(() => document.body.dataset.screen === 'match' && document.getElementById('status').textContent === 'Playing', null, { timeout: 30_000 });
const over = (page) => page.waitForFunction(() => /^(You|Ai) /.test(document.getElementById('status').textContent), null, { timeout: 20_000 });
/* Chrome gives a tap in the first moment to the frame of the game below, so the test waits until the card stands still. */
const shown = async (page) => { await page.waitForSelector(CARD); await page.waitForTimeout(600); };
const isClear = (page, ...ids) => page.evaluate((all) => {
  const card = document.getElementById('getApp').getBoundingClientRect();
  return card.left >= 0 && card.right <= innerWidth && card.top >= 0 && card.bottom <= innerHeight && all.every((id) => { const e = document.getElementById(id), b = e.getBoundingClientRect(); return !b.height || b.bottom <= card.top; });
}, ids);
const host = await open(DESKTOP, '/play');
async function match(device, more) {
  await host.locator('#games li').filter({ hasText: 'Checkers' }).getByText('Play', { exact: true }).click();
  await host.waitForFunction(() => /^[A-Z2-9]{8}$/.test(document.getElementById('code').textContent) && !document.getElementById('share').hidden);
  const terms = await host.evaluate(() => JSON.parse(localStorage.getItem('terms:checkers')));
  const link = new URL(inviteLink({ game: checkers, code: await host.textContent('#code'), server: 'https://x.example', terms, name: 'Ann' }));
  const guest = await open(device, link.pathname + link.hash, more);
  await guest.click('#invitedYes');
  await Promise.all([playing(host), playing(guest)]);
  return guest;
}
/* Nothing may be asked, also after a while. */
const isQuiet = async (page) => { await page.waitForTimeout(2600); assert.equal(await page.locator(CARD).count(), 0); };
const goHome = async (page) => { await page.waitForSelector('#leave:has-text("Back to games")'); await page.click('#leave'); };

try {
  if (has('play')) {
    // Android: the browser's own question is one tap away, and only after the match.
    const bob = await match(ANDROID);
    await canInstall(bob, 'accepted');
    assert.equal(await bob.locator(CARD).count(), 0);
    await host.click('#leave');
    await Promise.all([over(host), over(bob)]);
    await shown(bob);
    assert.ok(await isClear(bob, 'status', 'again', 'after', 'earned'), 'the result and the buttons stay in sight');
    await shot(bob, 'android');
    await isQuiet(host);                                    // whoever sent the invite is not asked
    // A rematch comes first, and the next end asks again.
    await host.click('#again');
    await bob.click('#again');
    await Promise.all([playing(host), playing(bob)]);
    assert.equal(await bob.locator(CARD).count(), 0);
    await bob.click('#leave');
    await over(bob);
    await shown(bob);
    await bob.click(`${CARD} .yes`);
    await bob.waitForSelector('text=Done. You find OpenGames');
    assert.equal(await bob.evaluate(() => globalThis.prompted), 1);
    await bob.waitForSelector(CARD, { state: 'detached', timeout: 10_000 });
    await goHome(host);
    await bob.context().close();
    console.log('ok  Android: asked after the match, installed with one tap');

    // The browser offers it late, and the person says no in the browser's own question.
    const dan = await match(ANDROID);
    await dan.click('#leave');
    await over(dan);
    await isQuiet(dan);
    await canInstall(dan, 'dismissed');
    await shown(dan);
    await dan.click(`${CARD} .yes`);
    await dan.waitForSelector(CARD, { state: 'detached', timeout: 8000 });
    await goHome(host);
    await dan.context().close();
    console.log('ok  Android: a late offer is taken up');

    // An iPhone has no such question, so the card says how. Not now is for a week.
    for (const [name, device, more] of [['iphone', IPHONE, {}], ['iphone-small', SMALL, {}], ['iphone-ro', IPHONE, { locale: 'ro-RO' }]]) {
      const eve = await match(device, more);
      await eve.click('#leave');
      await over(eve);
      await shown(eve);
      // The screen is low, so the board and the way to report somebody stay in sight until the steps are asked for.
      assert.equal(await eve.locator(`${CARD} li:visible`).count(), 0);
      assert.ok(await isClear(eve, 'status', 'again', 'after', 'personOpen'), `${name}: the buttons stay in sight`);
      await shot(eve, `${name}-brief`);
      await eve.click(`${CARD} .yes:visible`);
      assert.equal(await eve.locator(`${CARD} li:visible`).count(), 3);
      if (more.locale) assert.match(await eve.innerText(CARD), /Pune OpenGames pe telefonul tău[\s\S]*Partajare[\s\S]*Nu acum/);
      await shot(eve, name);
      await eve.click(`${CARD} .choice button`);
      assert.equal(await eve.locator(CARD).count(), 0);
      if (name === 'iphone') {
        await host.click('#again');
        await eve.click('#again');
        await Promise.all([playing(host), playing(eve)]);
        await eve.click('#leave');
        await over(eve);
        await isQuiet(eve);
      }
      await goHome(host);
      await eve.context().close();
    }
    console.log('ok  iPhone: the steps, in both languages, and quiet after Not now');
  }

  if (has('live')) {
    // A live room: the next round starts by itself, so the card is short, and goes when the round begins.
    const ann = await open(DESKTOP, '/live?game=checkers');
    const enter = async (page, name) => { await page.fill('#name', name); await page.click('#enter .main'); await page.waitForSelector('body[data-screen=game]'); };
    await enter(ann, 'Ann');
    await ann.waitForFunction(() => /\/live\/[A-Z0-9]{6}\/checkers$/.test(location.pathname));
    const guest = await open(SMALL, new URL(ann.url()).pathname);
    await enter(guest, 'Bob');
    await guest.waitForFunction(() => document.querySelectorAll('#seats b').length > 1);
    await ann.waitForFunction(() => /Bob/.test(document.getElementById('seats').textContent));
    assert.equal(await guest.evaluate(() => sessionStorage.getItem('invited')), 'yes');
    assert.equal(await ann.evaluate(() => sessionStorage.getItem('invited')), null);
    if (!(await ann.locator('body.panel-open').count())) await ann.click('#menu');
    await ann.click('#start');
    const table = async (page) => (await (await page.waitForSelector('#table iframe', { timeout: 20_000 })).contentFrame());
    await table(guest);
    // The end of a round, as the server tells it to somebody who has played.
    const hear = (page, message) => page.evaluate((m) => globalThis.lines.at(-1).dispatchEvent(new MessageEvent('message', { data: JSON.stringify(m) })), message);
    const end = { t: 'end', w: 0, columns: [], wins: [1, 0, 0, 0, 0, 0], own: {}, id: 'x', played: true, people: 1, rank: null };
    for (const page of [ann, guest]) await hear(page, end);
    await shown(guest);
    await ann.waitForSelector('#result.is-on');
    assert.equal(await ann.locator(CARD).count(), 0);
    assert.equal(await guest.locator(`${CARD} li:visible`).count(), 0);
    await shot(guest, 'live');
    assert.ok(await isClear(guest, 'result'), 'the result stays in sight');
    const round = { t: 'round', round: 99, game: 'checkers', me: -1, players: ['Ann', 'Bob'] };
    await hear(guest, round);
    await guest.waitForSelector(CARD, { state: 'detached' });
    // Whoever is reading the steps keeps them.
    await hear(guest, { ...end, id: 'y' });
    await shown(guest);
    await guest.click('text=Show me how');
    await shot(guest, 'live-steps');
    await hear(guest, round);
    assert.equal(await guest.locator(`${CARD} li:visible`).count(), 3);
    await hear(guest, { ...end, id: 'w' });
    await guest.waitForTimeout(1500);
    assert.equal(await guest.locator(`${CARD} li:visible`).count(), 3, 'also when that round ends');
    await guest.click('text=It is on my phone now');
    await hear(guest, { ...end, id: 'z' });
    await isQuiet(guest);
    console.log('ok  a live room: a short card with the result, only for who came by the link');

    // Installed from a room, the app saves the games although /play was never open.
    const saves = () => guest.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).some((r) => (r.active ?? r.waiting ?? r.installing)?.scriptURL.endsWith('/sw.js')));
    assert.equal(await saves(), false);
    await guest.evaluate(() => dispatchEvent(new Event('appinstalled')));
    for (let i = 0; i < 50 && !(await saves()); i++) await guest.waitForTimeout(100);
    assert.equal(await saves(), true);

    // The page of a room can be installed as well.
    if (!isWebkit) {
      const line = await guest.context().newCDPSession(guest);
      const { installabilityErrors } = await line.send('Page.getInstallabilityErrors');
      assert.deepEqual(installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito'), []);
      const { url } = await line.send('Page.getAppManifest');
      assert.match(url, /\/web\/manifest\.json$/);
    }
  }
  assert.deepEqual(errors, []);
  console.log(`INSTALL OK (${isWebkit ? 'webkit' : 'chrome'})`);
} finally {
  await browser.close();
  await server.close();
  leaderboard.close();
}
