/* "Tell me when my friend arrives": a notification on this device, only after the player asked for it here and the browser
   agreed. /play and the live rooms share it. The match server sends it (server/push.js) and web/alerts-sw.js shows it. */
const SCOPE = '/alerts/', SAVED = 'alerts', READY_MS = 60_000, ASK_MS = 15_000;
const isWanted = () => localStorage.getItem(SAVED) === 'on';
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let key = null, address = null;

/* 'on', 'off', 'blocked' (in the settings of the browser), 'install' (an iPhone wants the app on its Home Screen first) or
   'none' (this browser or this server has no notifications). */
export async function alertState() {
  if (!('serviceWorker' in navigator) || document.documentElement.dataset.app) return 'none';   // the app on a phone has no worker
  key ??= await fetch('/alerts', { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(ASK_MS) }).then((r) => r.json()).then((a) => a.key, () => null);
  if (!key) return 'none';
  if (!('PushManager' in globalThis) || !('Notification' in globalThis)) return isApple ? 'install' : 'none';
  if (Notification.permission === 'denied') return 'blocked';
  return isWanted() && Notification.permission === 'granted' ? 'on' : 'off';
}
const bytesOf = (text) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
/* `navigator.serviceWorker.ready` is about the worker of this page, which is another one. */
async function isActive(worker) {
  for (const until = Date.now() + READY_MS; !worker.active;) {
    if (Date.now() > until) throw new Error('the worker did not start');
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
}
async function subscribe() {
  const worker = await navigator.serviceWorker.register('/alerts-sw.js', { scope: SCOPE });
  await isActive(worker);
  const options = { userVisibleOnly: true, applicationServerKey: bytesOf(key) };
  try { return await worker.pushManager.subscribe(options); } catch (error) {
    const old = await worker.pushManager.getSubscription();
    if (!old) throw error;
    await old.unsubscribe();                              // made for another key of the server
    return worker.pushManager.subscribe(options);
  }
}
/* Where the server can reach this browser, or null while the player has not asked for it. */
export async function alertAddress() {
  if (await alertState() !== 'on') return null;
  address ??= (await subscribe()).toJSON();
  return address;
}
/* From a tap on the button: the browser asks the player. Resolves to the new state. */
export async function turnOn() {
  if (await Notification.requestPermission() !== 'granted') return alertState();
  localStorage.setItem(SAVED, 'on');
  try { await alertAddress(); } catch (error) {
    localStorage.removeItem(SAVED);
    throw error;
  }
  return alertState();
}
export async function turnOff() {
  localStorage.removeItem(SAVED);
  address = null;
  const worker = await navigator.serviceWorker.getRegistration(SCOPE);
  await (await worker?.pushManager.getSubscription())?.unsubscribe();
  return alertState();
}
/* The player tapped the notification and this page was still open: `fn` gets the address of the room. */
export const onCalled = (fn) => navigator.serviceWorker?.addEventListener('message', ({ data }) => { if (data?.t === 'called' && typeof data.url === 'string') fn(data.url); });

const usualTitle = document.title;
let isMarked = false;
/* A word in the tab while nobody looks at it, also without any permission. */
export function markTab(text) {
  if (!document.hidden) return;
  document.title = text;
  isMarked = true;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && isMarked) { isMarked = false; document.title = usualTitle; } });
