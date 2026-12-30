/* Only in the app for Android phones (android/): the way from the page to the phone's Bluetooth. The app sends one
   end of a line to this page and to nobody else; a game in its frame never gets it. */
let port = null;
const early = [];
const line = {
  onEvent: () => {},
  send(command) { if (port) port.postMessage(JSON.stringify(command)); else early.push(command); },
};
/* What the app itself sends comes from no window; a message of a game's frame always has one. */
addEventListener('message', (event) => {
  if (port || event.source || event.data !== 'opengames-line' || event.ports.length !== 1) return;
  [port] = event.ports;
  port.onmessage = ({ data }) => { let msg; try { msg = JSON.parse(data); } catch { return; } line.onEvent(msg); };
  for (const command of early.splice(0)) line.send(command);
});
desk.nearby = line;
/* Google does not let anybody sign in inside an app's page. */
const { accountOn } = desk;
desk.accountOn = async () => { const ways = await accountOn(); return ways?.email ? { ...ways, google: false } : null; };
const saved = document.getElementById('saved');
saved.textContent = 'Every game is in this app. You can also play without internet.';
saved.hidden = false;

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
addEventListener('online', look);
document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
look();
