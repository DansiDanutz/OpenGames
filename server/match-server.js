/* Finds two players and introduces their computers. Matchmaking keeps no accounts
   and stores nothing; only ranked results (leaderboard.js) and how often a game is played (stats.js) are kept. When the computers cannot reach each other
   directly, it passes their messages on. */
import { WebSocketServer } from 'ws';
import { createServer } from 'node:http';
import { randomInt, randomUUID } from 'node:crypto';
import { createTickets, answerHttp } from './http.js';
import { cleanAlert } from './push.js';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LIMITS = { maxBytes: 26 * 1024, perSecond: 80, bytesPerSecond: 64 * 1024, buffered: 256 * 1024, perAddress: 20, opensPerMinute: 60,
  waitMs: 60 * 60 * 1000, findMs: 10 * 60 * 1000, awayMs: 10 * 60 * 1000, seatMs: 60 * 1000, againMs: 5000, roomMs: 12 * 60 * 60 * 1000, pairMs: 4 * 60 * 60 * 1000, joinTries: 10, invitesPerAddress: 20, pingMs: 30 * 1000, minuteMs: 60 * 1000,
  ringMs: 60 * 1000, rings: 10, quietMs: 20 * 1000, resultsPerMinute: 10, readsPerMinute: 120, pagesPerMinute: 6000, accountsPerMinute: 20, pointsPerMinute: 60, findsPerMinute: 30, bodyMs: 25_000, playedMs: 60 * 1000 };
const CODE_LENGTH = 8;
const BACK = /^[A-Z2-9]{8}\.[0-9a-f-]{36}$/;          // the code of a room and the secret of a seat
const PUB = /^[0-9a-f]{64}$/;
const KEY = /^[a-z0-9-]{1,40}@[0-9a-f]{64}$/;         // game@hash: only equal versions meet

const is = (pattern, v) => typeof v === 'string' && pattern.test(v);

/* One home is one address: the first half of an IPv6 address, or the IPv4 address. */
export function addressKey(ip) {
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return v4[1];
  const [head, tail] = String(ip).toLowerCase().split('%')[0].split('::');
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const full = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
}

/* proxies: how many trusted proxies stand in front of this server. */
export function startMatchServer({ port = 0, host = '127.0.0.1', proxies = 0, limits = {}, leaderboard = null, stats = null, site = null, accounts = null, live = null, push = null } = {}) {
  const L = { ...LIMITS, ...limits };
  const rooms = new Map();                             // code -> room
  const queues = new Map();                            // game@hash -> waiting player
  const addresses = new Map();
  const tickets = createTickets(L.pairMs * 2);
  const http = createServer({ headersTimeout: 10_000, requestTimeout: 30_000 });
  const wss = new WebSocketServer({ noServer: true, maxPayload: L.maxBytes, perMessageDeflate: false });
  // A player who does not read is cut off before the waiting messages fill the memory.
  const tell = (ws, msg) => {
    if (ws.readyState !== ws.OPEN) return;
    if (ws.bufferedAmount > L.buffered) { ws.terminate(); return; }
    ws.send(JSON.stringify(msg));
  };
  const addressOf = (req) => addressKey((proxies > 0 && String(req.headers['x-forwarded-for'] || '').split(',').at(-proxies)?.trim()) || req.socket.remoteAddress);
  const seen = (address) => {
    const now = Date.now(), old = addresses.get(address);
    const a = old ?? { address, count: 0, invites: 0, opens: 0, tries: 0, results: 0, reads: 0, pages: 0, accounts: 0, points: 0, finds: 0, since: now };
    if (now - a.since > L.minuteMs) Object.assign(a, { opens: 0, tries: 0, results: 0, reads: 0, pages: 0, accounts: 0, points: 0, finds: 0, since: now });
    addresses.set(address, a);
    return a;
  };

  function newCode() {
    for (;;) {
      const code = Array.from({ length: CODE_LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join('');
      if (!rooms.has(code)) return code;
    }
  }
  /* A room holds two players for as many matches as they like, and outlives their connections: a phone that shows
     another app cuts its own. `back` proves whose seat it is. */
  const emptySeat = () => ({ ws: null, alert: null, rang: {}, rings: 0, back: null, pub: null, address: null, wants: null, swaps: false, timer: null });
  function openRoom(ws, key, isInvite = true) {
    const code = newCode();
    const room = { code, key, seats: [emptySeat(), emptySeat()], epoch: 0, match: 0, host: 0, began: 0, born: Date.now(), ticket: null, address: isInvite ? ws.og.address : null, timer: null, away: null, played: null, soon: null };
    rooms.set(code, room);
    if (isInvite) seen(room.address).invites += 1;
    expire(room, L.waitMs);
    sit(room, 0, ws);
    return room;
  }
  function sit(room, i, ws) {
    const seat = room.seats[i];
    if (seat.ws && seat.ws !== ws) { const old = seat.ws; old.og.room = null; tell(old, { t: 'taken' }); old.close(1000); hush(old); }
    Object.assign(seat, { ws, back: seat.back ?? `${room.code}.${randomUUID()}`, pub: seat.pub ?? ws.og.pub, address: ws.og.address, wants: null, alert: ws.og.alert ?? seat.alert });
    ws.og.room = room; ws.og.seat = i;
    clearTimeout(seat.timer);
    mind(room);
    tell(ws, { t: 'seat', back: seat.back, code: room.epoch ? null : room.code, host: i === 0, epoch: room.epoch });
  }
  /* A room nobody comes back to ends: after the two have met both must be there, before that one is enough. */
  function mind(room) {
    clearTimeout(room.away);
    if (isCalled(room)) return;
    const empty = room.seats.filter((s) => !s.ws).length;
    if (empty < (room.epoch ? 1 : 2)) return;
    room.away = setTimeout(() => closeRoom(room, 'expired'), L.awayMs);
    room.away.unref();
  }
  /* A host who is told when the friend comes need not look at the page, so that room waits for as long as a room may. */
  const isCalled = (room) => !room.epoch && !!room.seats[0].alert;
  const isLooking = ({ ws }) => !!ws && !ws.og.isHidden;
  /* Tells the device of a player who looks at something else, if that player asked for it. Says whether it did. */
  function ring(room, i, why) {
    const seat = room.seats[i], note = seat.alert?.[why], now = Date.now();
    if (!note || isLooking(seat)) return false;
    if (now - (seat.rang[why] ?? 0) < L.ringMs) return true;
    if (seat.rings >= L.rings) return false;
    seat.rang[why] = now; seat.rings += 1;
    push.send(seat.alert.to, { ...note, tag: 'room', url: `/play/${room.key.split('@')[0]}#room` });
    return true;
  }
  /* The friend is here. The first match waits until the host looks: nobody should lose a race while in a chat. */
  function arrive(room) {
    const [host, friend] = room.seats;
    if (isLooking(host)) { introduce(room, true); return; }
    const isTold = ring(room, 0, 'arrived');
    if (host.ws) tell(host.ws, { t: 'arrived' });
    if (friend.ws) tell(friend.ws, { t: 'waiting', isTold });
  }
  /* A friend who never met the host makes room for another. */
  function freeSeat(room) {
    const { ws } = room.seats[1];
    if (ws) ws.og.room = null;
    if (ws) hush(ws);
    room.seats[1] = emptySeat();
    mind(room);
  }
  function expire(room, ms) {
    clearTimeout(room.timer);
    room.timer = setTimeout(() => closeRoom(room, 'expired'), ms);
    room.timer.unref();
  }
  /* Whoever is in no room and no queue has nothing to do here. */
  function hush(ws) {
    clearTimeout(ws.og.quiet);
    ws.og.quiet = setTimeout(() => ws.terminate(), L.quietMs);
    ws.og.quiet.unref();
  }
  const timersOf = (room) => [room.timer, room.away, room.played, room.soon, room.seats[1].timer];
  function closeRoom(room, why) {
    if (rooms.get(room.code) !== room) return;
    for (const timer of timersOf(room)) clearTimeout(timer);
    rooms.delete(room.code);
    if (room.address) seen(room.address).invites -= 1;
    for (const { ws } of room.seats) if (ws) { ws.og.room = null; tell(ws, { t: why }); hush(ws); }
  }
  /* Rooms that wait for hours without their host must not keep the people of one address from opening another. */
  function closeOldest(address) {
    for (const room of rooms.values()) if (room.address === address && !room.epoch && room.seats[0].alert && room.seats.every((s) => !s.ws)) { closeRoom(room, 'expired'); return; }
  }
  /* Tells both players to connect to each other: for a new match, or again for the one they are playing. */
  function introduce(room, isNew) {
    const [a, b] = room.seats;
    if (!room.epoch) room.born = Date.now();             // the wait for the friend does not shorten their evening
    room.epoch += 1;
    a.wants = b.wants = null;
    expire(room, Math.min(L.pairMs, room.born + L.roomMs - Date.now()));
    if (isNew) {
      // The host makes the first move, so the two take turns at it. Older pages do not say that they can.
      if (room.match && a.swaps && b.swaps) room.host = 1 - room.host;
      room.match += 1; room.began = Date.now();
      const canRank = !!leaderboard && !!a.pub && !!b.pub && a.pub !== b.pub && (L.rankSameAddress || a.address !== b.address);
      room.ticket = canRank ? randomUUID() : null;
      if (canRank) tickets.add(room.ticket, { key: room.key, pubs: [a.pub, b.pub] });
      clearTimeout(room.played);
      if (stats) {
        const homes = [a.address, b.address];
        room.played = setTimeout(() => { try { stats.played(room.key, homes); } catch (error) { console.error('A match was not counted:', error.message); } }, L.playedMs);
        room.played.unref();
      }
    }
    room.seats.forEach(({ ws }, i) => tell(ws, { t: 'paired', host: i === room.host, epoch: room.epoch, match: room.match, ticket: room.ticket, pub: room.ticket ? room.seats[1 - i].pub : null }));
  }
  function stopWaiting(ws) {
    clearTimeout(ws.og.timer);
    if (ws.og.queue && queues.get(ws.og.queue) === ws) queues.delete(ws.og.queue);
    ws.og.queue = ws.og.timer = null;
  }
  const other = (ws) => ws.og.room?.seats[1 - ws.og.seat];
  const bad = (ws) => tell(ws, { t: 'error', error: 'bad_request' });
  const isBusy = (ws, msg) => ws.og.room || ws.og.queue || !is(KEY, msg.key);
  /* What one player wants happens when the other wants it too. */
  function want(ws, msg, what, isNew) {
    const { room } = ws.og, peer = other(ws);
    if (!room?.epoch || msg.epoch !== room.epoch) return;  // asked before the two were introduced again
    room.seats[ws.og.seat].wants = what;
    if (isNew) room.seats[ws.og.seat].swaps = msg.swaps === true;
    if (peer.ws && peer.wants === what) {
      // Two players who only ask for new matches must not fill the memory.
      const wait = isNew ? room.began + L.againMs - Date.now() : 0;
      if (wait <= 0) { introduce(room, isNew); return; }
      clearTimeout(room.soon);
      room.soon = setTimeout(() => { if (room.seats.every((s) => s.ws && s.wants === what)) introduce(room, isNew); }, wait);
      room.soon.unref();
    }
    else {
      if (peer.ws) tell(peer.ws, { t: what });
      if (what === 'again') ring(room, 1 - ws.og.seat, 'again');
    }
  }

  const actions = {
    create(ws, msg) {
      if (isBusy(ws, msg)) return bad(ws);
      if (seen(ws.og.address).invites >= L.invitesPerAddress) closeOldest(ws.og.address);
      if (seen(ws.og.address).invites >= L.invitesPerAddress) return tell(ws, { t: 'error', error: 'too_many' });
      return openRoom(ws, msg.key);
    },
    back(ws, msg) {
      if (isBusy(ws, msg) || !is(BACK, msg.back)) return bad(ws);
      const room = rooms.get(msg.back.split('.')[0]), i = room?.key === msg.key ? room.seats.findIndex((s) => s.back === msg.back) : -1;
      if (i < 0) {
        tell(ws, { t: 'expired' });
        if (++seen(ws.og.address).tries >= L.joinTries) ws.close(1008);
        return undefined;
      }
      const had = room.seats[1 - i].wants;
      ws.og.isHidden = msg.hidden === true;              // a page may come back by itself behind another app
      sit(room, i, ws);
      const peer = other(ws);
      if (!room.epoch) return peer.ws ? arrive(room) : i === 1 && tell(ws, { t: 'waiting' });
      if (peer.ws) tell(peer.ws, { t: 'here' }); else tell(ws, { t: 'away' });
      return had && tell(ws, { t: had });
    },
    join(ws, msg) {
      if (isBusy(ws, msg)) return bad(ws);
      const room = rooms.get(String(msg.code || '').toUpperCase());
      if (!room || room.key !== msg.key || room.seats[1].back) {
        /* A friend may type the code on the page of another game: then the answer names the right one. */
        const [game] = room && !room.seats[1].back ? room.key.split('@') : [];
        tell(ws, { t: 'error', error: 'no_match', ...(game && game !== msg.key.split('@')[0] && { game }) });
        if (++seen(ws.og.address).tries >= L.joinTries) ws.close(1008);
        return undefined;
      }
      sit(room, 1, ws);
      return arrive(room);
    },
    find(ws, msg) {
      if (isBusy(ws, msg)) return bad(ws);
      // Nobody may meet everyone who looks for a player. Homes and phones share addresses, so the limit is wide.
      if (seen(ws.og.address).finds >= L.findsPerMinute) return tell(ws, { t: 'error', error: 'too_many' });
      const first = queues.get(msg.key);
      if (first) {
        for (const address of new Set([ws.og.address, first.og.address])) seen(address).finds += 1;
        stopWaiting(first);
        const room = openRoom(first, msg.key, false);
        sit(room, 1, ws);
        ring(room, 0, 'arrived');
        return introduce(room, true);
      }
      ws.og.queue = msg.key; queues.set(msg.key, ws);
      ws.og.timer = setTimeout(() => { stopWaiting(ws); tell(ws, { t: 'expired' }); }, L.findMs);
      ws.og.timer.unref();
      return tell(ws, { t: 'searching' });
    },
    /* This player agreed to a notification, or no longer wants one. */
    alert(ws, msg) {
      const alert = push && msg.to ? cleanAlert(msg) : null, { room, seat } = ws.og;
      ws.og.alert = alert;
      if (!room) return;
      room.seats[seat].alert = alert;
      if (seat === 0 && !room.epoch) expire(room, room.born + (alert ? L.roomMs : L.waitMs) - Date.now());
      mind(room);
    },
    /* Whether the player sees the page. Only pages in a browser say so. */
    look(ws, msg) {
      const { room, seat } = ws.og;
      ws.og.isHidden = msg.hidden === true;
      if (room && !room.epoch && seat === 0 && !ws.og.isHidden && room.seats[1].ws) introduce(room, true);
    },
    link: (ws, msg) => want(ws, msg, 'link', false),
    again: (ws, msg) => want(ws, msg, 'again', true),
    leave(ws) {
      stopWaiting(ws);
      hush(ws);
      const { room } = ws.og;
      if (!room) return;
      if (!room.epoch && ws.og.seat === 1) { freeSeat(room); return; }
      room.seats[ws.og.seat].ws = null;
      ws.og.room = null;
      closeRoom(room, room.epoch ? 'left' : 'expired');
    },
    signal: (ws, msg) => pass(ws, msg, 'signal'),
    relay: (ws, msg) => pass(ws, msg, 'relay'),
  };
  /* Nothing of an earlier connection reaches a later one. */
  function pass(ws, msg, t) {
    const { room } = ws.og, to = other(ws)?.ws;
    if (to && room.epoch && msg.epoch === room.epoch) tell(to, { t, epoch: room.epoch, data: msg.data });
  }
  function lost(ws) {
    stopWaiting(ws);
    const { room, seat } = ws.og;
    if (!room || room.seats[seat].ws !== ws) return;
    const peer = other(ws);
    Object.assign(room.seats[seat], { ws: null, wants: null });
    if (!room.epoch && seat === 1) {
      room.seats[1].timer = setTimeout(() => freeSeat(room), L.seatMs);
      room.seats[1].timer.unref();
    }
    mind(room);
    if (peer.ws && room.epoch) tell(peer.ws, { t: 'away' });
  }

  wss.on('connection', (ws, req) => {
    ws.on('error', () => ws.terminate());                // first, so no bad frame can stop the server
    const address = addressOf(req), from = seen(address);
    if (from.count >= L.perAddress || ++from.opens > L.opensPerMinute || from.tries >= L.joinTries) { ws.terminate(); return; }
    from.count++;
    ws.og = { address, pub: null, alert: null, isHidden: false, room: null, seat: 0, queue: null, timer: null, quiet: null, alive: true };
    hush(ws);                                            // somebody who only connects is not a player
    let second = 0, used = 0, bytes = 0;
    ws.on('pong', () => { ws.og.alive = true; });
    ws.on('message', (raw, binary) => {
      const now = Math.floor(Date.now() / 1000);
      if (now !== second) { second = now; used = 0; bytes = 0; }
      bytes += raw.length;
      if (binary || ++used > L.perSecond || bytes > L.bytesPerSecond) { ws.close(1008); return; }
      let msg;
      try { msg = JSON.parse(raw); } catch { ws.close(1007); return; }
      if (msg && is(PUB, msg.pub) && !ws.og.pub) ws.og.pub = msg.pub;       // whose ranked match this will be
      if (!msg || !Object.hasOwn(actions, msg.t)) return;
      // One player's message must never stop the server for the others.
      try { actions[msg.t](ws, msg); if (ws.og.room || ws.og.queue) clearTimeout(ws.og.quiet); } catch (error) { console.error('A message failed:', error.message); ws.close(1011); }
    });
    ws.on('close', () => {
      clearTimeout(ws.og.quiet);
      lost(ws);
      from.count--;
    });
  });
  http.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    if (live && req.url === '/live/ws') live.hub.upgrade(req, socket, head, addressOf(req));
    else wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });
  live?.hub.start();
  http.on('request', (req, res) => answerHttp({ req, res, from: seen(addressOf(req)), limits: L, tickets, leaderboard, site, accounts, push }));
  const ping = setInterval(() => {
    tickets.sweep();
    for (const [key, a] of addresses) if (!a.count && !a.invites && Date.now() - a.since > L.minuteMs) addresses.delete(key);
    wss.clients.forEach((ws) => {
      if (!ws.og) return;
      if (!ws.og.alive) { ws.terminate(); return; }
      ws.og.alive = false; ws.ping();
    });
  }, L.pingMs);
  ping.unref();

  return new Promise((resolve, reject) => {
    wss.on('error', () => {});                           // the same errors as the server below
    http.once('error', reject);                          // only before it listens; later errors are per player
    http.listen(port, host, () => resolve({
      port: http.address().port,
      counts: () => ({ open: rooms.size, queues: queues.size, clients: wss.clients.size, addresses: [...addresses.values()].filter((a) => a.count).length }),
      close: () => new Promise((done) => { clearInterval(ping); live?.hub.stop(); wss.clients.forEach((c) => c.terminate()); wss.close(); http.close(done); http.closeAllConnections(); for (const x of rooms.values()) timersOf(x).forEach(clearTimeout); }),
    }));
  });
}
