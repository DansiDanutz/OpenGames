/* What the app's main process does on a computer, done by the browser: opens games in a locked frame, asks the
   match server, copies invites, and offers to install the app. */
import * as alerts from '/web/alerts.js';
import * as install from '/web/install.js';
import * as lobby from '/web/lobby.js';
import { inviteText, resultText, whatsappUrl } from '/app/shell/invite.js';
import { guardBack } from '/web/back.js';
import { isSaved, wholePage } from '/web/saved.js';

const WARM_MS = 20_000, MAX_WARM = 8, HEAD = 110;
const MAX_MESSAGE = 32 * 1024, MAX_PER_SECOND = 200, REACH_MS = 2500, CALM_MS = 1000, WAIT_MS = 15_000;
const frames = new Map();                               // the token of a match -> its frame; two when two people share a phone
let library = [], opened = 0, place = {}, second = 0, used = 0;
let warm = null;                                        // the page of a game that is fetched before it is needed
let opening = false, hasOpened = false;                 // a game that is being fetched, and whether one was
let onGame = () => {}, onGone = () => {};

/* Where the website is. The iPhone's app has its pages under an address of its own and says here whose they are. */
const SITE = new URL(document.documentElement.dataset.site ?? location.origin);

const find = (id) => {
  const game = library.find((g) => g.id === id);
  if (!game) throw new Error('unknown game');
  return game;
};
async function ask(where, init = {}, ms = 15_000) {
  const res = await fetch(where, { ...init, signal: AbortSignal.timeout(ms), credentials: 'omit', redirect: 'error' });
  if (!res.ok && res.status !== 422) throw new Error(`the server answered ${res.status}`);
  return res.json();
}
function dropWarm() { warm?.frame.remove(); warm = null; }
function closeGame() {
  opened += 1;
  opening = false;
  dropWarm();
  for (const frame of frames.values()) frame.remove();
  frames.clear();
}
function frameOf(game, isOnline = true) {
  const frame = document.createElement('iframe');
  if (isOnline) frame.setAttribute('sandbox', 'allow-scripts');   // without internet web/frame.js locks the game itself
  frame.title = game.name;
  frame.name = language.now;                            // a game in a locked frame learns the language from this
  frame.className = 'game';
  frame.src = isOnline ? `/table/${game.id}/${game.page}` : '/web/frame.html';
  return frame;
}
/* Whether the server answers now. A phone in an airplane may say it is online and reach nothing. */
const isReachable = () => (navigator.onLine === false ? Promise.resolve(false) : fetch('/health', { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(REACH_MS) }).then((r) => r.ok, () => false));
addEventListener('message', (event) => {
  const isWarm = !!warm && event.source === warm.frame.contentWindow;
  const [token] = [...frames].find(([, frame]) => event.source === frame.contentWindow) ?? [];
  if (!token && !isWarm) return;
  const now = Math.floor(Date.now() / 1000);
  if (now !== second) { second = now; used = 0; }
  if (++used > MAX_PER_SECOND) { if (isWarm) { dropWarm(); opening = false; } else { closeGame(); onGone(); } return; }
  if (typeof event.data !== 'string' || event.data.length > MAX_MESSAGE) return;
  let msg;
  try { msg = JSON.parse(event.data); } catch { return; }
  if (msg?.t === 'ready') { opening = false; hasOpened ||= !isWarm; }
  if (isWarm) { if (warm.said.length < MAX_WARM) warm.said.push(msg); return; }
  onGame(token, msg);
});

globalThis.desk = {
  async games() {
    const answer = await globalThis.gamesSoon ?? await ask('/web/games.json');
    library = answer.games;
    return { server: `${SITE.protocol === 'https:' ? 'wss' : 'ws'}://${SITE.host}/`, stun: answer.stunPort ? `stun:${SITE.hostname}:${answer.stunPort}` : null, games: library };
  },
  /* beside: a second page of the same match, for the other player on this phone. */
  async openGame(id, mine, { beside = false } = {}) {
    const game = find(id);
    const ahead = !beside && warm?.id === id && (warm.said.length || Date.now() - warm.since < WARM_MS) ? warm : null;
    if (ahead) warm = null;
    if (!beside) closeGame();
    if (ahead) {
      frames.set(mine, ahead.frame);
      ahead.token = mine;
      ahead.frame.classList.remove('away');
      Object.assign(ahead.frame.style, place);
      opening = !ahead.said.length;
      hasOpened ||= !opening;
      for (const msg of ahead.said) onGame(mine, msg);
      return;
    }
    opening = true;
    const turn = opened, whole = await isSaved(game) && !(await isReachable()) ? await wholePage(game) : null;
    if (turn !== opened) return;                         // the player has left in the meantime
    const frame = frameOf(game, whole === null);
    frames.set(mine, frame);
    // A frame that loads a second time tried to go somewhere else.
    let loads = 0;
    frame.onload = () => {
      if (++loads > 1 && frames.get(mine) === frame) { closeGame(); onGone(); return; }
      if (whole !== null) frame.contentWindow.postMessage(whole, location.origin);
    };
    Object.assign(frame.style, place);
    document.body.append(frame);
  },
  /* Fetches a game while the player still reads the invite or waits for the friend, so that the match starts at once. The page
     of the game is a real one in its own frame, beside the screen: a locked frame shares no saved files with another. */
  warmGame(id) {
    if (frames.size || warm?.id === id || navigator.onLine === false) return;
    dropWarm();
    const frame = frameOf(find(id)), mine = { id, frame, since: Date.now(), said: [], token: null };
    let loads = 0;
    frame.onload = () => {
      if (++loads < 2) return;
      if (warm === mine) dropWarm(); else if (frames.get(mine.token) === frame) { closeGame(); onGone(); }
    };
    frame.classList.add('away');
    Object.assign(frame.style, { left: 0, top: `${HEAD}px`, width: `${innerWidth}px`, height: `${Math.max(HEAD, innerHeight - HEAD)}px` });
    warm = mine;
    opening = true;
    document.body.append(frame);
  },
  async closeGame() { closeGame(); },
  /* Two people on one phone: one page is shown, or none while the phone changes hands. */
  canShare: true,
  showGame(mine) { for (const [token, frame] of frames) frame.classList.toggle('away', token !== mine); },
  async placeGame({ x, y, width, height }) {
    place = { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` };
    for (const frame of frames.values()) Object.assign(frame.style, place);
  },
  async toGame(mine, msg) { frames.get(mine)?.contentWindow?.postMessage(msg, '*'); },
  submitResult: (transcript) => ask(`/result?ticket=${encodeURIComponent(transcript.terms.ticket)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(transcript) }, 60_000),
  async accountOn() {
    const { on, email, google } = await ask('/account');
    return on === true ? { email: email === true, google: google === true } : null;
  },
  /* Who answers for this server, for a report. */
  contact: async () => (await ask('/account')).contact ?? null,
  /* To Google and back to this page. */
  toGoogle(url) {
    if (new URL(url).origin !== 'https://accounts.google.com') throw new Error('not Google');
    location.assign(url);
  },
  async account(action, body) {
    const res = await fetch(`/account/${encodeURIComponent(action)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000), credentials: 'omit', redirect: 'error' });
    return { ok: res.ok, body: await res.json() };
  },
  /* The admin view opens in a browser only. */
  canAdmin: true,
  /* { game } for one game, { me } for all games together with the place of this player, { me, day } for the daily missions. */
  leaderboard: ({ game, me, day }) => ask(`/leaderboard?${new URLSearchParams(game ? { game: find(game).id } : day ? { of: 'missions', me, day } : { me })}`),
  async openLink(id, kind) {
    const game = find(id), url = kind === 'support' ? game.support : game.sponsor?.url;
    if (!url) throw new Error('unknown link');
    if (confirm(language.say(`Open ${new URL(url).hostname}?\n\n${url}\n\nThis page does not belong to OpenGames.`))) open(url, '_blank', 'noopener,noreferrer');
  },
  async invite(id, code, how, says) {
    const text = inviteText({ game: find(id), code, server: SITE.origin, ...says });
    if (how === 'whatsapp') open(whatsappUrl(text), '_blank', 'noopener,noreferrer');
    else await navigator.clipboard.writeText(how === 'code' ? code : language.invite(text));
  },
  /* The result of a match, for a friend the player picks in WhatsApp. */
  async tell(id, result) { open(whatsappUrl(resultText({ game: find(id), server: SITE.origin, result })), '_blank', 'noopener,noreferrer'); },
  /* A notification when the friend arrives. The app on a phone (web/phone.js) has none. */
  alerts: document.documentElement.dataset.app ? null : alerts,
  /* Offers the app to somebody who came by an invite and has played. */
  install,
  /* The list of all games, over whatever is open. */
  lobby,
  onGame(fn) { onGame = fn; },
  onGameGone(fn) { onGone = fn; },
};

/* The name and the key of a player stay in this browser, so nobody signs in again. */
navigator.storage?.persist?.().catch(() => {});

/* Back on a phone presses the button that goes back on this screen. In the middle of a match it only says how to stop. */
const byId = (id) => document.getElementById(id), screenNow = () => document.body.dataset.screen;
const GO_BACK = { room: 'roomBack', nearby: 'nearbyBack', terms: 'termsNo', board: 'boardBack', signin: 'signinBack', admin: 'adminBack', invited: 'invitedNo', wait: 'cancel' };
let hush;
const screenChanged = guardBack({
  isInside: () => screenNow() !== 'library',
  back() {
    if (lobby.isOpen()) { lobby.close(); return; }
    const isRunning = screenNow() === 'match' && byId('leave').textContent === 'Give up';
    if (!isRunning) { byId(GO_BACK[screenNow()] ?? 'leave').click(); return; }
    byId('notice').textContent = 'You are in the middle of a game. Tap Give up to stop.';
    clearTimeout(hush);
    hush = setTimeout(() => { byId('notice').textContent = ''; }, 4000);
  },
});
/* The screen stays on during a match: a dark phone loses the line to the other player. */
let lock = null;
async function keepAwake() {
  const isWanted = screenNow() === 'match' && !document.hidden;
  if (isWanted && (!lock || lock.released)) lock = await navigator.wakeLock?.request('screen').catch(() => null);
  if (screenNow() !== 'match') { lock?.release(); lock = null; }
}
new MutationObserver(() => { lobby.close(); screenChanged(); keepAwake(); }).observe(document.body, { attributeFilter: ['data-screen'] });
document.addEventListener('visibilitychange', keepAwake);

/* The whole app is kept on this phone, so it also opens in an airplane. That is about 2 MB, and on a slow line it
   would hold up the game somebody was just invited to. So it waits: for the list of games, for the first game to be
   there, or for a while on another screen. */
const calm = () => new Promise((resolve) => {
  const since = Date.now(), look = setInterval(() => {
    const waited = Date.now() - since;
    if (opening || !screenNow() || !library.length || waited < CALM_MS) return;
    if (screenNow() !== 'library' && !hasOpened && waited < WAIT_MS) return;
    clearInterval(look);
    resolve();
  }, 500);
});
const saved = document.getElementById('saved');
function sayOffline() { document.body.classList.toggle('is-offline', navigator.onLine === false); }
for (const type of ['online', 'offline']) addEventListener(type, sayOffline);
sayOffline();
if ('serviceWorker' in navigator && !document.documentElement.dataset.app) {   // the app on a phone has every file in it
  calm().then(() => navigator.serviceWorker.register('/sw.js')).then((worker) => {
    saved.hidden = false;
    if (!worker.active) saved.textContent = 'Saving the games on this device\u2026';
    return navigator.serviceWorker.ready;
  }).then(() => { saved.textContent = 'Saved on this device. You can also play without internet.'; }).catch(() => { saved.hidden = true; });
}

/* Only an app can find the phones nearby, so the page in a browser says where it is. */
document.getElementById('androidApp').hidden = !/Android/.test(navigator.userAgent) || Boolean(document.documentElement.dataset.app);

install.useButton(document.getElementById('install'));
