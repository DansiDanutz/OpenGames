/* Notifications: the message only one browser can read, and when a player is told. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createECDH, createPublicKey, verify } from 'node:crypto';
import { meet } from '../app/shell/wire.js';
import { createLive } from '../live/server/index.js';
import { parseMessage } from '../live/server/protocol.js';
import { Room } from '../live/server/room.js';
import { cleanAlert, cleanSubscription, createPush, seal } from '../server/push.js';
import { startMatchServer } from '../server/match-server.js';
import { until } from './helpers.js';

const b64 = (text) => Buffer.from(text, 'base64url');
/* The example of RFC 8291, section 5. */
const RFC = { own: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg', salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  sent: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN' };
const TO = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: RFC.p256dh, auth: RFC.auth } };
const ASKS = { to: TO, arrived: { title: 'Your friend is here', body: 'Tap to play.' }, again: { title: 'Another match?', body: 'Tap.' } };

test('a message is sealed as in the example of the standard', () => {
  const own = createECDH('prime256v1');
  own.setPrivateKey(b64(RFC.own));
  assert.equal(seal('When I grow up, I want to be a watermelon', RFC, { own, salt: b64(RFC.salt) }).toString('base64url'), RFC.sent);
});
test('only the notification services of browsers are ever asked', () => {
  const at = (endpoint) => cleanSubscription({ ...TO, endpoint });
  for (const good of [TO.endpoint, 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) assert.ok(at(good), good);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://localhost/x', 'https://fcm.googleapis.com.evil.example/x', 'https://evil.example/fcm.googleapis.com', 'https://fcm.googleapis.com:8443/x', 'https://a:b@fcm.googleapis.com/x', 'https://storage.googleapis.com/x', `https://fcm.googleapis.com/${'x'.repeat(1000)}`, 7, null]) assert.equal(at(bad), null, String(bad));
  for (const keys of [undefined, {}, { p256dh: RFC.p256dh }, { p256dh: RFC.auth, auth: RFC.auth }, { p256dh: RFC.p256dh, auth: 'x' }]) assert.equal(cleanSubscription({ ...TO, keys }), null);
  assert.equal(cleanAlert({ to: TO }), null);
  assert.deepEqual(cleanAlert({ ...ASKS, arrived: { title: 'a\nb', body: 'x'.repeat(500) } }).arrived, { title: 'a b', body: 'x'.repeat(160) });
  assert.equal(parseMessage(JSON.stringify({ t: 'alert', to: { ...TO, endpoint: 'https://evil.example' }, arrived: ASKS.arrived })).alert, null);
});
test('the server names itself with one key it keeps, and a service that fails stops nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-push-')), file = path.join(dir, 'push.json'), sent = [];
  let answer = () => new Response(null, { status: 201 });
  const make = () => createPush({ file, contact: 'https://play.example.org', ask: async (url, init) => { sent.push({ url, ...init }); return answer(); }, log: { error() {} } });
  const push = make(), to = cleanSubscription(TO);
  assert.equal(make().publicKey, push.publicKey);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0);   // Windows keeps no such rights
  assert.equal(await push.send(to, { title: 'x' }), true);
  await push.send(to, { title: 'y' });
  const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(sent[0].headers.authorization);
  assert.equal(key, push.publicKey);
  assert.equal(sent[1].headers.authorization, sent[0].headers.authorization, 'Apple wants the same token for a while');
  const [head, said, sig] = token.split('.'), claims = JSON.parse(b64(said)), raw = b64(key);
  assert.deepEqual([claims.aud, claims.sub], ['https://fcm.googleapis.com', 'https://play.example.org']);
  assert.ok(claims.exp - Date.now() / 1000 < 24 * 3600);
  const pub = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(`${head}.${said}`), { key: pub, dsaEncoding: 'ieee-p1363' }, b64(sig)));
  assert.equal(sent[0].redirect, 'error');
  answer = () => new Response(null, { status: 410 });
  assert.equal(await push.send(to, {}), false);
  answer = () => { throw new Error('no network'); };
  assert.equal(await push.send(to, {}), false);
  assert.equal(await push.send({ ...to, p256dh: b64(RFC.p256dh).fill(4).toString('base64url') }, {}), false, 'a key that is no key');
  fs.rmSync(dir, { recursive: true });
});

const KEY = `checkers@${'a'.repeat(64)}`;
/* A player whose page can be hidden, as behind WhatsApp. */
function player(port, ask) {
  const page = Object.assign(new EventTarget(), { hidden: false }), c = { page };
  const on = Object.fromEntries(['code', 'waiting', 'arrived', 'closed', 'paired', 'seat', 'away', 'error'].map((k) => [k, (v) => { c[k] = v ?? true; c.count = { ...c.count, [k]: (c.count?.[k] ?? 0) + 1 }; }]));
  c.see = (isSeen) => { page.hidden = !isSeen; page.dispatchEvent(new Event('visibilitychange')); };
  Object.assign(c, meet({ url: `ws://127.0.0.1:${port}`, key: KEY, ask, on, page, saysLooking: true, againMs: 20 }));
  return c;
}
async function withPush(limits, run) {
  const sent = [], push = { publicKey: 'key', send: async (to, message) => { sent.push(message); return true; } };
  const s = await startMatchServer({ limits, push });
  try { await run(s, sent); } finally { await s.close(); }
}
const calm = (ms = 60) => new Promise((r) => { setTimeout(r, ms); });

test('a host behind another app is told once, and the match waits until they look', () => withPush({}, async (s, sent) => {
  const ann = player(s.port, { t: 'create' });
  await until(() => ann.seat);
  ann.alert(ASKS);
  ann.see(false);
  await calm();
  const bob = player(s.port, { t: 'join', code: ann.code.code });
  await until(() => bob.waiting && ann.arrived);
  assert.equal(bob.waiting.isTold, true);
  assert.deepEqual(sent, [{ ...ASKS.arrived, tag: 'room', url: '/play/checkers#room' }]);
  assert.equal(ann.paired, undefined);
  ann.see(true);
  await until(() => ann.paired && bob.paired);
  assert.deepEqual([ann.paired.host, bob.paired.host], [true, false]);
  // The other one asks for a rematch while this one is in a chat.
  ann.see(false);
  await calm();
  bob.again();
  await until(() => sent.length > 1);
  assert.equal(sent[1].title, 'Another match?');
  ann.see(true);
  ann.again();
  await until(() => ann.count.paired === 2 && bob.count.paired === 2, 8000);
  assert.equal(ann.paired.match, 2);
}));
test('a host whose page is gone comes back to the same seat', () => withPush({ awayMs: 40, waitMs: 5000 }, async (s, sent) => {
  // A page that a phone throws away says nothing: only its line ends.
  const ann = {}, ws = new WebSocket(`ws://127.0.0.1:${s.port}`), say = (msg) => ws.send(JSON.stringify(msg));
  ws.onmessage = ({ data }) => { const msg = JSON.parse(data); if (msg.t === 'seat') ann.seat = msg; };
  await until(() => ws.readyState === 1);
  say({ t: 'create', key: KEY });
  await until(() => ann.seat);
  say({ t: 'alert', ...ASKS });
  await calm();
  ws.close();
  await calm(120);
  assert.equal(s.counts().open, 1, 'the room of a host who is told outlives the usual ten minutes');
  const bob = player(s.port, { t: 'join', code: ann.seat.code });
  await until(() => sent.length === 1 && bob.waiting);
  const back = player(s.port, { t: 'back', back: ann.seat.back });
  await until(() => back.paired && bob.paired);
}));
test('a friend can neither put words on the phone of the host nor learn its address', async () => {
  const sent = [], push = { publicKey: 'key', send: async (to, message) => { sent.push({ to, message }); return true; } };
  const s = await startMatchServer({ push });
  try {
    const ann = player(s.port, { t: 'create' });
    await until(() => ann.seat);
    ann.alert(ASKS);
    ann.see(false);
    await calm();
    const heard = [], ws = new WebSocket(`ws://127.0.0.1:${s.port}`), say = (msg) => ws.send(JSON.stringify(msg));
    ws.onmessage = ({ data }) => heard.push(data);
    await until(() => ws.readyState === 1);
    const own = { t: 'alert', to: { ...ASKS.to, endpoint: `${ASKS.to.endpoint}-of-the-friend` }, arrived: { title: 'Evil words', body: 'evil' }, again: { title: 'Evil words', body: 'evil' }, seat: 0, back: ann.seat.back.split('.')[0] };
    say(own);
    say({ t: 'join', code: ann.code.code, key: KEY, arrived: own.arrived, title: 'Evil words' });
    await until(() => sent.length);
    say(own);
    ann.see(true);
    await until(() => ann.paired);
    ann.see(false);
    await calm();
    const { epoch } = heard.map((text) => JSON.parse(text)).findLast((msg) => msg.t === 'paired');
    say({ t: 'again', epoch, title: 'Evil words', arrived: own.arrived, again: own.again });
    await until(() => sent.length > 1);
    for (const { to, message } of sent) { assert.equal(to.endpoint, ASKS.to.endpoint); assert.doesNotMatch(JSON.stringify(message), /evil/i); }
    assert.ok(heard.length > 1);
    for (const secret of [ASKS.to.endpoint, ASKS.to.keys.auth, ASKS.to.keys.p256dh]) assert.ok(!heard.join().includes(secret));
    ws.close();
  } finally { await s.close(); }
});
test('nobody is told who looks, did not ask, or took it back', () => withPush({}, async (s, sent) => {
  for (const [asks, isSeen] of [[[ASKS], true], [[], false], [[ASKS, null], false]]) {
    const ann = player(s.port, { t: 'create' });
    await until(() => ann.seat);
    for (const a of asks) ann.alert(a);
    ann.see(isSeen);
    await calm();
    const bob = player(s.port, { t: 'join', code: ann.code.code });
    await until(() => (isSeen ? bob.paired : bob.waiting));
    if (!isSeen) assert.equal(bob.waiting.isTold, false);
    ann.cancel(); bob.cancel();
  }
  assert.deepEqual(sent, []);
}));
test('a friend who comes and goes does not ring again and again', () => withPush({}, async (s, sent) => {
  const ann = player(s.port, { t: 'create' });
  await until(() => ann.seat);
  ann.alert(ASKS);
  ann.see(false);
  await calm();
  for (let i = 0; i < 4; i++) {
    const bob = player(s.port, { t: 'join', code: ann.code.code });
    await until(() => bob.waiting);
    bob.cancel();
    await calm(30);
  }
  assert.equal(sent.length, 1);
}));
test('rooms left waiting for hours give way when their address has too many', () => withPush({ invitesPerAddress: 2 }, async (s) => {
  const open = async () => { const ws = new WebSocket(`ws://127.0.0.1:${s.port}`), heard = []; ws.onmessage = ({ data }) => heard.push(JSON.parse(data)); await until(() => ws.readyState === 1); ws.send(JSON.stringify({ t: 'create', key: KEY })); await until(() => heard.length); return { ws, first: heard[0] }; };
  const old = await open(), other = await open();
  assert.equal((await open()).first.error, 'too_many', 'rooms with somebody in them stay');
  old.ws.send(JSON.stringify({ t: 'alert', ...ASKS }));
  await calm();
  old.ws.close();
  await calm();
  assert.equal((await open()).first.t, 'seat');
  assert.equal(s.counts().open, 2);
  assert.equal(other.ws.readyState, 1);
}));
test('a server without notifications ignores the question', async () => {
  const s = await startMatchServer({});
  assert.deepEqual(await (await fetch(`http://127.0.0.1:${s.port}/alerts`)).json(), { key: null });
  const ann = player(s.port, { t: 'create' });
  await until(() => ann.seat);
  ann.alert(ASKS);
  const bob = player(s.port, { t: 'join', code: ann.code.code });
  await until(() => ann.paired && bob.paired);
  await s.close();
});

test('the host of a live room is told who came, and nobody else is', async () => {
  const rung = [], { catalogue } = await createLive({ games: [] }), clock = { ms: 1e6 };
  const room = new Room('ABCDEF', { catalogue, now: () => clock.ms, ring: (to, message) => rung.push(message) });
  const person = (n) => ({ token: `member-token-number-${n}`, name: `P${n}`, send() {} }), [ann, bob, cleo, dan] = [1, 2, 3, 4].map(person);
  const alert = cleanAlert({ to: TO, arrived: { title: '%name% is here', body: 'Tap.' } });
  room.join(ann);
  room.handle(0, { t: 'alert', alert });
  room.join(bob);
  assert.equal(rung.length, 0, 'the host looks');
  room.handle(1, { t: 'alert', alert: null });
  assert.ok(room.alert, 'a guest has no say in it');
  room.handle(0, { t: 'look', isHidden: true });
  room.join(cleo);
  assert.deepEqual(rung, [{ title: 'P3 is here', body: 'Tap.', tag: 'room', url: '/live/ABCDEF/chestnuts#room' }]);
  room.join(dan);
  assert.equal(rung.length, 1, 'not twice in a minute');
  room.leave(3, dan.send);
  clock.ms += 61_000;
  room.tick();
  room.leave(0, ann.send);
  room.join(dan);
  assert.equal(rung.length, 2);
  clock.ms += 61_000;
  room.join({ ...ann, isHidden: false });
  assert.equal(rung.length, 2, 'nobody rings for themselves');
  room.quitSeat(room.leader, ann.send);
  assert.equal(room.alert, null);
});
