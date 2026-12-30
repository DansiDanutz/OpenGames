/* Notifications for a phone that shows another app: Web Push, the way browsers share (RFC 8030, 8188, 8291, 8292).
   A browser gives an address at the notification service of its maker and two keys, and this server sends one small message there
   that only that browser can read. Nothing about a player is written down: the addresses live with their room, in memory. */
import fs from 'node:fs';
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';

const HOUR = 3600, JWT_SECONDS = 12 * HOUR, TTL_SECONDS = 15 * 60, SEND_MS = 10_000;
const MAX_ENDPOINT = 1000, MAX_TEXT = 160, MAX_SERVICES = 50;
/* The services of Google, Mozilla, Apple and Microsoft. A player names the address, so nothing else may be asked. */
const SERVICES = /^(fcm\.googleapis\.com|jmt17\.google\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/;
const B64 = /^[A-Za-z0-9_-]+$/;
const b64 = (data) => Buffer.from(data).toString('base64url');
const bytes = (v, length) => (typeof v === 'string' && v.length <= 200 && B64.test(v) && Buffer.from(v, 'base64url').length === length ? Buffer.from(v, 'base64url') : null);

/* What a browser says about itself, checked, or null. */
export function cleanSubscription(v) {
  const at = typeof v?.endpoint === 'string' && v.endpoint.length <= MAX_ENDPOINT && URL.canParse(v.endpoint) ? new URL(v.endpoint) : null;
  if (!at || at.protocol !== 'https:' || at.port || at.username || at.password || !SERVICES.test(at.hostname)) return null;
  const pub = bytes(v.keys?.p256dh, 65), auth = bytes(v.keys?.auth, 16);
  return pub?.[0] === 4 && auth ? { endpoint: at.href, p256dh: v.keys.p256dh, auth: v.keys.auth } : null;
}
/* The words of a notification. The player's own page wrote them, in its language; %name% is whoever came. */
const cleanText = (v) => (typeof v === 'string' ? v.replace(/\p{C}+/gu, ' ').trim().slice(0, MAX_TEXT) : '');
export function cleanNote(v) {
  const title = cleanText(v?.title), body = cleanText(v?.body);
  return title ? { title, body } : null;
}

/* What a page asks for: where to send it, what to say when somebody comes, and when the other one wants to play again. */
export function cleanAlert(v) {
  const to = cleanSubscription(v?.to), arrived = cleanNote(v?.arrived);
  return to && arrived ? { to, arrived, again: cleanNote(v.again) } : null;
}

function newPair() {
  const pair = createECDH('prime256v1');
  pair.generateKeys();
  return pair;
}
/* One message for one browser (RFC 8291). `own` and `salt` are given only by the test. */
export function seal(text, { p256dh, auth }, { own = newPair(), salt = randomBytes(16) } = {}) {
  const pub = own.getPublicKey(), theirs = Buffer.from(p256dh, 'base64url');
  const secret = hkdfSync('sha256', own.computeSecret(theirs), Buffer.from(auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, pub]), 32);
  const key = Buffer.from(hkdfSync('sha256', Buffer.from(secret), salt, 'Content-Encoding: aes128gcm\0', 16));
  const nonce = Buffer.from(hkdfSync('sha256', Buffer.from(secret), salt, 'Content-Encoding: nonce\0', 12));
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  const size = Buffer.alloc(5);
  size.writeUInt32BE(4096);
  size[4] = pub.length;
  return Buffer.concat([salt, size, pub, cipher.update(text), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
}

/* The key that names this server to the services. Browsers are tied to it, so it is made once and kept. */
function readKey(file) {
  if (file && fs.existsSync(file)) return createPrivateKey({ key: JSON.parse(fs.readFileSync(file, 'utf8')), format: 'jwk' });
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  if (file) fs.writeFileSync(file, JSON.stringify(privateKey.export({ format: 'jwk' })), { mode: 0o600 });
  return privateKey;
}

/* contact: an https or mailto address of whoever runs this server, which the services ask for. */
export function createPush({ file = null, contact, ask = fetch, clock = Date.now, log = console }) {
  const key = readKey(file), { x, y } = key.export({ format: 'jwk' });
  const publicKey = b64(Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]));
  const tokens = new Map();                              // service -> { token, until }: Apple wants the same one for a while
  function tokenFor(service) {
    const now = Math.floor(clock() / 1000), had = tokens.get(service);
    if (had && had.until - now > HOUR) return had.token;
    const until = now + JWT_SECONDS, said = [{ typ: 'JWT', alg: 'ES256' }, { aud: service, exp: until, sub: contact }].map((part) => b64(JSON.stringify(part))).join('.');
    const token = `${said}.${b64(sign('sha256', Buffer.from(said), { key, dsaEncoding: 'ieee-p1363' }))}`;
    if (tokens.size >= MAX_SERVICES) tokens.delete(tokens.keys().next().value);
    tokens.set(service, { token, until });
    return token;
  }
  return {
    publicKey,
    /* Sends { title, body, tag, url } to one browser. Resolves to whether the service took it; never throws. */
    async send(to, message) {
      try {
        const res = await ask(to.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(SEND_MS), body: seal(JSON.stringify(message), to),
          headers: { ttl: String(TTL_SECONDS), urgency: 'high', 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', authorization: `vapid t=${tokenFor(new URL(to.endpoint).origin)}, k=${publicKey}` } });
        await res.body?.cancel();
        if (!res.ok) log.error(`A notification was refused by ${new URL(to.endpoint).hostname}: ${res.status}`);
        return res.ok;
      } catch (error) {
        log.error('A notification was not sent:', error.message);
        return false;
      }
    },
  };
}
