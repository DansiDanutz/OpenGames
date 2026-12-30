/* Optional accounts: one person, several devices, the same points. An account is an email address and a name.
   A device signs in with a code sent to that address or with Google (google.js), and proves with its own key that it is the device. There are
   no passwords and no cookies: the key of a device is what keeps it signed in. */
import { DatabaseSync } from 'node:sqlite';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { clean, missionsDone, tellAccount } from '../app/shell/progress.js';
import { shownName } from '../app/shell/safe.js';
import { cleanName, verified } from '../app/shell/session.js';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const LIMITS = { codeMs: 10 * MINUTE, ticketMs: 2 * MINUTE, tries: 5, codesPerHour: 3, codesPerDay: 6, mailsPerDay: 90, waiting: 5000, startsPerHour: 6, googlesPerHour: 60, signatures: 50_000, devices: 10, books: 100, told: 500, top: 50, skewMs: 5 * MINUTE };
/* What a request may say, besides who, when and the signature. */
const FIELDS = { start: ['email'], finish: ['email', 'code', 'name'], google: [], enter: ['ticket', 'name'], me: [], name: ['name'], leave: [], remove: [], admin: [], points: ['book', 'first', 'told'] };
const PUB = /^[0-9a-f]{64}$/, BOOK = /^[0-9a-f]{32}$/;
/* Simple addresses only: no display names, quotes, spaces or lists. */
const EMAIL = /^[a-z0-9._+-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
export const cleanEmail = (v) => {
  const email = typeof v === 'string' && v.length <= 200 ? v.trim().toLowerCase() : '';
  return EMAIL.test(email) ? email : null;
};
const newId = () => randomBytes(32).toString('hex');

/* mail: async ({ to, code }) => void. google: see google.js. Both are optional. host: () => the name this server is asked by. contact: who answers for this server, shown to everybody. moved: ({ from, to }) joins the points of a device to an account.
   games: [{ id, name }], for the missions of the day. admins: the addresses that may read report(), an async function that gives what admin.js makes. */
export function createAccounts({ file, contact, mail = null, google = null, host, limits = {}, clock = Date.now, moved = () => {}, removed = () => {}, games = [], admins = [], report = async () => ({}) }) {
  const L = { ...LIMITS, ...limits };
  const isAdmin = (email) => admins.includes(email);
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, made INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS devices (pub TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE, added INTEGER NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS devices_account ON devices (account, added);
    CREATE TABLE IF NOT EXISTS points (account TEXT PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE, v INTEGER NOT NULL, state TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS books (account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE, book TEXT NOT NULL, seq INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (account, book)) STRICT;`);
  const q = {
    byEmail: db.prepare('SELECT id, name FROM accounts WHERE email = ?'),
    byPub: db.prepare('SELECT a.id, a.email, a.name FROM devices d JOIN accounts a ON a.id = d.account WHERE d.pub = ?'),
    make: db.prepare('INSERT INTO accounts (id, email, name, made) VALUES (?, ?, ?, ?)'),
    rename: db.prepare('UPDATE accounts SET name = ? WHERE id = ?'),
    add: db.prepare('INSERT INTO devices (pub, account, added) VALUES (?, ?, ?) ON CONFLICT (pub) DO UPDATE SET account = excluded.account, added = excluded.added'),
    drop: db.prepare('DELETE FROM devices WHERE pub = ?'),
    oldest: db.prepare('DELETE FROM devices WHERE account = ? AND pub NOT IN (SELECT pub FROM devices WHERE account = ? ORDER BY added DESC, pub LIMIT ?)'),
    remove: db.prepare('DELETE FROM accounts WHERE id = ?'),
    count: db.prepare('SELECT count(*) AS n FROM accounts'),
    points: db.prepare('SELECT v, state FROM points WHERE account = ?'),
    setPoints: db.prepare('INSERT INTO points (account, v, state) VALUES (?, ?, ?) ON CONFLICT (account) DO UPDATE SET v = excluded.v, state = excluded.state'),
    recent: db.prepare('SELECT a.id, a.name, p.state FROM points p JOIN accounts a ON a.id = p.account WHERE p.v > ?'),
    book: db.prepare('SELECT seq FROM books WHERE account = ? AND book = ?'),
    setBook: db.prepare('INSERT INTO books (account, book, seq, at) VALUES (?, ?, ?, ?) ON CONFLICT (account, book) DO UPDATE SET seq = excluded.seq, at = excluded.at'),
    oldBooks: db.prepare('DELETE FROM books WHERE account = ? AND book NOT IN (SELECT book FROM books WHERE account = ? ORDER BY at DESC, book LIMIT ?)'),
  };
  const secret = randomBytes(32);
  const codes = new Map();                             // email and device -> { mac, until, tries }
  const leaving = new Map();                           // state -> { pub, verifier, nonce, until }: on the way to Google
  const tickets = new Map();                           // ticket -> { pub, email, until }: back from Google
  const used = new Map();                              // signature -> when it may be forgotten
  const starts = new Map();                            // internet address -> times of the last hour, in memory only
  const sent = new Map();                              // email -> times; kept in memory for a day
  let mails = [];
  const macOf = (email, pub, code) => createHmac('sha256', secret).update(`${email}\0${pub}\0${code}`).digest();
  const keyOf = (email, pub) => `${email} ${pub}`;
  const no = (error, status = 400) => ({ status, body: { error } });
  const yes = (body) => ({ status: 200, body });
  const view = (a) => ({ signedIn: true, id: a.id, email: a.email, name: a.name, admin: isAdmin(a.email) });

  function sweep(now) {
    for (const [sig, until] of used) { if (until > now) break; used.delete(sig); }   // oldest first
    for (const all of [codes, leaving, tickets]) for (const [key, x] of all) if (x.until <= now) all.delete(key);
    for (const [email, times] of sent) {
      const recent = times.filter((t) => t > now - DAY);
      if (recent.length) sent.set(email, recent); else sent.delete(email);
    }
    for (const [address, times] of starts) if (times.at(-1) <= now - HOUR) starts.delete(address);
    mails = mails.filter((t) => t > now - DAY);
  }
  /* The device signs what it asks for, for this server and this moment. */
  async function isSigned(action, b) {
    const { sig, ...said } = b;
    if (typeof b.at !== 'number' || Math.abs(clock() - b.at) > L.skewMs || typeof sig !== 'string' || used.has(sig)) return false;
    // What this server decides comes last, and nothing else may be in the request, so nothing can be put in its place.
    if (!(await verified(b.pub, sig, { ...said, opengames: 'account', host: host(), action })) || used.has(sig)) return false;
    used.set(sig, clock() + 2 * L.skewMs);               // a request works once
    return true;
  }
  /* Nobody starts signing in too often. */
  function mayStart(who, most, now) {
    const mine = (starts.get(who) ?? []).filter((t) => t > now - HOUR);
    if (mine.length >= most) return false;
    starts.set(who, [...mine, now]);
    return true;
  }
  function atOnce(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = work();
      db.exec('COMMIT');
      return out;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function enter(pub, email, name, now) {
    const known = q.byEmail.get(email), account = known ?? { id: newId(), name: cleanName(name) };
    atOnce(() => {
      if (!known) q.make.run(account.id, email, account.name, now);
      q.add.run(pub, account.id, now);
      q.oldest.run(account.id, account.id, L.devices);
    });
    moved({ from: pub, to: account.id });
    return yes(view({ ...account, email }));
  }
  /* Everybody with a mission done in the seven days up to this one, best first. Kept until somebody's points or name change. */
  let ranked = new Map();
  function missionRanks(day) {
    if (!ranked.has(day)) {
      const all = q.recent.all((day - 9) * DAY).map(({ id, name, state }) => ({ pub: id, name, ...missionsDone(JSON.parse(state), day) })).filter((p) => p.week > 0);
      all.sort((a, b) => b.week - a.week || b.today - a.today || b.days - a.days || (a.pub < b.pub ? -1 : 1));
      ranked.set(day, all.map((p, i) => ({ place: i + 1, ...p })));
    }
    return ranked.get(day);
  }
  const actions = {
    /* The answer is the same whether the address is known or not. */
    async start(b, address) {
      const email = cleanEmail(b.email), now = clock();
      if (!email) return no('bad_email');
      if (!mayStart(address, L.startsPerHour, now)) return no('too_many', 429);
      const times = sent.get(email) ?? [];
      if (times.filter((t) => t > now - HOUR).length >= L.codesPerHour || times.length >= L.codesPerDay) return no('too_many', 429);
      if (mails.length >= L.mailsPerDay || (codes.size >= L.waiting)) return no('busy', 503);
      const code = String(randomInt(1_000_000)).padStart(6, '0');
      sent.set(email, [...times, now]);
      mails = [...mails, now];
      codes.set(keyOf(email, b.pub), { mac: macOf(email, b.pub, code), until: now + L.codeMs, tries: 0 });
      try { await mail({ to: email, code }); } catch (error) {
        console.error('A code was not sent:', error.message);
        codes.delete(keyOf(email, b.pub));               // nothing was sent, so it does not count
        sent.set(email, (sent.get(email) ?? []).filter((t) => t !== now));
        mails = mails.filter((t) => t !== now);
        return no('not_sent', 502);
      }
      return yes({ sent: true });
    },
    async finish(b) {
      const email = cleanEmail(b.email), now = clock(), key = keyOf(email, b.pub), c = email && codes.get(key);
      if (!c || c.until <= now || !/^\d{6}$/.test(String(b.code))) return no('wrong_code');
      if (++c.tries > L.tries) { codes.delete(key); return no('wrong_code'); }
      if (!timingSafeEqual(c.mac, macOf(email, b.pub, String(b.code)))) return no('wrong_code');
      codes.delete(key);
      return enter(b.pub, email, b.name, now);
    },
    async google(b, address) {
      const now = clock();
      // Many phones share an address, and this sends nothing to anybody.
      if (!mayStart(`google ${address}`, L.googlesPerHour, now)) return no('too_many', 429);
      if (leaving.size >= L.waiting) return no('busy', 503);
      const { state, verifier, nonce, url } = google.begin();
      leaving.set(state, { pub: b.pub, verifier, nonce, until: now + L.codeMs });
      return yes({ url });
    },
    /* Only the device that left for Google can use what came back: a link sent to somebody else signs nobody in. */
    async enter(b) {
      const t = typeof b.ticket === 'string' ? tickets.get(b.ticket) : null, now = clock();
      if (!t || t.until <= now || t.pub !== b.pub) return no('wrong_device');
      tickets.delete(b.ticket);
      return enter(b.pub, t.email, b.name, now);
    },
    async me(b) {
      const a = q.byPub.get(b.pub);
      return yes(a ? view(a) : { signedIn: false });
    },
    async name(b) {
      const a = q.byPub.get(b.pub);
      if (!a) return no('not_signed_in', 401);
      q.rename.run(cleanName(b.name), a.id);
      ranked = new Map();
      return yes(view({ ...a, name: cleanName(b.name) }));
    },
    async leave(b) {
      q.drop.run(b.pub);
      return yes({ signedIn: false });
    },
    /* Everything: the address, the devices and the points. */
    async remove(b) {
      const a = q.byPub.get(b.pub);
      if (!a) return no('not_signed_in', 401);
      q.remove.run(a.id);
      ranked = new Map();
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');        // so that no old copy of the address stays in the log
      sent.delete(a.email);
      removed(a.id);
      return yes({ signedIn: false });
    },
    /* What a device played, for the points of its account (app/shell/points.js). Each device keeps a numbered list, a book:
       `first` is the number of the first thing told now. A number that was counted before is passed over, so the same
       request may come twice. Only the sum is kept, not the games. Days are those of the players, at most a day ahead. */
    async points(b) {
      const a = q.byPub.get(b.pub), now = clock();
      if (!a) return no('not_signed_in', 401);
      if (typeof b.book !== 'string' || !BOOK.test(b.book) || !Number.isSafeInteger(b.first) || b.first < 1 || !Array.isArray(b.told) || b.told.length > L.told) return no('bad_request');
      return atOnce(() => {
        const saved = q.points.get(a.id), known = q.book.get(a.id, b.book)?.seq ?? 0, last = b.first - 1 + b.told.length;
        let state = { ...clean(saved ? JSON.parse(saved.state) : null), shared: true }, v = saved?.v ?? 0, seq = known;
        if (b.told.length && last > known) {
          const today = Math.floor(now / DAY) + 1;
          for (const told of b.told.slice(Math.max(0, known - b.first + 1))) state = tellAccount(state, told, games, today);
          v = Math.max(now, v + 1);
          seq = last;
          q.setPoints.run(a.id, v, JSON.stringify(state));
          ranked = new Map();
          q.setBook.run(a.id, b.book, seq, now);
          q.oldBooks.run(a.id, a.id, L.books);
        }
        return yes({ v, seq, state });
      });
    },
    /* For the owners of the server only. The address is checked on every request, so taking it out of ADMIN_EMAILS is enough. */
    async admin(b) {
      const a = q.byPub.get(b.pub);
      if (!a) return no('not_signed_in', 401);
      if (!isAdmin(a.email)) return no('not_admin', 403);
      try { return yes({ ...(await report()), accounts: q.count.get().n }); } catch (error) {
        console.error('The admin report failed:', error.message);
        return no('failed', 500);
      }
    },
  };
  const OF = { start: mail, finish: mail, google, enter: google };
  return {
    ways: { email: !!mail, google: !!google },
    contact,
    has: (action) => Object.hasOwn(actions, action) && (!Object.hasOwn(OF, action) || !!OF[action]),
    /* Back from Google, in a browser. Resolves to a ticket for the device that left, or null. */
    async cameBack({ state, code }) {
      sweep(clock());
      const now = clock(), left = typeof state === 'string' ? leaving.get(state) : null;
      leaving.delete(state);
      if (!left || left.until <= now || typeof code !== 'string' || !code || code.length > 2048 || tickets.size >= L.waiting) return null;
      const email = cleanEmail(await google.finish({ code, verifier: left.verifier, nonce: left.nonce }));
      if (!email) return null;
      const ticket = newId();
      tickets.set(ticket, { pub: left.pub, email, until: clock() + L.ticketMs });
      return ticket;
    },
    async ask(action, body, address = '') {
      if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.pub !== 'string' || !PUB.test(body.pub)) return no('bad_request');
      if (!Object.keys(body).every((k) => ['pub', 'at', 'sig', ...FIELDS[action]].includes(k))) return no('bad_request');
      sweep(clock());
      if (used.size >= L.signatures) return no('busy', 503);
      if (!(await isSigned(action, body))) return no('not_signed', 401);
      return actions[action](body, address);
    },
    /* The leaderboard of the daily missions: { players, total, me }. day is the day where the reader is. */
    missions({ day = null, me = null } = {}) {
      const shown = (p) => ({ ...p, name: shownName(p.name) });
      const today = Math.floor(clock() / DAY), all = missionRanks(day === null ? today : Math.min(Math.max(day, today - 1), today + 1));
      const mine = all.find((p) => p.pub === me);
      return { players: all.slice(0, L.top).map(shown), total: all.length, me: mine ? shown(mine) : null };
    },
    /* Who plays with this key: the account, or the device itself. */
    owner: (pub) => q.byPub.get(pub)?.id ?? pub,
    close: () => db.close(),
  };
}
