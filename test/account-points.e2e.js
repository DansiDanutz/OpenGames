/* Points that follow an account, on a phone and a computer: node test/account-points.e2e.js [webkit] */
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, webkit, devices } from 'playwright-core';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { createAccounts } from '../server/accounts.js';
import { startMatchServer } from '../server/match-server.js';
import { createOffline } from '../server/offline.js';
import { createPlay, joinPages } from '../server/play.js';
import { createSite } from '../server/site.js';

const ROOT = path.join(import.meta.dirname, '..'), isWebkit = process.argv[2] === 'webkit';
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit')), box = [];
let at = '';
const accounts = createAccounts({ file: ':memory:', host: () => new URL(at).host, games, mail: async (m) => { box.push(m); } });
const live = await createLive({ games }), play = createPlay({ games });
const server = await startMatchServer({ live, accounts, site: joinPages(live.pages, createSite({ games, contact: 'privacy@example.org', ways: accounts.ways }), play, createOffline({ play, live: live.pages })) });
at = `http://127.0.0.1:${server.port}`;
const browser = await (isWebkit ? webkit.launch() : chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] }));
const errors = [];
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `account-points-${name}.png`) });
async function open(device) {
  const page = await (await browser.newContext(device)).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${at}/play`);
  await page.waitForSelector('#account:not([hidden])');
  return page;
}
const points = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('progress') ?? '{"points":0}').points);
const waiting = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('progress:account'))?.waiting.length);
const shows = (page, n) => page.waitForFunction((x) => document.getElementById('levelText').textContent.startsWith(`${x} points.`), n);
const told = (page) => page.waitForFunction(() => JSON.parse(localStorage.getItem('progress:account'))?.waiting.length === 0);
/* A whole game of Shikaku against the computer, solved at once. */
async function win(page) {
  await page.getByRole('button', { name: 'Play Shikaku', exact: true }).click();
  await page.click('#solo');
  await page.waitForFunction(() => document.getElementById('status').textContent === 'Playing', null, { timeout: 20_000 });
  // Without internet the game is one page inside web/frame.html.
  let frame;
  for (let i = 0; i < 100 && !frame; i++) {
    for (const f of page.frames().slice(1)) if (await f.evaluate(() => !!document.getElementById('board')?.inspect?.()?.puzzle?.length).catch(() => false)) frame = f;
    if (!frame) await page.waitForTimeout(100);
  }
  const rules = await import('../games/shikaku/rules.js');
  const blocks = rules.solve(await frame.evaluate(() => document.getElementById('board').inspect().puzzle));
  await frame.evaluate((all) => {
    const b = document.getElementById('board');
    b.setPointerCapture = () => {};
    for (const x of all) for (const [type, r, c] of [['pointerdown', x.r0, x.c0], ['pointermove', x.r1, x.c1], ['pointerup', x.r1, x.c1]]) { const p = b.pointOf(r, c); b.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, buttons: 1, clientX: p.x, clientY: p.y })); }
  }, blocks);
  await page.waitForSelector('#earned:not([hidden])');
}
async function enter(page) {
  await page.click('#account');
  await page.fill('#emailInput', 'ann@example.org');
  await page.click('#step-email button');
  await page.waitForSelector('#step-code:not([hidden])');
  await page.fill('#codeInput', box.at(-1).code);
  await page.click('#step-code .go');
  await page.waitForSelector('text=Signed in as ann@example.org');
  await told(page);
  await page.click('#signinBack');
}
const step = (text) => console.log(`ok  ${text}`);

try {
  const phone = await open({ ...devices[isWebkit ? 'iPhone 13' : 'Pixel 7'], deviceScaleFactor: 1 }), computer = await open({ viewport: { width: 1280, height: 800 } });
  assert.match(await phone.textContent('#pointsWhere'), /stay on this device\. Sign in/);
  await win(phone);
  await phone.click('#leave');
  const guest = await points(phone);
  assert.ok(guest >= 15);
  assert.equal(await waiting(phone), undefined);
  step('a guest keeps the points on the device');
  await enter(phone);
  await shows(phone, guest);
  assert.match(await phone.textContent('#pointsWhere'), /follow your account/);
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await enter(computer);
  await shows(computer, guest);
  assert.equal(await computer.textContent('#streak'), await phone.textContent('#streak'));
  assert.equal(await computer.textContent('#missions'), await phone.textContent('#missions'));
  await computer.locator('#today').scrollIntoViewIfNeeded();
  await shot(computer, 'computer');
  await phone.locator('#today').scrollIntoViewIfNeeded();
  await shot(phone, 'phone');
  step('signing in brings them to the computer, with the missions and the days');
  await win(computer);
  await told(computer);
  await computer.click('#leave');
  await phone.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await shows(phone, await points(computer));
  step('a game on the computer shows on the phone');
  if (!isWebkit) {                                       // WebKit here cannot be put offline with a worker
    await phone.evaluate(() => navigator.serviceWorker.ready);
    await phone.context().setOffline(true);
    const before = await points(phone);
    await win(phone);
    await phone.click('#leave');
    const after = await points(phone);
    assert.ok(after > before);
    assert.equal(await waiting(phone), 1);
    await phone.context().setOffline(false);
    await told(phone);
    assert.equal(await points(phone), after);
    await computer.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await shows(computer, after);
    step('a game without internet counts later, once');
  }
  // Shikaku Quest and the live rooms have no shell, and tell the server themselves.
  for (const where of ['/quest', '/live']) {
    const now = await points(phone);
    await phone.goto(at + where);
    await phone.evaluate(async () => { const { earn } = await import('/app/shell/points.js'); earn({ game: 'shikaku', outcome: 'loss' }, []); });
    await told(phone);
    assert.ok(await points(phone) >= now + 3);
  }
  await computer.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await shows(computer, await points(phone));
  step('Shikaku Quest and live rooms count for the account');
  const had = await points(computer);
  await computer.click('#account');
  await computer.click('#accountLeave');
  await computer.waitForSelector('text=Your points are safe in your account');
  assert.equal(await points(computer), 0);
  await computer.click('#signinBack');
  await enter(computer);
  await shows(computer, had);
  step('signing out and in again doubles nothing');
  await computer.click('#account');
  await computer.click('#accountRemove');
  await computer.click('#accountRemove');
  await computer.waitForSelector('text=Your account is deleted');
  assert.equal(await points(computer), had);
  await phone.goto(`${at}/play`);
  await shows(phone, 0);
  step('a deleted account leaves the points on that device only');
  await phone.goto(`${at}/privacy`);
  assert.match(await phone.textContent('main, body'), /for the last two weeks, how many games you played/);
  await shot(phone, 'privacy');
  assert.deepEqual(errors, []);
  console.log('Points follow the account.');
} catch (error) {
  console.error(error, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
  accounts.close();
}
