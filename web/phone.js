/* Only in the apps for phones (android/ and ios/): the way from the page to the phone's Bluetooth. The app sends one
   end of a line to this page and to nobody else; a game in its frame never gets it. */
let port = null;
const early = [];
const line = {
  onEvent: () => {},
  send(command) { if (port) port.postMessage(JSON.stringify(command)); else early.push(command); },
};
/* What the Android app sends comes from no window, what the iPhone's app sends from this one. A message of a game's
   frame always comes from that frame. */
addEventListener('message', (event) => {
  if (port || (event.source && event.source !== window) || event.data !== 'opengames-line' || event.ports.length !== 1) return;
  [port] = event.ports;
  port.onmessage = ({ data }) => { let msg; try { msg = JSON.parse(data); } catch { return; } line.onEvent(msg); };
  for (const command of early.splice(0)) line.send(command);
});
dispatchEvent(new Event('opengames-ready'));             // the iPhone's app waits for this word
desk.nearby = line;
/* Google does not let anybody sign in inside an app's page. */
const { accountOn } = desk;
desk.accountOn = async () => { const ways = await accountOn(); return ways?.email ? { ...ways, google: false } : null; };
const saved = document.getElementById('saved');
saved.textContent = 'Every game is in this app. You can also play without internet.';
saved.hidden = false;
/* The app is here already. */
document.getElementById('install').hidden = true;
/* Apple wants the way to the privacy page inside the app. */
if (document.documentElement.dataset.app === 'ios') {
  const link = document.createElement('a');
  Object.assign(link, { href: '/privacy', textContent: 'Privacy' });
  document.querySelector('.prefs').append(link);
}

/* Only equal versions of a game can meet online. An app that is older than the website says so, and where the new one is.
   Nearby and alone it plays on. Without internet there is nothing to compare. */
const newer = document.getElementById('androidApp');
async function compare() {
  const answers = await Promise.all(['/web/games.json', '/android/games.json'].map((where) => fetch(where, { cache: 'no-store', credentials: 'omit' })));
  if (!answers.every((r) => r.ok)) return;
  const [{ games }, there] = await Promise.all(answers.map((r) => r.json()));
  const old = games.filter((g) => there[g.id] !== g.hash);
  newer.hidden = !old.length;
  newer.textContent = `This app is too old to play ${old.length === games.length ? 'any game' : old.length === 1 ? old[0].name : `${old.length} of the games`} online. Get the new one`;
}
const look = () => compare().catch(() => {});
if (document.documentElement.dataset.app === 'android') {   // the iPhone's app is renewed by its store
  addEventListener('online', look);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
  look();
}
