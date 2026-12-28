/* A game of games/ in a live room. Its page runs in a sandboxed frame without network, as everywhere in OpenGames;
   only messages go in and out. */
const FRAME_LIMIT = 32 * 1024;

export class TableFrame {
  constructor({ place, onMove }) {
    this.place = place;
    this.onMove = onMove;
    this.id = null;
    this.frame = null;
    this.isReady = false;
    this.waiting = [];
    addEventListener('message', (event) => this.hear(event));
  }

  /** The page of a game stays open from round to round. */
  open(id, name) {
    if (this.id === id) return;
    this.close();
    this.id = id;
    this.frame = document.createElement('iframe');
    this.frame.setAttribute('sandbox', 'allow-scripts');
    // So the arrow keys work without a click first, and the start of a round is heard before the board is touched.
    this.frame.allow = 'focus-without-user-activation *; autoplay *';
    this.frame.title = name;
    this.frame.src = `/live/table/${id}/`;
    this.place.append(this.frame);
  }

  close() {
    this.frame?.remove();
    this.frame = null;
    this.id = null;
    this.isReady = false;
    this.waiting = [];
  }

  tell(message) {
    if (!this.frame) return;
    if (this.isReady) this.frame.contentWindow.postMessage(message, '*');
    // A new round makes what waited for the last one useless.
    else this.waiting = message.t === 'start' ? [...this.waiting.filter((m) => m.t === 'sound'), message] : [...this.waiting, message];
  }

  hear(event) {
    if (!this.frame || event.source !== this.frame.contentWindow || typeof event.data !== 'string' || event.data.length > FRAME_LIMIT) return;
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message?.t === 'move') this.onMove(message.move);
    if (message?.t !== 'ready') return;
    this.isReady = true;
    this.waiting.forEach((m) => this.tell(m));
    this.waiting = [];
  }
}
