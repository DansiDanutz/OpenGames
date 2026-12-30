/* Public pages without scripts: the games, one page per game to share, and a dashboard for every creator.
   Everything in them comes from the approved games and from stats.js. */
import fs from 'node:fs';
import path from 'node:path';
import { TYPES } from '../app/library.js';
import { TINTS } from '../app/shell/looks.js';
import { isHosted } from '../live/server/games.js';
import { covers } from './pictures.js';

const SOURCE = 'https://github.com/DansiDanutz/OpenGames';
/* Always the newest build; tools/pack-android.js makes it, and it is put there by hand under this name. */
const ANDROID_APP = `${SOURCE}/releases/latest/download/OpenGames.apk`;
/* Every card has the light of its game, and a picture keeps its name on the way to the page of the game. */
const CSS = Buffer.concat([fs.readFileSync(path.join(import.meta.dirname, 'site.css')), Buffer.from(
  Object.entries(TINTS).map(([id, tint]) => `.games a[href*="${id}"],.of-${id}{--tint:${tint}}`).join('') + [...covers.keys()].map((id) => `:is(.games,.game) .cover[src$="/${id}"]{view-transition-name:cover-${id}}`).join(''))]);
const PAGE_POLICY = "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const ICON_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#1e1535"/><circle cx="11" cy="16" r="6" fill="#ff9a08"/><circle cx="21" cy="16" r="6" fill="#19d3ad"/></svg>';

export const escape = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const sum = (days) => days.reduce((n, d) => n + (d.matches ?? 0), 0);
const number = (n) => n.toLocaleString('en-US');
const matches = (n) => `${number(n)} ${n === 1 ? 'match' : 'matches'}`;
const day = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const gameUrl = (g) => `/games/${g.id}`;
const creatorUrl = (name) => `/creators/${encodeURIComponent(name)}`;
const out = (url, text, rel = '') => `<a href="${escape(url)}" rel="noopener noreferrer nofollow${rel}">${escape(text)}</a>`;
const icon = (g, size) => `<img src="${gameUrl(g)}/icon" alt="" width="${size}" height="${size}">`;

function page(title, about, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title>
<meta name="description" content="${escape(about)}"><meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(about)}"><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="preload" href="/app/shell/letters/gabarito-latin.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/site.css"></head>
<body><header><a class="mark" href="/">Open<b>Games</b></a><nav aria-label="Main"><a href="/play">Play</a><a href="/players">Leaderboard</a><a href="/creators">Creators</a></nav></header><main>${body}</main>
<footer>Open-source games for two players. No payments, nothing of value to win. ${out(SOURCE, 'Source code')}</footer></body></html>`;
}

/* One bar per day. A day before counting began has no bar; a day without a match has a line on the ground. */
function chart(g, days) {
  const W = 600, H = 120, step = W / days.length, most = Math.max(1, ...days.map((d) => d.matches ?? 0));
  const bars = days.map((d, i) => {
    if (d.matches === null) return '';
    const h = d.matches ? Math.max(4, (d.matches / most) * H) : 2, x = i * step + 1, w = step - 2, r = Math.min(4, h);
    const bar = `M${x} ${H + 10}v${-(h - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`;
    return `<g><title>${day(d.day)}: ${matches(d.matches)}</title><rect x="${i * step}" y="0" width="${step}" height="${H + 10}"/><path${d.matches ? '' : ' class="none"'} d="${bar}"/></g>`;
  }).join('');
  const label = `${g.name}: matches per day in the last ${days.length} days, ${number(sum(days))} in total, at most ${number(most)} on one day.`;
  return `<figure><figcaption>Matches per day <span>most on one day: ${number(Math.max(0, ...days.map((d) => d.matches ?? 0)))}</span></figcaption><svg viewBox="0 0 ${W} ${H + 12}" role="img" aria-label="${escape(label)}"><path class="ground" d="M0 ${H + 10.5}h${W}"/>${bars}</svg>
<p class="ends"><span>${day(days[0].day)}</span><span>${day(days.at(-1).day)}</span></p>
<details><summary>Show the numbers</summary><table><thead><tr><th scope="col">Day</th><th scope="col">Matches</th></tr></thead><tbody>${days.filter((d) => d.matches !== null).reverse().map((d) => `<tr><td>${day(d.day)}</td><td>${number(d.matches)}</td></tr>`).join('')}</tbody></table></details></figure>`;
}
const tile = (label, value) => `<div><dt>${label}</dt><dd>${number(value)}</dd></div>`;
const tiles = (lists, total) => `<dl class="tiles">${tile('Today', sum(lists.flatMap((x) => x.slice(-1))))}${tile('Last 7 days', sum(lists.flatMap((x) => x.slice(-7))))}${tile('Last 30 days', sum(lists.flat()))}${tile('All time', total)}</dl>`;

/* A beginner's way from nothing to a game others play. */
const STEPS = `<h2>Add your game, step by step</h2><ol class="steps"><li><h3>1. Get the project</h3><p>You need a free GitHub account, Node and an AI coding tool such as Claude Code or Codex. Copy the project to your computer:</p><pre><code>git clone ${SOURCE}
cd OpenGames &amp;&amp; pnpm install</code></pre><p class="soft">Your own copy on GitHub, a fork, is made for you when you publish.</p></li>
<li><h3>2. Make it</h3><p>Open the folder in your AI coding tool and say <b>make a game</b>. Tell it your idea in your own words; it asks what it needs to know.</p></li>
<li><h3>3. Check it</h3><p>Play it alone against the computer, and with a friend: <code>pnpm demo</code> opens two windows. The tool also runs the checks, which play every option with your game's bot.</p></li>
<li><h3>4. Publish it</h3><p>Say <b>publish my game</b>. It shows you what will be public, then makes your fork and opens a pull request: a request to add your game.</p></li>
<li><h3>5. A maintainer reads it</h3><p>A person reads every game before anybody plays it, and may ask for changes in the pull request.</p></li>
<li><h3>6. It goes live</h3><p>Once accepted, your game is in the app for everyone, with its own page to share and your own dashboard.</p></li>
<li><h3>Grow it</h3><p>Say <b>grow my game</b> to add your own support page, one sponsor line, and posts you can share.</p></li></ol>`;

const STAR = `<section><h2>Star OpenGames on GitHub</h2><p>Stars help new players and creators find OpenGames. It takes a few seconds:</p>
<ol><li>Sign in to GitHub, or make a free account.</li><li>Open the link below.</li><li>On that page, press <b>Star</b> at the top right.</li></ol>
<p><a class="go" href="${escape(SOURCE)}" rel="noopener noreferrer nofollow">Star OpenGames on GitHub</a></p></section>`;

const ROOM = `<h2>The Creators room</h2><p>Every creator whose game is accepted is invited to a private room on GitHub. There we plan together how to bring players first, and then how creators and OpenGames can earn together. It is a place to plan, not a promise of money.</p>`;

/* A game without a picture shows its icon. */
const cover = (id, fallback) => (covers.has(id) ? `<img class="cover" src="/covers/${id}" alt="" width="720" height="480">` : `<span class="cover plain"><img src="${fallback}" alt="" width="96" height="96"></span>`);
const card = ({ id, url, name, summary, note, fallback }) => `<li><a href="${url}">${cover(id, fallback)}<span class="about">
<b>${escape(name)}</b><span>${escape(summary)}</span><small>${note}</small></span></a></li>`;

/* The one game that is only in live rooms, so it has no files in games/. */
const CHESTNUTS = card({ id: 'chestnuts', url: '/live?game=chestnuts', name: 'POC! Hot Chestnuts', summary: 'A winter fair, a lantern each, and chestnuts that pop. Be the last one standing.', note: 'up to 6 people, 3 min', fallback: '/live/icon.svg' });
const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const HAND = ['avioane', 'frog-bluff', 'thin-ice', 'gemhold', 'supernova'];

/* This page has no scripts, so it can not ask a reader for the day. It takes the day in Romania, where the site is at home. */
const CALENDAR = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Bucharest' });   // 2026-12-31
const today = () => Date.parse(CALENDAR.format(new Date())) / 86_400_000;
/* The players of all games together. Their names are their own words, so they are never translated. */
const named = (name) => (/^Player(?: \d+)?$/.test(name) ? name : `<span translate="no">${escape(name)}</span>`);   // a hidden name is a word of ours
const ranks = (players) => `<table class="ranks"><thead><tr><th scope="col">Place</th><th scope="col">Player</th><th scope="col">Score</th><th scope="col">Won</th><th scope="col">Lost</th><th scope="col">Drawn</th></tr></thead><tbody>${players.map((p) => `<tr><td>${p.place}</td><th scope="row">${named(p.name)}</th><td>${number(p.score)}</td><td>${number(p.wins)}</td><td>${number(p.losses)}</td><td>${number(p.draws)}</td></tr>`).join('')}</tbody></table>`;
const missionRanks = (players) => `<table class="ranks missions"><thead><tr><th scope="col">Place</th><th scope="col">Player</th><th scope="col">This week</th><th scope="col">Today</th><th scope="col">Days in a row</th></tr></thead><tbody>${players.map((p) => `<tr><td>${p.place}</td><th scope="row">${named(p.name)}</th><td>${number(p.week)}</td><td>${number(p.today)}</td><td>${number(p.days)}</td></tr>`).join('')}</tbody></table>`;
const forMissions = ({ players }) => `<h2 id="missions">Daily missions</h2><p>Who did the most missions in the last seven days. There are new ones every day.</p>${players.length ? missionRanks(players) : '<p>Nobody has done a mission this week.</p>'}<p class="soft">Only signed-in players are on it.</p>`;
const everybody = ({ players, total }, missions) => page('Leaderboard of all players on OpenGames', 'The best players of all games together.', `<h1>All players</h1><p class="lead">The best players of all games together.</p>
${players.length ? `${ranks(players)}<p class="soft">${total > players.length ? `The first ${players.length} of ${number(total)} players.` : `${number(total)} ${total === 1 ? 'player' : 'players'}`}</p>` : '<p>Nobody is on it yet. Beat a friend and you are the first.</p>'}
${missions ? forMissions(missions) : ''}<h2>How to get on the leaderboard of all games</h2><p>Play any game with another person and count the match on the leaderboard. A win gives 3, a draw gives 1. A loss costs nothing.</p><p class="soft">Games against the computer and on one phone do not count. Players who leave more than one match in five are not shown.</p><p class="ways"><a class="go" href="/play">Play</a></p>`);
const BEST = 5;
const best = (overall) => { const { players } = overall?.() ?? { players: [] }; return players.length ? `<h2>Best players</h2>${ranks(players.slice(0, BEST))}<p><a href="/players">See all players</a></p>` : ''; };

const home = (games, overall) => page('OpenGames', 'Free games to play with a friend. Send a link, tap it, and you are both in.', `<div class="hero"><div><h1>${COUNT[games.length + 1] ?? games.length + 1} games.<br>One link.<br>You\u2019re in.</h1><p class="lead">Pick a game, send the link on WhatsApp, and play together in seconds. Made for your phone.</p>
<p class="ways"><a class="go" href="#games">Play</a><a class="go quiet" href="/android">Get the Android app</a></p><p class="soft">With a friend, a group or alone. Free, nothing to install and no account.</p></div>
<div class="hand" aria-hidden="true">${HAND.map((id) => games.find((g) => g.id === id && covers.has(id))).filter(Boolean).map((g) => `<span><i class="of-${g.id}"><img src="/covers/${g.id}" alt="" width="720" height="480"><b translate="no">${escape(g.name)}</b></i></span>`).join('')}</div></div>
<h2 id="games">Pick a game</h2><ul class="games">${CHESTNUTS}${games.map((g) => card({ ...g, url: gameUrl(g), note: `2 players, ${g.minutes} min`, fallback: `${gameUrl(g)}/icon` })).join('')}</ul>
${best(overall)}<h2>How it works</h2><ol class="how"><li><b>Pick a game</b><span>Tap Play. Your game is open at once.</span></li><li><b>Send the link</b><span>WhatsApp or any other chat. Or play alone against the computer.</span></li><li><b>Tap and play</b><span>Friends tap the link and are in the game.</span></li></ol>
<section class="make"><div><h2>Make your own game</h2><p>OpenGames is open source. Tell an AI coding tool your idea, publish it here, and keep everything it earns.</p></div><p><a class="go quiet" href="/creators">For creators</a></p></section>`);

const android = page('OpenGames for Android', 'Find a phone next to you and play without internet, also in an airplane.', `<h1>Play without internet.</h1><p class="lead">The Android app finds a friend\u2019s phone next to you by Bluetooth. No internet and no account, also in an airplane.</p>
<p class="ways"><a class="go" href="${escape(ANDROID_APP)}" rel="noopener noreferrer nofollow">Download the Android app</a></p><p class="soft">Free, about 2 MB, for Android 10 or newer. The file comes from our page on GitHub.</p>
<h2>Install it</h2><ol class="rules"><li>Tap the button above and open the downloaded file.</li><li>Android asks whether your browser may install apps. Allow it for this one, then tap Install.</li><li>If Android offers to check the app first, let it.</li></ol>
<h2>Play with a friend next to you</h2><ol class="rules"><li>Both install the app and turn Bluetooth on. Airplane mode is fine.</li><li>Both open OpenGames and tap <b>Find nearby phones</b>.</li><li>One picks a game and taps the other\u2019s name. The other taps <b>Accept and play</b>.</li></ol>
<h2>Good to know</h2><ul><li>A phone is found only while that screen is open. Anybody near can then read the name you play under.</li><li>Both phones need the same version. The app does not update by itself: for a newer one, download it here again. Your name and results stay.</li><li>Install it only from this page.</li><li>There is no app for the iPhone yet. <a href="/play">Play in the browser</a> works there, with a link to your friend.</li></ul>`);

const gamePage = (g) => page(`${g.name} on OpenGames`, g.summary, `<div class="game"><div>${cover(g.id, `${gameUrl(g)}/icon`)}</div><div><div class="title">${icon(g, 64)}<div><h1>${escape(g.name)}</h1><p class="soft">by <a href="${escape(creatorUrl(g.author))}">${escape(g.author)}</a></p></div></div><p class="lead">${escape(g.summary)}</p>
<p class="ways"><a class="go" href="/play/${g.id}">Play</a></p><p class="soft">With a friend, ${isHosted(g.id) ? 'a group of up to six, ' : ''}anybody online, or alone.</p></div></div>
<h2>How to play</h2><ol class="rules">${g.howto.map((x) => `<li>${escape(x)}</li>`).join('')}</ol><p class="soft">Two players, about ${g.minutes} minutes. Version ${escape(g.version)}, licence ${escape(g.license)}.</p>
${g.support ? `<h2>Support the creator</h2><p>${out(g.support, g.support.replace('https://', ''))}</p><p class="soft">This goes to the creator on their own page. OpenGames takes nothing.</p>` : ''}
${g.sponsor ? `<aside><small>Sponsor, paid to the creator</small><p><b>${escape(g.sponsor.name)}</b> ${escape(g.sponsor.text)}</p><p>${out(g.sponsor.url, new URL(g.sponsor.url).hostname, ' sponsored')}</p></aside>` : ''}`);

const creators = (games) => page('Creators on OpenGames', 'Make a game, keep everything it earns.', `<h1>Make a game. Keep what it earns.</h1><p class="lead">You need GitHub and an AI coding tool, no account with us. OpenGames takes 0% and never touches your money.</p>${STAR}${STEPS}${ROOM}
<h2>Creator dashboards</h2><ul class="names">${[...new Set(games.map((g) => g.author))].sort().map((name) => {
    const n = games.filter((g) => g.author === name).length;
    return `<li><a href="${escape(creatorUrl(name))}">${escape(name)}</a> <span class="soft">${n} ${n === 1 ? 'game' : 'games'}</span></li>`;
  }).join('')}</ul>`);

function dashboardGame(g, stats, ranked) {
  const s = stats?.of(g.id);
  return `<section><div class="title">${icon(g, 72)}<div><h2><a href="${gameUrl(g)}">${escape(g.name)}</a></h2><p class="soft">version ${escape(g.version)}${ranked ? `, ${number(ranked(g.id))} ranked ${ranked(g.id) === 1 ? 'player' : 'players'}` : ''}</p></div></div>
${s ? `${tiles([s.days], s.total)}${chart(g, s.days)}` : ''}
<dl class="facts"><div><dt>Support page</dt><dd>${g.support ? out(g.support, g.support.replace('https://', '')) : 'Not set. Say “grow my game”.'}</dd></div><div><dt>Sponsor line</dt><dd>${g.sponsor ? `${escape(g.sponsor.name)}: ${escape(g.sponsor.text)}` : 'Free to sell. Say “grow my game”.'}</dd></div>
<div><dt>Page to share</dt><dd><a href="${gameUrl(g)}">${gameUrl(g)}</a></dd></div></dl></section>`;
}
function dashboard(name, games, { stats, ranked }) {
  const all = stats ? games.map((g) => stats.of(g.id)) : [];
  const overall = games.length > 1 ? `<h2>All games</h2>${tiles(all.map((s) => s.days), all.reduce((n, s) => n + s.total, 0))}` : '';
  return page(`${name} on OpenGames`, `Games by ${name}`, `<h1>${escape(name)}</h1>${stats ? `<p class="soft">Counted since ${day(stats.since)} ${stats.since.slice(0, 4)}, in UTC days. A match counts when two players in different places stay for a minute, so a number is an estimate. Play against the computer is never counted, and nothing about players is kept.</p>${overall}` : '<p class="soft">This server does not count matches.</p>'}
${games.map((g) => dashboardGame(g, stats, ranked)).join('')}<h2>What you earn</h2><p>Support and sponsors pay you on your own pages, so your income is only shown there. OpenGames takes 0%. Views of a sponsor line are not counted; show a sponsor the matches above.</p>`);
}

const ALERTS = '<li>If you ask to be told when your friend arrives, your browser gives us an address for notifications. It stays in the memory of our server for as long as that game is open, and is not written to our database. The notification travels encrypted through the service of the maker of your browser, such as Google, Apple, Mozilla or Microsoft. You can turn it off with the same button.</li><li>What you send on WhatsApp goes from your own phone. We do not see who you send it to.</li>';
const privacy = (contact, ways, isAlerting) => page('Privacy on OpenGames', 'What OpenGames keeps and why.', `<h1>Privacy</h1><p class="lead">You can play without an account. This page says what is kept, and why.</p>
<h2>Without an account</h2><ul><li>Your name, your results, your points and a key are kept on your own device.</li><li>A ranked match, or a round in a live room when you chose to count it, keeps the name you chose, a public key and the result on our server, to show the leaderboard.</li><li>We count how often each game is played, as one number per day.</li><li>We count visits to each page, as one number per day.</li><li>Your internet address is used to connect you and to stop abuse. It is not written to our database. In a direct match the other player's device sees it; you can turn that off under “Hide my internet address”.</li>${isAlerting ? ALERTS : ''}</ul>
<h2>With an account</h2><ul><li>We keep your email address, the name you chose and the public keys of your devices, and when each was added, so your name and rating follow you.</li><li>We keep your points, so they follow you too: the total and your days in a row and, for the last two weeks, how many games you played and won each day, which games, and which missions were done. For the last 30 rounds in live rooms we keep their random numbers, and for each device how much of this it has told us, so that nothing counts twice. Before you sign in, all of this is only on your device.</li><li>Your name, how many missions you did today and this week, and your days in a row are shown to everybody on the leaderboard of daily missions.</li><li>We keep nothing else for an account.</li><li>We use the address only to sign you in. No newsletters and no advertising.</li>${ways.email ? '<li>Codes are sent by Resend, which receives your address for that.</li>' : ''}${ways.google ? '<li>If you sign in with Google, Google tells us your email address and learns that you use OpenGames. We ask Google for nothing else and keep no access to your Google account.</li>' : ''}<li>It is kept until you delete the account. “Delete my account” in the app removes the address, the devices, your rating and your points from our server at once. The device you do it on keeps its own copy of the points.</li></ul>
<h2>Ask or complain</h2><p>${escape(contact)}. You can ask what we keep about you, correct it or have it removed, and you can complain to your data protection authority.</p>`);
const CONTENT = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', connection: 'close' };
const html = (status, body) => ({ status, headers: { ...CONTENT, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': PAGE_POLICY }, body });
const part = (text) => { try { return decodeURIComponent(text); } catch { return null; } };

/* Apple asks for this file, so that a link to a game opens the app on an iPhone that has it (ios/). The app is named by
   the team that signs it and its own id. The way back from Google stays in the browser where it began. */
const APPLE = JSON.stringify({ applinks: { details: [{ appIDs: ['3RUJZ24Y76.live.opengames.app'], components: [
  { '/': '/play', '#': 'google=*', exclude: true }, { '/': '/play' }, { '/': '/play/*' }, { '/': '/games/*' }, { '/': '/live' }, { '/': '/live/??????' }, { '/': '/live/??????/*' }, { '/': '/quest' }] }] } });
/* games: [{ id, name, author, files, ... }] from readLibrary. Returns the answer to a path, or null. */
export function createSite({ games, stats = null, ranked = null, overall = null, missions = null, contact = null, ways = { email: true, google: false }, isAlerting = false }) {
  const find = (id) => games.find((g) => g.id === id);
  const routes = [
    [/^\/$/, () => html(200, home(games, overall))],
    [/^\/players$/, () => html(200, everybody(overall?.() ?? { players: [], total: 0 }, missions?.({ day: today() })))],
    [/^\/404$/, () => missing],                         // also what http.js shows a person who followed a wrong link
    [/^\/site\.css$/, () => ({ status: 200, headers: { ...CONTENT, 'content-type': 'text/css; charset=utf-8', 'cache-control': 'max-age=300' }, body: CSS })],
    [/^\/icon\.svg$/, () => ({ status: 200, headers: { ...CONTENT, 'content-type': TYPES['.svg'], 'cache-control': 'max-age=300', 'content-security-policy': ICON_POLICY }, body: ICON })],
    [/^\/\.well-known\/apple-app-site-association$/, () => ({ status: 200, headers: { ...CONTENT, 'content-type': 'application/json', 'cache-control': 'max-age=300' }, body: APPLE })],
    [/^\/covers\/([a-z0-9-]{1,40})$/, (id) => covers.has(id) && { status: 200, headers: { ...CONTENT, 'content-type': 'image/jpeg', 'cache-control': 'max-age=3600' }, body: covers.get(id) }],
    [/^\/games\/([a-z0-9-]{1,40})$/, (id) => { const g = find(id); return g && html(200, gamePage(g)); }],
    [/^\/games\/([a-z0-9-]{1,40})\/icon$/, (id) => {
      const g = find(id);
      return g && { status: 200, headers: { ...CONTENT, 'content-type': TYPES[path.extname(g.icon)], 'cache-control': 'max-age=300', 'content-security-policy': ICON_POLICY }, body: g.files.get(g.icon) };
    }],
    ...(contact ? [[/^\/privacy$/, () => html(200, privacy(contact, ways, isAlerting))]] : []),
    [/^\/android$/, () => html(200, android)],
    // The app has its own games inside. This is how it learns that the ones here are newer (web/phone.js).
    [/^\/android\/games\.json$/, () => ({ status: 200, headers: { ...CONTENT, 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(Object.fromEntries(games.map((g) => [g.id, g.hash]))) })],
    [/^\/creators$/, () => html(200, creators(games))],
    [/^\/creators\/([^/]{1,400})$/, (text) => {
      const name = part(text), own = games.filter((g) => g.author === name);
      return own.length > 0 && html(200, dashboard(name, own, { stats, ranked }));
    }],
  ];
  const missing = html(404, page('Not found', 'There is no such page.', '<h1>Not found</h1><p><a href="/">See the games</a></p>'));
  const site = (pathname) => {
    for (const [pattern, answer] of routes) {
      const m = pattern.exec(pathname);
      if (m) return answer(...m.slice(1)) || missing;
    }
    return null;
  };
  site.has = (pathname) => routes.some(([pattern]) => pattern.test(pathname));   // cheap, so limits come before any work
  return site;
}
