/* The points of this device: kept here, and with an account also on the server, so that every device has the same.
   Every game counts here first, also without internet. With an account it is written down as well, in a list that goes
   to the server when it can be reached. The server numbers what it has counted, so nothing counts twice when an answer
   gets lost, and nothing leaves the list before the server has it. */
import { account, signed } from './store.js';
import { add, clean, dayOf, tellAccount } from './progress.js';

const KEY = 'progress', BOOK = 'progress:account', MAX_SENT = 8000, WAIT_MS = 15_000;
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
let library = [], isBusy = null, isWanted = false, host = null;

export const load = () => clean(read(KEY));
/* { account, id, seq, v, points, waiting }: what this device tells one account. seq is the number of the last thing in
   the list, v the version of the server's points, and points what was saved here last. */
function readBook() {
  const b = read(BOOK);
  return b && typeof b === 'object' && typeof b.id === 'string' && Number.isSafeInteger(b.seq) && Array.isArray(b.waiting) ? b : null;
}
/* The list first: when the page is closed in between, the points come back from the server. */
function save(book, state) {
  write(BOOK, { ...book, points: state.points });
  write(KEY, state);
}
const put = (book, told) => ({ ...book, seq: book.seq + 1, waiting: [...book.waiting, told] });
/* Points that came in without the list, from an older version of the page in another tab, are told too. */
function withStrays(book) {
  const { points, days, last, rested } = load(), more = points - book.points;
  return more > 0 ? { ...put(book, { state: { points: more, days, last, rested } }), points } : book;
}

/* Counts a finished game on this device. Null when nothing was added; points never get in the way of a game. */
export function earn(played, games) {
  try {
    library = games;
    const day = dayOf(), out = add(load(), played, games, day);
    if (!out) return null;
    const book = readBook();
    if (book) save(put(withStrays(book), { game: played.game, outcome: played.outcome, withPeople: !!played.withPeople, isHard: !!played.isHard, rounds: played.rounds ?? 1, key: played.key ?? null, day }), out.state);
    else write(KEY, out.state);
    if (account.value) sync();
    return out.gain;
  } catch (error) {
    console.warn('The points were not saved:', error.message);
    return null;
  }
}

/* The device is not signed in any more. The points stay with the account; only what the server never got stays here.
   isDeleted: the account is gone, so this device keeps a copy. */
export function part({ isDeleted = false } = {}) {
  const book = readBook();
  if (!book) return;
  const state = isDeleted ? load() : book.waiting.reduce((s, told) => tellAccount(s, told, library), clean(null));
  localStorage.removeItem(BOOK);
  write(KEY, { ...state, shared: false });
}
/* The list for this account. A new one begins with all the points this device had. */
function bookFor(id) {
  const had = readBook();
  if (had?.account === id) return withStrays(had);
  if (had) part();
  const state = load(), empty = { account: id, id: newId(), seq: 0, v: 0, points: state.points, waiting: [] };
  const book = state.points > 0 ? put(empty, { state }) : empty;
  save(book, { ...state, shared: true });
  return book;
}
/* As many as fit into one request, and always one. */
function some(waiting) {
  let size = 0, n = 0;
  while (n < waiting.length && (n === 0 || size + JSON.stringify(waiting[n]).length <= MAX_SENT)) { size += JSON.stringify(waiting[n]).length; n += 1; }
  return waiting.slice(0, n);
}
/* On a page without the shell (a live room, Shikaku Quest) the browser asks the server itself. */
async function post(action, body) {
  if (globalThis.desk?.account) return desk.account(action, body);
  const res = await fetch(`/account/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(WAIT_MS), credentials: 'omit', redirect: 'error' });
  return { ok: res.ok, body: await res.json() };
}
async function once() {
  const me = account.value;
  if (!me) return false;
  const book = bookFor(me.id), told = some(book.waiting);
  write(BOOK, book);
  const { ok, body } = await post('points', await signed(host ?? location.host, 'points', { book: book.id, first: book.seq - book.waiting.length + 1, told }));
  if (account.value?.id !== me.id) return false;         // signed out in the meantime
  if (body?.error === 'not_signed_in') { account.value = null; part(); return false; }
  const saved = readBook();
  if (!ok || saved?.id !== book.id) return false;
  const now = withStrays(saved), left = Math.max(0, Math.min(now.waiting.length, now.seq - body.seq)), waiting = left ? now.waiting.slice(-left) : [];
  // The server has counted more than this device ever told: the phone was set back from a copy. It begins a new list.
  const next = body.seq > now.seq ? { ...now, id: newId(), seq: 0, waiting: [] } : { ...now, waiting };
  // Another tab may have heard something newer already.
  if (body.v >= now.v) save({ ...next, v: body.v }, { ...waiting.reduce((s, x) => tellAccount(s, x, library), clean(body.state)), shared: true });
  else write(BOOK, next);
  return waiting.length > 0 && waiting.length < now.waiting.length;
}
/* Tells the server what it does not know and takes over what other devices did. Resolves when that is done or did not
   work; then it is tried again after the next game or visit. */
export function sync() {
  isWanted = true;
  isBusy ??= (async () => {
    try {
      while (isWanted) { isWanted = false; while (await once()); }
    } catch (error) { console.info('The points wait on this device:', error.message); } finally { isBusy = null; isWanted = false; }
  })();
  return isBusy;
}
/* The app on a computer is not a page of the server, so it says which server signs. */
export function useServer(name, games) { host = name; library = games; }
