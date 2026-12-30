/* Shows the notifications of web/alerts.js. It is apart from web/sw.js, which first saves the whole app: somebody who asks to be
   told goes to the chat a moment later, and must not have to wait for that. No page is under it. */
addEventListener('install', () => { self.skipWaiting(); });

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
