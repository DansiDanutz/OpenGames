/* The languages of the site. The code speaks English; a list in lang/<language> says each text in another language, and
   a text that is not in the list stays English. So a new text or a new game needs nothing here to work.

   A key is the English text as the page shows it. {name} stands for something that changes, {n:d} for a number,
   {what:t} for something that is translated as well and {rules:a} for several such sentences. In the translation {n|joc|jocuri|de jocuri} is the word that fits
   the number n: for 1, for a few, and for 20 and more, as Romanian counts.

   A word that means something else on a button has a key of its own, such as "button:Clear".

   This file runs on the server and, without the word "export", first in every page (server/lang.js). */
export const LANGUAGES = ['en', 'ro'];

const MAX_KEPT = 2000, MAX_SENTENCES = 12, MAX_TEXT = 4000;
const HOLE = /\{(\w+)(?::([dta]))?\}/g, WORD_FOR = /\{(\w+)\|([^{}|]*)\|([^{}|]*)\|([^{}|]*)\}/g;
const FORMS = { d: '([+\\u2212-]?\\d[\\d.,]*)', a: '(.+)' }, PLAIN = '((?:(?![.!?\\u2026] ).)+?)';
const ENGLISH = /(?:^|[^\p{L}])\p{Ll}+ \p{Ll}+(?!\p{L})/u;
/* A name with a sentence mark inside is one word, or the text would seem to end in the middle of it. */
const NAMES = ['POC! Hot Chestnuts'];
const hold = (text) => NAMES.reduce((all, name) => all.replaceAll(name, name.replaceAll(' ', '\u00a0')), text);
const release = (text) => NAMES.reduce((all, name) => all.replaceAll(name.replaceAll(' ', '\u00a0'), name), text);
const quote = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/* The name of somebody who has not chosen one, or whose name is not shown (app/shell/safe.js). A chosen name is never translated. */
const UNNAMED = /^Player(?: \d+)?$/;
const tidy = (text) => text.replace(/\s+/g, ' ').trim();

function formOf(n, one, few, many) {
  const last = n % 100;
  return n === 1 ? one : n === 0 || (last > 0 && last < 20) ? few : many;
}
function compile(key, value) {
  const names = [], kinds = [];
  let source = '', at = 0;
  for (const hole of key.matchAll(HOLE)) {
    source += quote(key.slice(at, hole.index)) + (FORMS[hole[2]] ?? PLAIN);
    names.push(hole[1]); kinds.push(hole[2]);
    at = hole.index + hole[0].length;
  }
  return { names, kinds, value, pattern: new RegExp(`^${source}${quote(key.slice(at))}$`), weight: key.replace(HOLE, '').length };
}

/* words: { English: translation }. Returns a function that gives the text in the other language, or null when it is unknown.
   isStrict, for the checks: null as well when a part of the text would stay English. */
export function createTranslator(words, isStrict = false) {
  const exact = new Map(), patterns = [], kept = new Map();
  for (const [key, value] of Object.entries(words).map(([english, said]) => [hold(english), said])) if (/\{\w+(:[dta])?\}/.test(key)) patterns.push(compile(key, value)); else exact.set(key, value);
  patterns.sort((a, b) => b.weight - a.weight);          // what says more about the text goes first
  /* A list of rules ends each of them with a full stop. */
  function word(text) {
    const known = exact.get(text), bare = known === undefined && text.endsWith('.') ? exact.get(text.slice(0, -1)) : undefined;
    return known ?? (bare && `${bare}.`);
  }
  function whole(text) {
    const known = word(text);
    if (known !== undefined) return known;
    for (const { pattern, names, kinds, value } of patterns) {
      const found = pattern.exec(text);
      if (!found) continue;
      const parts = Object.fromEntries(names.map((name, i) => [name, found[i + 1]]));
      if (isStrict && names.some((name, i) => kinds[i] !== 'd' && ENGLISH.test(parts[name]) && !(kinds[i] && say(parts[name])))) continue;
      const said = Object.fromEntries(names.map((name, i) => [name, 'ta'.includes(kinds[i] ?? '-') ? say(parts[name]) ?? parts[name] : kinds[i] === 'd' ? parts[name].replace(/,(?=\d{3})/g, '.') : UNNAMED.test(parts[name]) ? say(parts[name]) ?? parts[name] : parts[name]]));
      return value.replace(WORD_FOR, (_, name, ...forms) => formOf(Number(parts[name].replace(/\D/g, '')), ...forms)).replace(HOLE, (_, name) => said[name]);
    }
    return null;
  }
  /* A page often puts sentences together, so when the whole is unknown its longest known pieces are looked up. */
  function pieces(text) {
    const parts = text.split(/(?<=[.!?\u2026]) /);
    if (parts.length < 2 || parts.length > MAX_SENTENCES) return null;
    const out = [];
    let isKnown = false;
    for (let from = 0; from < parts.length;) {
      let to = parts.length, said = null;
      for (; to > from; to -= 1) if (to - from < parts.length && (said = whole(parts.slice(from, to).join(' '))) !== null) break;
      if (said === null && isStrict && /\p{L}/u.test(parts[from])) return null;
      if (said === null) { out.push(parts[from]); from += 1; } else { out.push(said); isKnown = true; from = to; }
    }
    return isKnown ? out.join(' ') : null;
  }
  function say(raw, place = '') {
    const text = hold(tidy(raw)), here = place && exact.get(`${place}:${text}`);
    if (here) return release(here);
    if (!text || text.length > MAX_TEXT || !/\p{L}/u.test(text)) return null;
    let said = kept.get(text);
    if (said === undefined) {
      said = whole(text) ?? pieces(text);
      if (kept.size >= MAX_KEPT) kept.clear();
      kept.set(text, said);
    }
    return said === null ? null : /^\s*/.exec(raw)[0] + release(said) + /\s*$/.exec(raw)[0];
  }
  return say;
}

/* The first language of a person that the site has. tags: such as ['ro-RO', 'en']. */
export const chooseLanguage = (tags) => tags.map((tag) => String(tag).toLowerCase().split('-')[0]).find((tag) => LANGUAGES.includes(tag)) ?? LANGUAGES[0];
/* What a friend gets in a chat: the text line by line, and links whose preview speaks the same language. */
export const inviteIn = (language, say, text) => (language === LANGUAGES[0] ? text
  : text.replace(/(https?:\/\/[^\s/]+\/(?:play|live|quest)(?:\/[\w-]+)*)(?=[#\s]|$)/g, `$1?in=${language}`).split('\n').map((line) => say(line) ?? line).join('\n'));
