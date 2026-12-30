/* Two strangers: a rude name is not shown, one of them reports and blocks the other, and does not meet them again.
   node test/safe.e2e.js (CHROME=<path> for another browser) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium, devices } from 'playwright-core';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'opengames-safe-')), PORT = 4390, at = `http://127.0.0.1:${PORT}`;
const server = spawn(process.execPath, ['server/main.js'], { cwd: path.join(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'inherit'],
  env: { ...process.env, PORT, DATA_DIR: data, PLAY_DOMAIN: 'play.example.org', PRIVACY_CONTACT: 'us@example.org', RESEND_API_KEY: 'none', MAIL_FROM: 'us@example.org' } });
await new Promise((done) => { server.stdout.once('data', done); });
const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
async function open(name) {
  const page = await (await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 })).newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(`${at}/play`);
  await page.waitForSelector('#games li');
  await page.fill('#name', name);
  await page.press('#name', 'Enter');
  return page;
}
const status = (p, text) => p.waitForFunction((t) => document.getElementById('status').textContent.includes(t), text);
const room = async (p) => { await p.click('[aria-label="Play Checkers"]'); await p.waitForFunction(() => document.getElementById('code').textContent.length > 3); };
async function meet(host, guest) {
  await room(host);
  const code = await host.textContent('#code');
  await room(guest);
  await guest.fill('#joinCode', code);
  await guest.press('#joinCode', 'Enter');
}
try {
  const [ann, bob] = await Promise.all([open('Ann'), open('sh1t face')]);
  assert.equal(await ann.isVisible('#unblock'), false);
  await meet(bob, ann);
  await ann.waitForSelector('#termsYes');
  assert.match(await ann.textContent('#termsWho'), /^Player organises/);
  await ann.click('#termsYes');
  await Promise.all([status(ann, 'Playing'), status(bob, 'Playing')]);
  assert.equal(await ann.textContent('#p0'), 'Player');
  assert.equal(await ann.isVisible('#person'), false);
  await bob.click('#leave');
  await status(ann, 'You win');
  await ann.waitForSelector('#personOpen');
  await ann.dispatchEvent('#personOpen', 'click');       // on a slow machine a tap still lands on the board, which makes room a moment later
  await ann.waitForSelector('#personReport:not([hidden])');
  assert.match(await ann.getAttribute('#personReport', 'href'), /^mailto:us@example\.org\?subject=.*[0-9a-f]{64}/);
  if (process.env.SHOTS) await ann.screenshot({ path: path.join(process.env.SHOTS, 'safe.png') });
  await ann.click('#personBlock');
  await ann.waitForSelector('#library:not([hidden])');
  await status(bob, 'left');
  await bob.click('#leave');
  const fresh = () => Promise.all([ann, bob].map(async (p) => { await p.goto('about:blank'); await p.goto(`${at}/play`); await p.waitForSelector('#games li'); }));
  await fresh();
  // Not as a guest, and not as a host either.
  await meet(bob, ann);
  await ann.waitForFunction(() => /You blocked this player/.test(document.getElementById('notice').textContent));
  assert.equal(await ann.isVisible('#terms'), false);
  await fresh();
  await meet(ann, bob);
  await ann.waitForFunction(() => /You blocked this player/.test(document.getElementById('notice').textContent));
  await ann.goto(`${at}/play`);
  await ann.click('#unblock');
  assert.equal(await ann.isVisible('#unblock'), false);
  // The same in a live room: the host keeps it. Later the blocked one meets the same person as a guest, who leaves.
  const enter = async (p, url, name) => { await p.goto(at + url); await p.fill('#name', name); await p.click('#enter [type=submit], #enter button:not([type=button])'); await p.waitForFunction(() => document.getElementById('room').textContent.length === 6); return `/live/${await p.textContent('#room')}`; };
  const here = await enter(ann, '/live?game=checkers', 'Ann');
  assert.equal(await ann.isVisible('#people'), false);
  await enter(bob, here, 'Bob');
  await ann.click('#people summary');
  await ann.waitForSelector('#people-rows a');
  assert.match(await ann.getAttribute('#people-rows a', 'href'), /^mailto:us@example\.org\?subject=.*live%20room.*Bob.*[0-9a-f]{64}/);
  if (process.env.SHOTS) for (const [name, size] of [['room', null], ['room-sideways', { width: 740, height: 360 }]]) { const was = ann.viewportSize(); if (size) await ann.setViewportSize(size); await ann.waitForTimeout(400); await ann.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); await ann.setViewportSize(was); }
  await ann.click('#people-rows button');
  await ann.click('#people-rows button');
  await bob.waitForFunction(() => /The host took you out/.test(document.body.innerText));
  await ann.waitForSelector('#people', { state: 'hidden' });
  const there = await enter(bob, '/live?game=checkers', 'Bob');
  await ann.goto(at + there);
  await ann.fill('#name', 'Ann');
  await ann.click('#enter [type=submit], #enter button:not([type=button])');
  await ann.waitForFunction(() => /You left the room, because you blocked/.test(document.body.innerText));
  await ann.goto(`${at}/play`);
  assert.equal(await ann.textContent('#unblock'), 'Unblock all players (1)');
  console.log('SAFE OK');
} finally {
  await browser.close();
  server.kill();
  fs.rmSync(data, { recursive: true, force: true });
}
