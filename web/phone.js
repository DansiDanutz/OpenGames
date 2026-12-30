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
