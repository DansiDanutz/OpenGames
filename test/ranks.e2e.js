/* The leaderboards of all games and of the daily missions, on a phone and a computer: node test/ranks.e2e.js */
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, devices } from 'playwright-core';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { createAccounts } from '../server/accounts.js';
import { inLanguages } from '../server/lang.js';
import { createLeaderboard } from '../server/leaderboard.js';
import { startMatchServer } from '../server/match-server.js';
import { createPlay, joinPages } from '../server/play.js';
import { createSite } from '../server/site.js';

const ROOT = path.join(import.meta.dirname, '..'), games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit')), box = [];
let at = '';
const accounts = createAccounts({ file: ':memory:', host: () => new URL(at).host, games, mail: async (m) => { box.push(m); }, moved: (m) => leaderboard.move(m) });
const leaderboard = createLeaderboard({ file: ':memory:', library: [], owner: accounts.owner, limits: { rankSameAddress: true } });
const live = await createLive({ games }), play = createPlay({ games });
const server = await startMatchServer({ live, accounts, leaderboard, limits: { pagesPerMinute: 5000 }, site: joinPages(live.pages, inLanguages(createSite({ games, contact: 'privacy@example.org', ways: accounts.ways, overall: leaderboard.overall, missions: accounts.missions })), play) });
at = `http://127.0.0.1:${server.port}`;
const people = ['Ioana', 'Play', 'Radu the Unbeatable 1234', 'fuck you', 'Elena', 'Zoe'].map((name, i) => ({ slot: i, name, pub: String(i).repeat(64), address: '' }));
let round = 0;
const beat = (game, a, b) => leaderboard.live.finish({ round: `${++round}`, game, people: [people[a], people[b]], winner: 0 });
for (const [game, a, b] of [['shikaku', 0, 1], ['tintar', 0, 2], ['chestnuts', 0, 3], ['checkers', 1, 2], ['gemhold', 1, 4], ['flipside', 2, 5], ['shikaku', 3, 4]]) beat(game, a, b);

const browser = await chromium.launch({ channel: 'chrome' }), errors = [];
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
async function open(where, device) {
  const page = await (await browser.newContext(device)).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(at + where);
  return page;
}
const text = (page, id) => page.locator(id).innerText();
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('main')].every((m) => m.scrollWidth <= m.clientWidth));
const small = { ...devices['iPhone SE'], defaultBrowserType: undefined }, phone = devices['Pixel 7'], wide = { viewport: { width: 1280, height: 800 } };
try {
  for (const [name, device] of Object.entries({ small, phone, wide })) {
    const site = await open('/', device);
    await site.locator('.ranks').scrollIntoViewIfNeeded();
    assert.equal(await site.locator('.ranks tbody tr').count(), 5);
    assert.ok(await fits(site), `${name}: first page`);
    await shot(site, `home-${name}`);
    await site.getByRole('link', { name: 'Leaderboard', exact: true }).click();
    assert.match(await site.innerText('main'), /All players[\s\S]*Ioana[\s\S]*6 players[\s\S]*Nobody has done a mission this week/);
    assert.ok(await fits(site), `${name}: page of players`);
    await shot(site, `players-${name}`);

    const app = await open('/play', device);
    await app.waitForSelector('#account:not([hidden])');
    await shot(app, `library-${name}`);
    await app.focus('#everyone');
    await app.keyboard.press('Enter');
    await app.waitForSelector('#boardMe:not([hidden])');
    assert.match(await text(app, '#boardRows'), /1\s+Ioana\s+9\s+3\s+0/);
    assert.match(await text(app, '#boardMe'), /not on it yet/);
    assert.ok(await fits(app), `${name}: all games`);
    await shot(app, `all-${name}`);
    await app.click('#tabMissions');
    await app.waitForFunction(() => document.getElementById('boardMe').textContent.startsWith('Only signed-in'));
    assert.match(await text(app, '#boardText'), /Nobody has done a mission/);
    await app.waitForTimeout(500);                      // the step back is made ready a moment after the screen (web/back.js)
    await app.goBack();
    await app.waitForSelector('#library:not([hidden])');
  }
  console.log('ok  both pages and both leaderboards, on three sizes and with the keyboard');

  const ann = await open('/play', { ...phone, locale: 'en-GB' });
  await ann.waitForSelector('#account:not([hidden])');
  await ann.fill('#name', 'Ann');
  await ann.keyboard.press('Enter');
  await ann.click('#account');
  await ann.fill('#emailInput', 'ann@example.org');
  await ann.click('#step-email button');
  await ann.waitForSelector('#step-code:not([hidden])');
  await ann.fill('#codeInput', box.at(-1).code);
  await ann.click('#step-code .go');
  await ann.waitForSelector('text=Signed in as ann@example.org');
  await ann.click('#signinBack');
  await ann.evaluate(async () => {
    const { earn } = await import('/app/shell/points.js'), games = [{ id: 'shikaku', name: 'Shikaku' }];
    for (let i = 0; i < 3; i++) earn({ game: 'shikaku', outcome: 'win', withPeople: true }, games);
  });
  await ann.click('#missionRanks');
  await ann.waitForSelector('#boardRows tr.me');
  assert.match(await text(ann, '#boardRows'), /1\s+Ann \(you\)\s+[1-4]\s+[1-4]\s+1/);
  assert.equal(await text(ann, '#boardMe'), 'You are number 1 of 1.');
  assert.equal(await ann.getAttribute('#tabMissions', 'aria-pressed'), 'true');
  await shot(ann, 'missions');
  await ann.click('#tabGames');
  await ann.waitForFunction(() => document.getElementById('boardHead').textContent.includes('Score') && !document.getElementById('boardTable').hidden);
  await ann.click('#boardBack');
  await ann.locator('.ranks').first().click();
  await ann.waitForFunction(() => document.getElementById('boardHead').textContent.includes('Rating') || !document.getElementById('boardText').textContent.startsWith('Loading'));
  assert.equal(await ann.isVisible('#boardTabs'), false);
  console.log('ok  a mission done just now is on the leaderboard, with the own place');

  const ro = await open('/players?lang=ro', phone);
  assert.match(await ro.innerText('main'), /Toți jucătorii[\s\S]*2\s+Play\s+6[\s\S]*3\s+Jucător\s+3[\s\S]*6 jucători[\s\S]*Misiuni zilnice[\s\S]*Ann/);
  await shot(ro, 'players-ro');
  const app = await open('/play?lang=ro', small);
  await app.click('#everyone');
  await app.waitForSelector('#boardMe:not([hidden])');
  assert.match(await text(app, '#boardRows'), /2\s+Play\s+6[\s\S]*3\s+Jucător\s+3/);
  await app.click('#tabMissions');
  await app.waitForSelector('#boardRows tr');
  assert.match(await text(app, '#board'), /Toate jocurile\s+Misiuni zilnice\s+Loc\s+Jucător\s+Săptămâna\s+Azi/);
  assert.ok(await fits(app), 'Romanian on the smallest phone');
  await shot(app, 'missions-ro');
  console.log('ok  in Romanian, names stay as they are and a hidden one is in Romanian');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
  leaderboard.close();
  accounts.close();
}
