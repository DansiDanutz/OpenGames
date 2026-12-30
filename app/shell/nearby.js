/* Two phones next to each other, without a server. The phone's app gives us a line to one other phone (Bluetooth); the
   phone that asked also does the small part of the match server that two players need, so everything above it, from
   the rules to the signed moves, is the same as over the internet. */
import { cleanName } from './session.js';

export const AWAY_MS = 3 * 60 * 1000;
const AGAIN_MS = 500, ANSWER_MS = 10_000;
const KEY = /^[a-z0-9-]{1,40}@[0-9a-f]{64}$/;
const ID = /^[0-9a-f]{8}$/;

/* What server/match-server.js does for one room: seat 0 asked for the match, seat 1 was asked. Never ranked.
   say(seat, msg) sends to a player. */
export function createRoom(say, { awayMs = AWAY_MS } = {}) {
  const seats = [{ isHere: false, wants: null, swaps: false }, { isHere: false, wants: null, swaps: false }];
  let epoch = 0, match = 0, host = 0, isOver = false, timer = null;
  const introduce = (isNew) => {
    epoch += 1;
    if (isNew && match && seats.every((s) => s.swaps)) host = 1 - host;
    if (isNew) match += 1;
    seats.forEach((s, i) => { s.wants = null; say(i, { t: 'paired', host: i === host, epoch, match, ticket: null, pub: null }); });
  };
  const close = (why) => {
    if (isOver) return;
    isOver = true;
    clearTimeout(timer);
    seats.forEach((s, i) => { if (s.isHere) say(i, { t: why }); });
  };
  const sit = (i) => {
    seats[i].isHere = true;
    say(i, { t: 'seat', back: 'nearby', host: i === 0, epoch });
    const peer = seats[1 - i];
    if (!peer.isHere) { if (epoch) say(i, { t: 'away' }); return; }
    clearTimeout(timer);
    if (!epoch) { introduce(true); return; }
    say(1 - i, { t: 'here' });
    if (peer.wants) say(i, { t: peer.wants });
  };
  const want = (i, msg, isNew) => {
    if (!epoch || msg.epoch !== epoch) return;
    seats[i].wants = msg.t;
    if (isNew) seats[i].swaps = msg.swaps === true;
    if (!seats[1 - i].isHere) return;
    if (seats[1 - i].wants === msg.t) introduce(isNew); else say(1 - i, { t: msg.t });
  };
  return {
    receive(i, msg) {
      if (isOver) { say(i, { t: 'expired' }); return; }
      if (msg?.t === 'back' || msg?.t === 'nearby') sit(i);
      else if (!seats[i].isHere) return;
      else if (msg?.t === 'link') want(i, msg, false);
      else if (msg?.t === 'again') want(i, msg, true);
      else if (msg?.t === 'leave') { seats[i].isHere = false; close('left'); }
      else if ((msg?.t === 'relay' || msg?.t === 'signal') && epoch && msg.epoch === epoch && seats[1 - i].isHere) say(1 - i, { t: msg.t, epoch, data: msg.data });
    },
    lost(i) {
      if (isOver || !seats[i].isHere) return;
      Object.assign(seats[i], { isHere: false, wants: null });
      if (epoch) say(1 - i, { t: 'away' });
      clearTimeout(timer);
      timer = setTimeout(() => close('expired'), awayMs);
      timer.unref?.();
    },
    close,
  };
}

/* line: what the phone's app offers, `send(command)` and `onEvent`.
     look { name }   be visible and search        rest {}      stop both
     call { id }     connect to a phone            text { data }  hang {}
     fix {}          ask for what is missing (a permission, or Bluetooth itself)
   and it says
     state { isOn, needs }   phones { phones: [{ id, name }] }   open { id, isMine }   text { data }   gone {}   failed {}
   on: { state, phones, asked(who), refused(why), failed }.
   `asked` answers with the room's game, or null when this phone does not have it. */
export function createNearby({ line, on, awayMs = AWAY_MS, againMs = AGAIN_MS, answerMs = ANSWER_MS }) {
  let name = 'Player', peer = null, isOpen = false, isLooking = false, asking = null, talk = null, timer = null;
  const post = (msg) => line.send({ t: 'text', data: JSON.stringify(msg) });
  const look = () => { isLooking = true; line.send({ t: 'look', name }); };
  const rest = () => { isLooking = false; line.send({ t: 'rest' }); };
  const hang = () => { clearTimeout(timer); talk?.end(); peer = asking = talk = null; isOpen = false; line.send({ t: 'hang' }); };

  /* One match between this phone and `peer`, for as long as both like. Its Socket is what meet() in wire.js opens. */
  function startTalk(isHost) {
    let socket = null, isEnded = false, wait = null;
    const deliver = (msg) => { const to = socket; queueMicrotask(() => { if (to && to === socket && to.readyState === 1) to.onmessage?.({ data: JSON.stringify(msg) }); }); };
    const room = isHost ? createRoom((seat, msg) => { if (seat === 0) deliver(msg); else if (isOpen) post({ room: msg }); }, { awayMs }) : null;
    /* The host is always in its own room; the other phone is there while the line is. */
    const open = () => { if (!socket || socket.readyState !== 0 || !(isHost || isOpen)) return; const mine = socket; mine.readyState = 1; mine.onopen?.(); };
    class Socket {
      readyState = 0;
      constructor() { socket = this; queueMicrotask(open); }
      send(text) { if (this !== socket || this.readyState !== 1) return; const msg = JSON.parse(text); if (room) room.receive(0, msg); else if (isOpen) post({ room: msg }); }
      close() { this.readyState = 3; }
    }
    return {
      Socket,
      receive: (msg) => (room ? room.receive(1, msg) : deliver(msg)),
      opened() { clearTimeout(wait); open(); },
      lost() {
        room?.lost(1);
        if (isHost || !socket) return;
        const cut = socket;
        cut.readyState = 3;
        cut.onclose?.();
        clearTimeout(wait);
        wait = setTimeout(() => { if (isEnded || isOpen || !socket) return; socket.readyState = 1; deliver({ t: 'expired' }); }, awayMs);
        wait.unref?.();
      },
      end() { isEnded = true; clearTimeout(wait); room?.close('left'); },
    };
  }
  /* Both phones become visible again; the one that asked calls, so that they do not call each other. */
  function searchAgain() { clearTimeout(timer); timer = setTimeout(() => { if (talk && !isOpen) look(); }, againMs); }
  /* A phone that connects and then says nothing must not block this one. */
  function expectWord() { clearTimeout(timer); timer = setTimeout(() => { if (talk) return; const was = asking; hang(); if (was) on.refused?.('gone'); else if (isLooking) look(); }, answerMs); }

  const events = {
    state: ({ isOn, needs }) => on.state?.({ isOn: isOn === true, needs: typeof needs === 'string' ? needs : null }),
    phones({ phones }) {
      const all = (Array.isArray(phones) ? phones : []).filter((p) => ID.test(p?.id)).slice(0, 30).map((p) => ({ id: p.id, name: cleanName(p.name) }));
      if (talk) { if (!isOpen && peer.iCall && all.some((p) => p.id === peer.id)) line.send({ t: 'call', id: peer.id }); return; }
      if (isLooking) on.phones?.(all);
    },
    open({ id, isMine }) {
      if (talk) {
        if (id !== peer.id) { line.send({ t: 'hang' }); searchAgain(); return; }
        isOpen = true;
        clearTimeout(timer);
        rest();
        talk.opened();
        return;
      }
      if (isMine && asking?.id === id) {
        isOpen = true;
        rest();
        post({ ask: { key: asking.key, name } });
        expectWord();
      } else if (!isMine && isLooking && (!asking || asking.id === id)) {
        // Now they say what they want. When both asked at once, the app kept one of the two lines: this phone was asked.
        asking = null;
        peer = { id, iCall: false };
        isOpen = true;
        expectWord();
      }
      else line.send({ t: 'hang' });
    },
    text({ data }) {
      if (!isOpen) return;
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (msg?.room) { talk?.receive(msg.room); return; }
      if (msg?.ask && !talk && peer && KEY.test(msg.ask.key)) {
        const who = { name: cleanName(msg.ask.name), key: msg.ask.key }, begin = on.asked?.(who);
        if (!begin) { post({ no: 'version' }); return; }   // the other phone hangs up when it has read this
        talk = startTalk(false);
        clearTimeout(timer);
        rest();
        post({ yes: true });
        begin(talk.Socket);
      } else if (msg?.yes && asking && !talk) {
        const { begin, id } = asking;
        clearTimeout(timer);
        asking = null;
        peer = { id, iCall: true };
        talk = startTalk(true);
        begin(talk.Socket);
      } else if (msg?.no && asking) { hang(); on.refused?.('version'); }
    },
    gone() {
      if (!isOpen && !asking) return;
      isOpen = false;
      clearTimeout(timer);
      if (talk) { talk.lost(); searchAgain(); return; }
      const was = asking;
      peer = asking = null;
      if (was) on.refused?.('gone');
    },
    failed() {
      if (talk) { searchAgain(); return; }
      if (!asking) return;
      asking = null;
      on.refused?.('gone');
    },
  };
  line.onEvent = (msg) => { if (msg && Object.hasOwn(events, msg.t)) events[msg.t](msg); };
  return {
    look(who) { name = cleanName(who); look(); },
    rest,
    fix: () => line.send({ t: 'fix' }),
    /* begin(Socket) is called when the other phone has the same game. */
    ask({ id, key, begin }) { if (asking || talk) return; asking = { id, key, begin }; line.send({ t: 'call', id }); },
    end: hang,
    get isBusy() { return Boolean(talk || asking); },
  };
}
