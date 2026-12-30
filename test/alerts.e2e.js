/* Friends, on two phones in a browser: the notification when the friend arrives, rematches and challenges: node test/alerts.e2e.js
   The notification service of Google is played by this test: it gets what the server seals, opens it with the key of the
   phone, and hands it to the worker of the page. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { chromium, devices } from 'playwright-core';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { startMatchServer } from '../server/match-server.js';
import { createOffline } from '../server/offline.js';
import { createPlay, joinPages } from '../server/play.js';
import { createPush } from '../server/push.js';

const ROOT = path.join(import.meta.dirname, '..');
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
const device = createECDH('prime256v1'), auth = randomBytes(16), sent = [];
device.generateKeys();
const SUBSCRIPTION = { endpoint: 'https://fcm.googleapis.com/fcm/send/test', keys: { p256dh: device.getPublicKey('base64url'), auth: auth.toString('base64url') } };
/* What a browser does with a message (RFC 8291). */
function openSealed(body) {
  const salt = body.subarray(0, 16), theirs = body.subarray(21, 86), text = body.subarray(86);
  const secret = Buffer.from(hkdfSync('sha256', device.computeSecret(theirs), auth, Buffer.concat([Buffer.from('WebPush: info\0'), device.getPublicKey(), theirs]), 32));
  const part = (name, n) => Buffer.from(hkdfSync('sha256', secret, salt, `Content-Encoding: ${name}\0`, n));
  const open = createDecipheriv('aes-128-gcm', part('aes128gcm', 16), part('nonce', 12));
  open.setAuthTag(text.subarray(-16));
  return Buffer.concat([open.update(text.subarray(0, -16)), open.final()]).toString().replace(/\x02$/, '');
}
const push = createPush({ contact: 'https://play.example.org', ask: async (url, { body }) => { sent.push(openSealed(body)); return new Response(null, { status: 201 }); } });
const live = await createLive({ games, push }), play = createPlay({ games });
const server = await startMatchServer({ live, push, site: joinPages(live.pages, play, createOffline({ play, live: live.pages })) });
const at = `http://127.0.0.1:${server.port}`;
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader', '--proxy-server=direct://', '--host-resolver-rules=MAP wa.me 127.0.0.1:9'] });   // nothing goes to WhatsApp
const PHONE = { ...devices['Pixel 7'], deviceScaleFactor: 1 }, errors = [];
async function phone(name, locale = 'en-US') {
  const context = await browser.newContext({ ...PHONE, locale });
  await context.grantPermissions(['notifications'], { origin: at });
  await context.addInitScript(([subscription, who]) => {
    if (globalThis.top !== globalThis) return;             // a game in its frame has no storage
    if (!localStorage.getItem('name')) localStorage.setItem('name', JSON.stringify(who));
    if (!localStorage.getItem('og-live-name')) localStorage.setItem('og-live-name', who);
    globalThis.lines = [];
    const Real = globalThis.WebSocket;
    globalThis.WebSocket = class extends Real { constructor(...x) { super(...x); globalThis.lines.push(this); } };
    // Chrome of a test has no line to Google.
    const make = () => ({ toJSON: () => subscription, unsubscribe: async () => true });
    if (globalThis.PushManager) Object.assign(PushManager.prototype, { subscribe: async () => make(), getSubscription: async () => make() });
    let isHidden = false;
    Object.defineProperty(document, 'hidden', { get: () => isHidden });
    globalThis.look = (isSeen) => { isHidden = !isSeen; document.dispatchEvent(new Event('visibilitychange')); };
  }, [SUBSCRIPTION, name]);
  return context;
}
async function open(context, url) {
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('focus-without-user-activation')) errors.push(m.text()); });
  await page.goto(at + url);
  return page;
}
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `alerts-${name}.png`) });
const until = async (check, what) => { for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise((r) => { setTimeout(r, 50); }); } throw new Error(`timed out: ${what}`); };
const step = (text) => console.log(`ok  ${text}`);
/* Taps a button that opens WhatsApp and gives the text the friend would read. */
async function whatsapp(page, selector) {
  const [chat, asked] = await Promise.all([page.context().waitForEvent('page'), page.context().waitForEvent('request', (r) => r.url().startsWith('https://wa.me/')), page.click(selector)]);
  const text = new URL(asked.url()).searchParams.get('text');
  await chat.close();
  return text;
}
const linkIn = (text) => { const url = new URL(/https?:\/\/\S+/.exec(text)[0]); return url.pathname + url.hash; };
const inviteOf = async (page) => { await page.waitForSelector('#share:not([hidden])'); return page.evaluate(async () => { const { inviteLink } = await import('/app/shell/invite.js'); const { games: all } = await desk.games(); const game = all.find((g) => g.name === document.getElementById('roomTitle').textContent); const { lastTerms } = await import('/app/shell/store.js'); const url = new URL(inviteLink({ game, code: document.getElementById('code').textContent, server: 'https://play.example.org', terms: lastTerms(game.id), name: 'Ann' })); return url.pathname + url.hash; }); };
const playing = (page) => page.waitForFunction(() => document.getElementById('leave').textContent === 'Give up' && document.body.dataset.screen === 'match', null, { timeout: 30_000 });
const ended = (page) => page.waitForFunction(() => document.getElementById('leave').textContent === 'Back to games', null, { timeout: 20_000 });

try {
  const annPhone = await phone('Ann'), bobPhone = await phone('Bob');
  const ann = await open(annPhone, '/play/checkers');
  await ann.waitForSelector('#alertsGo:not([hidden])');
  await shot(ann, 'room');
  await ann.click('#alertsGo');
  await ann.waitForSelector('text=You will get a notification when your friend arrives.', { timeout: 60_000 });
  await shot(ann, 'room-on');
  await ann.waitForFunction(() => localStorage.getItem('calledRoom'));
  const link = await inviteOf(ann);
  await ann.evaluate(() => look(false));
  const bob = await open(bobPhone, link);
  await bob.click('#invitedYes');
  await bob.waitForSelector('text=gets a notification now');
  await shot(bob, 'friend-waits');
  await until(() => sent.length === 1, 'the notification');
  assert.deepEqual(JSON.parse(sent[0]), { title: 'Your friend is here', body: 'Tap to play Checkers.', tag: 'room', url: '/play/checkers#room' });
  assert.equal(await ann.title(), 'Your friend is here');
  step('the host behind another app is told, and the friend knows');

  const worker = annPhone.serviceWorkers().find((w) => w.url().endsWith('/alerts-sw.js'));   // not the one that saves the app
  const cdp = await browser.newBrowserCDPSession();
  assert.ok(cdp && worker);
  const show = () => worker.evaluate(async (data) => {
    self.dispatchEvent(new PushEvent('push', { data }));
    for (let i = 0; i < 50; i++) { const [n] = await registration.getNotifications(); if (n) { self.shown = n; return { title: n.title, body: n.body, url: n.data.url }; } await new Promise((r) => { setTimeout(r, 50); }); }
    return null;
  }, sent[0]);
  assert.deepEqual(await show(), { title: 'Your friend is here', body: 'Tap to play Checkers.', url: '/play/checkers#room' });
  step('the worker shows it, sealed by the server and opened with the key of the phone');

  // The page is still open behind the chat, and under no worker or another one. The tap reaches it.
  await ann.evaluate(() => { globalThis.heard = new Promise((resolve) => { navigator.serviceWorker.addEventListener('message', ({ data }) => resolve(data)); }); });
  await worker.evaluate(() => {
    WindowClient.prototype.focus = async function focus() { return this; };   // Chrome wants a finger for the real one
    self.dispatchEvent(new NotificationEvent('notificationclick', { notification: self.shown }));
  });
  assert.deepEqual(await ann.evaluate(() => heard), { t: 'called', url: '/play/checkers#room' });
  step('a tap reaches the page that is still open');

  // The phone has thrown the page away. The tap opens a new one.
  assert.ok(await show());
  await ann.close();
  // Chrome on a Mac lists no notification that macOS did not take, even with the page open. Elsewhere it has to stay.
  const opened = await worker.evaluate(async (isMac) => {
    const [kept] = await registration.getNotifications(), notification = kept ?? (isMac ? self.shown : null);
    if (!notification) return 'the notification is gone';
    let url = null;
    self.clients.openWindow = async (to) => { url = to; };
    self.dispatchEvent(new NotificationEvent('notificationclick', { notification }));
    for (let i = 0; i < 50 && !url; i++) await new Promise((r) => { setTimeout(r, 50); });
    return url;
  }, process.platform === 'darwin');
  assert.equal(opened, `${at}/play/checkers#room`);
  const back = await open(annPhone, '/play/checkers#room');
  await playing(back); await playing(bob);
  step('a tap on it takes the same seat again, and both play');

  await bob.click('#leave');
  await ended(bob); await ended(back);
  assert.equal(await back.textContent('#status').then((t) => /You win/.test(t)), true);
  await shot(back, 'won'); await shot(bob, 'lost');
  const result = await whatsapp(back, '#tell');
  assert.equal(result, `I just won at Checkers. Can you beat me?`, 'a server without https is not named');
  await back.click('#again');
  await bob.waitForSelector('text=Ann wants to play again.');
  assert.equal(await bob.textContent('#again'), 'Yes, play again');
  await shot(bob, 'asked');
  await bob.click('#again');
  await playing(back); await playing(bob);
  step('a rematch is one tap for each');

  await back.evaluate(() => lines.at(-1).close());
  await back.waitForTimeout(2500);
  await back.click('#leave');
  await ended(bob);
  await ended(back);
  step('a lost line in a rematch comes back');
  await back.click('#leave');
  await bob.waitForSelector('text=Rematch on WhatsApp');
  assert.ok(await bob.locator('#again').isHidden());
  await shot(bob, 'rematch');
  const dare = await whatsapp(bob, '#tell');
  assert.match(dare, /^I just won at Checkers\. Can you beat me\?\nOr type this code in the app: [A-Z2-9]{8}$/);
  await shot(bob, 'challenge-room');
  const again = await inviteOf(bob);
  await back.goto(`${at}${again}`);
  await back.click('#invitedYes');
  await playing(back); await playing(bob);
  step('when the other one has left, one tap opens a new game and WhatsApp');
  await bob.click('#leave'); await ended(bob); await bob.click('#leave');
  await back.click('#leave');

  const late = await open(bobPhone, link);
  await late.click('#invitedYes');
  await late.waitForSelector('text=That invite is no longer open');
  assert.equal(await late.textContent('#roomTitle'), 'Checkers');
  await shot(late, 'old-invite');
  await late.close();
  step('an old invite still opens the right game');

  const cleo = await open(await phone('Cleo'), '/play/checkers');
  await cleo.waitForSelector('#share:not([hidden])');
  await cleo.click('#solo');
  await playing(cleo);
  await cleo.click('#leave');
  await cleo.waitForSelector('text=Challenge a friend on WhatsApp');
  await shot(cleo, 'solo');
  assert.match(await whatsapp(cleo, '#tell'), /^I just lost at Checkers against the computer\. Can you do better\?/);
  step('a match against the computer becomes a challenge');

  const host = await open(annPhone, '/live?game=shikaku');
  await host.click('#enter .main');
  await host.waitForSelector('text=You get a notification when somebody comes.');
  await shot(host, 'live-room');
  await host.waitForFunction(() => localStorage.getItem('og-live-called') && /\/live\/[A-Z0-9]{6}\/shikaku/.test(location.pathname));
  const room = new URL(host.url()).pathname;
  await host.close();
  const guest = await open(bobPhone, room);
  await guest.click('#enter .main');
  await until(() => sent.length > 1, 'the notification of the live room');
  assert.deepEqual(JSON.parse(sent.at(-1)), { title: 'Bob is here', body: 'Tap to play Shikaku together.', tag: 'room', url: `${room}#room` });
  const returned = await open(annPhone, `${room}#room`);
  await returned.waitForSelector('body[data-screen=game]');
  await returned.waitForFunction(() => /Ann/.test(document.getElementById('seats').textContent) && /Bob/.test(document.getElementById('seats').textContent) && !document.getElementById('humans-less').parentElement.hidden && document.getElementById('setup-note').textContent === 'At most 6 together.');
  step('the host of a live room is told who came, and is the host again');

  const danaPhone = await phone('Dana', 'ro-RO'), dana = await open(danaPhone, '/play/tintar');
  await dana.click('#alertsGo');
  await dana.waitForSelector('text=Primești o notificare când vine prietenul tău.', { timeout: 60_000 });
  await dana.waitForFunction(() => localStorage.getItem('calledRoom'));
  await shot(dana, 'romanian');
  await dana.evaluate(() => look(false));
  const code = await dana.textContent('#code'), before = sent.length;
  const friend = await open(bobPhone, `/play/tintar#tintar=${code}`);
  await friend.click('#invitedYes');
  await until(() => sent.length > before, 'the notification in Romanian');
  assert.deepEqual(JSON.parse(sent.at(-1)), { title: 'A venit prietenul tău', body: 'Apasă ca să joci Țintar.', tag: 'room', url: '/play/tintar#room' });
  await friend.close(); await dana.close();
  const gazda = await open(danaPhone, '/live?game=tintar');
  await gazda.click('#enter .main');
  await gazda.waitForSelector('text=Primești o notificare când vine cineva.');
  await gazda.waitForFunction(() => /\/live\/[A-Z0-9]{6}\/tintar/.test(location.pathname) && localStorage.getItem('og-live-called')?.includes(location.pathname.split('/')[2]));
  const camera = new URL(gazda.url()).pathname, told = sent.length;
  await shot(gazda, 'romanian-live');
  await gazda.close();
  await (await open(bobPhone, camera)).click('#enter .main');
  await until(() => sent.length > told, 'the notification of the live room in Romanian');
  assert.deepEqual(JSON.parse(sent.at(-1)), { title: 'A venit Bob', body: 'Apasă ca să jucați împreună Țintar.', tag: 'room', url: `${camera}#room` });
  step('a phone in Romanian is told in Romanian');
  assert.deepEqual(errors, []);
  console.log('Alerts and rematches work.');
} catch (error) {
  console.error(error, errors);
  process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
