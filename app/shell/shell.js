import { Session, cleanName } from './session.js';
import { blocked, reportMail, shownName } from './safe.js';
import { Solo } from './solo.js';
import { Together, canShare, isSecret } from './together.js';
import { createTable } from './table.js';
import { lineAhead, meet, link } from './wire.js';
import { createNearby } from './nearby.js';
import { createAccount } from './account.js';
import { showAdmin } from './admin.js';
import { account, settings, identity, record, soloKey, addResult, lastTerms, saveTerms, myInvite, myMatch, myRoom, calledRoom, joinedRoom } from './store.js';
import { readInvite } from './invite.js';
import { drawToday } from './today.js';
import { TINTS } from './looks.js';
import { chime } from './sound.js';
import { cheer } from './cheer.js';
import { earn, sync, useServer } from './points.js';
import { dayOf, tell } from './progress.js';
import { cleanTerms } from '/kit/engine.js';
import { describe, drawChoices, readChoices, drawTerms, drawLeaderboard } from './rules.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };
const TEXT = {
  offline: 'The match server cannot be reached. Check your internet connection and try again.',
  expired: 'Nobody joined in time. Please try again.',
  left: 'The other player left.',
  taken: 'This game is open in another tab.',
  gone: 'That game has ended.',
  no_match: 'There is no open match with that code, or your friend has a different version of the game.',
  too_many: 'You met many players in a short time. Please wait a minute and try again.',
  bad_request: 'The match server did not accept that. Please try again.',
  browser: 'This browser is too old to play with other people. Open the link in Chrome or Safari, up to date.',
};
const SCREENS = ['library', 'room', 'nearby', 'terms', 'board', 'signin', 'invited', 'wait', 'match', 'admin'], IDLE_MS = 3 * 60 * 1000, OPEN_MS = 45_000, SLOW_MS = 4000, RETRY_MS = 1500, MAX_TRIES = 20;
let signedIn = null;
let server = '', stun = null, library = [], current = null;      // current: { game, meeting, session, table, wire, over }

/* While nothing happens a phone leaves the line out. */
function say(text) { $('status').textContent = text; $('status').className = text === 'Playing' ? 'calm' : ''; }
const sound = (name) => chime(name, settings.sound);
/* The light and the picture of a game. A game without a picture shows its icon alone. */
const tint = (node, id) => node.style.setProperty('--tint', TINTS[id] ?? 'var(--go)');
function showGame(where, game) {
  $(`${where}Art`).src = `/icons/${game.id}`;
  $(`${where}Cover`).hidden = !game.hasCover;
  if (game.hasCover) $(`${where}Cover`).src = `/covers/${game.id}`;
  tint($(`${where}Art`).parentElement, game.id);
}
function screen(name) {
  document.body.dataset.screen = name;
  for (const id of SCREENS) $(id).hidden = id !== name;
  if (name !== 'match' && name !== 'library') desk.install?.hide();
}
let noticeTimer;
function notice(text) {
  $('notice').textContent = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('notice').textContent = ''; }, 7000);
}
/* A winner's stand. */
function podium() {
  const make = (tag, props) => { const node = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(props)) node.setAttribute(k, v); return node; };
  const svg = make('svg', { viewBox: '0 0 18 16', 'aria-hidden': 'true' });
  svg.append(make('path', { d: 'M0 15V8.5Q0 8 .5 8H5v7zM6.5 15V2.5Q6.5 2 7 2h4q.5 0 .5.5V15zM13 15v-5h4.5q.5 0 .5.5V15z' }));
  return svg;
}
const played = (r, where) => (r.wins + r.losses + r.draws ? `You won ${r.wins} and lost ${r.losses} ${where}.` : '');
function creatorLines(game) {
  const open = (kind) => () => desk.openLink(game.id, kind).catch(() => notice('The browser did not open.'));
  return [
    ...(game.support ? [el('button', { type: 'button', className: 'link', textContent: 'Support the creator', ariaLabel: `Support the creator of ${game.name}`, onclick: open('support') })] : []),
    ...(game.sponsor ? [el('p', { className: 'sponsor' }, el('span', { textContent: 'Sponsor' }),
      el('button', { type: 'button', className: 'link', textContent: `${game.sponsor.name}: ${game.sponsor.text}`, onclick: open('sponsor') }))] : []),
  ];
}
function drawLibrary() {
  drawBlocked();
  drawToday(library, (id) => enter(library.find((g) => g.id === id)));
  $('games').replaceChildren(...library.map((game) => {
    const history = [played(record(game.id), 'on this computer'), played(record(soloKey(game.id)), 'against the computer')].filter(Boolean).join(' ');
    const card = el('li', {}, el('div', { className: 'face' }, ...(game.hasCover ? [el('img', { className: 'cover', src: `/covers/${game.id}`, alt: '', loading: 'lazy' })] : []), el('img', { className: 'art', src: `/icons/${game.id}`, alt: '', loading: 'lazy' })),
      el('div', { className: 'about' }, el('h3', { textContent: game.name }), el('p', { className: 'what', textContent: game.summary }),
        el('p', { className: 'facts', textContent: `1 or 2 players, about ${game.minutes} min.` }),
        el('p', { className: 'facts', textContent: `By ${game.author}, ${game.license} license.` }),
        el('p', { className: 'facts', textContent: history || 'Not played yet.' }), ...creatorLines(game)),
      el('div', { className: 'actions' }, el('button', { className: 'go', type: 'button', textContent: 'Play', ariaLabel: `Play ${game.name}`, onclick: () => enter(game) })),
      el('button', { type: 'button', className: 'ranks', onclick: () => showLeaderboard('game', game) }, podium(), 'Leaderboard'));
    tint(card, game.id);
    return card;
  }));
}
const SHARED = { whatsapp: 'WhatsApp is opening. Choose your friend there and send it.', message: 'The invite is copied.', code: 'The code is copied.' };
for (const button of document.querySelectorAll('#share button')) {
  button.onclick = async () => {
    const { how } = button.dataset, mine = current;
    try {
      await desk.invite(mine.game.id, mine.code, how, { terms: mine.terms, name: settings.name, result: mine.boast ?? null });
      $('shared').textContent = SHARED[how];
      mine.isShared = true;
      if (how !== 'whatsapp') warmRoom();
    } catch { $('shared').textContent = `That did not work. You can send this code: ${mine.code}`; }
  };
}
/* The invite is on its way, so the game is fetched now. Not before the player is back from the chat: a phone throws a large
   page away sooner while another app is open. */
function warmRoom() {
  if (current?.isShared && current.code && !current.met && !document.hidden) desk.warmGame?.(current.game.id);
}
document.addEventListener('visibilitychange', warmRoom);
function waiting(title, text) {
  $('waitTitle').textContent = title;
  $('waitText').textContent = text;
  if ($('wait').hidden) { screen('wait'); $('waitTitle').focus(); }
}
function leave(text) {
  const was = current;
  current = null;
  forget(was);
  myMatch.value = null;
  was?.meeting?.cancel();
  was?.session?.close();
  was?.wire?.close();
  if (was?.nearby) nearby.end();
  desk.closeGame();
  drawLibrary();
  screen('library');
  syncPoints();
  if (text) notice(text);
}
/* A player is in the game first. The room is open at once, so that one tap sends the invite; whoever opened it chooses
   the rules. */
function readRules(game, isChoice = true) {
  const terms = { ...readChoices($('choices')), ranked: $('ranked').checked };
  if (isChoice) saveTerms(game.id, terms);
  $('roomTerms').textContent = describe(game, terms);
  return terms;
}
function drawRoom(game, terms = null) {
  $('roomTitle').textContent = game.name;
  showGame('room', game);
  $('room').classList.remove('is-met');
  $('joinCode').value = $('shared').textContent = '';
  $('share').hidden = true;
  drawGroup(game);
  if ($('together')) $('together').hidden = !canShare(game);
  $('roomRules').open = false;
  drawAlerts();
  const last = terms ?? lastTerms(game.id);
  drawChoices($('choices'), game, last);
  $('ranked').checked = last.ranked !== false;
  screen('room');
  $('roomTitle').focus();
}
/* Only the page in a browser has rooms for a group. */
function drawGroup(game) {
  const link = $('group');
  if (!link) return;
  link.hidden = !game.isGroup;
  link.href = `/live?game=${game.id}`;
  link.onclick = () => leave();
}
/* terms: those of an earlier match or of a link. boast: what to say about the match before; then WhatsApp opens by itself. */
function enter(game, { terms = null, text = null, boast } = {}) {
  if (current) return;
  drawRoom(game, terms);
  $('roomText').textContent = 'Opening your game';
  begin(game, { t: 'create' }, readRules(game, !terms));
  Object.assign(current, { text, boast });
}
/* The room of an old invite is gone. The friend is in the right game all the same, and one tap invites back. */
function openOwn(game, terms) {
  leave();
  enter(game, { terms, text: 'That invite is no longer open, so this is a new game with the same rules. Invite your friend back.' });
}
/* A notification when the friend arrives, for a player who asked for it. Only a browser has them. */
const ALERTS = {
  on: ['You will get a notification when your friend arrives.', 'Turn it off'],
  off: ['', 'Tell me when my friend arrives'],
  blocked: ['Notifications are blocked for this site. You can allow them in the settings of your browser.', ''],
  install: ['On an iPhone, add OpenGames to your Home Screen to get a notification when your friend arrives.', ''],
};
const ARRIVED = 'Your friend is here';
let alertsNow = 'none';
function showAlerts(state, note = null) {
  alertsNow = state;
  const [text, button] = ALERTS[state] ?? ['', ''];
  $('alerts').hidden = !ALERTS[state];
  $('alertsText').textContent = note ?? text;
  $('alertsGo').textContent = button;
  $('alertsGo').hidden = !button;
  $('alertsGo').classList.toggle('link', state === 'on');
}
async function drawAlerts() { if (desk.alerts) showAlerts(await desk.alerts.alertState()); }
$('alertsGo').onclick = async () => {
  const wasOn = alertsNow === 'on';
  $('alertsGo').disabled = true;
  if (!wasOn) $('alertsText').textContent = 'Turning it on';
  try {
    showAlerts(await (wasOn ? desk.alerts.turnOff() : desk.alerts.turnOn()));
    if (current?.meeting) await askAlert(current);
  } catch { showAlerts('off', 'That did not work. This browser may not allow notifications.'); }
  finally { $('alertsGo').disabled = false; }
};
/* A notification is not a text of the page, so it is put into the player's language here (lang/page.js). */
const inWords = (text) => globalThis.language?.say(text) ?? text;
/* Tells the server how to reach this device, or no longer to. */
async function askAlert(mine) {
  if (!desk.alerts || mine.nearby) return;
  const to = await desk.alerts.alertAddress().catch(() => null), { name } = mine.game;
  if (current !== mine || (!to && !mine.isCalled)) return;
  mine.isCalled = !!to;
  mine.meeting.alert(to && { to, arrived: { title: inWords(ARRIVED), body: inWords(`Tap to play ${name}.`) }, again: { title: inWords('Another match?'), body: inWords(`The other player wants to play ${name} again.`) } });
  if (mine.back) keep(mine);
}
/* From the room to something else: the room closes, the game stays. */
function instead(then) {
  if (!current) return;
  const { game } = current, terms = readRules(game);
  leave();
  then(game, terms);
}
$('choicesForm').onchange = () => { if (current) current.terms = readRules(current.game); };
$('choicesForm').onsubmit = (e) => e.preventDefault();
$('solo').onclick = () => instead((game, terms) => playAlone(game, terms));
if ($('together')) $('together').onclick = () => instead((game, terms) => playTogether(game, terms));
$('find').onclick = () => instead((game, terms) => begin(game, { t: 'find' }, terms));
$('joinForm').onsubmit = (e) => { e.preventDefault(); const code = $('joinCode').value.trim(); if (code) instead((game) => begin(game, { t: 'join', code })); };
$('roomBack').onclick = () => leave();

/* Phones next to each other, without internet. Only the app on a phone can search for them. Both have this screen
   open; the one who taps the other's name is the host, and the other reads the rules before anything starts. */
const NEEDS = {
  permission: ['OpenGames may not look for nearby phones yet.', 'Allow it'],
  bluetooth: ['Bluetooth is off. It also works in airplane mode.', 'Turn on Bluetooth'],
  location: ['This phone only searches while Location is on. OpenGames does not use where you are.', 'Open the settings'],
  unsupported: ['This phone cannot be found by other phones. Its Bluetooth is too old for that.', ''],
};
const LOOKING = 'Looking for phones. Your friend opens OpenGames and taps “Find nearby phones” too.';
const nearby = desk.nearby ? createNearby({ line: desk.nearby, on: {
  state({ isOn, needs }) {
    if ($('nearby').hidden) return;
    const [text, button] = NEEDS[needs] ?? [isOn ? LOOKING : 'Starting', ''];
    $('nearbyText').textContent = text;
    $('nearby').classList.toggle('is-looking', isOn && !needs);
    $('nearbyFix').hidden = !button;
    $('nearbyFix').textContent = button;
    if (needs) drawPhones([]);
  },
  phones: (phones) => drawPhones(phones.map((p) => ({ ...p, name: shownName(p.name) }))),
  asked({ key }) {
    const game = library.find((g) => `${g.id}@${g.hash}` === key);
    if (!game || current) return null;
    return (Socket) => begin(game, { t: 'nearby' }, {}, null, 0, Socket);
  },
  refused(why) {
    if ($('nearby').hidden) return;
    notice(why === 'version' ? 'That phone has another version of this game. Update OpenGames on both phones.' : 'That phone did not answer. Move closer and try again.');
    nearby.look(settings.name);
  },
} }) : null;
function drawPhones(phones) {
  if (nearby?.isBusy) return;
  $('phones').replaceChildren(...phones.map(({ id, name }) => el('li', {}, el('button', { type: 'button', className: 'go big', textContent: `Play with ${name}`, onclick: () => call(id, name) }))));
}
/* The rules chosen last, or the usual ones. Nothing counts for the leaderboard without the server. */
const nearbyTerms = (game) => rulesOf(game, { ...lastTerms(game.id), ranked: false }) ?? cleanTerms(game.options, {});
function call(id, name) {
  const game = library.find((g) => g.id === $('nearbyGame').value), terms = nearbyTerms(game);
  $('nearbyText').textContent = `Connecting to ${name}`;
  $('phones').replaceChildren();
  nearby.ask({ id, key: `${game.id}@${game.hash}`, begin: (Socket) => begin(game, { t: 'nearby' }, terms, null, 0, Socket) });
}
function openNearby(game = null) {
  if (current) return;
  const choice = $('nearbyGame');
  if (!choice.options.length) choice.append(...library.map((g) => el('option', { value: g.id, textContent: g.name })));
  if (game) choice.value = game.id;
  choice.onchange();
  $('phones').replaceChildren();
  $('nearbyFix').hidden = true;
  $('nearbyText').textContent = 'Starting';
  screen('nearby');
  $('nearbyTitle').focus();
  nearby.look(settings.name);
}
if (nearby) {
  $('nearbyOpen').hidden = $('nearbyRoom').hidden = false;
  $('nearbyOpen').onclick = () => openNearby();
  $('nearbyRoom').onclick = () => instead((game) => openNearby(game));
  $('nearbyFix').onclick = () => nearby.fix();
  $('nearbyGame').onchange = () => { const game = library.find((g) => g.id === $('nearbyGame').value); $('nearbyTerms').textContent = `Rules: ${describe(game, nearbyTerms(game))}`; };
  $('nearbyBack').onclick = () => { nearby.end(); nearby.rest(); screen('library'); };
}

/* The same rules again, or the rules of the link, need no second question. */
const sameRules = (a, b) => !!a && a.rounds === b.rounds && Object.keys(b.options).every((k) => a.options[k] === b.options[k]) && (a.ranked || !b.ranked);
/* Asked on the side of the one who joins, before anything about the board is known. */
async function review(mine, { terms, name: said }) {
  const name = mine.them = shownName(said);
  if (sameRules(mine.accepted, terms)) return true;
  const isAgreed = await askRules(mine, { terms, name });
  if (isAgreed) mine.accepted = terms;
  return isAgreed;
}
function askRules(mine, { terms, name }) {
  return new Promise((resolve) => {
    $('termsTitle').textContent = mine.game.name;
    $('termsWho').textContent = `${name} organises this match with these rules.`;
    drawTerms($('termsList'), $('termsRules'), mine.game, terms);
    const answer = (isYes) => { $('termsYes').onclick = $('termsNo').onclick = null; if (current === mine) screen('match'); resolve(isYes); };
    $('termsYes').onclick = () => answer(true);
    $('termsNo').onclick = () => { answer(false); if (current === mine) leave(); };
    screen('terms');
    $('termsTitle').focus();
  });
}
/* Of one game, of all games together, or of the daily missions. */
const LEAVERS = 'Players who leave more than one match in five are not shown.';
const BOARDS = {
  game: { note: `Everyone starts with a rating of 1200. Beating a stronger player is worth more. ${LEAVERS}`, empty: 'Nobody has finished a ranked match yet.' },
  all: { note: `Matches with other people in all games count, when you choose it. A win gives 3, a draw gives 1. A loss costs nothing. ${LEAVERS}`, empty: 'Nobody has finished a ranked match yet.', join: () => 'You are not on it yet. Play a match with another person to get on it.' },
  missions: { note: 'Who did the most missions in the last seven days. There are new ones every day.', empty: 'Nobody has done a mission this week.', join: () => (account.value ? 'You are not on it yet. Do a mission of today to get on it.' : 'Only signed-in players are on it.') },
};
let boardAsked = 0;
async function showLeaderboard(kind, game = null) {
  const mark = ++boardAsked, { note, empty, join } = BOARDS[kind];
  $('boardTitle').textContent = game ? `${game.name} leaderboard` : 'All players';
  $('boardTabs').hidden = !!game;
  $('tabGames').ariaPressed = String(kind === 'all');
  $('tabMissions').ariaPressed = String(kind === 'missions');
  $('boardNote').textContent = note;
  $('boardRows').replaceChildren();
  $('boardText').textContent = 'Loading';
  $('boardTable').hidden = $('boardMe').hidden = true;
  if ($('board').hidden) { screen('board'); $('boardTitle').focus(); }
  try {
    if (kind === 'missions' && account.value) await sync();        // what was done just now counts too
    const mine = account.value?.id ?? (await identity()).pub;
    const { players, total, me } = await desk.leaderboard(game ? { game: game.id } : { me: mine, ...(kind === 'missions' ? { day: dayOf() } : {}) });
    if (mark !== boardAsked) return;
    $('boardText').textContent = players.length ? '' : empty;
    $('boardTable').hidden = !players.length;
    drawLeaderboard($('boardHead'), $('boardRows'), kind, players, mine);
    $('boardMe').textContent = game ? '' : me ? `You are number ${me.place} of ${total}.` : join();
    $('boardMe').hidden = !!game;
    const mail = players.length ? reportMail(await contact(), { game: game?.name ?? $('boardTitle').textContent }) : null;
    $('boardReport').hidden = !mail;
    if (mail) $('boardReport').href = mail;
  } catch {
    if (mark === boardAsked) $('boardText').textContent = 'The leaderboard cannot be reached. Check your internet connection and try again.';
  }
}
$('tabGames').onclick = () => showLeaderboard('all');
$('tabMissions').onclick = $('missionRanks').onclick = () => showLeaderboard('missions');
$('everyoneArt').append(podium());
$('everyone').onclick = () => showLeaderboard('all');
$('boardBack').onclick = () => screen('library');
async function begin(game, ask, terms = {}, accepted = null, matchNo = 0, Socket = undefined, kept = null) {
  if (current) return;
  const mine = { game, terms, accepted, matchNo, tries: 0, nearby: !!Socket, said: ask.t === 'back' ? saved?.said ?? null : null, invite: ask.isInvite ? ask.code : null };
  current = mine;
  const still = () => current === mine;
  if (ask.t !== 'create') waiting('Connecting', game.name);
  let pub;
  try { ({ pub } = await identity()); } catch (error) {
    console.error('No key for this player:', error);
    if (still()) leave(TEXT.browser);
    return;
  }
  if (!still()) return;
  const { isInvite } = ask;
  if (ask.t === 'join') desk.install?.invited();
  if (kept && !(await takeUp(mine, kept, still))) return;
  const when = (fn) => (msg) => { if (still()) fn(msg); };
  const meeting = mine.meeting = meet({ url: server, Socket: Socket ?? ahead?.Socket, key: `${game.id}@${game.hash}`, ask: { ...ask, pub }, saysLooking: !!desk.alerts && !Socket, on: {
    seat: when(({ back, met }) => {
      mine.hasRoom = true;
      mine.back = back;
      keep(mine);
      askAlert(mine);
      if (met && !mine.isLive && !(mine.over && mine.started)) meeting.link();   // this page was asleep, or was thrown away and came back
      if (mine.over && mine.iAsk) meeting.again();       // the server forgets a question when the line is cut
    }),
    code: when(({ code }) => {
      mine.code = $('code').textContent = code;
      if ($('room').hidden && !mine.met) drawRoom(game);
      $('roomText').textContent = mine.text ?? 'Your game is open. It starts when your friend taps the invite.';
      $('share').hidden = false;
      // The tap that asked for a rematch still counts as this one. Where it does not, the button is on the screen.
      if (mine.boast !== undefined && !mine.isSent && navigator.userActivation?.isActive) $('share').querySelector('[data-how=whatsapp]').click();
      mine.isSent = true;
    }),
    waiting: when(({ isTold }) => waiting('Your friend is on the way', `Your friend has left OpenGames for a moment${isTold === true ? ' and gets a notification now' : ''}. The match starts when they come back.`)),
    arrived: when(() => { $('roomText').textContent = `${ARRIVED}.`; $('room').classList.add('is-met'); sound('arrive'); navigator.vibrate?.([30, 60, 30]); desk.alerts?.markTab(ARRIVED); }),
    searching: when(() => { askAlert(mine); waiting('Looking for a player', `The match starts when somebody else wants to play ${game.name}.`); }),
    error: when(({ error, game: id }) => {
      if (isInvite && error === 'no_match' && !id) { openOwn(game, accepted); return; }
      const right = !ask.isMoved && ask.t === 'join' && library.find((g) => g.id === id);   // the code belongs to another game: go there
      leave(right ? undefined : TEXT[error] ?? TEXT.bad_request);
      if (right) begin(right, { t: 'join', code: ask.code, isMoved: true });
    }),
    closed: when((reason) => { if (isInvite && !mine.met && reason === 'expired') openOwn(game, accepted); else closed(mine, reason === 'expired' && ask.t === 'back' && !mine.back ? 'gone' : reason); }),
    cut: when(() => { if (mine.code && !mine.met) $('roomText').textContent = 'Connecting again'; }),
    away: when(() => { if (mine.started && !mine.over && !mine.isLive) say(`${theirName(mine)} left the app for a moment. The match waits.`); }),
    here: when(() => { if (!mine.isLive && !mine.over) meeting.link(); }),
    link: when(() => { mine.isLive = false; meeting.link(); }),
    again: when(() => { mine.theyAsk = true; if (mine.over && !mine.iAsk) showAsked(mine); }),
    paired: when((met) => { if (!mine.met) desk.alerts?.markTab(ARRIVED); mine.met = true; mine.hasRoom = true; play(mine, met, still); }),
  } });
}
/* For a page that a phone throws away: the room, and which of its matches this page had begun. */
const keep = (mine) => {
  if (mine.nearby) return;
  const room = { game: mine.game.id, hash: mine.game.hash, back: mine.back, terms: mine.terms, accepted: mine.accepted, matchNo: mine.matchNo, said: mine.said };
  myRoom.value = room;
  if (mine.isCalled) calledRoom.value = room;
  if (mine.invite) joinedRoom.value = { ...room, invite: mine.invite };
};
function forget(mine) {
  myRoom.value = null;
  if (mine?.back && joinedRoom.value?.back === mine.back) joinedRoom.value = null;
  if (mine?.back && calledRoom.value?.back === mine.back) calledRoom.value = null;
}
const theirName = (mine) => mine.them ?? 'The other player';
/* The room is gone: the other player left it, or it waited too long. */
function closed(mine, reason) {
  mine.hasRoom = false;
  forget(mine);
  if (mine.over) offerTell(mine);
  if (mine.nearby) nearby.end();
  $('again').hidden = true;
  if (mine.code && !mine.met && reason === 'offline') { $('roomText').textContent = TEXT.offline; $('share').hidden = true; return; }
  if (!mine.met && !$('room').hidden && reason === 'offline') { $('roomText').textContent = desk.canShare && canShare(mine.game) ? 'You are offline. You can play alone, or two on this phone.' : 'You are offline. You can play alone.'; return; }
  if (!mine.started) { leave(TEXT[reason] ?? TEXT.offline); return; }
  if (mine.over) { if (reason === 'left') $('status').textContent += ` ${theirName(mine)} left.`; return; }
  if (reason === 'expired' && mine.isLive) return;       // a direct match does not need the server
  const { session } = mine;
  session.close();
  stop(mine, reason === 'left' ? `${theirName(mine)} left.` : reason === 'taken' ? TEXT.taken : 'The connection was lost.');
  report(mine, session.transcript());
  if (reason === 'left' && mine.hasMoved) offerInstall();
}
/* Opens the game's page and waits until it answers. False when the player left in the meantime. */
async function openTable(mine, mode, still, beside = false) {
  mine.token = crypto.randomUUID();                    // messages of an earlier game are ignored
  const { token } = mine;
  mine.table = createTable({ send: (msg) => desk.toGame(token, msg) });
  if (!beside) mine.tables = new Map();
  mine.tables.set(token, mine.table);
  screen('match');
  desk.install?.hide();
  $('mode').textContent = mode;
  say('Starting the game');
  $('leave').textContent = 'Leave';
  $('again').hidden = true;
  $('earned').hidden = $('after').hidden = $('person').hidden = true;
  for (const id of ['p0', 'p1', 'score', 'rules']) $(id).textContent = '';
  $('cover').hidden = true;
  await desk.openGame(mine.game.id, token, { beside });
  if (!still()) return false;
  await placeGame();
  // A game comes over a phone line the first time, so a slow one gets time and the player hears why it takes long.
  const slow = setTimeout(() => { if (still()) say('Still loading the game. The connection is slow.'); }, SLOW_MS);
  let late;
  try { await Promise.race([mine.table.ready, new Promise((_, no) => { late = setTimeout(() => no(new Error('The game did not load. Check your internet connection and try again.')), OPEN_MS); })]); }
  finally { clearTimeout(slow); clearTimeout(late); }
  return still();
}
/* So that the match goes on when the phone throws this page away. Its notes, such as a hidden fleet, stay in this tab.
   Without them a game with a secret cannot go on. */
function keepMatch(mine) {
  const { session, table: { notes } } = mine;
  if (!session || mine.nearby || (isSecret(mine.game) && !notes)) return;
  const saved = session.saved();
  myMatch.value = saved && { ...saved, matchNo: mine.matchNo, ...(notes ? { notes } : {}), ...(mine.solo ? { alone: mine.game.id, hash: mine.game.hash } : {}) };
}
/* What happens during a match, the same with a person and with the computer. */
const during = (mine, still) => ({
  started: ({ me: seat, players, terms: agreed, score = [0, 0], entries = [] }) => {
    if (!still()) return;
    screen('match');
    $('rules').textContent = describe(mine.game, agreed, mine.solo);
    mine.agreed = agreed; mine.result = null;
    mine.ranked = agreed.ranked; mine.rounds = agreed.rounds; mine.seat = seat; mine.heard = Date.now();
    drawScore(mine, score);
    players.forEach((p, i) => { $(`p${i}`).className = mine.solo && i !== seat ? '' : 'person'; $(`p${i}`).textContent = `${shownName(p.name)}${i === seat ? ' (you)' : ''}`; });
    say('Playing');
    $('leave').textContent = 'Give up';
    mine.isHard = agreed.options?.level === 'hard';
    mine.started = true; mine.over = mine.iAsk = mine.theyAsk = false;
    mine.hasMoved = entries.some((e) => e.player === seat);
    if (mine.solo) return;
    mine.them = shownName(players[1 - seat].name);
    mine.theirPub = players[1 - seat].pub;
    // Either of the two may be the host of the next match, with the same rules and no second question.
    mine.terms = mine.accepted = { options: agreed.options, rounds: agreed.rounds, ranked: agreed.ranked || !!(seat ? mine.accepted : mine.terms)?.ranked };
    mine.matchNo = mine.nextNo;
    mine.said = null;
    keep(mine);
  },
  changed: () => { if (still()) keepMatch(mine); },
  entry: ({ player }) => { if (player !== mine.seat) mine.heard = Date.now(); else mine.hasMoved = true; },
  ended: ({ score }) => drawScore(mine, score),
  over: ({ result, me: seat, transcript }) => finish(mine, result, seat, transcript),
  lost: () => { if (!still()) return; mine.isLive = false; say('The connection was lost. Connecting again.'); mine.meeting.link(); },
  resumed: () => { if (!still()) return; mine.isLive = true; mine.heard = Date.now(); if (!mine.over) say('Playing'); },
  failed: (reason) => {
    if (!still()) return;
    if (mine.hasRoom && !mine.started && reason === 'The connection was lost.') { waiting('Connecting again', mine.game.name); mine.meeting.link(); return; }
    if (!mine.started) { leave(reason); return; }
    stop(mine, reason);
    if (!mine.solo) report(mine, mine.session.transcript());
  },
});
/* Without a server or another person. */
async function playAlone(game, terms, kept = null) {
  if (current) return;
  const mine = { game, terms, solo: true };
  current = mine;
  const still = () => current === mine;
  try {
    if (!(await openTable(mine, 'Against the computer', still))) return;
    mine.session = new Solo({ table: mine.table, game, terms, name: settings.name || 'Player', sound: settings.sound, on: during(mine, still) });
    mine.table.onMove = (move) => mine.session.play(move);
    mine.table.notes = kept?.notes;
    mine.table.onNotes = () => { if (still() && mine.started) keepMatch(mine); };
    await mine.session.open(kept);
  } catch (error) { if (still()) leave(error.message); }
}
/* Two people and one phone, also without a server. */
async function playTogether(game, terms) {
  if (current) return;
  const mine = { game, terms, together: true }, names = [settings.name || 'Player 1', 'Player 2'];
  current = mine;
  const still = () => current === mine;
  const show = (player) => {
    $('cover').hidden = true;
    mine.shown = player;
    [...mine.tables].forEach(([token, table], i) => { if (i === player) desk.showGame(token); table.sound(i === player && settings.sound); });
  };
  try {
    for (const beside of [false, true]) {
      if (!(await openTable(mine, 'On one phone', still, beside))) return;
      desk.showGame(null);
    }
    const tables = [...mine.tables.values()];
    const session = mine.session = new Together({ tables, game, terms, names, on: {
      started: ({ players, terms: agreed }) => {
        if (!still()) return;
        mine.rounds = agreed.rounds;
        $('rules').textContent = describe(game, agreed, true);
        players.forEach((p, i) => { names[i] = p.name; $(`p${i}`).className = ''; $(`p${i}`).textContent = p.name; });
        drawScore(mine, [0, 0]);
        $('leave').textContent = 'Give up';
        mine.started = true;
      },
      turn: ({ player }) => {
        if (!still()) return;
        say(`${names[player]}, it is your turn.`);
        if (!isSecret(game)) { show(player); return; }
        desk.showGame(null);
        $('coverTitle').textContent = `Pass the phone to ${names[player]}`;
        $('coverGo').onclick = () => show(player);
        $('cover').hidden = false;
        $('coverGo').focus();
      },
      ended: ({ score }) => drawScore(mine, score),
      over: ({ result }) => {
        if (!still()) return;
        mine.over = true;
        if (!$('cover').hidden) show(result.winner ?? 0);
        const { winner } = result;
        say(winner === null ? 'It is a draw.' : `${names[winner]} wins.${result.reason === 'resigned' ? ` ${names[1 - winner]} gave up.` : ''}`);
        drawScore(mine, result.score);
        // The phone keeps the points of its owner, who is the first player.
        if (!(winner === 1 && result.reason === 'resigned')) showEarned(mine, winner === null ? 'draws' : winner === 0 ? 'wins' : 'losses');
        offerAgain(mine);
        offerInstall();
        $('again').focus();
      },
      failed: (reason) => { if (still()) { if (mine.started) stop(mine, reason); else leave(reason); } },
    } });
    tables.forEach((table, player) => { table.onMove = (move) => { if (player === 0) mine.hasMoved = true; session.play(player, move); }; });
    await session.open();
  } catch (error) { if (still()) leave(error.message); }
}
/* The server introduced the two again and again: for the first match, after a lost line, and for another match. */
async function play(mine, met, still) {
  const isMidMatch = mine.started && !mine.over;
  mine.wire?.close();
  mine.wire = null;
  if (!mine.started) waiting('Player found', 'Connecting you to each other.');
  const turn = mine.turn = {}, isNow = () => still() && mine.turn === turn;
  const isSame = met.match === mine.matchNo, have = isSame ? mine.session?.match ?? null : null;
  try {
    const [wire, me] = await Promise.all([link(met, { have, hideAddress: mine.nearby || settings.hideAddress, iceServers: stun ? [{ urls: stun }] : [] }), identity()]);
    if (!isNow()) { wire.close(); return; }
    mine.wire = wire;
    mine.tries = 0;
    const mode = mine.nearby ? 'Phone to phone' : wire.mode === 'direct' ? 'Direct connection' : 'Through the server';
    if (have && wire.theirs === have) { $('mode').textContent = mode; await mine.session.resume(wire); }
    else if (isSame || wire.theirs) pageGone(mine, isMidMatch);
    else { await playNew(mine, met, { wire, me, mode, still, isNow }); return; }
    if (mine.over && mine.iAsk) mine.meeting.again();
  } catch (error) {
    if (!isNow()) return;
    if (mine.wire && !mine.started) { leave(error.message); return; }
    retry(mine, isNow);
  }
}
/* The line did not come about: once more, but not for ever. */
function retry(mine, isNow) {
  if (++mine.tries <= MAX_TRIES) { setTimeout(() => { if (isNow()) mine.meeting.link(); }, RETRY_MS); return; }
  if (!mine.started) { leave('You could not be connected to each other. Please try again.'); return; }
  if (!mine.over) say('The connection could not be brought back. You can leave the match.');
}
/* One of the two pages was closed and has lost the match. The room is still there. */
function pageGone(mine, isMidMatch) {
  if (mine.over) return;
  if (isMidMatch) {
    const { session } = mine;
    stop(mine, `${theirName(mine)} lost the match when the app closed.`);
    report(mine, session.transcript());
    session.close();
    return;
  }
  mine.started = mine.over = true;
  screen('match');
  say(mine.said ?? 'Your match ended when this page closed.');
  offerAgain(mine);
}
/* A phone threw this page away in the middle of a match: the same match again, up to its last move. The line follows. */
async function takeUp(mine, kept, still) {
  mine.nextNo = mine.matchNo;
  mine.isLive = false;
  myRoom.value = kept.room;                              // the page may be thrown away again before the server answers
  myMatch.value = kept;
  const me = await identity(), isHost = kept.players[0].pub === me.pub;
  try {
    if (!(await openTable(mine, 'Connecting again', still))) return false;
    mine.table.notes = kept.notes;
    if (await newSession(mine, { host: isHost, still, me }).goOn(kept)) { if (still()) say('Connecting again'); return still(); }
  } catch (error) { console.info('The match could not go on:', error.message); }
  if (!still()) return false;
  mine.session?.close();
  mine.session = null;
  mine.started = false;
  myMatch.value = null;
  return true;                                           // the room is still there, and its next match
}
function newSession(mine, { still, me, ...how }) {
  const isMine = () => still() && mine.session === session;   // also after the line came back
  const session = mine.session = new Session({ sound: settings.sound, table: mine.table, identity: me, game: mine.game, name: settings.name || 'Player', ...how, on: {
    opponent: ({ pub }) => { if (!blocked.has(pub)) return true; mine.hasRoom = false; return false; },
    terms: (offer) => review(mine, offer),
    ...during(mine, isMine),
  } });
  mine.table.onMove = (move) => session.play(move);
  mine.table.onNotes = () => { if (isMine() && mine.started) keepMatch(mine); };
  return session;
}
async function playNew(mine, met, { wire, me, mode, still, isNow }) {
  mine.session?.close();
  mine.started = false;
  mine.isLive = true;
  if (!(await openTable(mine, mode, isNow))) return;
  mine.nextNo = met.match;
  const terms = { ...mine.terms, ranked: !!mine.terms.ranked && !!met.ticket };
  if (met.host) say('Waiting for the other player to accept your rules');
  await newSession(mine, { still, me, wire, terms, ticket: met.ticket, theirPub: met.theirPub, host: met.host }).open();
}
function offerAgain(mine) {
  $('leave').textContent = 'Back to games';
  $('again').hidden = !(mine.solo || mine.together || mine.hasRoom);
  $('again').textContent = 'Play again';
  offerTell(mine);
  $('person').hidden = !mine.theirPub;
  $('personOpen').hidden = false;
  $('personWays').hidden = true;
  if (mine.theyAsk) showAsked(mine);
}
/* Strangers meet here too. A blocked player is never played again from this device; a report goes to the people behind
   the server, from the player's own mail. */
const contact = async () => { try { return await desk.contact?.() ?? null; } catch { return null; } };
$('personOpen').onclick = async () => {
  const mine = current;
  $('personOpen').hidden = true;
  $('personWays').hidden = false;
  $('personBlock').focus();
  const mail = reportMail(await contact(), { game: mine.game.name, name: mine.them, pub: mine.theirPub });
  if (current !== mine) return;
  $('personReport').hidden = !mail;
  if (mail) $('personReport').href = mail;
};
$('personBlock').onclick = () => {
  if (!current?.theirPub) return;
  blocked.add(current.theirPub);
  leave('Blocked. You will not play with this player again.');
};
function drawBlocked() { $('unblock').hidden = !blocked.count; $('unblock').textContent = `Unblock all players (${blocked.count})`; }
$('unblock').onclick = () => { blocked.clear(); drawBlocked(); };
function showAsked(mine) {
  say(`${theirName(mine)} wants to play again.`);
  $('again').textContent = 'Yes, play again';
}
/* Whoever came by an invite may want the app now. The result is read first. */
const INSTALL_MS = 1800;
/* On a low screen the steps would lie over the board and over "Report or block this player", so there they come when asked for. */
const LOW_PX = 760;
const offerInstall = () => desk.install?.offer({ delay: INSTALL_MS, brief: innerHeight < LOW_PX });
/* While both are here a rematch is one tap for each. Once the other one has left, or after a match against the computer,
   one tap opens a new game with the same rules and WhatsApp to send it. */
function offerTell(mine) {
  const isAlone = mine.solo || mine.together || !mine.hasRoom;
  $('after').hidden = mine.nearby || navigator.onLine === false || !(isAlone || mine.result);
  $('tell').textContent = mine.solo || mine.together ? 'Challenge a friend on WhatsApp' : isAlone ? 'Rematch on WhatsApp' : 'Send the result on WhatsApp';
  $('tell').classList.toggle('go', isAlone);              // while both are here, playing again comes first
}
$('tell').onclick = () => {
  const mine = current;
  if (!mine?.over) return;
  if (!mine.solo && !mine.together && mine.hasRoom) { desk.tell(mine.game.id, mine.result).then(() => notice(SHARED.whatsapp), () => notice('That did not work.')); return; }
  const { options, rounds, ranked } = { ...mine.agreed, ...mine.terms, ...(mine.agreed && { options: mine.agreed.options, rounds: mine.agreed.rounds }) };
  const boast = mine.result ?? (mine.solo || mine.together ? null : { outcome: null });
  leave();
  enter(mine.game, { terms: { options, rounds, ranked }, boast });
};
$('again').onclick = () => {
  const mine = current;
  if (!mine?.over) return;
  if (mine.solo) { leave(); playAlone(mine.game, mine.terms); return; }
  if (mine.together) { leave(); playTogether(mine.game, mine.terms); return; }
  mine.iAsk = true;
  $('again').hidden = true;
  say(`Waiting for ${theirName(mine)}`);
  mine.meeting.again();
};
function drawScore(mine, score) { $('score').textContent = mine.rounds > 1 ? `${score[0]} : ${score[1]}` : ''; }
/* A ranked match goes to the leaderboard, also when the other player left it. */
async function report(mine, transcript) {
  if (!mine.ranked || !transcript.entries.length) return;
  try {
    const out = await desk.submitResult(transcript);
    if (current !== mine || !out.finished) return;
    const points = out.counted ? out.points?.[mine.seat] : undefined;
    if (points !== undefined) $('status').textContent += ` Rating ${points >= 0 ? '+' : '\u2212'}${Math.abs(points)}.`;
    else if (!out.counted) $('status').textContent += ' You two have played enough ranked matches for today, so your ratings stay.';
  } catch { if (current === mine) $('status').textContent += ' The leaderboard could not be reached.'; }
}
/* Points for a game somebody really played: not for giving up, and not when the other one left before a first move. */
function showEarned(mine, outcome) {
  const gain = mine.hasMoved && earn({ game: mine.game.id, outcome: { wins: 'win', draws: 'draw', losses: 'loss' }[outcome], withPeople: !mine.solo, isHard: mine.isHard, rounds: mine.rounds }, library);
  if (!gain) return;
  const { points, notes } = tell(gain);
  $('earned').replaceChildren(el('b', { textContent: points }), ` ${notes}`);
  $('earned').hidden = false;
  // The game itself plays its own end first.
  setTimeout(() => sound(gain.level ? 'level' : 'points'), 1100);
}
function finish(mine, result, seat, transcript) {
  mine.over = true;
  myMatch.value = null;
  const outcome = result.winner === null ? 'draws' : result.winner === seat ? 'wins' : 'losses';
  addResult(mine.solo ? soloKey(mine.game.id) : mine.game.id, outcome);
  const words = { draws: 'It is a draw.', wins: result.reason === 'resigned' ? 'You win. The other player gave up.' : 'You win.', losses: result.reason === 'resigned' ? 'You gave up.' : 'You lose.' };
  say(mine.said = words[outcome]);
  $('status').className = { wins: 'won', losses: 'lost' }[outcome] ?? '';
  if (outcome === 'wins' && result.reason !== 'resigned') cheer();
  if (mine.hasRoom) keep(mine);                          // for a page that is thrown away after the match
  drawScore(mine, result.score);
  const [own, other] = seat ? [...result.score].reverse() : result.score;
  mine.result = { outcome: { wins: 'win', draws: 'draw', losses: 'loss' }[outcome], score: mine.rounds > 1 ? `${own} : ${other}` : '', computer: !!mine.solo, isHard: mine.isHard };
  if (!(outcome === 'losses' && result.reason === 'resigned')) showEarned(mine, outcome);
  report(mine, transcript);
  offerAgain(mine);
  offerInstall();
  ($('again').hidden ? $('leave') : $('again')).focus();
}
/* A lost match stays on the screen, so the player can read why. It does not count. */
function stop(mine, reason) {
  mine.over = true;
  myMatch.value = null;
  say(`${reason} This match does not count.`);
  mine.meeting?.isOpen() || (mine.hasRoom = false);
  offerAgain(mine);
}
async function placeGame() {
  // Behind another screen the game has no size, so it cannot cover that screen.
  const { x, y, width, height } = $('match').hidden ? { x: 0, y: 0, width: 0, height: 0 } : $('stage').getBoundingClientRect();
  await desk.placeGame({ x, y, width, height });
}

$('leave').onclick = () => {
  if (!current) return;
  if (current.over || !current.started) leave();
  else if (current.together) current.session.giveUp();
  else if (!current.solo && (!current.isLive || Date.now() - current.heard > IDLE_MS)) { const mine = current; mine.session.close(); mine.meeting.cancel(); mine.hasRoom = false; stop(mine, current.isLive ? 'The other player stopped playing.' : 'You left while the connection was lost.'); report(mine, mine.session.transcript()); }
  else current.session.play({ $: 'resign' });
};
$('cancel').onclick = () => leave();
/* From the list of all games (web/lobby.js) to another one. A match with somebody is given up first, so that they hear it. */
const GIVE_UP_MS = 2000, HEARD_MS = 300, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const isRunning = (mine) => !!mine?.started && !mine.over;
desk.lobby?.use({
  now: () => ({ id: $('library').hidden ? current?.game.id ?? null : null, warning: !isRunning(current) ? null : current.solo || current.together ? 'Your match is not finished, and leaving ends it.' : 'Your match is not finished, and leaving counts as giving up.' }),
  async leave({ id, isTable }) {
    const mine = current;
    if (isRunning(mine) && !mine.solo && !mine.together) {
      $('leave').click();
      for (const until = Date.now() + GIVE_UP_MS; !mine.over && Date.now() < until;) await wait(50);
      await wait(HEARD_MS);
    }
    if (current && current !== mine) return true;          // something else began in the meantime
    isInvited = false;                                    // an invite that was on the screen is put aside
    leave();
    if (isTable) enter(library.find((g) => g.id === id));
    return isTable;
  },
});
$('nameForm').onsubmit = (e) => { e.preventDefault(); $('name').blur(); };
$('name').onchange = () => { if ($('name').value === inWords(settings.name)) return; settings.name = $('name').value; $('name').value = inWords(settings.name); signedIn?.rename(settings.name); };
$('hide').onchange = () => { settings.hideAddress = $('hide').checked; };
addEventListener('resize', placeGame);
// A page that comes back may be a day older, or points came in from a live room.
for (const [where, what] of [[document, 'visibilitychange'], [globalThis, 'pageshow']]) where.addEventListener(what, () => { if (document.hidden || !library.length || $('library').hidden) return; drawLibrary(); syncPoints(); });
addEventListener('online', () => syncPoints());
/* What other devices of the account did in the meantime. */
function syncPoints() { if (signedIn && account.value) sync().then(() => { if (!$('library').hidden) drawLibrary(); }); }
new ResizeObserver(placeGame).observe($('stage'));
desk.onGame((token, msg) => { current?.tables?.get(token)?.receive(msg); });
desk.onGameGone(() => { if (current && !current.over) { current.session?.close(); current.wire?.close(); current.meeting?.cancel(); current.hasRoom = false; stop(current, 'The game stopped working.'); } });

if (!settings.name) settings.name = cleanName(`Player ${Math.floor(1000 + Math.random() * 9000)}`);
$('name').value = inWords(settings.name);             // "Player 1234" in the language of the page; a friend sees it in theirs
$('hide').checked = settings.hideAddress;
function drawSound() { $('sound').textContent = settings.sound ? 'Sound on' : 'Sound off'; $('sound').setAttribute('aria-pressed', String(settings.sound)); }
$('sound').onclick = () => { settings.sound = !settings.sound; drawSound(); current?.table?.sound(settings.sound); };
drawSound();
for (const card of document.querySelectorAll('[data-game]')) tint(card, card.dataset.game);
/* Forward, back, or a small knock. The capture phase hears the tap before a screen changes. */
addEventListener('click', ({ target }) => {
  const pressed = target.closest?.('button,a,summary,input[type=radio],input[type=checkbox]');
  if (pressed) sound(/(Back|No|^cancel|^leave)$/.test(pressed.id) ? 'back' : pressed.classList.contains('go') ? 'go' : 'tap');
}, { capture: true });
/* A card leans towards the mouse a little, like one held in the hand. */
if (matchMedia('(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)').matches) {
  const LEAN = 7;
  $('gameCards').addEventListener('pointermove', (e) => {
    const card = e.target.closest('li');
    if (!card) return;
    const box = card.getBoundingClientRect(), x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height;
    for (const [name, value] of [['--rx', `${(0.5 - y) * LEAN}deg`], ['--ry', `${(x - 0.5) * LEAN}deg`], ['--mx', `${x * 100}%`], ['--my', `${y * 100}%`]]) card.style.setProperty(name, value);
  });
  $('gameCards').addEventListener('pointerout', (e) => { const card = e.target.closest('li'); if (card && !card.contains(e.relatedTarget)) for (const name of ['--rx', '--ry']) card.style.removeProperty(name); });
}
({ server, stun, games: library } = await desk.games());
drawLibrary();
/* Saved rules, or null when they are not rules of this game. */
function rulesOf(game, terms) {
  try { return terms && { ...cleanTerms(game.options, { ...terms, ranked: false, ticket: null }), ranked: terms.ranked === true }; } catch { return null; }
}
/* The name of somebody who has not chosen one. */
const UNNAMED = /^Player \d+$/;
/* A link from an invite. A link alone connects nobody: the other player would learn this player's address. */
const ticket = /^#google=([0-9a-f]{64}|failed)$/.exec(location.hash)?.[1];   // back from Google, perhaps to an invite
const inviteHash = ticket ? myInvite.value : location.hash, invite = readInvite(inviteHash, library), isCalledBack = location.hash === '#room';
myInvite.value = null;
const asked = /^\/play\/([a-z0-9-]+)$/.exec(location.pathname)?.[1], askedGame = library.find((g) => g.id === asked);
const cleanAddress = () => { if (location.hash || asked) history.replaceState(null, '', asked ? '/play' : location.pathname); };
if (!invite || ticket) cleanAddress();                  // an invite stays until it is answered: a page loaded again, as for the other language, still has it
const here = myRoom.value, saved = (isCalledBack && calledRoom.value) || here, savedGame = saved && library.find((g) => g.id === saved.game && g.hash === saved.hash);
const aloneMatch = myMatch.value, aloneGame = library.find((g) => g.id === aloneMatch?.alone && g.hash === aloneMatch.hash);
const keptMatch = saved?.back === here?.back && saved?.matchNo === myMatch.value?.matchNo ? myMatch.value : null;
myRoom.value = myMatch.value = null;
let isInvited = !!invite, ahead = null;
if (invite) {
  const { game, code, terms, by } = invite;
  $('invitedTitle').textContent = game.name;
  $('invitedText').textContent = `${!by || UNNAMED.test(by) ? 'A friend' : shownName(by)} invites you to play.`;
  showGame('invited', game);
  $('invitedTerms').hidden = !terms;
  drawTerms($('invitedTerms'), $('invitedRules'), game, terms ?? cleanTerms(game.options, {}));
  const yes = $('invitedYes'), wasEarly = globalThis.isEarlyYes === true, mySeat = joinedRoom.value;
  /* The same invite a second time leads back to the seat. Its room may be gone by now, and then it is like any old invite. */
  const seat = mySeat?.invite === code && mySeat.game === game.id && mySeat.hash === game.hash ? mySeat : null;
  yes.onclick = () => {
    isInvited = false;
    cleanAddress();
    if (seat) begin(game, { t: 'back', back: seat.back, code, isInvite: true }, rulesOf(game, seat.terms) ?? {}, rulesOf(game, seat.accepted), seat.matchNo);
    else begin(game, { t: 'join', code, isInvite: true }, {}, wasEarly ? null : terms);   // rules nobody could read yet are asked about
  };
  $('invitedNo').onclick = () => { isInvited = false; cleanAddress(); ahead?.close(); desk.closeGame(); screen('library'); };
  yes.disabled = false;
  yes.textContent = 'Play';
  screen('invited');
  if (wasEarly) yes.click();
  else {
    $('invitedTitle').focus();
    ahead = lineAhead(server);
  }
  desk.warmGame?.(game.id);
} else if (savedGame && !ticket && (!askedGame || askedGame === savedGame)) begin(savedGame, { t: 'back', back: saved.back }, rulesOf(savedGame, saved.terms) ?? lastTerms(savedGame.id), rulesOf(savedGame, saved.accepted), saved.matchNo, undefined, keptMatch && { ...keptMatch, room: saved });
else if (aloneGame && !ticket && (!askedGame || askedGame === aloneGame)) playAlone(aloneGame, aloneMatch.terms, aloneMatch);
else if (askedGame && !ticket) enter(askedGame);
/* The player tapped a notification and this page was still there. If it waits in another room by now, it goes to the right one. */
desk.alerts?.onCalled((url) => {
  if (current && current.back === calledRoom.value?.back) return;
  if (current?.started && !current.over) { notice('Somebody waits for you in another game.'); return; }
  if (!/^\/play\/[a-z0-9-]+#room$/.test(url)) return;
  const room = calledRoom.value;
  leave();
  calledRoom.value = room;
  location.assign(url);
});
/* Optional, and only where the server offers it. */
desk.accountOn().then((ways) => {
  if (!ways) return undefined;
  const { host } = new URL(server);
  useServer(host, library);
  for (const note of document.querySelectorAll('.privacyAt')) note.textContent = `More: https://${host}/privacy`;
  signedIn = createAccount({ desk, host, ways, changed: () => { $('name').value = settings.name; if (!$('library').hidden) drawLibrary(); }, close: () => { drawLibrary(); screen(isInvited ? 'invited' : 'library'); }, beforeGoogle: () => { myInvite.value = isInvited ? inviteHash : ''; },
    openAdmin: (load) => showAdmin({ load, show: () => { screen('admin'); $('adminTitle').focus(); } }) });
  $('adminBack').onclick = () => { signedIn.draw(); screen('signin'); $('signinTitle').focus(); };
  $('account').onclick = () => { if (current) return; signedIn.draw(); screen('signin'); $('signinTitle').focus(); };
  $('account').hidden = false;
  if (!$('library').hidden) drawLibrary();
  if (!ticket) return signedIn.refresh();
  screen('signin');
  return signedIn.fromGoogle(ticket);
}).catch(() => {});                                      // without the server there is nothing to sign in to
