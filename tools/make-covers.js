/* Takes the pictures of the first page from real matches: node tools/make-covers.js [id ...]
   They are kept in server/covers, so a game's own files stay as they were approved. */
import path from 'node:path';
import { chromium } from 'playwright-core';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { startMatchServer } from '../server/match-server.js';
import { createPlay, joinPages } from '../server/play.js';

const ROOT = path.join(import.meta.dirname, '..'), OUT = path.join(ROOT, 'server/covers');
const WIDTH = 720, HEIGHT = 480, SETTLE_MS = 1100, WAIT_MS = 15_000, AT_ONCE = 5;
/* How many moves to make before the picture, and which board it shows. */
const PLAN = { chestnuts: {}, gemhold: { moves: 5 }, avioane: { moves: 5, board: '#mine' }, shikaku: { moves: 6, board: '.fit' },
  'thin-ice': { moves: 4 }, supernova: { moves: 11 }, flipside: { moves: 7 }, starfall: { moves: 9 }, tintar: { moves: 8 }, checkers: { moves: 9 }, 'frog-bluff': { moves: 4 } };

const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
const live = await createLive({ games });
const server = await startMatchServer({ live, site: joinPages(live.pages, createPlay({ games })) });
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader', '--use-angle=metal', '--ignore-gpu-blocklist'] });

/* The game's own bot chooses, so the board looks like a real match. */
const botMove = (frame) => frame.evaluate(() => import('./rules.js').then((rules) => {
  const { view, me } = document.getElementById('board').inspect();
  const notes = {}, move = view.turn === me ? rules.bot(view, me, Math.random, { options: { level: 'hard' }, notes }) : null;
  if (move) globalThis.opengames.send({ t: 'move', move: { ...move, ...notes.sealed?.[move.hash] } });
}));
async function drawBlocks(page, frame, count) {
  const { x, y } = await (await page.$('#table iframe')).boundingBox();
  const drags = await frame.evaluate((n) => import('./rules.js').then(({ solve }) => { const b = document.getElementById('board'); return solve(b.inspect().puzzle).slice(0, n).map((r) => [b.pointOf(r.r0, r.c0), b.pointOf(r.r1, r.c1)]); }), count);
  for (const [a, b] of drags) { await page.mouse.move(x + a.x, y + a.y); await page.mouse.down(); await page.mouse.move(x + b.x, y + b.y, { steps: 3 }); await page.mouse.up(); }
}
async function shootAt(frame, count) {
  await frame.click('#go');
  for (let i = 0; i < count; i++) {
    await frame.evaluate((n) => { const cell = (n * 37 + 11) % 100; globalThis.opengames.send({ t: 'move', move: { type: 'shoot', cell } }); }, i);
    await frame.waitForTimeout(2300);
  }
}
async function cover(id) {
  const { moves, board = '#board' } = PLAN[id], page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  await page.goto(`http://127.0.0.1:${server.port}/live`);
  await page.click(`#picks label:has([value=${id}])`);
  await page.fill('#name', 'You');
  await page.click('#enter .main');
  await page.waitForSelector('body[data-screen=game]');
  await page.click('#start');
  const file = path.join(OUT, `${id}.jpg`), save = { path: file, type: 'jpeg', quality: 82 };
  if (!moves) {
    await page.setViewportSize({ width: WIDTH, height: HEIGHT + 90 });
    await page.waitForTimeout(9000);
    await page.screenshot({ ...save, clip: { x: 0, y: 70, width: WIDTH, height: HEIGHT } });
    await page.close();
    return;
  }
  const frame = await (await page.waitForSelector(`#table iframe[src="/live/table/${id}/"]`)).contentFrame();
  await frame.waitForSelector(board, { state: 'attached' });
  await page.waitForTimeout(SETTLE_MS);
  if (id === 'shikaku') await drawBlocks(page, frame, moves);
  else if (id === 'avioane') await shootAt(frame, moves);
  else for (let i = 0; i < moves; i++) {
    await frame.waitForFunction(() => { const { view, me } = document.getElementById('board').inspect(); return view.turn === me; }, null, { timeout: WAIT_MS });
    await page.waitForTimeout(500);
    await botMove(frame);
    await page.waitForTimeout(500);
  }
  // Only the board, as wide as the picture.
  await frame.addStyleTag({ content: `body{display:block!important;padding:0!important;overflow:hidden!important}body>*{visibility:hidden}${board}{visibility:visible!important;position:fixed!important;inset:0 auto auto 0!important;width:${WIDTH}px!important;height:${HEIGHT}px!important;max-width:none!important;border-radius:0!important;z-index:9}${board} *{visibility:visible}` });
  await page.waitForTimeout(SETTLE_MS);
  const { x, y } = await (await page.$('#table iframe')).boundingBox();
  await page.screenshot({ ...save, clip: { x, y, width: WIDTH, height: HEIGHT } });
  await page.close();
}
const ids = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PLAN);
// One address may only open a few rooms at a time.
const results = [];
while (results.length < ids.length) {
  results.push(...await Promise.allSettled(ids.slice(results.length, results.length + AT_ONCE).map(cover)));
}
results.forEach((r, i) => { if (r.status === 'rejected') { console.error(`${ids[i]}: ${r.reason.message}`); process.exitCode = 1; } });
await browser.close();
process.exit();
