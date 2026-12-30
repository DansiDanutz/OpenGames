/* "Put OpenGames on your phone": offered to somebody who came by an invite, once they have played. /play and the live rooms
   share it. Chrome and others on Android install with one tap; on an iPhone only the person can do it, from the Share menu,
   so there the card says how. It never lies over the buttons of a match, and it takes no focus. */
const QUIET_MS = 7 * 24 * 60 * 60_000, THANKS_MS = 6000;
const LATER = 'installLater', DONE = 'installed', INVITED = 'invited';
const agent = navigator.userAgent;
const isApple = /iPhone|iPad|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(agent);
/* A page shown inside Instagram, Facebook and the like has no way to the Home Screen. */
const isInside = isApple ? !/Safari\//.test(agent) || /FBA[NV]|Instagram|GSA\//.test(agent) : /; wv\)/.test(agent);
const isApp = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true || !!document.documentElement.dataset.app;
let offered = null, card = null, timer = 0, wanted = null, button = null;

const el = (tag, props = {}, ...kids) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };
/* The sign of Share on an iPhone. */
function shareSign() {
  const make = (tag, props) => { const node = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(props)) node.setAttribute(k, v); return node; };
  const svg = make('svg', { viewBox: '0 0 20 24', 'aria-hidden': 'true' });
  svg.append(make('path', { d: 'M6 9H3v13h14V9h-3M10 15V2M6 6l4-4 4 4' }));
  return svg;
}
/* 'tap': the browser installs it. 'steps': the person does it. 'wait': the browser has not offered it (yet), or has it already. */
function wayNow() {
  if (offered) return 'tap';
  if (isApple) return 'steps';
  return isAndroid && !isInside && !('onbeforeinstallprompt' in globalThis) ? 'steps' : 'wait';
}
function stepsOf() {
  if (isApple && isInside) return [['This page is open inside another app. Open its menu and choose “Open in Safari” or “Open in browser”.'], ['There, tap Share and then “Add to Home Screen”.', shareSign()]];
  if (isApple) return [['Tap Share. In newer versions of Safari it is behind the three dots next to the address.', shareSign()], ['Scroll down and tap “Add to Home Screen”.'], ['Tap “Add”.']];
  return [['Open the menu of your browser, the three dots.'], ['Tap “Install” or “Add to Home screen”.']];
}
function close() { card?.remove(); card = null; }
function later() { localStorage.setItem(LATER, String(Date.now())); wanted = null; close(); }
function done() { localStorage.setItem(DONE, 'yes'); wanted = null; drawButton(); }
function thank() {
  done();
  // The app promises games without internet. /play saves them by itself, but a live room does not.
  navigator.serviceWorker?.register('/sw.js').catch((error) => console.info('The games are not saved yet:', error.message));
  if (!card) return;
  const mine = card;
  mine.replaceChildren(el('p', { textContent: 'Done. You find OpenGames next to your other apps.' }));
  setTimeout(() => { if (card === mine) close(); }, THANKS_MS);
}
async function install() {
  const asked = offered;
  if (!asked) return;
  offered = null;                                       // a browser lets each offer be used once
  drawButton();
  await asked.prompt();
  if ((await asked.userChoice).outcome === 'accepted') thank(); else later();
}
function show({ brief = false } = {}) {
  close();
  const way = wayNow();
  const steps = el('ol', { hidden: brief }, ...stepsOf().map(([text, sign]) => el('li', {}, el('span', { textContent: text }), ...(sign ? [sign] : []))));
  const added = el('button', { type: 'button', className: 'yes', textContent: 'It is on my phone now', hidden: brief, onclick: () => { done(); close(); } });
  const how = el('button', { type: 'button', className: 'yes', textContent: 'Show me how', hidden: !brief, onclick: () => { steps.hidden = added.hidden = false; how.hidden = true; card.dataset.open = 'yes'; } });
  card = el('section', { id: 'getApp', className: brief ? 'brief' : '', ariaLabel: 'Install the app' },
    el('div', { className: 'head' }, el('img', { src: '/web/icon-192.png', alt: '' }), el('div', {}, el('h2', { textContent: 'Put OpenGames on your phone' }), el('p', { textContent: 'One tap opens all the games, also without internet. It is free.' }))),
    ...(way === 'tap' ? [] : [steps]),
    el('div', { className: 'choice' }, el('button', { type: 'button', textContent: 'Not now', onclick: later }), ...(way === 'tap' ? [el('button', { type: 'button', className: 'yes', textContent: 'Install the app', onclick: install })] : [how, added])));
  document.body.append(card);
}
/* This visit began with an invite. The tab remembers it, also when a phone throws the page away. */
export const invited = () => { if (!isApp) sessionStorage.setItem(INVITED, 'yes'); };
/* After a match. brief: the steps come only when asked for, where the next round starts by itself. */
export function offer({ brief = false, delay = 0 } = {}) {
  hide({ keepSteps: true });
  if (card) return;
  const said = Number(localStorage.getItem(LATER));
  if (isApp || !(isApple || isAndroid) || !sessionStorage.getItem(INVITED) || navigator.onLine === false || (said && Date.now() - said < QUIET_MS)) return;
  if (!offered && localStorage.getItem(DONE)) return;   // a browser that offers it again has it no longer
  timer = setTimeout(() => { if (wayNow() === 'wait') wanted = { brief }; else show({ brief }); }, delay);
}
/* Something else begins. That is no answer, so the next match asks again. keepSteps: where rounds begin by themselves,
   somebody who is reading the steps keeps them. */
export function hide({ keepSteps = false } = {}) {
  clearTimeout(timer);
  wanted = null;
  if (!(keepSteps && card?.dataset.open)) close();
}
/* The button that is always there, for everybody whose browser can do it. */
function drawButton() { if (button) button.hidden = isApp || !(offered || isApple); }
export function useButton(node) {
  button = node;
  button.onclick = () => { if (offered) install(); else if (card) close(); else show(); };
  drawButton();
}
addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  offered = event;
  drawButton();
  if (wanted) { const how = wanted; wanted = null; show(how); }
});
addEventListener('appinstalled', () => { offered = null; thank(); });
addEventListener('keydown', (event) => { if (event.key === 'Escape' && card) later(); });
