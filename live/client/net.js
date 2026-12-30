/* The address of the website. The iPhone's app has its pages under an address of its own and says here whose they are. */
export const SITE = document.documentElement.dataset.site ?? location.origin;
const RETRY_STEPS = [400, 900, 2000, 4000];

const SILENCE_MS = 6000;
const WAKE_SILENCE_MS = 2500;

/** Phones discard tabs freely, so they keep the seat key for longer than one tab. */
export const storage = matchMedia('(pointer: coarse)').matches ? localStorage : sessionStorage;

export function playerToken() {
  const saved = storage.getItem('og-live-token');
  if (saved) return saved;
  const token = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  storage.setItem('og-live-token', token);
  return token;
}

/** A phone also throws the whole page away while its owner is in a chat. The room is remembered, so that the page goes
    straight back to the seat instead of asking for the name while the others play on. */
const ROOM = 'og-live-room', BACK_MS = 10 * 60_000;
export const rememberRoom = (seat) => storage.setItem(ROOM, JSON.stringify({ ...seat, at: Date.now() }));
export const forgetRoom = () => storage.removeItem(ROOM);
export function rememberedRoom(code) {
  try {
    const { room, name, game, ranked, at } = JSON.parse(storage.getItem(ROOM));
    return code && room === code && typeof name === 'string' && Date.now() - at < BACK_MS ? { name, game, ranked: ranked === true } : null;
  } catch { return null; }
}

/** WebSocket that reconnects to the same seat after a phone sleeps or loses signal. */
export class Net {
  constructor({ onMessage, onStatus }) {
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.attempt = 0;
    this.ping = 0;
    this.isStopped = false;
    this.heardAt = 0;
    setInterval(() => {
      this.send({ t: 'ping', c: performance.now() });
      if (!document.hidden) this.checkSilence(SILENCE_MS);
    }, 2000);
    document.addEventListener('visibilitychange', () => {
      this.look();
      if (document.hidden || !this.name || this.isStopped) return;
      if (this.socket?.readyState > 1) this.connect();
      else this.checkSilence(WAKE_SILENCE_MS);
    });
  }

  /** After a phone wakes, a socket can look open while being dead: replace it. */
  checkSilence(limit) {
    if (this.isStopped || this.socket?.readyState !== 1 || performance.now() - this.heardAt < limit) return;
    const dead = this.socket;
    dead.onmessage = null;
    dead.onclose = null;
    dead.close();
    this.socket = null;
    this.onStatus(false);
    this.connect();
  }

  /** Whether the person sees this page, so that the server knows when a notification is of use. */
  look() { this.send({ t: 'look', hidden: document.hidden }); }

  join({ name, room, game, ranked = false }) {
    this.name = name;
    this.room = room;
    this.game = game;
    this.ranked = ranked;
    this.isStopped = false;
    this.connect();
  }

  connect() {
    clearTimeout(this.retry);
    if (this.socket && this.socket.readyState <= 1) return;
    const socket = new WebSocket(`${SITE.replace(/^http/, 'ws')}/live/ws`);
    this.socket = socket;
    socket.onopen = () => {
      this.attempt = 0;
      this.heardAt = performance.now();
      this.onStatus(true);
      this.send({ t: 'join', name: this.name, room: this.room, game: this.game, ranked: this.ranked, hidden: document.hidden, token: playerToken() });
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      this.heardAt = performance.now();
      const message = JSON.parse(event.data);
      if (message.t === 'pong') this.ping = performance.now() - message.c;
      else this.onMessage(message);
    };
    socket.onclose = () => {
      if (this.isStopped || this.socket !== socket) return;
      this.onStatus(false);
      this.retry = setTimeout(() => this.connect(), RETRY_STEPS[Math.min(this.attempt, RETRY_STEPS.length - 1)]);
      this.attempt += 1;
    };
  }

  stop() {
    this.isStopped = true;
    clearTimeout(this.retry);
    this.socket?.close();
    this.socket = null;
  }

  send(message) {
    if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(message));
  }
}
