/* The live rooms in real browsers, on a desktop and on phones: node test/live.e2e.js [webkit] */
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, webkit, devices } from 'playwright-core';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { createLeaderboard } from '../server/leaderboard.js';
import { startMatchServer } from '../server/match-server.js';
import { createPlay, joinPages } from '../server/play.js';
import { createSite } from '../server/site.js';
import * as shikaku from '../games/shikaku/rules.js';

const ROOT = path.join(import.meta.dirname, '..'), isWebkit = process.argv[2] === 'webkit';
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
// Both browsers are on this computer, so here the same address counts.
const leaderboard = createLeaderboard({ file: ':memory:', library: [], limits: { rankSameAddress: true } });
const live = await createLive({ games, ranks: leaderboard.live });
const server = await startMatchServer({ live, leaderboard, site: joinPages(live.pages, createSite({ games }), createPlay({ games })) });
const at = `http://127.0.0.1:${server.port}`;
const browser = await (isWebkit ? webkit.launch() : chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader', '--use-angle=metal', '--ignore-gpu-blocklist'] }));
const PHONE = { ...devices[isWebkit ? 'iPhone 13' : 'Pixel 7'], deviceScaleFactor: 1 }, DESKTOP = { viewport: { width: 1280, height: 800 } };
const errors = [];
async function open(device, url) {
  const page = await (await browser.newContext(device)).newPage();
  await page.addInitScript(() => { globalThis.lines = []; const Real = globalThis.WebSocket; globalThis.WebSocket = class extends Real { constructor(...x) { super(...x); globalThis.lines.push(this); } }; });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(at + url);
  return page;
}
/* Cuts the line of a page, as a phone does. */
const cut = async (page) => { await page.evaluate(() => globalThis.lines.at(-1).close()); await page.waitForSelector('#offline:not([hidden])'); await page.waitForSelector('#offline', { state: 'hidden' }); };
const shot = (page, name) => process.env.SHOTS && page.screenshot({ caret: 'initial', path: path.join(process.env.SHOTS, `live-${isWebkit ? 'ios' : 'chrome'}-${name}.png`) });
const enter = async (page, name) => { await page.fill('#name', name); await page.click('#enter .main'); await page.waitForSelector('body[data-screen=game]'); await page.waitForFunction((n) => [...document.querySelectorAll('#seats b')].some((b) => b.textContent.includes(n)), name); };
const frameOf = async (page, id) => { await page.waitForSelector(`#table iframe[src="/live/table/${id}/"]`); return (await page.$('#table iframe')).contentFrame(); };
const menu = async (page) => { if (!(await page.locator('body.panel-open').count())) await page.click('#menu'); await page.waitForFunction(() => getComputedStyle(document.getElementById('panel')).opacity === '1'); };
const choose = async (page, id) => { await menu(page); await page.selectOption('#game', id); await page.waitForFunction((x) => document.body.dataset.game === x, id); };
const begin = async (page) => { await menu(page); await page.click('#start'); };
const closed = (page) => page.waitForFunction(() => getComputedStyle(document.getElementById('panel')).visibility === 'hidden');
const less = async (page, id, n) => { for (let i = 0; i < 6 && Number(await page.textContent(`#${id}`)) > n; i++) { const was = await page.textContent(`#${id}`); await page.click(`#${id}-less`); await page.waitForFunction(([x, y]) => document.getElementById(x).textContent !== y, [id, was]); } };
const isInside = async (page, frame, selector) => {
  const box = await (await frame.waitForSelector(selector)).boundingBox(), { width, height } = page.viewportSize();
  assert.ok(box.x >= -1 && box.y >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1, `${selector} is cut off: ${JSON.stringify(box)}`);
};
const step = (text) => console.log(`ok  ${text}`);

try {
  const ann = await open(DESKTOP, '/live');
  await ann.click('#picks label:has([value=shikaku])');
  await shot(ann, 'home');
  await enter(ann, 'Ann');
  await ann.waitForFunction(() => /\/live\/[A-Z0-9]{6}\/shikaku$/.test(location.pathname));
  const link = new URL(ann.url()).pathname;
  assert.match(decodeURIComponent(await ann.getAttribute('#whatsapp', 'href')), new RegExp(`^https://wa.me/\\?text=Play Shikaku with me.*${link}$`));
  const bob = await open(PHONE, link);
  assert.equal(await bob.textContent('h1'), 'Shikaku');
  await shot(bob, 'phone-link');
  await enter(bob, 'Bob');
  step('a link opens the room of its game');

  await menu(ann); await less(ann, 'bots', 1);
  await ann.waitForFunction(() => /Counts for the leaderboard: Ann, Bob/.test(document.getElementById('rank-note').textContent));
  await shot(ann, 'menu'); await shot(bob, 'phone-menu');
  await begin(ann);
  const annSolves = await frameOf(ann, 'shikaku'), bobSolves = await frameOf(bob, 'shikaku');
  await isInside(bob, bobSolves, '#board'); await isInside(ann, annSolves, '#board');
  await bobSolves.waitForFunction(() => document.getElementById('board').inspect().puzzle.length > 0);
  await closed(bob);
  const { puzzle } = await bobSolves.evaluate(() => document.getElementById('board').inspect());
  const point = (r, c) => bobSolves.evaluate(([y, x]) => document.getElementById('board').pointOf(y, x), [r, c]);
  const { x: left, y: top } = await (await bob.$('#table iframe')).boundingBox();
  const rects = shikaku.solve(puzzle);
  for (const [i, { r0, c0, r1, c1 }] of rects.entries()) {
    const a = await point(r0, c0), b = await point(r1, c1);
    await bob.mouse.move(left + a.x, top + a.y); await bob.mouse.down(); await bob.mouse.move(left + b.x, top + b.y, { steps: 3 }); await bob.mouse.up();
    if (i < rects.length - 1) assert.equal(await bobSolves.evaluate(() => document.getElementById('board').inspect().rects.length), i + 1, `block ${i + 1} was not placed`);
    if (i === 1) await cut(bob);
    if (i === 2) { await ann.waitForFunction(() => /[1-9]\d?%/.test(document.querySelectorAll('.chip .score')[1]?.textContent)); await shot(bob, 'phone-shikaku'); }
  }
  await bob.waitForSelector('#result.is-on', { timeout: 8000 });
  assert.equal(await bob.textContent('#result-title'), 'You win!');
  assert.equal(await ann.textContent('#result-title'), 'Bob wins');
  await shot(ann, 'shikaku-end');
  assert.equal(await bob.textContent('#rated'), '🏆 Rating +16, now 1216');
  assert.equal(await ann.textContent('#rated'), '🏆 Rating −16, now 1184');
  step('Shikaku: the same board for everybody, solved on a phone');

  await choose(ann, 'avioane');
  await begin(ann);
  const annSea = await frameOf(ann, 'avioane'), bobSea = await frameOf(bob, 'avioane');
  await annSea.waitForFunction(() => document.getElementById('mine').inspect().placing);
  await isInside(bob, bobSea, '#go');
  const placed = () => bobSea.evaluate(() => JSON.stringify(document.getElementById('mine').inspect().fleet));
  const chosen = await placed();
  await cut(bob);
  await bob.waitForTimeout(300);
  assert.equal(await placed(), chosen, 'a lost line keeps the ships that are being placed');
  await annSea.click('#go');
  const hidden = await annSea.evaluate(() => JSON.stringify(document.getElementById('mine').inspect().fleet));
  await ann.reload();                                    // as when a phone throws the page away: it goes back to its seat by itself
  const back = await frameOf(ann, 'avioane');
  await back.waitForFunction((f) => { const s = document.getElementById('mine').inspect?.(); return s && !s.placing && JSON.stringify(s.fleet) === f; }, hidden);
  step('Avioane: a reloaded page has its fleet back');
  await bobSea.click('#go');
  const turnOf = (f) => f.evaluate(() => { const { view, me } = document.getElementById('mine').inspect(); return view.phase === 'play' && view.turn === me; });
  await bobSea.waitForFunction(() => document.getElementById('mine').inspect().view.phase === 'play');
  const [mover, other] = (await turnOf(back)) ? [back, bobSea] : [bobSea, back];
  const shoot = async (frame) => { await frame.waitForFunction(() => !document.getElementById('their').inert); await frame.focus('#theirs'); await frame.press('#theirs', ' '); };
  await shoot(mover);
  await other.waitForFunction(() => { const { view, me } = document.getElementById('mine').inspect(); return view.turn === me && view.log[me].length === 1; }, null, { timeout: 3000 });
  await bob.waitForTimeout(700);
  await shot(ann, 'avioane'); await shot(bob, 'phone-avioane');
  step('Avioane: a shot is answered by the server and seen by both');

  await choose(ann, 'gemhold');
  const cleo = await open(PHONE, link);
  await enter(cleo, 'Cleo');
  await begin(ann);
  // Who has never played goes first, so Cleo plays and one of the others waits.
  await isInside(cleo, await frameOf(cleo, 'gemhold'), '#score');
  const waits = await Promise.any([ann, bob].map((p) => p.waitForSelector('#wait:not([hidden])', { timeout: 5000 }).then(() => p)));
  assert.equal(await (waits === ann ? bob : ann).locator('#wait:visible').count(), 0);
  await shot(waits, 'wait'); await shot(cleo, 'phone-gemhold');
  step('Gemhold: two play and the third waits for a turn');

  await choose(ann, 'chestnuts');
  await begin(ann);
  await bob.waitForSelector('#stats:not([hidden])', { timeout: 20_000 });
  await bob.waitForTimeout(4500);
  assert.equal(await bob.locator('.chip:visible').count(), 3 + Number(await ann.textContent('#bots')));
  const frames = await bob.evaluate(() => new Promise((done) => { let n = 0; const from = performance.now(); const count = (now) => { n += 1; if (now - from > 1500) done(Math.round((n * 1000) / (now - from))); else requestAnimationFrame(count); }; requestAnimationFrame(count); }));
  await bob.click('#drop', { force: true });
  await ann.keyboard.press('Space');
  await bob.waitForTimeout(400);
  await shot(ann, 'chestnuts'); await shot(bob, 'phone-chestnuts');
  step(`POC: three people and bots in the arena, ${frames} frames a second on the phone's screen`);
  await menu(ann); await ann.click('#stop'); await ann.click('#stop');
  await bob.waitForSelector('body.panel-open #start:visible');
  await menu(bob); await bob.click('#leave'); await bob.click('#leave');
  await bob.waitForSelector('body[data-screen=home]');
  await ann.waitForFunction(() => ![...document.querySelectorAll('#seats b')].some((b) => b.textContent === 'Bob'));
  step('the host stops the round, and somebody leaves');
  assert.deepEqual(errors, []);
  console.log('All live rooms work.');
} catch (error) {
  console.error(error, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
