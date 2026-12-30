/* The app in a browser: the same window, the same games, the same match server. A game runs in a sandboxed frame
   with an origin of its own, so it reaches neither the player's key nor the network. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { TYPES, readKit } from '../app/library.js';
import { isHosted } from '../live/server/games.js';
import { covers, previewOf } from './pictures.js';
import { LANGUAGE_SCRIPT, LANGUAGE_TAG, WORDS_SCRIPT, inLanguage, wordsAhead } from './lang.js';

const ROOT = path.join(import.meta.dirname, '..');
const SHELL_POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self' WSHOST; frame-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/* The frame of a game has no origin, so 'self' means nothing in it and the host stands there by name. It needs its scheme:
   newer versions of Safari's engine take a name without one for no address at all, and then no game starts. */
export const GAME_POLICY = "sandbox allow-scripts; default-src 'none'; script-src 'self' HOSTS; style-src 'self' HOSTS 'unsafe-inline'; img-src 'self' HOSTS data:; font-src 'self' HOSTS; media-src 'self' HOSTS; connect-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
/* The page around a game that runs without internet (web/frame.js). The game in it gets these rules too. */
const FRAME_POLICY = "default-src 'none'; script-src 'self' 'unsafe-inline' data:; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
const STAND_IN = '/web/play.html';                      // /play as a phone keeps it
export const FILE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";   // a picture opened as a page runs nothing
const MANIFEST = { name: 'OpenGames', short_name: 'OpenGames', description: 'Open-source games for two players.', id: '/play', start_url: '/play', scope: '/', display: 'standalone', background_color: '#100a20', theme_color: '#100a20',
  icons: [192, 512].map((n) => ({ src: `/web/icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any' })).concat({ src: '/web/icon-full.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }) };
const HOST = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/i;
const MIN_GZIP = 1024;
const read = (file) => fs.readFileSync(path.join(ROOT, file));

/* Replaces one piece of text that has to be there exactly once. */
export function swap(text, from, to) {
  if (text.split(from).length !== 2) throw new Error(`expected once: ${from}`);
  return text.replace(from, () => to);
}
/* The way to every game (web/lobby.js), from every screen but the one that is the list. */
const allGames = (id) => `<button id="${id}" class="allGames" type="button" aria-label="All games"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1 1h6v6H1zM9 1h6v6H9zM1 9h6v6H1zM9 9h6v6H9z"/></svg><span>All games</span></button>`;
/* The one game that is only for groups. It has no files in games/, so the app does not list it. */
const ARENA = '<ul class="games" role="list"><li data-game="chestnuts"><div class="face"><img class="cover" src="/covers/chestnuts" alt="" loading="lazy"><img class="art" src="/icons/chestnuts" alt="" loading="lazy"></div><div class="about"><h3>POC! Hot Chestnuts</h3><p class="what">A winter fair, a lantern each, and chestnuts that pop. Be the last one standing.</p><p class="facts">Up to 6 people, about 3 min.</p></div><div class="actions"><a class="go wide" href="/live?game=chestnuts" aria-label="Play POC! Hot Chestnuts">Play</a></div></li></ul>';
/* Shikaku for one person: a page of its own, because a game of the library is for two. */
const QUEST = { path: '/quest', page: '/web/quest.html', game: 'shikaku', files: ['quest.js', 'quest.css', 'quest-levels.js', 'quest-boards.js'] };
const QUEST_CARD = '<ul class="games" role="list"><li data-game="shikaku"><div class="face"><img class="cover" src="/covers/shikaku" alt="" loading="lazy"><img class="art" src="/icons/shikaku" alt="" loading="lazy"></div><div class="about"><h3>Shikaku Quest</h3><p class="what">108 boards to solve in your own time, from tiny to fiendish, and a new one every day.</p><p class="facts">For one person.</p></div><div class="actions"><a class="go wide" href="/quest" aria-label="Play Shikaku Quest">Play</a></div></li></ul>';
function shellPage(hasQuest) {
  let html = swap(read('app/shell/index.html').toString(), '<title>', `${LANGUAGE_TAG}<script src="/web/first.js"></script><title>`);
  html = swap(html, '<form id="nameForm" class="name">', '<button type="button" data-language="short" hidden></button><form id="nameForm" class="name">');
  html = swap(html, '<link rel="stylesheet" href="shell.css">', '<link rel="stylesheet" href="/app/shell/shell.css"><link rel="stylesheet" href="/web/web.css"><link rel="stylesheet" href="/web/install.css"><link rel="stylesheet" href="/web/lobby.css"><link rel="manifest" href="/web/manifest.json"><link rel="icon" href="/web/icon-192.png"><link rel="apple-touch-icon" href="/web/icon-192.png"><meta name="theme-color" content="#100a20">');
  html = swap(html, '<p class="mark">Open<b>Games</b></p>', `<a class="mark" href="/">Open<b>Games</b></a>${allGames('lobbyTop')}`);
  html = swap(html, '<button id="leave" type="button">', `${allGames('lobbyMatch')}<button id="leave" type="button">`);
  html = swap(html, '<div id="gameCards"><ul id="games"', `<p id="saved" role="status" hidden></p><a id="androidApp" class="wide" href="/android" hidden>Play without internet: get the Android app</a><div id="gameCards">${ARENA}${hasQuest ? QUEST_CARD : ''}<ul id="games"`);
  html = swap(html, '<details id="roomRules">', '<a id="group" class="wide" hidden>Play as a group, up to six</a>\n    <details id="roomRules">');
  html = swap(html, '<div class="right">', '<div class="right"><button id="install" type="button" class="go" hidden>Install the app</button>');
  html = swap(html, '<button type="button" id="find">', '<button type="button" id="together">Two on this phone</button><button type="button" id="find">');
  html = swap(html, '<script type="module" src="shell.js"></script>', '<script type="module" src="/web/desk.js"></script><script type="module" src="/app/shell/shell.js"></script>');
  const code = (address) => (/^\/(web|kit|app\/shell)\/[a-z0-9-]+\.js$/.test(address) && fs.existsSync(path.join(ROOT, address)) ? read(address.slice(1)) : null);
  return swap(html, '<title>', `${ahead(modulesOf(html, '/play', code))}<title>`);
}
const escape = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/* What WhatsApp and other chats show under a link. They want a whole address for the picture. */
function preview({ id, name, summary, title = name ? `Play ${name} with me` : 'OpenGames' }, host) {
  const { picture, width, height } = previewOf(id);
  const says = { type: 'website', title, description: summary ?? 'Free games to play with a friend. Nothing to install and no account.', ...(host ? { image: `https://${host}${picture}`, 'image:width': width, 'image:height': height } : {}) };
  return `<title>${escape(name ? `${name} on OpenGames` : 'OpenGames')}</title><meta name="description" content="${escape(says.description)}">${Object.entries(says).map(([k, v]) => `<meta property="og:${k}" content="${escape(v)}">`).join('')}<meta name="twitter:card" content="summary_large_image">`;
}
const ahead = (modules) => modules.map((address) => `<link rel="modulepreload" href="${escape(address)}">`).join('');
/* The page of one game has its name and picture in the invite already, so web/first.js can show it at once. */
function withInvite(html, { id, name }) {
  if (!name) return html;
  const cover = covers.has(id) ? swap(html, '<img id="invitedCover" class="cover" alt="" hidden>', `<img id="invitedCover" class="cover" alt="" src="/covers/${id}" loading="lazy">`) : html;
  return swap(swap(swap(cover, '<img id="invitedArt" class="art" alt="">', `<img id="invitedArt" class="art" alt="" src="/icons/${id}">`),
    '<h1 id="invitedTitle" tabindex="-1"></h1>', `<h1 id="invitedTitle" tabindex="-1">${escape(name)}</h1>`), '<p id="invitedText"></p>', '<p id="invitedText">A friend invites you to play.</p>');
}
/* Before anything of the game: what is first in the page runs first. */
export function gamePage(data, modules = []) {
  const html = data.toString(), doctype = /^\s*<!doctype html>/i.exec(html)?.[0] ?? '';
  return `${doctype}<script src="/web/game.js"></script>${LANGUAGE_TAG}${ahead(modules)}${html.slice(doctype.length)}`;
}
/* Every script a page of a game leads to. A phone that hears about all of them at once does not ask for one after
   another, which on a slow line is most of the wait. Comments show examples and are left out. */
const IMPORT = /(?:\bfrom\s*|\bimport\s*)(["'])(\.{0,2}\/[^"'\s]+)\1/g;
export function modulesOf(html, home, read) {
  const found = new Set();
  const follow = (link, from) => {
    const address = decodeURIComponent(new URL(link, `https://game.invalid${from}`).pathname), text = found.has(address) ? null : read(address);
    if (!text) return;
    found.add(address);
    for (const [, , next] of text.toString().replace(/\/\*[^]*?\*\//g, '').matchAll(IMPORT)) follow(next, address);
  };
  for (const [, src] of html.toString().matchAll(/<script\b[^>]*type="module"[^>]*\bsrc="([^"]+)"/g)) follow(src, home);
  return [...found];
}

/* The rules of a page are part of its mark: a phone that has the page already may keep the old rules with it. */
export function asset(name, data, policy = null, headers = {}) {
  const body = Buffer.from(data), type = headers['content-type'] ?? TYPES[path.extname(name)];
  const isText = !/^(image\/(png|webp|jpeg)|font|audio)/.test(type);
  return { body, gzip: isText && body.length >= MIN_GZIP ? gzipSync(body, { level: 9 }) : null, policy, tag: `"${createHash('sha256').update(body).update(policy ?? '').digest('hex').slice(0, 32)}"`,
    headers: { 'content-type': type, 'cache-control': 'no-cache', vary: 'accept-encoding, host', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...headers } };
}
/* Every file there is, read once, by its address. Nothing else can be asked for. */
function collect(games, kit, stunPort, shell, hasQuest) {
  const OPEN = { 'access-control-allow-origin': '*' };       // a game's frame has no origin, so its own files count as foreign
  const all = new Map([
    ['/web/manifest.json', asset('manifest.json', JSON.stringify(MANIFEST))],
    ['/web/games.json', asset('games.json', JSON.stringify({ stunPort, games: games.map(({ dir, icon, rules, files, ...rest }) => ({ ...rest, isGroup: isHosted(rest.id), hasCover: covers.has(rest.id) })) }))],
    ['/web/game.js', asset('game.js', read('web/game.js'), null, OPEN)],
    ['/web/language.js', asset('language.js', LANGUAGE_SCRIPT, null, OPEN)],
    ['/web/words-ro.js', asset('words-ro.js', WORDS_SCRIPT, null, OPEN)],
  ]);
  all.set(STAND_IN, asset('play.html', shell, SHELL_POLICY));
  for (const [id, data] of covers) if (id === 'chestnuts' || games.some((g) => g.id === id)) all.set(`/covers/${id}`, asset(id, data, null, { 'content-type': 'image/jpeg', 'cache-control': 'max-age=3600' }));
  if (hasQuest) for (const f of [...QUEST.files, 'quest.html']) all.set(`/web/${f}`, asset(f, read(`web/${f}`), f.endsWith('.html') ? SHELL_POLICY : null));
  all.set('/web/frame.html', asset('frame.html', read('web/frame.html'), FRAME_POLICY));
  for (const f of ['first.js', 'desk.js', 'alerts.js', 'install.js', 'install.css', 'lobby.js', 'lobby.css', 'back.js', 'saved.js', 'frame.js', 'web.css', 'icon-192.png', 'icon-512.png', 'icon-full.png']) all.set(`/web/${f}`, asset(f, read(`web/${f}`)));
  for (const f of fs.readdirSync(path.join(ROOT, 'app/shell'))) if (f.endsWith('.js') || f.endsWith('.css')) all.set(`/app/shell/${f}`, asset(f, read(`app/shell/${f}`)));
  for (const f of fs.readdirSync(path.join(ROOT, 'app/shell/letters'))) if (f.endsWith('.woff2')) all.set(`/app/shell/letters/${f}`, asset(f, read(`app/shell/letters/${f}`), null, { 'cache-control': 'max-age=604800' }));
  all.set('/icons/chestnuts', asset('icon.svg', read('live/client/icon.svg'), FILE_POLICY, { 'cache-control': 'max-age=3600' }));
  for (const [f, data] of kit) all.set(`/kit/${f}`, asset(f, data, null, OPEN));
  for (const g of games) {
    const home = `/table/${g.id}/`, read = (address) => (address.startsWith(home) ? g.files.get(address.slice(home.length)) : address.startsWith('/kit/') ? kit.get(address.slice(5)) : null);
    all.set(`/icons/${g.id}`, asset(g.icon, g.files.get(g.icon), FILE_POLICY, { 'cache-control': 'max-age=3600' }));
    for (const [f, data] of g.files) {
      if (!TYPES[path.extname(f)]) continue;
      const isPage = path.extname(f) === '.html';         // every page a game could go to is locked the same way
      all.set(`/table/${g.id}/${f}`, isPage ? asset(f, gamePage(data, modulesOf(data, home + f, read)), GAME_POLICY, OPEN) : asset(f, data, FILE_POLICY, OPEN));
    }
  }
  return all;
}

/* A name with a space or a letter like ț arrives encoded. The result is only ever looked up, never opened. */
const normal = (pathname) => { try { return decodeURIComponent(pathname); } catch { return pathname; } };

/* Pages from a map of assets by address. Answers like createSite. */
export function serve(all) {
  const play = (pathname, headers = {}) => {
    const a = all.get(normal(pathname));
    if (!a) return null;
    const host = HOST.test(headers.host ?? '') ? headers.host : '';
    const own = { ...a.headers, etag: a.tag, ...(a.policy ? { 'content-security-policy': a.policy.replaceAll(' WSHOST', host && ` wss://${host} ws://${host}`).replaceAll(' HOSTS', host && ` https://${host} http://${host}`) } : {}) };
    if (headers['if-none-match'] === a.tag) return { status: 304, headers: own, body: '' };
    if (a.gzip && /\bgzip\b/.test(headers['accept-encoding'] ?? '')) return { status: 200, headers: { ...own, 'content-encoding': 'gzip' }, body: a.gzip };
    return { status: 200, headers: own, body: a.body };
  };
  play.has = (pathname) => all.has(normal(pathname));
  play.marks = [...all].map(([address, { tag }]) => [address, tag]);
  return play;
}
/* games: from readLibrary. */
export function createPlay({ games, stunPort = null }) {
  const hasQuest = games.some((g) => g.id === QUEST.game), shell = shellPage(hasQuest);
  const files = serve(collect(games, readKit(path.join(ROOT, 'kit')).files, stunPort, shell, hasQuest));
  const quest = hasQuest ? { id: QUEST.game, name: 'Shikaku Quest', title: 'Shikaku Quest', summary: '108 boards to solve in your own time, and a new one every day. Free, nothing to install and no account.', html: read('web/quest.html').toString() } : null;
  /* /play, and /play/<game> for an invite: the same page, but a chat shows the name and the picture of the game. */
  const asked = (pathname) => { if (pathname === QUEST.path) return quest; const id = /^\/play(?:\/([a-z0-9-]{1,40}))?$/.exec(pathname); return id && (id[1] ? games.find((g) => g.id === id[1]) : {}); };
  const play = (pathname, headers = {}) => {
    const game = asked(pathname);
    if (!game) return files(pathname, headers);
    const html = swap(game.html ?? withInvite(shell, game), '<title>OpenGames</title>', wordsAhead(headers) + inLanguage(preview(game, HOST.test(headers.host ?? '') ? headers.host : ''), headers));
    return serve(new Map([[pathname, asset('play.html', html, SHELL_POLICY)]]))(pathname, headers);
  };
  play.has = (pathname) => Boolean(asked(pathname)) || files.has(pathname);
  play.saved = files.marks;
  play.standIn = STAND_IN;
  play.quest = hasQuest ? QUEST.page : null;
  return play;
}
/* Several sets of pages as one. */
export function joinPages(...sets) {
  const pages = (pathname, headers) => sets.find((s) => s.has(pathname))?.(pathname, headers) ?? null;
  pages.has = (pathname) => sets.some((s) => s.has(pathname));
  return pages;
}
