/* The site in Romanian, on a phone's screen: node test/language.e2e.js [webkit] */
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, webkit, devices } from 'playwright-core';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { createLeaderboard } from '../server/leaderboard.js';
import { inviteIn } from '../lang/translate.js';
import { inviteLink } from '../app/shell/invite.js';
import { inLanguages, inRomanian } from '../server/lang.js';
import { startMatchServer } from '../server/match-server.js';
import { createOffline } from '../server/offline.js';
import { createPlay, joinPages } from '../server/play.js';
import { createSite } from '../server/site.js';

const ROOT = path.join(import.meta.dirname, '..'), isWebkit = process.argv[2] === 'webkit';
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
const leaderboard = createLeaderboard({ file: ':memory:', library: games.map((g) => ({ ...g, rulesPath: path.join(g.dir, g.rules) })) });
const play = createPlay({ games }), live = await createLive({ games, ranks: leaderboard.live });
const site = joinPages(live.pages, inLanguages(createSite({ games, contact: 'Somebody, somebody@example.org' })), play, createOffline({ play, live: live.pages }));
const server = await startMatchServer({ leaderboard, site, live, limits: { rankSameAddress: true, pagesPerMinute: 5000 } }), at = `http://127.0.0.1:${server.port}`;
const PHONE = isWebkit ? devices['iPhone 13'] : { ...devices['Pixel 7'], deviceScaleFactor: 1 };
const browser = await (isWebkit ? webkit.launch() : chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] }));
const errors = [], left = new Set();
process.on('uncaughtExceptionMonitor', () => { console.error('Errors on the pages:', errors, 'Still in English:', [...left]); });
async function phone(locale, options = {}) {
  const context = await browser.newContext({ ...PHONE, locale, reducedMotion: 'reduce', ...options }), page = await context.newPage();
  await page.addInitScript(() => { globalThis.open = (url) => { globalThis.opened = url; return null; }; });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return page;
}
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `ro-${name}.png`) });
/* Words that no Romanian text has. What a page still says in English is collected and told at the end. */
const ENGLISH = /(?<!\p{L})(the|your|you|with|and|is|to|of|for|play|board|game|player|players|move|moves|not|this|that|it|tap|room|back|sound|leave|won|lost|easy|hard|ranked|turn|left|time|score|people)(?!\p{L})/iu;
const AS_IS = /^(Game|OpenGames|POC! Hot Chestnuts|Shikaku Quest|Thin Ice|play|make a game|publish my game|grow my game|.*https?:\/\/\S*|.*(make|publish|grow) (a|my) game”?.*)$/;
async function look(page, where) {
  for (const frame of page.frames()) {
    const texts = await frame.evaluate(() => {
      const all = [], walk = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) if (!n.parentElement.closest('script, style, code, pre, .mark, [data-language], a[hreflang]')) all.push(n.data);
      for (const e of document.querySelectorAll('[aria-label], [placeholder], [title], [alt]')) if (!e.matches('[data-language]')) all.push(...['aria-label', 'placeholder', 'title', 'alt'].map((a) => e.getAttribute(a) ?? ''));
      return all.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
    }).catch(() => []);
    for (const text of texts) if (ENGLISH.test(text) && !AS_IS.test(text)) left.add(`${where}: ${text}`);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${where} fits a phone`);
  await shot(page, where);
}
const gameIn = async (page) => { for (;;) { const frame = page.frames().find((f) => /\/table\//.test(f.url()) || f.url() === 'about:srcdoc'); if (frame) return frame; await page.waitForTimeout(100); } };

/* ---- the pages without scripts */
const ana = await phone('ro-RO');
for (const [where, name] of [['/', 'home'], ['/games/tintar', 'game'], ['/creators', 'creators'], ['/creators/DansiDanutz', 'dashboard'], ['/privacy', 'privacy'], ['/android', 'android']]) {
  await ana.goto(at + where);
  assert.equal(await ana.getAttribute('html', 'lang'), 'ro');
  await look(ana, name);
}
await ana.goto(at);
await ana.click('text=English');
assert.match(await ana.textContent('h1'), /One link/);
await ana.click('.games li:nth-child(2) a');
assert.match(ana.url(), /lang=en/, 'the choice goes along');
await ana.click('.ways a.go');
await ana.waitForSelector('#roomTitle');
assert.equal(await ana.textContent('#roomBack'), 'Back to games');
assert.ok(!ana.url().includes('lang'), 'and the address is clean again');
await ana.click('#roomBack');

/* ---- the app */
await ana.click('.top [data-language]');
await ana.waitForFunction(() => document.documentElement.lang === 'ro');
await ana.waitForSelector('#games li');
assert.equal(await ana.textContent('#today h2#todayTitle'), 'Misiunile de azi');
assert.equal(await ana.evaluate(() => document.getElementById('todayTitle').textContent), 'Missions of today', 'the code reads back what it wrote');
assert.equal(await ana.getAttribute('.top a.mark', 'href'), '/?lang=ro');
await ana.fill('#name', 'Ana'); await ana.press('#name', 'Enter');
await look(ana, 'library');
await ana.locator('#games .ranks').first().click();
await ana.waitForFunction(() => document.getElementById('boardText').textContent.startsWith('Nobody'));
await look(ana, 'ranks');
await ana.click('#boardBack');

/* ---- an invite, and a match with somebody who reads English */
const card = (page, id) => page.locator('#games li').filter({ has: page.locator(`img[src="/icons/${id}"]`) }).locator('.go');
await card(ana, 'tintar').click();
await ana.waitForSelector('#share:not([hidden])');
await ana.click('#roomRules summary');
await look(ana, 'room');
await ana.click('[data-how=whatsapp]');
const said = new URL(await ana.evaluate(() => globalThis.opened)).searchParams.get('text');
const code = /^Hai să jucăm Țintar pe OpenGames!\nSau scrie codul acesta în aplicație: ([A-Z2-9]{8})$/.exec(said)?.[1];
assert.ok(code, said);                                  // this server has no https, so the invite has no link
const link = new URL(inviteIn('ro', inRomanian, inviteLink({ game: games.find((g) => g.id === 'tintar'), code, server: 'https://play.example.org', name: 'Ana' })));
assert.equal(link.search, '?in=ro');
const chat = await (await fetch(at + link.pathname + link.search)).text();
assert.ok(chat.includes(`og:title" content="Hai să jucăm Țintar"`), chat.slice(0, 900));
const ben = await phone('en-GB');
await ben.goto(at + link.pathname + link.search + link.hash);
await ben.waitForSelector('#invitedYes');
assert.equal(await ben.textContent('#invitedText'), 'Ana invites you to play.', 'a friend keeps the language of their own phone');
const cleo = await phone('ro-MD');
await cleo.goto(at + link.pathname + link.search + link.hash);
await cleo.waitForSelector('#invitedYes');
assert.equal(await cleo.textContent('#invitedText'), 'Ana te invită la joacă.');
await look(cleo, 'invited');
await cleo.context().close();
await ben.click('#invitedYes');
await ben.click('#termsYes');                            // the link of this test names other rules than Ana chose
for (const p of [ana, ben]) await p.waitForFunction(() => document.getElementById('leave').textContent === 'Give up', null, { timeout: 30_000 });
const [hers, his] = [await gameIn(ana), await gameIn(ben)];
await hers.waitForFunction(() => document.getElementById('whose').textContent !== 'Țintar');
assert.match(await hers.textContent('#whose'), /^(E rândul tău|Player \d+ se gândește…)$/);
assert.match(await his.textContent('#whose'), /^(Your turn|Ana is thinking…)$/);
await look(ana, 'match');
await ana.evaluate(() => { document.querySelector('#notice').textContent = ''; });
await ana.click('#leave');
await ben.waitForFunction(() => document.getElementById('status').textContent.startsWith('You win.'));
assert.match(await ana.textContent('#status'), /^Ai renunțat\./);
await look(ana, 'match-over');
await ben.context().close();
await ana.click('#leave');

/* ---- every game against the computer */
for (const { id } of games) {
  await card(ana, id).click();
  await ana.click('#solo');
  await ana.waitForFunction(() => document.getElementById('leave').textContent === 'Give up', null, { timeout: 30_000 });
  await (await gameIn(ana)).waitForTimeout(400);
  await look(ana, `game-${id}`);
  await ana.click('#leave'); await ana.waitForFunction(() => document.getElementById('leave').textContent === 'Back to games'); await ana.click('#leave');
}

/* ---- Shikaku Quest */
await ana.goto(`${at}/quest`);
await ana.waitForSelector('.level');
await look(ana, 'quest');
await ana.click('#next'); await ana.click('#hint');
await look(ana, 'quest-board');
const blocks = await ana.evaluate(async () => (await import('/table/shikaku/rules.js')).solve(document.getElementById('board').inspect().puzzle));
for (const { r0, c0, r1, c1 } of blocks) {
  if (!await ana.evaluate(() => document.getElementById('board').inspect().isPlaying)) break;
  const [a, b] = await ana.evaluate((q) => [document.getElementById('board').pointOf(q[0], q[1]), document.getElementById('board').pointOf(q[2], q[3])], [r0, c0, r1, c1]);
  if (r0 === r1 && c0 === c1) { await ana.mouse.click(a.x, a.y); continue; }
  await ana.mouse.move(a.x, a.y); await ana.mouse.down(); await ana.mouse.move(b.x, b.y); await ana.mouse.up();
}
await ana.waitForSelector('#won[open]');
await look(ana, 'quest-won');

/* ---- live rooms */
await ana.goto(`${at}/live?game=tintar`);
await look(ana, 'live-home');
await ana.fill('#name', 'Ana'); await ana.click('#enter .main');
await ana.waitForSelector('#seats li');
await look(ana, 'live-room');
const wa = new URL(await ana.getAttribute('#whatsapp', 'href')).searchParams.get('text');
assert.match(wa, /^Hai să jucăm Țintar\. Apasă și ești în joc: http\S+\/live\/[A-Z2-9]{6}\/tintar\?in=ro$/);
await ana.evaluate(() => { document.getElementById('start').click(); });
await ana.waitForTimeout(2500);
await look(ana, 'live-game');

/* ---- without internet, also inside a game */
if (!isWebkit) {
  await ana.goto(`${at}/play`);
  await ana.evaluate(() => navigator.serviceWorker.ready);
  await ana.waitForFunction(() => document.getElementById('saved').textContent.startsWith('Saved'), null, { timeout: 30_000 });
  await server.close();
  errors.length = 0;
  await ana.reload();
  await ana.waitForSelector('#games li');
  await look(ana, 'offline');
  await card(ana, 'checkers').click();
  await ana.click('#solo');
  await ana.waitForFunction(() => document.getElementById('leave').textContent === 'Give up', null, { timeout: 40_000 });
  const inside = ana.frames().find((f) => f.url() === 'about:srcdoc');
  await inside.waitForFunction(() => /rândul tău|gândește/.test(document.getElementById('whose').firstChild.data));
  await look(ana, 'offline-game');
  errors.length = 0;                                     // a server that is gone leaves errors in the console
} else await server.close();
await browser.close();
assert.deepEqual([...left], [], 'texts that are still in English: add them to lang/ro');
assert.deepEqual(errors, []);
console.log('The site speaks Romanian.');
process.exit(0);
