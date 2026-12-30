/* Keeps the whole app on the phone, so that it opens and plays without internet. The server puts FILES in front:
   every file with its mark, so a new version of anything is fetched, and only that. With internet nothing changes:
   the server is asked first, and what is saved is the answer only when it cannot be reached. */
const PREFIX = 'opengames-', CACHE = `${PREFIX}${VERSION}`;
const SLOW_MS = 4000, REST_MS = 15_000, AT_ONCE = 3;
const KNOWN = new Map(FILES.map(([path]) => [path, addressOf(path)]));
let restUntil = 0;

function addressOf(path) { return path.split('/').map(encodeURIComponent).join('/'); }
const markOf = (response) => (response?.headers.get('etag') ?? '').replace(/^W\//, '');
const find = (cache, address) => cache.match(address, { ignoreVary: true });

async function save() {
  const cache = await caches.open(CACHE);
  const before = await Promise.all((await caches.keys()).filter((k) => k.startsWith(PREFIX)).map((k) => caches.open(k)));
  const left = [...FILES];
  const work = async () => {
    for (let next = left.pop(); next; next = left.pop()) {
      const [path, mark] = next, address = addressOf(path);
      const had = (await Promise.all(before.map((c) => find(c, address)))).find((r) => markOf(r) === mark);
      const response = had ?? await fetch(address, { cache: 'no-cache', credentials: 'omit', priority: 'low' });
      if (!response.ok) throw new Error(`${path}: ${response.status}`);
      await cache.put(address, response);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
}
addEventListener('install', (event) => { event.waitUntil(save().then(() => self.skipWaiting())); });
addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

/* A notification from the match server: a friend is here, or wants another match. A browser takes back the permission of a site
   that hides one, so it is always shown; the server sends it only when nobody looks at the page. */
addEventListener('push', (event) => {
  let says = {};
  try { says = event.data?.json() ?? {}; } catch { /* shown without words of its own */ }
  event.waitUntil(show(says));
});
const show = ({ title = 'OpenGames', body = 'Somebody is waiting for you.', tag = 'room', url = '/play' }) =>
  self.registration.showNotification(title, { body, tag, renotify: true, icon: '/web/icon-192.png', badge: '/web/icon-192.png', data: { url } });
/* Back to the page that waits. It is still open behind the chat, or the phone has thrown it away: then `#room` in the address
   lets a new page take the same seat, with the secret that only this browser has. */
addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? '/play', location.origin);
  if (url.origin !== location.origin) return;
  const isSameKind = (client) => new URL(client.url).pathname.split('/')[1] === url.pathname.split('/')[1];
  event.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find(isSameKind);
    const page = open && await open.focus().catch(() => null);
    if (page) page.postMessage({ t: 'called', url: url.pathname + url.hash });
    else await self.clients.openWindow(url.href);
  })());
});

/* What stands in for a page of the site. The page reads the address itself, so /play/checkers still opens Checkers. */
function standIn(path) {
  if (/^\/play(\/|$)/.test(path)) return () => PAGES.play;
  if (/^\/live(\/|$)/.test(path) && PAGES.live) return () => PAGES.live;
  if (path === '/quest' && PAGES.quest) return () => PAGES.quest;
  const game = /^\/games\/([a-z0-9-]+)$/.exec(path)?.[1];
  return path === '/' || game ? () => Response.redirect(game ? `/play/${game}` : '/play') : null;
}
async function answer(request, address, other) {
  const kept = async () => {
    const page = address ?? other(), cache = await caches.open(CACHE);
    return typeof page === 'string' ? find(cache, page) : page;
  };
  if (navigator.onLine === false || Date.now() < restUntil) {
    const have = await kept();
    if (have) return have;
  }
  let timer;
  try {
    const slow = new Promise((_, no) => { timer = setTimeout(() => no(new Error('too slow')), SLOW_MS); });
    const response = await Promise.race([fetch(request), slow]);
    if (response.status < 500) return response;
    return (await kept()) ?? response;
  } catch {
    restUntil = Date.now() + REST_MS;                    // the other files of the page need not wait as well
    return (await kept()) ?? Response.error();
  } finally { clearTimeout(timer); }
}
addEventListener('fetch', (event) => {
  const { request } = event, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch { return; }
  const address = KNOWN.get(path), other = !address && request.mode === 'navigate' && request.destination === 'document' ? standIn(path) : null;
  if (address || other) event.respondWith(answer(request, address, other));
});
