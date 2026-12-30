import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { chooseLanguage, createTranslator, inviteIn } from '../lang/translate.js';
import { LANGUAGE_SCRIPT, WORDS_SCRIPT, allInRomanian, inLanguage, inLanguages, inRomanian, withLanguage } from '../server/lang.js';
import { createSite } from '../server/site.js';
import { createPlay } from '../server/play.js';
import { readLibrary } from '../app/library.js';

const ROOT = path.join(import.meta.dirname, '..'), RO = path.join(ROOT, 'lang/ro');
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'));
const ask = (headers, search = '') => withLanguage(headers, new URL(`http://x/${search}`));
const german = { 'accept-language': 'de-DE,de;q=0.9' }, romanian = { 'accept-language': 'de;q=0.5, ro-RO, en;q=0.8' };

test('texts are found whole, with something in them, or sentence by sentence', () => {
  const say = createTranslator({ Easy: 'Ușor', 'You win.': 'Ai câștigat.', '{name:t} left.': '{name} a plecat.', '{n:d} games': '{n} {n|joc|jocuri|de jocuri}', 'Rules: {x:a}': 'Reguli: {x}', Clear: 'Senin', 'button:Clear': 'Șterge' });
  assert.equal(say(' Easy\n '), ' Ușor\n ');
  assert.equal(say('You win. Dr. Dan left.'), 'Ai câștigat. Dr. Dan a plecat.');
  assert.equal(say('Rules: 5 × 5. Easy. Easy'), 'Reguli: 5 × 5. Ușor. Ușor');
  assert.equal(say('Clear'), 'Senin');
  assert.equal(say('Clear', 'button'), 'Șterge');
  for (const unknown of ['Something else', '12:30', '', '★★☆']) assert.equal(say(unknown), null);
});
test('a check hears of a text of which only a part is known', () => {
  const words = { 'You win.': 'Ai câștigat.', 'Play {game}': 'Joacă {game}', '{name:t} left.': '{name} a plecat.' }, say = createTranslator(words, true);
  for (const known of ['You win.', 'Play Thin Ice', 'Dan left. You win.']) assert.notEqual(say(known), null);
  for (const partly of ['You win. Try the next one.', 'Play it again with a friend']) { assert.equal(say(partly), null); assert.notEqual(createTranslator(words)(partly), null); }
});
test('numbers take the word that Romanian wants', () => {
  for (const [n, out] of [['0', '0 puncte'], ['1', '1 punct'], ['2', '2 puncte'], ['+19', '+19 puncte'], ['20', '20 de puncte'], ['100', '100 de puncte'], ['101', '101 puncte'], ['1,234', '1.234 de puncte']]) assert.equal(inRomanian(`${n} points`), out);
});
test('a name in a text stays as it is, also one that looks like markup', () => {
  assert.equal(inRomanian('$& {n} <b> invites you to play.'), '$& {n} <b> te invită la joacă.');
});
test('the language comes from the link, then from the phone, and English is the usual one', () => {
  assert.equal(chooseLanguage(['hu-HU', 'ro', 'en']), 'ro');
  assert.equal(chooseLanguage(['en-GB', 'ro']), 'en');
  assert.equal(chooseLanguage([undefined]), 'en');
  const shown = (headers) => inLanguage('<p>Play</p>', headers);
  assert.equal(shown(ask(romanian)), '<p>Joacă</p>');
  assert.equal(shown(ask(german)), '<p>Play</p>');
  assert.equal(shown(ask(german, '?in=ro')), '<p>Joacă</p>');
  assert.equal(shown(ask(romanian, '?lang=en')), '<p>Play</p>');
  assert.equal(shown(ask({}, '?lang=<script>')), '<p>Play</p>');
  assert.equal(shown(ask({ 'x-shown-language': 'ro' })), '<p>Play</p>', 'a browser cannot set it by a header');
});
test('markup, code and the name of the site are left alone', () => {
  const ro = ask(romanian);
  assert.equal(inLanguage('<a class="mark" href="/">Open<b>Games</b></a><h2>Games</h2><code>Play</code><img alt="Play"><p>a &#39; b</p><span translate="no">Play</span>', ro), '<a class="mark" href="/">Open<b>Games</b></a><h2>Jocuri</h2><code>Play</code><img alt="Joacă"><p>a &#39; b</p><span translate="no">Play</span>');
});
test('the public pages come in both languages, and links keep what was chosen', () => {
  const site = inLanguages(createSite({ games }));
  const page = site('/', ask(romanian)), chosen = site('/', ask(german, '?lang=ro'));
  assert.match(page.body, /<html lang="ro">/);
  assert.match(page.body, /href="\/play"/);
  assert.match(chosen.body, /href="\/live\?game=chestnuts&amp;lang=ro"/);
  assert.match(chosen.body, /href="\/play\?lang=ro"/);
  assert.match(site('/', ask(german)).body, /<html lang="en">[\s\S]*Pick a game[\s\S]*/);
  assert.equal(site('/site.css', ask(romanian)).headers['content-language'], undefined);
  assert.equal(site('/nothing', ask(romanian)), null);
  assert.match(site('/404', ask(romanian)).body, /Pagina nu există/);
});
test('an invite speaks the language of who sends it, and its preview too', () => {
  const text = 'Play Țintar with me on OpenGames!\nTap to play: https://x.org/play/tintar#tintar=ABCDEFGH&by=Dan\nOr type this code in the app: ABCDEFGH';
  assert.equal(inviteIn('en', inRomanian, text), text);
  assert.equal(inviteIn('ro', inRomanian, text), 'Hai să jucăm Țintar pe OpenGames!\nApasă și joacă: https://x.org/play/tintar?in=ro#tintar=ABCDEFGH&by=Dan\nSau scrie codul acesta în aplicație: ABCDEFGH');
  assert.match(createPlay({ games })('/play/tintar', ask({}, '?in=ro')).body.toString(), /og:title" content="Hai să jucăm Țintar"/);
});
test('somebody without a name of their own is called a player in the language of the page', () => {
  assert.equal(inRomanian('Player 4506 invites you to play.'), 'Jucător 4506 te invită la joacă.');
  assert.equal(inRomanian('Player 4506 is thinking\u2026'), 'Jucător 4506 se gândește\u2026');
  assert.equal(inRomanian('Players invites you to play.'), 'Players te invită la joacă.');
});
test('a game with a sentence mark in its name fits in every sentence', () => {
  const sentences = fs.readdirSync(RO).flatMap((file) => Object.keys(JSON.parse(fs.readFileSync(path.join(RO, file), 'utf8')))).filter((key) => key.includes('{game}'));
  assert.ok(sentences.length > 10);
  const fill = (key, game) => key.replace(/^button:/, '').replace('{game}', game).replace(/\{\w+:d\}/g, '7').replace(/\{\w+(:\w)?\}/g, 'Ana');
  for (const key of sentences) assert.equal(inRomanian(fill(key, 'POC! Hot Chestnuts')), inRomanian(fill(key, 'Checkers')).replace('Checkers', 'POC! Hot Chestnuts'), key);
  const link = 'https://x.org/live/ABCDEF/chestnuts';
  assert.equal(inviteIn('ro', inRomanian, `Play POC! Hot Chestnuts with me. Tap and you are in: ${link}`), `Hai să jucăm POC! Hot Chestnuts. Apasă și ești în joc: ${link}?in=ro`);
});
test('every game, and every text that stands in a page, has Romanian', () => {
  const missing = new Set();
  const need = (text) => { const t = text.replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim(); if (/\p{L}{2}/u.test(t) && !/^__\w+__$/.test(t) && allInRomanian(t) === null) missing.add(t); };
  const names = new Set(['OpenGames', 'POC! Hot Chestnuts', 'Open', 'DansiDanutz', ...games.map((g) => g.name)]);
  for (const g of games) for (const text of [g.summary, ...g.howto, ...g.options.flatMap((o) => [o.label, ...o.choices.flatMap((c) => [c.label, c.note ?? ''])])]) need(text);
  for (const file of ['app/shell/index.html', 'web/quest.html', 'live/client/index.html', ...games.map((g) => `games/${g.id}/index.html`)]) {
    const html = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
    for (const [, text] of html.matchAll(/>([^<>]+)</g)) need(text);
    for (const [, text] of html.matchAll(/ (?:aria-label|placeholder|title|alt)="([^"]+)"/g)) need(text);
  }
  const site = createSite({ games, contact: 'us@example.org', isAlerting: true, ways: { email: true, google: true } });
  for (const at of ['/', '/privacy', ...games.map((g) => `/games/${g.id}`)]) for (const [, text] of (site(at)?.body ?? '').replace(/<(script|style|code|pre)\b[\s\S]*?<\/\1>/g, '').matchAll(/>([^<>]+)</g)) need(text.replace(/&#(\d+);/g, (_, c) => String.fromCodePoint(c)));
  assert.deepEqual([...missing].filter((t) => !names.has(t)), [], 'add these to lang/ro (English is shown until then)');
});
test('the lists are written with the right letters and use only what their key has', () => {
  for (const f of fs.readdirSync(RO)) for (const [key, value] of Object.entries(JSON.parse(fs.readFileSync(path.join(RO, f), 'utf8')))) {
    assert.doesNotMatch(value, /[şţŞŢ]/, `cedilla instead of comma: ${value}`);
    const has = [...key.matchAll(/\{(\w+)(?::[dta])?\}/g)].map(([, name]) => name);
    for (const [, name] of value.matchAll(/\{(\w+)[^}]*\}/g)) assert.ok(has.includes(name), `${name} in: ${value}`);
  }
});
test('the scripts of the pages can be read by a browser', () => {
  assert.doesNotThrow(() => new Function(LANGUAGE_SCRIPT));
  assert.doesNotThrow(() => new Function(WORDS_SCRIPT));
});

test('the note about paying in crypto is in Romanian, alone and after the line about the creator', () => {
  const note = 'Payment there is in crypto, on NervixPay. Ask an adult first.';
  assert.notEqual(allInRomanian(note), null);
  assert.notEqual(allInRomanian(`This goes to the creator on their own page. OpenGames takes nothing. ${note}`), null);
});
