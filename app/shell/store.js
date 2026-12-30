/* What this computer remembers: the player's name, settings, results and keys. */
import { createIdentity, cleanName, sign } from './session.js';

const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));

export const settings = {
  get name() { return read('name', ''); },
  set name(v) { write('name', cleanName(v)); },
  get hideAddress() { return read('hideAddress', false); },
  set hideAddress(v) { write('hideAddress', !!v); },
  get sound() { return read('sound', true); },
  set sound(v) { write('sound', !!v); },
};
/* { id, email } of the account this device is signed in to, or null. */
export const account = {
  get value() { return read('account', null); },
  set value(v) { if (v) write('account', v); else localStorage.removeItem('account'); },
};
/* The invite somebody came with, while they sign in with Google. */
export const myInvite = {
  get value() { return sessionStorage.getItem('invite') ?? ''; },
  set value(v) { if (v) sessionStorage.setItem('invite', v); else sessionStorage.removeItem('invite'); },
};
/* The room this window is in, so that a page a phone has thrown away comes back to it. */
export const myRoom = {
  get value() { try { return JSON.parse(sessionStorage.getItem('room')); } catch { return null; } },
  set value(v) { if (v) sessionStorage.setItem('room', JSON.stringify(v)); else sessionStorage.removeItem('room'); },
};
/* The room whose host is told by a notification: a new page takes its seat again, when the phone has closed the old one. */
export const calledRoom = {
  get value() { return read('calledRoom', null); },
  set value(v) { if (v) write('calledRoom', v); else localStorage.removeItem('calledRoom'); },
};
/* The room this device joined by an invite. Somebody who closes the page in a chat's own browser taps the same invite again,
   and gets the same seat. */
export const joinedRoom = {
  get value() { return read('joinedRoom', null); },
  set value(v) { if (v) write('joinedRoom', v); else localStorage.removeItem('joinedRoom'); },
};
/* The match of that room as far as it has come, so that it goes on in the new page. */
export const myMatch = {
  get value() { try { return JSON.parse(sessionStorage.getItem('match')); } catch { return null; } },
  set value(v) {
    sessionStorage.removeItem('match');
    try { if (v) sessionStorage.setItem('match', JSON.stringify(v)); } catch (error) { console.info('A reload would end this match:', error.message); }
  },
};
/* The last rules a player chose for a game. */
export const lastTerms = (gameId) => read(`terms:${gameId}`, {});
export const saveTerms = (gameId, terms) => write(`terms:${gameId}`, terms);

/* Matches against the computer are counted apart. */
export const soloKey = (gameId) => `${gameId}:solo`;
export function record(gameId) { return read(`record:${gameId}`, { wins: 0, losses: 0, draws: 0 }); }
export function addResult(gameId, outcome) {
  const r = record(gameId);
  write(`record:${gameId}`, { ...r, [outcome]: r[outcome] + 1 });
}

const done = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
/* The private key never leaves the browser's key store. */
export async function identity() {
  const open = indexedDB.open('opengames', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('keys');
  const db = await done(open);
  const saved = await done(db.transaction('keys').objectStore('keys').get('me'));
  if (saved) return saved;
  const made = await createIdentity();
  await done(db.transaction('keys', 'readwrite').objectStore('keys').put(made, 'me'));
  return made;
}
/* What this device asks about its account, signed for one server, one action and this moment. */
export async function signed(host, action, extra = {}) {
  const me = await identity(), said = { ...extra, pub: me.pub, at: Date.now() };
  return { ...said, sig: await sign(me, { opengames: 'account', host, action, ...said }) };
}
