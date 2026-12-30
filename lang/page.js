/* Runs first in every page of the app, in the live rooms and in every game: shows the page in the language of the
   phone, or in the one the player chose. The code of the pages goes on writing English and reads English back; only what
   the player sees changes. The server puts lang/translate.js in front of this and all of it in one function. */
const KEY = 'language', SHOWN = ['aria-label', 'placeholder', 'title', 'alt'], WORDS = '/web/words-ro.js';
/* Never a text of the site: what a player typed, codes and links. */
const AS_IS = 'script, style, textarea, .mark, #code, #link, span#room, [translate=no]';
/* The name of a person stays as it is, even when it is also a word of the site. Only a hidden name and "(you)" are ours. */
const PERSON = '.person', OURS = /^Player(?: \d+)?$| \(you\)$/;
const isInFrame = parent !== globalThis;
const stored = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const store = (language) => { try { localStorage.setItem(KEY, JSON.stringify(language)); } catch { /* a private window: this visit only */ } };

/* A link of the site may carry the choice (?lang=ro). It is kept, and the address is clean again. */
const address = new URL(location.href), asked = address.searchParams.get('lang');
if (!isInFrame && LANGUAGES.includes(asked)) {
  store(asked);
  address.searchParams.delete('lang');
  history.replaceState(history.state, '', address);
}
/* A game sits in a locked frame and knows only its name, where the page around it wrote the language. */
const chosen = isInFrame ? null : [asked, stored()].find((language) => LANGUAGES.includes(language));
const now = isInFrame ? chooseLanguage([globalThis.name]) : chosen ?? chooseLanguage(navigator.languages?.length ? navigator.languages : [navigator.language]);
let say = () => null;

function choose(language) { store(language); location.reload(); }
globalThis.language = Object.freeze({
  now,
  say: (text) => say(text) ?? text,
  /* An invite: every line of it, and links whose preview in a chat speaks the same language. */
  invite: (text) => inviteIn(now, say, text),
  choose,
});

const english = new WeakMap();                          // a text of the page -> what the code wrote there
const isAsIs = (element) => !element || element.closest(AS_IS) !== null;
function showText(node) {
  if (english.get(node)?.shown === node.data || isAsIs(node.parentElement) || (!OURS.test(node.data) && node.parentElement.closest(PERSON))) return;
  const shown = say(node.data, node.parentElement.localName);
  if (shown === null) { english.delete(node); return; }
  english.set(node, { source: node.data, shown });
  if (shown !== node.data) node.data = shown;
}
function showNames(element) {
  if (isAsIs(element)) return;
  for (const name of SHOWN) {
    const text = element.getAttribute(name), kept = english.get(element);
    if (text === null || kept?.[name] === text) continue;
    const shown = say(text);
    if (shown === null) continue;
    english.set(element, { ...kept, [name]: shown });
    if (shown !== text) element.setAttribute(name, shown);
  }
}
function show(node) {
  if (node.nodeType === Node.TEXT_NODE) { showText(node); return; }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  showNames(node);
  const all = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let next = all.nextNode(); next; next = all.nextNode()) if (next.nodeType === Node.TEXT_NODE) showText(next); else showNames(next);
}
/* The code sometimes reads a text back, to compare it or to add a sentence. It gets the English it wrote. */
function readBack() {
  const own = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
  Object.defineProperty(Node.prototype, 'textContent', { ...own, get() {
    const only = this.nodeType === Node.ELEMENT_NODE && this.childNodes.length === 1 ? this.firstChild : null, kept = only && english.get(only);
    return kept && only.nodeType === Node.TEXT_NODE && kept.shown === only.data ? kept.source : own.get.call(this);
  } });
}
/* Called by the list of words (WORDS) as soon as it is there. */
function start(words) {
  say = createTranslator(words);
  document.documentElement.lang = now;
  readBack();
  // This runs before the browser paints, so nobody sees the English first.
  new MutationObserver((changes) => {
    for (const { type, target, addedNodes } of changes) if (type === 'childList') addedNodes.forEach(show); else if (type === 'attributes') showNames(target); else showText(target);
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: SHOWN });
  show(document.documentElement);
}
if (now === 'ro') {
  if (globalThis.words) start(globalThis.words);         // a saved game has them inside (web/saved.js)
  else {
    globalThis.onWords = start;
    // Written into the page, so the browser waits for it as for this file.
    document.write(`<script src="${WORDS}"><\/script>`);
  }
}
/* The button that changes the language names the other one, in that language. */
addEventListener('DOMContentLoaded', () => {
  const other = LANGUAGES.find((language) => language !== now);
  if (!other) return;
  for (const button of document.querySelectorAll('[data-language]')) {
    button.lang = other;
    button.translate = false;
    button.textContent = button.dataset.language === 'short' ? other.toUpperCase() : { en: 'English', ro: 'Română' }[other];
    button.setAttribute('aria-label', { en: 'Show this site in English', ro: 'Arată site-ul în română' }[other]);
    button.onclick = () => choose(other);
    button.hidden = false;
  }
  // The pages without scripts cannot look up the choice, so the way back to them carries it.
  if (chosen) for (const link of document.querySelectorAll('a[href="/"]')) link.setAttribute('href', `/?lang=${chosen}`);
});
