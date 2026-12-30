/* The games for taking turns, played with a thumb on a phone: node test/turns.e2e.js [webkit] [game ...]
   Every tap lands beside the middle of a cell, as real ones do. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, webkit, devices } from 'playwright-core';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { startMatchServer } from '../server/match-server.js';
import { createPlay, joinPages } from '../server/play.js';

const ALL = ['thin-ice', 'supernova', 'flipside', 'starfall', 'tintar', 'checkers', 'frog-bluff'];
const args = process.argv.slice(2), isWebkit = args.includes('webkit'), named = args.filter((x) => ALL.includes(x)), ids = named.length ? named : ALL;
const ROOT = path.join(import.meta.dirname, '..'), games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
const live = await createLive({ games }), server = await startMatchServer({ live, site: joinPages(live.pages, createPlay({ games })) });
const browser = await (isWebkit ? webkit.launch() : chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader', '--use-angle=metal', '--ignore-gpu-blocklist'] }));
const AT_ONCE = isWebkit ? 2 : 3;                        // more at a time makes drawing too slow without a graphics card
const PHONE = { ...devices[isWebkit ? 'iPhone 13' : 'Pixel 7'], viewport: { width: 360, height: 660 }, deviceScaleFactor: 1 };
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `turns-${isWebkit ? 'ios' : 'chrome'}-${name}.png`) });

/* The cells to tap for a good move, chosen by the game's own bot. */
const plan = (frame, id) => frame.evaluate((game) => import('./rules.js').then((rules) => {
  const { view, me } = document.getElementById('board').inspect(), notes = {}, m = rules.bot(view, me, Math.random, { options: { level: 'hard' }, notes });
  if (game === 'frog-bluff') return { cells: [notes.sealed[m.hash].to, notes.sealed[m.hash].tongue] };
  if (game === 'thin-ice') return { cells: [m.to, m.crack] };
  if (game === 'starfall') return { cells: [m.col + view.n * 3], isMeteor: m.meteor === true };
  if (game === 'tintar') return { cells: [m.take, m.from, m.to].filter((p) => p !== undefined).map((p) => rules.POINTS[p][0] * 7 + rules.POINTS[p][1]) };
  if (game === 'checkers') return { cells: view.chain === null ? [m.from, m.to] : [m.to] };
  return { cells: [m.cell] };
}), id);
const state = (frame) => frame.evaluate(() => ({ ...document.getElementById('board').inspect(), whose: document.getElementById('whose').textContent, say: document.getElementById('say').textContent }));
const ready = (frame) => frame.waitForFunction(() => document.getElementById('board').inspect().isMine || /win|lose/.test(document.getElementById('whose').textContent), null, { timeout: 25_000 });

async function tap(page, frame, cell, off = 0.25) {
  const at = await frame.evaluate((c) => { const b = document.getElementById('board'), p = b.pointAt(c); return { ...p, size: Math.abs(b.pointOf(0, 1).x - b.pointOf(0, 0).x) }; }, cell);
  const { x, y } = await (await page.$('#table iframe')).boundingBox();
  await page.touchscreen.tap(x + at.x + at.size * off, y + at.y + at.size * 0.2);
}
async function drag(page, frame, from, to) {
  const { x, y } = await (await page.$('#table iframe')).boundingBox(), [a, b] = await frame.evaluate((cells) => cells.map((c) => document.getElementById('board').pointAt(c)), [from, to]);
  await page.mouse.move(x + a.x, y + a.y); await page.mouse.down(); await page.mouse.move(x + b.x, y + b.y, { steps: 5 }); await page.mouse.up();
}
async function makeMove(page, frame, id, n) {
  const { cells, isMeteor } = await plan(frame, id), before = JSON.stringify((await state(frame)).view);
  if (isMeteor) await frame.tap('#tools button');
  if (id === 'checkers' && cells.length === 2 && n % 3 === 1) await drag(page, frame, ...cells);
  else for (const cell of cells) await tap(page, frame, cell, n % 2 ? 0.25 : -0.25);
  await frame.waitForFunction((old) => JSON.stringify(document.getElementById('board').inspect().view) !== old, before, { timeout: 8000 })
    .catch(async (error) => { throw new Error(`move ${n} did not arrive: ${JSON.stringify({ cells, isMeteor, ...await state(frame) })}`, { cause: error }); });
}
/* A game may be over early: Supernova now and then after four moves. */
async function moveIfOn(page, frame, id, n) {
  await ready(frame);
  if (!/win|lose/.test((await state(frame)).whose)) await makeMove(page, frame, id, n);
}
/* The line is lost for a moment, as when somebody goes to another app; the table stays where it was. */
async function loseLine(page, frame) {
  const before = JSON.stringify((await state(frame)).view);
  await page.evaluate(() => globalThis.lines.splice(0).forEach((x) => x.close()));
  await page.waitForFunction(() => globalThis.lines.some((x) => x.readyState === 1), null, { timeout: 10_000 });
  await page.waitForTimeout(400);
  return before;
}
async function fits(page, frame, id, name) {
  await page.waitForTimeout(400);
  const boxes = await frame.evaluate(() => ['sides', 'board', 'whose', 'say'].map((x) => { const { left, top, right, bottom } = document.getElementById(x).getBoundingClientRect(); return [left >= -1, top >= -1, right <= innerWidth + 1, bottom <= innerHeight + 1].every(Boolean); }));
  await shot(page, `${id}-${name}`);
  assert.deepEqual(boxes, [true, true, true, true], `${id} is cut off, ${name}`);
}
/* In Chrome this comes last: once its pretended phone has been turned, taps low in a frame go to the page around it.
   A real window that changes its size does not do that. */
async function turnPhone(page, frame, id) {
  await page.setViewportSize({ width: 740, height: 360 }); await fits(page, frame, id, 'sideways');
  await page.setViewportSize({ width: 360, height: 660 }); await fits(page, frame, id, 'upright-again');
}
async function play(id) {
  const errors = [], page = await (await browser.newContext(PHONE)).newPage();
  await page.addInitScript(() => { const all = [], Real = globalThis.AudioContext; globalThis.AudioContext = class extends Real { constructor(...a) { super(...a); all.push(this); } }; globalThis.heard = []; addEventListener('message', (e) => { if (/^{"t":"play"/.test(e.data)) globalThis.heard.push(JSON.parse(e.data).name); }); globalThis.sounds = { get states() { return all.map((x) => x.state); } }; });
  await page.addInitScript(() => { globalThis.lines = []; const Real = globalThis.WebSocket; globalThis.WebSocket = class extends Real { constructor(...a) { super(...a); globalThis.lines.push(this); } }; });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Refused to apply a stylesheet/.test(m.text())) errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${server.port}/live?game=${id}`);
  await page.fill('#name', 'Ann'); await page.click('#enter .main'); await page.waitForSelector('body[data-screen=game]'); await page.click('#start');
  const frame = await (await page.waitForSelector(`#table iframe[src="/live/table/${id}/"]`)).contentFrame();
  await frame.waitForFunction(() => document.getElementById('board').inspect?.().view);
  await page.waitForTimeout(1000);
  await fits(page, frame, id, 'upright');
  // The page around the board makes its sounds: an iPhone keeps the frame silent until it is tapped, and drags do not count.
  assert.deepEqual(await page.evaluate(() => globalThis.sounds.states), ['running', 'running'], `${id}: music and board may both sound`);
  assert.equal(await frame.evaluate(() => globalThis.sounds.states.length), 0, `${id} makes a sound inside its frame`);
  // A tap where nothing can be done says why, and changes nothing.
  if (id === 'checkers') { await ready(frame); await tap(page, frame, 0, 0); assert.match((await state(frame)).say, /First pick|cannot/); }
  if (id === 'thin-ice') {
    await ready(frame);
    const { cells: [to] } = await plan(frame, id), was = JSON.stringify((await state(frame)).view);
    await tap(page, frame, to);
    await loseLine(page, frame);
    assert.match((await state(frame)).say, /Now tap any tile/, 'half a move survives a lost line');
    await frame.tap('#tools button');
    assert.match((await state(frame)).say, /Tap a dot/);
    assert.equal(JSON.stringify((await state(frame)).view), was);
  }
  // Nobody has moved yet, or only the other player has: the board has to survive a lost line.
  await ready(frame);
  assert.equal(await loseLine(page, frame), JSON.stringify((await state(frame)).view));
  await ready(frame);
  const seats = new Set();
  let n = 0;
  for (; n < 160; n++) {
    await ready(frame);
    const now = await state(frame);
    if (/win|lose/.test(now.whose)) break;
    seats.add(now.me);
    await makeMove(page, frame, id, n);
    if (n === 1) await loseLine(page, frame);           // while the other player thinks
    if (n === 2 && isWebkit) await turnPhone(page, frame, id);
  }
  assert.match(await frame.textContent('.heard'), /moved\. Row \d, column \d: /, 'later moves are shown and told as usual');
  assert.match((await state(frame)).whose, /^You (win!|lose)$/);
  await shot(page, `${id}-end`);
  // In the next game the seats change, and the board may be turned round.
  await frame.waitForFunction((seat) => { const { me, isMine } = document.getElementById('board').inspect(); return isMine && me !== seat; }, [...seats][0], { timeout: 30_000 });
  for (let k = 0; k < 2; k++) await moveIfOn(page, frame, id, k);
  await shot(page, `${id}-other-seat`);
  if (!isWebkit) {
    await turnPhone(page, frame, id);
    if (id !== 'starfall') await moveIfOn(page, frame, id, 0);   // its meteor button lies low
  }
  const heard = await page.evaluate(() => globalThis.heard);
  for (const name of ['begin', 'turn']) assert.ok(heard.includes(name), `${id}: ${name} is not heard`);
  assert.deepEqual(errors, []);
  await page.context().close();
  console.log(`ok  ${id}: ${n} moves by touch, then the other seat`);
}
/* On these phones the place of the board is about square, and the words under it change which way it is longer. The
   board is drawn again for that, also while it still turns into place at the start: it has to end up straight. */
async function level(id, width, height) {
  const page = await (await browser.newContext({ ...PHONE, viewport: { width, height } })).newPage();
  await page.goto(`http://127.0.0.1:${server.port}/play/${id}`);
  await page.click('#solo');
  await page.waitForSelector('#termsYes:visible, iframe:visible');
  if (await page.isVisible('#termsYes')) await page.click('#termsYes');
  const frame = await (await page.waitForSelector('iframe:visible')).contentFrame();
  await frame.waitForFunction(() => document.getElementById('board')?.inspect?.().view);
  await page.waitForTimeout(3000);
  assert.ok((await state(frame)).isLevel, `${id} is crooked at ${width}x${height}`);
  const cut = await frame.evaluate(() => [...document.querySelectorAll('#sides b')].filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.textContent));
  assert.deepEqual(cut, [], `${id}: names are cut off at ${width}x${height}`);
  await page.context().close();
  console.log(`ok  ${id}: straight, with whole names, at ${width}x${height}`);
}
let failed = 0;
for (let i = 0; i < ids.length; i += AT_ONCE) {
  const part = ids.slice(i, i + AT_ONCE);
  (await Promise.allSettled(part.map(play))).forEach((r, k) => { if (r.status === 'rejected') { failed += 1; console.error(`${part[k]}: ${r.reason.stack.slice(0, 900)}`); } });
}
for (const id of ids) for (const [w, h] of [[320, 568], [393, 659]]) await level(id, w, h).catch((error) => { failed += 1; console.error(`${id}: ${error.stack.slice(0, 600)}`); });
await browser.close();
console.log(failed ? `${failed} games failed.` : 'All games for taking turns work.');
process.exit(failed ? 1 : 0);
