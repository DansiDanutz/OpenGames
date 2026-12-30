/* The page of a live room: home, menu, line to the server, and whichever game is on the table. */
import * as board from '../../kit/sound.js';
import { Alone } from './alone.js';
import { Audio } from './audio.js';
import { Net, forgetRoom, playerToken, rememberRoom, rememberedRoom, storage } from './net.js';
import { TableFrame } from './table-frame.js';
import { Interface, EMOTES } from './ui.js';
import { earn } from '../../app/shell/points.js';
import { tell } from '../../app/shell/progress.js';
import { blocked } from '../../app/shell/safe.js';
import { sign } from '../../app/shell/session.js';
import { account, identity } from '../../app/shell/store.js';
import * as alerts from '../../web/alerts.js';
import * as install from '../../web/install.js';
import * as lobbyOfGames from '../../web/lobby.js';

const ARENA = 'chestnuts';
const RESULT_AFTER_MS = 1200, REACH_MS = 2500, BOARD_MS = 10_000;
const isTouch = matchMedia('(pointer: coarse)').matches;
document.body.classList.toggle('is-touch', isTouch);

const audio = new Audio();
const roomInLink = location.pathname.match(/^\/live\/([a-z0-9]{6})(?:\/[a-z0-9-]+)?$/i)?.[1].toUpperCase() ?? null;
/** The room this person opened with a notification asked for, and their seat in it, for a page that a phone has thrown away. */
const CALLED = 'og-live-called';
let slot = -1;
let round = 0;
let lobby = null;
let arena = null;
let arenaAsked = null;
let tableRound = null;
let lastMove = null;
let resultTimer = 0;
let isCut = false;                                       // the line was lost since the last word about the room
let earned = { id: null, text: null };
let hasPlayed = false;
/** Whether this person came by somebody's link, and not back to a seat of their own. */
const isGuest = roomInLink !== null && location.hash !== '#room' && !rememberedRoom(roomInLink);

/** Whether the server answers now. In an airplane a phone may say it is online and reach nothing. */
const isReachable = () => (navigator.onLine === false ? Promise.resolve(false) : fetch('/health', { cache: 'no-store', signal: AbortSignal.timeout(REACH_MS) }).then((r) => r.ok, () => false));
/** The room on the server, or without internet the arena on this phone. */
async function join(name, game, ranked) {
  const room = roomInLink ?? net.room ?? null, isNear = room !== null || await isReachable();
  if (!isNear && game !== ARENA) { goHome('There is no internet. You can play this game alone or by two on one phone: open it from the list of games.'); return; }
  net = isNear ? online : new Alone({ onMessage: receive });
  ui.setAlone(!isNear);
  net.join({ name, room, game, ranked });
}

/** Where this phone sits, noted again whenever the page may be about to go. */
const noteSeat = () => { if (net === online && net.room && !net.isStopped) rememberRoom({ room: net.room, name: net.name, game: net.game, ranked: net.ranked }); };

const send = (message) => net.send(message);
const emote = (e) => send({ t: 'emote', e });
/** The browser drops this lock whenever the page is hidden, so it is asked for again. */
const keepAwake = () => navigator.wakeLock?.request('screen').catch((error) => console.info('The screen may go dark:', error.message));

const ui = new Interface({
  isTouch,
  enter(name, game, ranked) {
    if (isGuest) install.invited();
    install.hide();
    document.activeElement?.blur();
    scrollTo(0, 0);
    audio.unlock();
    audio.effect('tap');
    board.play('tick');                                  // a phone lets it sound from now on, because this is a tap
    ui.show('game');
    join(name, game, ranked);
    keepAwake();
  },
  pick: (id) => setTable(id),
  start: () => { audio.effect('tap'); send({ t: 'start' }); },
  mute() {
    audio.setMuted(!audio.isMuted);
    ui.setMuted(audio.isMuted);
    board.setSound(!audio.isMuted);
    board.play('tick');
  },
  setup: (kind, n) => { audio.effect('tap'); send({ t: kind, n }); },
  game: (id) => { audio.effect('tap'); send({ t: 'game', id }); },
  option: (id, value) => send({ t: 'option', id, value }),
  stop: () => send({ t: 'stop' }),
  leave() { send({ t: 'leave' }); goHome(''); if (hasPlayed) install.offer(); },
  emote,
  alerts: switchAlerts,
  block({ id, marks }) {
    blocked.add(...marks);
    send({ t: 'block', id });
    ui.toast('Blocked. You will not play with this player again.');
  },
  /** Who reads the reports. Null when the server names nobody or does not answer. */
  contact: () => fetch('/account', { cache: 'no-store', signal: AbortSignal.timeout(BOARD_MS) }).then((r) => r.json()).then((a) => a.contact ?? null, () => null),
  board: showBoard,
});
ui.setMuted(audio.isMuted);
board.setSound(!audio.isMuted);
const table = new TableFrame({ place: document.getElementById('table'), onMove(move) { lastMove = move; send({ t: 'm', r: round, move }); }, onSound: board.play });

/** The arena is large, so it is fetched the first time somebody wants it. Then it asks for the round as it is by now. */
async function loadArena() {
  document.fonts.load('800 40px "Gabarito"').catch((error) => console.info('The names use another font:', error.message));
  try {
    const { ChestnutView } = await import('./chestnuts.js');
    arena = new ChestnutView({ ui, audio, send, onEmote: emote, isTouch });
    arena.setSlot(slot);
    arena.setActive(document.body.dataset.game === ARENA);
    if (lobby?.game !== ARENA) return;
    arena.lobby(lobby);
    send({ t: 'sync' });
  } catch (error) {
    console.error('The arena did not load:', error);
    arenaAsked = null;
    ui.toast('The game did not load. Please reload the page.');
  }
}

/** Which game is on the table; the others stand still. */
function setTable(id) {
  document.body.dataset.game = id;
  if (id === ARENA) arenaAsked ??= loadArena();
  else audio.intensity = 0;
  arena?.setActive(id === ARENA);
}

function startTable(message) {
  document.getElementById('wait').hidden = message.me >= 0;
  document.getElementById('table').hidden = message.me < 0;
  if (message.me < 0) {
    table.close();
    ui.setWaiting(message.players);
    return;
  }
  // After a lost line the page keeps what is on it: the blocks of a race, whose last move is told again, or the ships
  // that are being placed. Once a move was made in a game for two, the server knows best and the page starts from that.
  const here = `${net.room}:${message.round}`;
  if ((message.scores || !lastMove) && tableRound === here && table.id === message.game) {
    if (message.scores) ui.setScores(message.scores);
    onMessage.view({ view: message.view, by: 1 - message.me, players: message.players, isAgain: true });
    if (lastMove) send({ t: 'm', r: round, move: lastMove });
    return;
  }
  tableRound = here;
  lastMove = null;
  table.open(message.game, ui.gameName(message.game));
  table.tell({ t: 'start', me: message.me, view: message.view, options: message.options, players: message.players.map((name) => ({ name })) });
  if (message.scores) ui.setScores(message.scores);
}

/** A guest came to play, so the game is fetched while they type their name or wait for the start. A host alone may be in the
    chat with the invite, where a phone throws a large page away sooner. */
function prepareTable() {
  const isWanted = net === online && lobby?.phase === 'lobby' && (lobby.present > 1 || isGuest);
  if (isWanted && lobby.game !== ARENA) table.prepare(lobby.game, ui.gameName(lobby.game));
}

/** The same points as on /play. The end of a round is told again after a lost line, and counts once. */
function pointsFor({ id, w, played, people }) {
  if (!played || id === earned.id) return played ? earned.text : null;
  const outcome = w < 0 ? 'draw' : w === slot ? 'win' : 'loss';
  const gain = earn({ game: lobby.game, outcome, withPeople: people > 0, isHard: lobby.options?.level === 'hard', key: id }, ui.games.filter((g) => g.id !== ARENA));
  earned = { id, text: gain && tell(gain) };
  return earned.text;
}

/** The server asks which device this is. Its key, the same one as on /play, never leaves the browser. */
async function proveDevice({ nonce, room }) {
  try {
    const me = await identity();
    send({ t: 'me', pub: me.pub, sig: await sign(me, { opengames: 'live', host: location.host, room, nonce }) });
  } catch (error) { console.info('Rounds here do not count for the leaderboard:', error.message); }
}

const isHost = () => net === online && lobby?.leader === slot && slot >= 0;
/** Tells the server how to reach the host of this room, or no longer to. */
const inWords = (text) => globalThis.language?.say(text) ?? text;   // in the language of the page (lang/page.js)
async function askAlert(wasOn = false) {
  const to = await alerts.alertAddress().catch(() => null);
  if (!isHost() || (!to && !wasOn)) return;
  send({ t: 'alert', to, arrived: { title: inWords('%name% is here'), body: inWords(`Tap to play ${ui.gameName(lobby.game)} together.`) } });
  if (to) localStorage.setItem(CALLED, JSON.stringify({ room: net.room, token: playerToken() }));
  else localStorage.removeItem(CALLED);
}
async function drawAlerts() { ui.setAlerts(await alerts.alertState()); }
async function switchAlerts(isOn) {
  try {
    ui.setAlerts(await (isOn ? alerts.turnOff() : alerts.turnOn()));
    await askAlert(isOn);
  } catch (error) {
    console.info('No notifications:', error.message);
    ui.setAlerts('off', 'That did not work. This browser may not allow notifications.');
  }
}
/** Back from a notification: the same seat, without a question. Says whether it was one. */
function comeBack() {
  let called = null;
  try { called = JSON.parse(localStorage.getItem(CALLED)); } catch { /* as if there were none */ }
  if (location.hash !== '#room' || !roomInLink || called?.room !== roomInLink) return false;
  storage.setItem('og-live-token', called.token);
  ui.enter();
  return true;
}

async function showBoard() {
  const { game } = lobby;
  ui.openBoard(game);
  try {
    const answer = await fetch(`/leaderboard?game=${encodeURIComponent(game)}`, { cache: 'no-store', signal: AbortSignal.timeout(BOARD_MS) });
    if (!answer.ok) throw new Error(`the server answered ${answer.status}`);
    const { players } = await answer.json();
    const mine = account.value?.id ?? await identity().then((me) => me.pub, () => null);
    ui.setBoard(game, players, mine);
  } catch (error) {
    console.info('No leaderboard:', error.message);
    ui.setBoard(game, null);
  }
}

function clearTable() {
  clearTimeout(resultTimer);
  ui.hideResult();
  if (table.isUsed || lobby?.game !== table.id) table.close();
  tableRound = null;
  document.getElementById('wait').hidden = true;
}

const onMessage = {
  games: ({ games }) => ui.setGames(games),
  who: proveDevice,
  hi(message) {
    slot = message.slot;
    arena?.setSlot(slot);
    if (net !== online) return;                          // nobody can come here by a link
    net.room = message.room;
    ui.setRoom(message.room);
    noteSeat();
  },
  lobby(message) {
    const wasHost = isHost(), before = lobby;
    if (isCut && message.phase === 'lobby' && ['count', 'play'].includes(lobby?.phase)) ui.toast('The connection was lost and the round is over. Start again when everybody is back.');
    isCut = false;
    lobby = message;
    if (isHost() && (!wasHost || before.game !== message.game)) askAlert();
    if (before && message.present > before.present) alerts.markTab('Somebody is here');
    net.game = message.game;                             // what to open again when the room is gone
    if (document.body.dataset.game !== message.game) setTable(message.game);
    if (message.phase === 'lobby') clearTable();
    ui.setLobby(message, slot);
    prepareTable();
    if (message.game === ARENA) arena?.lobby(message);
    const met = message.seats.find((seat, i) => i !== slot && seat?.marks?.some(blocked.has));
    if (met && net === online) send({ t: 'block', id: met.id });
  },
  round(message) {
    round = message.round;
    clearTimeout(resultTimer);
    ui.hideResult();
    ui.togglePanel(false);
    install.hide({ keepSteps: true });
    if (message.game === ARENA) arena?.round(message);
    else startTable(message);
  },
  go: () => arena?.go(),
  s: (message) => arena?.state(message),
  view: ({ view, by, players, isAgain }) => table.tell({ t: 'view', view, by, ...(isAgain ? { isAgain } : {}), ...(players ? { players: players.map((name) => ({ name })) } : {}) }),
  players: ({ players }) => ui.setWaiting(players),
  refused: ({ error, view }) => table.tell({ t: 'refused', error, view }),
  scores: ({ scores }) => ui.setScores(scores),
  end(message) {
    if (lobby?.game === ARENA) arena?.end(message);
    else if (message.own.view) table.tell({ t: 'end', view: message.own.view, winner: message.own.winner, reason: message.own.reason });
    const points = pointsFor(message);
    clearTimeout(resultTimer);
    hasPlayed ||= !!message.played;
    resultTimer = setTimeout(() => { ui.showResult(message, slot, points); if (hasPlayed) install.offer({ brief: true }); }, RESULT_AFTER_MS);
  },
  emote({ p, e }) {
    if (lobby?.game === ARENA) arena?.emote(p, EMOTES[e]);
    else ui.emoteFrom(p, EMOTES[e]);
    audio.effect('tap');
  },
  note: ({ text }) => ui.toast(text),
  moved: () => goHome('The room is open in another tab. Enter again here if you like.'),
  error: ({ text }) => goHome(text),
};

function receive(message) { if (Object.hasOwn(onMessage, message.t)) onMessage[message.t](message); }
const online = new Net({
  onMessage: receive,
  onStatus(isOnline) { isCut ||= !isOnline; ui.setOnline(isOnline); },
});
let net = online;

function goHome(text) {
  net.stop();
  lobby = null;
  forgetRoom();
  isCut = false;
  clearTable();
  arena?.lobby({ phase: 'lobby', seats: [] });
  ui.setOnline(true);
  ui.showError(text);
}

/* The list of all games. In a room it asks first, and the others hear that this person has left. */
const isInRoom = () => document.body.dataset.screen === 'game';
lobbyOfGames.use({
  now: () => ({ id: document.body.classList.contains('is-picked') || roomInLink || isInRoom() ? document.body.dataset.game : null, warning: isInRoom() ? 'You leave this room.' : null }),
  async leave() { if (isInRoom()) { send({ t: 'leave' }); goHome(''); } return false; },
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    noteSeat();
    if (lobby?.game === ARENA) arena?.pause();
    return;
  }
  audio.wake();
  if (document.body.dataset.screen === 'game') keepAwake();
});
addEventListener('pagehide', noteSeat);
addEventListener('pointerdown', () => audio.wake());
document.addEventListener('gesturestart', (event) => event.preventDefault());
ui.pickFromLink(new URLSearchParams(location.search).get('game'));
setTable(ui.pickedGame());
drawAlerts();
alerts.onCalled((url) => { if (/^\/live\/[A-Z0-9]{6}\/[a-z0-9-]+#room$/.test(url) && !url.includes(`/${net.room}/`)) location.assign(url); });
if (isGuest && ui.pickedGame() !== ARENA && navigator.onLine !== false) table.prepare(ui.pickedGame(), ui.gameName(ui.pickedGame()));
if (!comeBack()) {
  const back = rememberedRoom(roomInLink);
  if (back) { ui.show('game'); join(back.name, back.game, back.ranked); keepAwake(); }
}
