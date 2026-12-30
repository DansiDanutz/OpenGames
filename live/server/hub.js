import { createHash, randomBytes } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { verified } from '../../app/shell/session.js';
import { TICK_RATE } from '../shared/config.js';
import { describe } from './games.js';
import { Room } from './room.js';
import { parseMessage, makeRoomCode, MAX_MESSAGE_BYTES } from './protocol.js';

const MAX_ROOMS = 60;
const MAX_CLIENTS = 240;
/* A room waits while its people are in a chat. A round nobody came back to ends sooner, and then the room gives way
   when every place is taken. */
const EMPTY_ROOM_MS = 60 * 60_000;
const EMPTY_ROUND_MS = 120_000;
/* A host who is told when somebody comes may be away for longer. */
const CALLED_ROOM_MS = 12 * 60 * 60_000;
const MESSAGES_PER_SECOND = 90;
const MAX_BUFFERED = 256 * 1024;
const HEARTBEAT_MS = 15_000;
const PER_ADDRESS = 20;
const OPENS_PER_MINUTE = 60;
const MINUTE_MS = 60_000;
const ROOMS_PER_ADDRESS = 6;
const JOIN_MS = 20_000;

/** Owns every room, the shared 30 Hz clock and the WebSocket edge. */
export class Hub {
  constructor({ log = console, catalogue, roomOptions = {}, ranks = null, push = null, joinMs = JOIN_MS, now = Date.now }) {
    this.now = now;
    this.joinMs = joinMs;
    this.catalogue = catalogue;
    this.push = push;
    this.roomOptions = { now, ranks, ring: push && ((to, message) => push.send(to, message)), ...roomOptions, catalogue };
    this.visitors = new Map();
    this.rooms = new Map();
    this.log = log;
    this.sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false });
  }

  /** Takes a request to /live/ws; `address` is the visitor's, as the server in front sees it. */
  upgrade(request, socket, head, address) {
    const from = this.visitors.get(address) ?? { count: 0, opens: 0 };
    const isAllowed = this.sockets.clients.size < MAX_CLIENTS && from.count < PER_ADDRESS && from.opens < OPENS_PER_MINUTE && isSameOrigin(request);
    if (!isAllowed) {
      socket.destroy();
      return;
    }
    this.visitors.set(address, { ...from, opens: from.opens + 1 });
    this.sockets.handleUpgrade(request, socket, head, (ws) => this.accept(ws, address, request.headers.host));
  }

  count(address, change) {
    const from = this.visitors.get(address) ?? { count: 0, opens: 0 };
    this.visitors.set(address, { ...from, count: from.count + change });
  }

  forgetVisitors() {
    this.visitors = new Map([...this.visitors].flatMap(([address, from]) => (from.count ? [[address, { ...from, opens: 0 }]] : [])));
  }

  start() {
    const interval = 1000 / TICK_RATE;
    let due = performance.now();
    const loop = () => {
      const now = performance.now();
      if (now - due > 500) due = now;
      while (due <= now) {
        this.tick();
        due += interval;
      }
      this.timer = setTimeout(loop, Math.max(0, due - performance.now()));
    };
    loop();
    this.heartbeat = setInterval(() => this.checkAlive(), HEARTBEAT_MS);
    this.minute = setInterval(() => this.forgetVisitors(), MINUTE_MS);
  }

  stop() {
    clearTimeout(this.timer);
    clearInterval(this.heartbeat);
    clearInterval(this.minute);
    for (const socket of this.sockets.clients) socket.terminate();
    this.sockets.close();
  }

  tick() {
    for (const [code, room] of this.rooms) {
      try {
        room.tick();
      } catch (error) {
        // One broken party must not take the others down.
        this.log.error(`Live room ${code} was closed after an error:`, error);
        this.rooms.delete(code);
        for (const seat of room.connected) seat.send({ t: 'error', text: 'The round broke off. Please open the room again.' });
        continue;
      }
      if (room.connected.length) continue;
      const emptyMs = this.now() - room.emptySince;
      if (emptyMs > (room.alert ? CALLED_ROOM_MS : EMPTY_ROOM_MS)) this.rooms.delete(code);
      else if (emptyMs > EMPTY_ROUND_MS && room.phase !== 'lobby') room.toLobby();
    }
  }

  checkAlive() {
    for (const socket of this.sockets.clients) {
      if (socket.isStale) socket.terminate();
      else {
        socket.isStale = true;
        socket.ping();
      }
    }
  }

  findRoom(code, game, address) {
    const wanted = code ?? this.freeCode();
    const existing = this.rooms.get(wanted);
    if (existing) return existing;
    if (!this.makePlace(address)) return null;
    const room = new Room(wanted, { ...this.roomOptions, ...(game ? { game } : {}) });
    room.openedBy = address;
    this.rooms.set(wanted, room);
    return room;
  }

  /** Whoever tries one game after another gives up the own room that has been empty longest. When every room is taken,
      one of somebody else that nobody came back to gives way as well. Rooms with people stay. */
  makePlace(address) {
    const all = [...this.rooms], own = all.filter(([, room]) => room.openedBy === address);
    if (all.length < MAX_ROOMS && own.length < ROOMS_PER_ADDRESS) return true;
    const longest = (rooms) => rooms.filter(([, room]) => !room.connected.length).sort(([, a], [, b]) => a.emptySince - b.emptySince)[0];
    const left = longest(own) ?? (own.length < ROOMS_PER_ADDRESS ? longest(all.filter(([, room]) => this.now() - room.emptySince > EMPTY_ROUND_MS)) : null);
    return Boolean(left) && this.rooms.delete(left[0]);
  }

  freeCode() {
    let code = makeRoomCode();
    while (this.rooms.has(code)) code = makeRoomCode();
    return code;
  }

  accept(socket, address, host) {
    this.count(address, 1);
    let seat = null;
    let nonce = null;                                    // what the device of this person has to sign
    let budget = MESSAGES_PER_SECOND;
    const refill = setInterval(() => { budget = MESSAGES_PER_SECOND; }, 1000);
    // A line that sits in no room must not keep a place from somebody who plays.
    let idleSince = Date.now();
    const idle = setInterval(() => {
      if (seat) idleSince = Date.now();
      else if (Date.now() - idleSince > this.joinMs) socket.terminate();
    }, this.joinMs / 4);
    const send = (message, text = JSON.stringify(message)) => {
      if (socket.readyState !== socket.OPEN) return;
      // Leaving one message out would leave the board wrong for good. A new line starts with a whole one.
      if (socket.bufferedAmount > MAX_BUFFERED) socket.terminate();
      else socket.send(text);
    };
    /** Who plays for the leaderboard proves with its own key which device it is, the same one as on /play. */
    const askWho = () => {
      nonce = randomBytes(32).toString('hex');
      send({ t: 'who', nonce, room: seat.room.code });
    };
    const prove = async ({ pub, sig }) => {
      const asked = nonce, mine = seat;
      nonce = null;                                      // one answer to one question
      if (!asked || !(await verified(pub, sig, { opengames: 'live', host, room: mine.room.code, nonce: asked }))) return;
      if (seat === mine) mine.room.prove(mine.slot, send, { pub, address });
    };
    const take = (message) => {
      // Somebody who opened the room in another tab plays there, not here.
      if (seat && !seat.room.isHeldBy(seat.slot, send)) seat = null;
      if (message.t === 'ping') send({ t: 'pong', c: message.c });
      else if (message.t === 'join') {
        if (seat) return;
        seat = this.seatPlayer(message, send, address);
        if (seat && message.isRanked && this.roomOptions.ranks) askWho();
      } else if (message.t === 'me') {
        if (seat) prove(message).catch((error) => this.log.error('A player was not recognised:', error.message));
      }
      else if (message.t === 'leave' && seat) {
        seat.room.quitSeat(seat.slot, send);
        seat = null;
      } else if (seat) seat.room.handle(seat.slot, message);
    };
    socket.on('pong', () => { socket.isStale = false; });
    socket.on('error', (error) => this.log.warn('Live connection failed:', error.message));
    socket.on('close', () => {
      clearInterval(refill);
      clearInterval(idle);
      this.count(address, -1);
      if (seat) seat.room.leave(seat.slot, send);
    });
    socket.on('message', (raw) => {
      budget -= 1;
      if (budget < 0) {
        socket.close(1008, 'too many messages');
        return;
      }
      // One player's message must never stop the server for the others.
      try {
        const message = parseMessage(raw);
        if (message) take(message);
      } catch (error) {
        this.log.error('A live message failed:', error);
        socket.close(1011);
      }
    });
  }

  seatPlayer({ room: code, name, token, game, isRanked, isHidden }, send, address) {
    const room = token && this.findRoom(code, game, address);
    if (!room) {
      send({ t: 'error', text: 'Every room is taken. Please try again in a few minutes.' });
      return null;
    }
    send({ t: 'games', games: describe(this.catalogue) });
    if (room.barred.has(token)) {
      send({ t: 'error', text: 'You cannot join this room.' });
      return null;
    }
    // The token is the key to the seat and stays secret. The others get its print, to know a blocked person again.
    const mark = createHash('sha256').update(token).digest('hex');
    const slot = room.join({ token, mark, name, send, isRanked, isHidden });
    if (slot < 0) {
      send({ t: 'error', text: 'The room is full. Ask the host to add a place.' });
      return null;
    }
    return { room, slot };
  }
}

/** Browsers must connect from the page this server delivered. */
function isSameOrigin(request) {
  const { origin, host } = request.headers;
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
