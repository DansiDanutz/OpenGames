/* Names of strangers, and people somebody does not want to meet again.
   A rude name is only shown as "Player": what the two players sign keeps the name as it was sent, or a ranked match of
   two versions of the app would no longer fit. */
const LETTERS = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i', '|': 'i' };
/* Inside other letters these mean nothing else, in English and Romanian. */
const ANYWHERE = ['fuck', 'nigger', 'nigga', 'faggot', 'whore', 'bitch', 'asshole', 'motherf', 'hitler', 'rapist', 'penis', 'vagina', 'porn', 'pizda', 'pizdă', 'futut', 'muie', 'poponar', 'jidan', 'bulangi'];
/* These also stand inside harmless words, so only alone. */
const ALONE = ['shit', 'cunt', 'dick', 'cock', 'cum', 'slut', 'fag', 'rape', 'nazi', 'sex', 'pula', 'curva', 'cacat', 'tigan', 'bozgor', 'sugi', 'fut', 'kkk', 'retard'];
const plain = (text) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const fold = (text) => [...plain(text)].map((c) => LETTERS[c] ?? c).join('');
const squeeze = (text) => text.replace(/(.)\1+/gu, '$1');
const anywhere = [...new Set(ANYWHERE.map((w) => squeeze(plain(w))))], alone = new Set(ALONE.map((w) => squeeze(plain(w))));

export function isRude(name) {
  const text = fold(String(name ?? '')), words = text.split(/[^\p{L}]+/u).filter(Boolean).map(squeeze);
  const whole = squeeze(text.replace(/[^\p{L}]+/gu, ''));   // also f.u.c.k
  return words.some((w) => alone.has(w)) || anywhere.some((w) => words.some((x) => x.includes(w)) || (words.length > 2 && words.every((x) => x.length < 3) && whole.includes(w)));
}
export const shownName = (name) => (isRude(name) ? 'Player' : name);

const KEY = 'blocked', ALSO = 'blockedAlso', MAX = 500, PUB = /^[0-9a-f]{64}$/;
const keep = (key, pub) => { if (PUB.test(pub)) localStorage.setItem(key, JSON.stringify([...read(key).filter((p) => p !== pub), pub].slice(-MAX))); };
const read = (key = KEY) => { try { const all = JSON.parse(localStorage.getItem(key)); return Array.isArray(all) ? all.filter((p) => PUB.test(p)) : []; } catch { return []; } };
/* The keys of the players this device does not play with. They stay here. A live room knows a person by more than one:
   the first one counts as the player, the others only help to know them again. */
export const blocked = {
  has: (pub) => read().includes(pub) || read(ALSO).includes(pub),
  add(pub, ...others) { keep(KEY, pub); for (const other of others) keep(ALSO, other); },
  clear() { for (const key of [KEY, ALSO]) localStorage.removeItem(key); },
  get count() { return read().length; },
};

/* A message to the people behind this server, in the player's own mail app. contact: what the server says about them. */
export function reportMail(contact, { game, name, pub }) {
  const address = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(contact ?? '')?.[0];
  if (!address) return null;
  const about = pub ? `Player: ${name}\nKey: ${pub}\n` : '';
  return `mailto:${address}?subject=${encodeURIComponent('OpenGames: report a player')}&body=${encodeURIComponent(`Game: ${game}\n${about}\nWhat happened:\n`)}`;
}
