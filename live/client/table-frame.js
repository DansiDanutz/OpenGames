/* A game of games/ in a live room. Its page runs in a sandboxed frame without network, as everywhere in OpenGames;
   only messages go in and out. */
const FRAME_LIMIT = 32 * 1024;

export class TableFrame {
  constructor({ place, onMove, onSound }) {
    this.place = place;
    this.onMove = onMove;
    this.onSound = onSound;
    this.id = null;
    this.frame = null;
    this.isReady = false;
    this.isUsed = false;                                  // a round began on it
    this.waiting = [];
    addEventListener('message', (event) => this.hear(event));
  }

  /** The page of a game stays open from round to round. */
  open(id, name) {
    this.isUsed = true;
    this.place.classList.remove('is-ahead');
    this.fetch(id, name);
  }

  /** Fetches the page of a game while people still wait in the room, so that the round starts at once. Nobody sees it yet. */
  prepare(id, name) {
    if (this.isUsed) this.close();
    this.place.classList.add('is-ahead');
    this.fetch(id, name);
  }

  fetch(id, name) {
    if (this.id === id) { this.frame.title = name; return; }
    const { isUsed } = this;
    this.close();
    Object.assign(this, { id, isUsed });
    this.frame = document.createElement('iframe');
    this.frame.setAttribute('sandbox', 'allow-scripts');
    this.frame.allow = 'focus-without-user-activation *';   // so the arrow keys work without a click first
    this.frame.title = name;
    this.frame.name = globalThis.language?.now ?? '';       // a game in a locked frame learns the language from this
    this.frame.src = `/live/table/${id}/`;
    this.place.append(this.frame);
  }

  close() {
    this.frame?.remove();
    this.frame = null;
    this.id = null;
    this.isReady = false;
    this.isUsed = false;
    this.waiting = [];
  }

  tell(message) {
    if (!this.frame) return;
    if (this.isReady) this.frame.contentWindow.postMessage(message, '*');
    // A new round makes what waited for the last one useless.
    else this.waiting = message.t === 'start' ? [message] : [...this.waiting, message];
  }

  hear(event) {
    if (!this.frame || event.source !== this.frame.contentWindow || typeof event.data !== 'string' || event.data.length > FRAME_LIMIT) return;
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message?.t === 'move') this.onMove(message.move);
    if (message?.t === 'play' && typeof message.name === 'string' && Number.isFinite(message.pan)) this.onSound(message.name, message.pan);
    if (message?.t !== 'ready') return;
    this.isReady = true;
    this.waiting.forEach((m) => this.tell(m));
    this.waiting = [];
  }
}
