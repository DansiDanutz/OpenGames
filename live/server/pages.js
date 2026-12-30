/* The pages of the live rooms: /live, a page for every open room, and the games' own pages in their live version. */
import fs from 'node:fs';
import path from 'node:path';
import { FILE_POLICY, GAME_POLICY, asset, gamePage, modulesOf, serve, swap } from '../../server/play.js';
import { readKit } from '../../app/library.js';
import { covers, previewOf } from '../../server/pictures.js';
import { inLanguage, wordsAhead } from '../../server/lang.js';
import { shownName } from '../../app/shell/safe.js';
import { DEFAULT_GAME } from './games.js';

const ROOT = path.join(import.meta.dirname, '..');
const SHELL_POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' WSHOST; frame-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/* The link of a room also names its game, so the invite is still right when the room is gone. */
const ROOM = /^\/live\/([A-HJ-NP-Z2-9]{6})(?:\/([a-z0-9-]{1,40}))?$/i;
const HOST = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/i;
const STAND_IN = '/live/saved.html';                    // /live as a phone keeps it
const OPEN = { 'access-control-allow-origin': '*' };
const ABOUT = 'Tap and you are in the game, with nothing to install. Up to six people in a room, and bots for the empty places.';

/* A game's page stays as its creator wrote it, but for these lines. Each has to be there exactly once, so a new
   version of a game that no longer fits stops the tests and not a match. */
const FROM_KIT = ["'/kit/ui.js'", "'/live/table.js'"];
const FROM_SOUND = ["'/kit/sound.js'", "'/live/sound.js'"], FROM_TURNS = ["'/kit/turns.js'", "'/live/turns.js'"];
const TURNS = [["'./sound.js'", "'/live/sound.js'"], ["'./board3d.js'", "'/kit/board3d.js'"]];
const PATCHES = {
  gemhold: [FROM_KIT, FROM_SOUND],
  shikaku: [FROM_KIT, FROM_SOUND, ['update({ view }) {', "update({ view, players }) { $('theirName').textContent = players[1 - me].name;"]],
  ...Object.fromEntries(['thin-ice', 'supernova', 'flipside', 'starfall', 'tintar', 'checkers'].map((id) => [id, [FROM_KIT, FROM_SOUND, FROM_TURNS]])),
  'frog-bluff': [FROM_KIT, FROM_SOUND, FROM_TURNS, ["return { type: 'seal', hash };", "return { type: 'seal', hash, ...choice };"]],
  avioane: [
    FROM_KIT,
    FROM_SOUND,
    ['hash: rules.seal(fleet, salt) }', 'hash: rules.seal(fleet, salt), fleet, salt }'],
    ['fleet = rules.randomFleet(n, chance); salt = newSalt();', 'fleet = v.mine ?? rules.randomFleet(n, chance); salt = newSalt(); placing = !v.mine;'],
    ["    $('mine').focus();\n  },", "    $('mine').focus();\n    if (v.mine) { $('say').textContent = 'This is your fleet, already in place.'; see('theirs'); seeNext(0); }\n  },"],
  ],
};
const patch = (text, patches) => patches.reduce((page, [from, to]) => swap(page, from, to), text);
export const livePage = (id, text) => patch(text, PATCHES[id]);

const escape = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const iconOf = (id) => (id === DEFAULT_GAME ? '/live/icon.svg' : `/icons/${id}`);
const picks = (catalogue) => `<fieldset id="picks" aria-label="Game">${[...catalogue.values()].map(({ id, name }) => `<label><input type="radio" name="pick" value="${id}"${id === DEFAULT_GAME ? ' checked' : ''}><img src="${covers.has(id) ? `/covers/${id}` : iconOf(id)}" alt=""><span>${escape(name)}</span></label>`).join('')}</fieldset>`;

/* Somebody who comes by a link may never have seen this game. */
const rulesOf = ({ id, howto }, isShown = true) => `<details class="rules" data-of="${escape(id)}"${isShown ? '' : ' hidden'}><summary>How to play</summary><ol>${howto.map((line) => `<li>${escape(line)}</li>`).join('')}</ol></details>`;

const RANKED = '<label class="check"><input type="checkbox" id="ranked" checked> Count my results on the leaderboard</label><p class="soft small">It shows your name and rating to everybody. Only rounds with people who chose this too count.</p>';

const WWW = path.join(ROOT, 'www'), BUILT = new Set(fs.readdirSync(WWW).map((f) => `/live/${f}`));
/* What the page needs before it can answer a tap; the arena is not in it. */
const AHEAD = [...BUILT].filter((address) => /\/(app|chunk-\w+)\.js$/.test(address)).map((address) => `<link rel="modulepreload" href="${address}">`).join('');
function collect(games, catalogue) {
  const { files: kit } = readKit(path.join(ROOT, '../kit'));
  const all = new Map(fs.readdirSync(WWW).map((f) => [`/live/${f}`, asset(f, fs.readFileSync(path.join(WWW, f)))]));
  for (const f of ['og.jpg', 'icon.svg']) all.set(`/live/${f}`, asset(f, fs.readFileSync(path.join(ROOT, 'client', f)), FILE_POLICY, f.endsWith('.jpg') ? { 'content-type': 'image/jpeg' } : {}));
  for (const f of ['table.js', 'sound.js']) all.set(`/live/${f}`, asset(f, fs.readFileSync(path.join(ROOT, 'client', f)), null, OPEN));
  all.set('/live/turns.js', asset('turns.js', patch(fs.readFileSync(path.join(ROOT, '../kit/turns.js'), 'utf8'), TURNS), null, OPEN));
  for (const g of games.filter(({ id }) => catalogue.has(id))) {
    for (const [f, data] of g.files) {
      const url = `/live/table/${g.id}/${f}`;
      if (f === g.page) continue;
      if (f === 'page.js') all.set(url, asset(f, livePage(g.id, data.toString()), FILE_POLICY, OPEN));
      else if (/\.(js|css|svg|png|webp|jpg|woff2|mp3|ogg)$/.test(f)) all.set(url, asset(f, data, FILE_POLICY, OPEN));
    }
    const home = `/live/table/${g.id}/`, data = g.files.get(g.page);
    const read = (address) => (address.startsWith('/kit/') ? kit.get(address.slice(5)) : all.get(address)?.body);
    all.set(home, asset(g.page, gamePage(data, modulesOf(data, home, read)), GAME_POLICY, OPEN));
  }
  return all;
}

/* gameOf: the game that is on the table in a room, by its code, or null. hostOf: the name of whoever opened it, the same way. Answers like createSite. */
export function createLivePages({ games, catalogue, isRanked = false, gameOf = () => null, hostOf = () => null }) {
  const template = fs.readFileSync(path.join(ROOT, 'client/index.html'), 'utf8');
  const page = ({ code = null, asked = null, host }) => {
    const known = catalogue.get(code && gameOf(code)) ?? catalogue.get(asked), name = known?.name ?? 'OpenGames';
    const { picture, width, height } = previewOf(known?.id);
    const parts = {
      __TITLE__: known ? `Play ${name} with me` : code ? 'Play with me on OpenGames' : 'Play as a group on OpenGames', __ABOUT__: ABOUT, __GAME__: known?.id ?? DEFAULT_GAME,
      __ORIGIN__: host ? `https://${host}` : '', __HEADING__: known ? name : 'Play as a group', __PICTURE__: picture, __WIDTH__: width, __HEIGHT__: height, __COVER__: code && covers.has(known?.id) ? `<img class="cover" src="/covers/${known.id}" alt="" width="720" height="480" loading="lazy">` : '', __INVITED__: code ? `<p class="invited">${escape(shownName(hostOf(code) ?? 'A friend'))} invites you to play.</p>` : '', __PICKS__: code ? '' : picks(catalogue), __RANKED__: isRanked ? RANKED : '', __HOWTO__: known ? rulesOf(known) : code ? '' : [...catalogue.values()].map((g) => rulesOf(g, g.id === DEFAULT_GAME)).join(''), __ENTER__: code ? 'Join the game' : 'Open a room',
    };
    return Object.entries(parts).reduce((page, [mark, text]) => page.replaceAll(mark, () => (['__COVER__', '__INVITED__', '__PICKS__', '__RANKED__', '__HOWTO__'].includes(mark) ? text : escape(text))), template);
  };
  /* The title and the preview in the language of the link; the page itself chooses its own (lang/page.js). */
  const shell = ({ code, asked, host, headers }) => serve(new Map([['/', asset('live.html', page({ code, asked, host }).replace(/^[\s\S]*<\/head>/, (head) => inLanguage(head, headers).replace('<html lang="ro">', '<html lang="en">').replace('<title>', `${AHEAD}${wordsAhead(headers)}<title>`)), SHELL_POLICY, { 'cache-control': 'no-store' })]]))('/', host ? { host } : {});
  const all = collect(games, catalogue);
  all.set(STAND_IN, asset('live.html', page({}), SHELL_POLICY));
  const files = serve(all);
  const pages = (pathname, headers = {}) => {
    const host = HOST.test(headers.host ?? '') ? headers.host : '';
    const [, room, asked] = ROOM.exec(pathname) ?? [], code = room?.toUpperCase();
    return pathname === '/live' || code ? shell({ code, asked, host, headers }) : files(pathname, headers);
  };
  pages.has = (pathname) => pathname === '/live' || ROOM.test(pathname) || files.has(pathname);
  /* Without internet only the arena is played here, against bots. The other games are at /play. */
  pages.saved = files.marks.filter(([address]) => address === STAND_IN || address === '/live/icon.svg' || BUILT.has(address));
  pages.standIn = STAND_IN;
  return pages;
}
