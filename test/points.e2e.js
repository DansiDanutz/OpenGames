/* Points and the missions of the day in a browser, alone, with a friend and in a live room: node test/points.e2e.js [webkit] */
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, webkit, devices } from 'playwright-core';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { startMatchServer } from '../server/match-server.js';
import { createPlay, joinPages } from '../server/play.js';

const ROOT = path.join(import.meta.dirname, '..'), isWebkit = process.argv[2] === 'webkit';
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
const live = await createLive({ games });
const server = await startMatchServer({ live, site: joinPages(live.pages, createPlay({ games })) });
const at = `http://127.0.0.1:${server.port}`;
const browser = await (isWebkit ? webkit.launch() : chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] }));
const PHONE = { ...devices[isWebkit ? 'iPhone 13' : 'Pixel 7'], deviceScaleFactor: 1 }, DESKTOP = { viewport: { width: 1280, height: 800 } };
/* A day whose missions are: 2 different games, Shikaku, 2 wins. */
const NOON = new Date(2027, 0, 1, 12);
const day = () => Date.UTC(NOON.getFullYear(), NOON.getMonth(), NOON.getDate()) / 864e5;
while (!(day() % 2 && day() % 3 && day() % games.length === games.map((g) => g.id).sort().indexOf('shikaku'))) NOON.setDate(NOON.getDate() + 1);
const errors = [];
async function open(device, url, name) {
  const page = await (await browser.newContext(device)).newPage();
  await page.clock.setSystemTime(NOON);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(at + url);
  if (name) { await page.fill('#name', name); await page.locator('#name').blur(); }
  return page;
}
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `points-${isWebkit ? 'ios' : 'chrome'}-${name}.png`) });
const fits = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing is wider than the screen');
const missions = (page) => page.$$eval('#missions li', (all) => all.map((li) => `${li.querySelector('.what').firstChild.data}${li.className ? ', done' : ''}`));
/* Every block of the board, drawn as a finger draws it. */
const solve = (page, where) => page.frames().find((f) => f.url().includes(where)).evaluate(async () => {
  const { solve: all } = await import('./rules.js'), b = document.getElementById('board');
  b.setPointerCapture = () => {};
  for (const x of all(b.inspect().puzzle)) for (const [type, r, c] of [['pointerdown', x.r0, x.c0], ['pointermove', x.r1, x.c1], ['pointerup', x.r1, x.c1]]) { const p = b.pointOf(r, c); b.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, buttons: 1, clientX: p.x, clientY: p.y })); }
});
const playing = (page) => page.waitForFunction(() => document.getElementById('status').textContent === 'Playing', null, { timeout: 20_000 });
const step = (text) => console.log(`ok  ${text}`);

try {
  for (const [kind, device] of [['desktop', DESKTOP], ['phone', PHONE]]) {
    const page = await open(device, '/play');
    await page.waitForSelector('#missions li');
    assert.deepEqual(await missions(page), ['Play 2 different games', 'Play Shikaku', 'Win 2 games', 'Play with another person']);
    const order = () => page.evaluate(() => (document.getElementById('games').compareDocumentPosition(document.getElementById('today')) & 4 ? 'games first' : 'missions first'));
    assert.equal(await order(), 'games first', 'a newcomer sees the games first');
    await fits(page);
    await shot(page, `${kind}-start`);
    // Giving up brings nothing.
    await page.click('#missions button');
    await page.waitForSelector('#room:not([hidden])');
    assert.equal(await page.textContent('#roomTitle'), 'Shikaku');
    await page.click('#solo');
    await playing(page);
    await page.click('#leave');
    await page.waitForFunction(() => document.getElementById('leave').textContent === 'Back to games');
    assert.equal(await page.isHidden('#earned'), true);
    // A win: 10 for the game, 5 for the day, 20 for the mission.
    await page.click('#again');
    await playing(page);
    await solve(page, '/table/shikaku/');
    await page.waitForSelector('#earned:not([hidden])');
    assert.equal(await page.textContent('#earned'), '+35 points Mission done: Play Shikaku.');
    await page.waitForTimeout(500);
    const [line, table] = await Promise.all([page.locator('#earned').boundingBox(), page.locator('iframe.game').boundingBox()]);
    assert.ok(line.y + line.height <= table.y + 1, 'the game does not cover the points');
    await shot(page, `${kind}-won`);
    await page.click('#leave');
    assert.deepEqual(await missions(page), ['Play 2 different games', 'Play Shikaku, done', 'Win 2 games', 'Play with another person']);
    assert.match(await page.textContent('#levelText'), /^35 points\. 65 more to level 2\.$/);
    assert.equal(await order(), 'missions first');
    await page.locator('#library').evaluate((x) => x.scrollTo(0, 0));
    await shot(page, `${kind}-after`);
    // The next day, on the same page.
    await page.clock.setSystemTime(new Date(NOON.getTime() + 864e5));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.equal((await missions(page)).some((m) => m.endsWith('done')), false);
    assert.match(await page.textContent('#streak'), /^1 day\. Play today to make it 2\.$/);
    await page.context().close();
    step(`${kind}: missions, a win, and the next day`);
  }
  // Two people, each on a phone, and then a live room in the same browser.
  const ann = await open(PHONE, '/play/shikaku'), bob = await open(PHONE, '/play');
  await ann.waitForFunction(() => /^[A-Z2-9]{8}$/.test(document.getElementById('code').textContent));
  await bob.waitForSelector('#games li');
  await bob.locator('#games li').filter({ hasText: 'Shikaku' }).getByText('Play', { exact: true }).click();
  await bob.fill('#joinCode', await ann.textContent('#code'));
  await bob.click('#joinForm button');
  await bob.click('#termsYes', { timeout: 20_000 });
  for (const p of [ann, bob]) await playing(p);
  await solve(ann, '/table/shikaku/');
  await ann.waitForSelector('#earned:not([hidden])');
  // 25 + 5 + 20 for the mission + 30 for the friend. Bob never moved, so nothing came in for him.
  assert.equal(await ann.textContent('#earned'), '+80 points Mission done: Play Shikaku. Mission done: Play with another person.');
  await bob.waitForSelector('text=You lose');
  assert.equal(await bob.isHidden('#earned'), true);
  await shot(ann, 'phone-friend');
  step('two people: the bonus for playing together');
  await ann.click('#leave');
  await ann.goto(`${at}/live?game=shikaku`);
  await ann.click('#enter .main');
  await ann.waitForSelector('body.panel-open');
  await ann.click('#start');
  await ann.waitForSelector('#table iframe');
  const frame = await (await ann.$('#table iframe')).contentFrame();
  await frame.waitForFunction(() => document.getElementById('board')?.inspect?.()?.puzzle?.length > 0);
  await solve(ann, '/live/table/shikaku/');
  await ann.waitForSelector('#result.is-on');
  // 10 against bots and 20 for the second win of the day; the points of /play go on.
  assert.equal(await ann.textContent('#earned'), '+30 points Level 2: Player! Mission done: Win 2 games.');
  await ann.waitForTimeout(400);
  await shot(ann, 'phone-live');
  await ann.goto(`${at}/play`);
  await ann.waitForSelector('#missions li');
  assert.match(await ann.textContent('#levelText'), /^110 points\./);
  step('a live room counts for the same points');
  assert.deepEqual(errors, []);
  console.log('Points and missions work.');
} catch (error) {
  console.error(error, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
