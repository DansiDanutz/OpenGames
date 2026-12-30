/* The other languages of the site (lang/): the files a page needs for them, and the pages that have no scripts. */
import fs from 'node:fs';
import path from 'node:path';
import { LANGUAGES, chooseLanguage, createTranslator } from '../lang/translate.js';

const LANG = path.join(import.meta.dirname, '../lang');
const WORDS = {};
for (const f of fs.readdirSync(path.join(LANG, 'ro')).sort()) {
  const part = JSON.parse(fs.readFileSync(path.join(LANG, 'ro', f), 'utf8'));
  for (const [key, value] of Object.entries(part)) {
    if (Object.hasOwn(WORDS, key) && WORDS[key] !== value) throw new Error(`two translations of: ${key}`);
    WORDS[key] = value;
  }
}
/* What only the pages without scripts say stays on the server. */
const SITE = Object.keys(JSON.parse(fs.readFileSync(path.join(LANG, 'ro/site.json'), 'utf8')));
const forPages = Object.fromEntries(Object.entries(WORDS).filter(([key]) => !SITE.includes(key)));
export const inRomanian = createTranslator(WORDS);
export const allInRomanian = createTranslator(WORDS, true);   // for the checks: null when a part stays English

/* The two files that every page loads first, as text. */
export const LANGUAGE_SCRIPT = `/* SPDX-License-Identifier: AGPL-3.0-only */\n(() => {\n${fs.readFileSync(path.join(LANG, 'translate.js'), 'utf8').replace(/^export /gm, '')}${fs.readFileSync(path.join(LANG, 'page.js'), 'utf8')}})();\n`;
export const WORDS_SCRIPT = `(globalThis.onWords ?? ((words) => { globalThis.words = words; }))(${JSON.stringify(forPages)});\n`;
export const LANGUAGE_TAG = '<script src="/web/language.js"></script>';

/* A page that will be shown in Romanian hears of the words at once, and not only when web/language.js has run. */
export const wordsAhead = (headers = {}) => (headers[SHOWN] === 'ro' ? '<link rel="preload" as="script" href="/web/words-ro.js">' : '');

/* The language of a request: what the link asks for, then what the phone says it reads. */
const ASKED = 'x-asked-language', SHOWN = 'x-shown-language';
export function withLanguage(headers, { searchParams }) {
  const known = (name) => { const v = searchParams.get(name); return LANGUAGES.includes(v) ? v : null; };
  const tags = String(headers['accept-language'] ?? '').slice(0, 200).split(',').map((part) => { const [tag, q] = part.trim().split(/;\s*q=/); return { tag, q: q === undefined ? 1 : Number(q) || 0 }; });
  const asked = known('lang');
  return { ...headers, [ASKED]: asked ?? '', [SHOWN]: asked ?? known('in') ?? chooseLanguage(tags.sort((a, b) => b.q - a.q).map(({ tag }) => tag)) };
}

const escape = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (text) => text.replace(/&(?:#(\d+)|(\w+));/g, (whole, code, name) => (code ? String.fromCodePoint(Number(code)) : NAMED[name] ?? whole));
const PIECE = /<!--[\s\S]*?-->|<(script|style|code|pre)\b[\s\S]*?<\/\1>|<(\w+) (?:class="mark"|translate="no")[\s\S]*?<\/\2>|<[^>]+>|[^<]+/g;
/* HTML our own code wrote, in the language of the request. Names of people and games stay as they are. */
export function inLanguage(html, headers = {}) {
  if (headers[SHOWN] !== 'ro') return html;
  const say = (text) => { const said = inRomanian(plain(text)); return said === null ? text : escape(said); };
  return html.replace(PIECE, (piece, isCode, isMark) => (isCode || isMark || piece.startsWith('<!--') ? piece
    : piece.startsWith('<') ? piece.replace(/ (alt|aria-label|title|placeholder|content)="([^"]+)"/g, (_, name, text) => ` ${name}="${say(text)}"`) : say(piece)))
    .replace('<html lang="en">', '<html lang="ro">');
}
/* The public pages (site.js), in both languages, with a link to the other one. A link inside keeps what was chosen. */
export function inLanguages(site) {
  const pages = (pathname, headers = {}) => {
    const answer = site(pathname, headers), shown = headers[SHOWN] ?? 'en', asked = headers[ASKED];
    if (!answer || typeof answer.body !== 'string' || !/^text\/html/.test(answer.headers['content-type'])) return answer;
    const other = LANGUAGES.length < 2 ? '' : shown === 'ro' ? '<a href="?lang=en" lang="en" hreflang="en">English</a>' : '<a href="?lang=ro" lang="ro" hreflang="ro">Română</a>';
    let body = inLanguage(answer.body, headers).replace('</nav>', `${other}</nav>`);
    if (asked) body = body.replace(/(<a [^>]*?href="\/[^"#?]*)(\?[^"#]*)?/g, (_, link, query) => `${link}${query ? `${query}&amp;` : '?'}lang=${asked}`);
    return { ...answer, headers: { ...answer.headers, 'content-language': shown, vary: 'accept-language' }, body };
  };
  pages.has = (pathname) => site.has(pathname);
  return pages;
}
