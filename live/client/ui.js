import { PALETTE, SLOTS } from '../shared/config.js';
import { SITE } from './net.js';
import { reportMail } from '../../app/shell/safe.js';

export const EMOTES = ['🔥', '😂', '😱', '👋', '💪', '❄️'];
const ASK_MS = 3000;
const TOAST_MS = 2200;
const RANK_NOTES = {
  few: 'For the leaderboard, two people in the round have to choose it when they enter.',
  near: 'Not for the leaderboard: you are on the same internet connection.',
  same: 'Not for the leaderboard: you are signed in to the same account.',
  often: 'Not for the leaderboard: you have played enough rounds of this game together for today.',
};
const ALERTS = {
  on: ['You get a notification when somebody comes.', 'Turn it off'],
  off: ['', 'Tell me when somebody comes'],
  blocked: ['Notifications are blocked for this site. You can allow them in the settings of your browser.', ''],
  install: ['On an iPhone, add OpenGames to your Home Screen to get a notification when somebody comes.', ''],
};
const $ = (id) => document.getElementById(id);
/* A hidden name ("Player") in the language of the page, for places where the page can not find the word itself: a drawing, a row of names. */
export const inPage = (name) => (/^Player(?: \d+)?$/.test(name) ? globalThis.language?.say(name) : null) ?? name;
/* In the language of the page (lang/page.js). */
const invite = (text) => globalThis.language?.invite(text) ?? text;

/** Small helper: text always goes through textContent, so names cannot inject markup. */
function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function fillSelect(select, choices, value) {
  select.replaceChildren(...choices.map(({ id, label }) => {
    const option = make('option', '', label);
    option.value = id;
    return option;
  }));
  select.value = value;
}

/** The name somebody typed on /play, but not the one that was made up for them. */
function nameFromPlay() {
  try {
    const name = JSON.parse(localStorage.getItem('name'));
    return typeof name === 'string' && !/^Player \d+$/.test(name) ? name.slice(0, 12) : '';
  } catch { return ''; }
}

export class Interface {
  constructor(actions) {
    this.actions = actions;
    this.names = [];
    this.games = [];
    this.scores = [];
    this.shown = new Map();
    $('name').value = localStorage.getItem('og-live-name') ?? nameFromPlay();
    $('alerts-go').addEventListener('click', () => { $('alerts-go').disabled = true; actions.alerts(this.alerts === 'on').finally(() => { $('alerts-go').disabled = false; }); });
    $('enter').addEventListener('submit', (event) => {
      event.preventDefault();
      const name = $('name').value.trim() || 'Player';
      localStorage.setItem('og-live-name', name);
      const isRanked = $('ranked')?.checked === true;
      if ($('ranked')) localStorage.setItem('og-live-ranked', isRanked ? 'yes' : 'no');
      actions.enter(name, this.pickedGame(), isRanked);
    });
    if ($('ranked')) $('ranked').checked = localStorage.getItem('og-live-ranked') !== 'no';
    $('board-open').addEventListener('click', actions.board);
    $('board-close').addEventListener('click', () => this.closeBoard());
    for (const radio of document.querySelectorAll('[name=pick]')) radio.addEventListener('change', () => { this.showRules(radio.value); actions.pick(radio.value); });
    $('start').addEventListener('click', actions.start);
    $('mute').addEventListener('click', actions.mute);
    $('menu').addEventListener('click', () => this.togglePanel());
    $('close-panel').addEventListener('click', () => this.togglePanel(false));
    $('copy').addEventListener('click', () => this.copyLink());
    $('game').addEventListener('change', () => actions.game($('game').value));
    for (const kind of ['humans', 'bots']) {
      $(`${kind}-less`).addEventListener('click', () => actions.setup(kind, this.lobby[kind] - 1));
      $(`${kind}-more`).addEventListener('click', () => actions.setup(kind, this.lobby[kind] + 1));
    }
    $('people').addEventListener('toggle', async () => {
      if (!$('people').open) return;
      if (!this.contact) {
        this.contact = await actions.contact();
        this.drawPeople();
      }
      $('people-rows').scrollIntoView({ block: 'center' });   // not behind the button that starts
    });
    this.confirmed($('stop'), actions.stop);
    this.confirmed($('leave'), actions.leave);
    this.addEmotes();
  }

  addEmotes() {
    $('emote').addEventListener('click', () => $('emotes').classList.toggle('is-open'));
    $('emotes').append(...EMOTES.map((emoji, index) => {
      const button = make('button', '', emoji);
      button.type = 'button';
      button.setAttribute('aria-label', `Reaction ${index + 1}`);
      button.addEventListener('click', () => {
        this.actions.emote(index);
        $('emotes').classList.remove('is-open');
      });
      return button;
    }));
  }

  /** First tap asks, second tap within three seconds acts. */
  confirmed(button, action) {
    const text = button.textContent;
    let timer = null;
    const reset = () => {
      clearTimeout(timer);
      timer = null;
      button.textContent = text;
      button.classList.remove('is-asking');
    };
    button.addEventListener('click', () => {
      if (timer) {
        reset();
        action();
        return;
      }
      button.textContent = 'Sure? Tap again';
      button.classList.add('is-asking');
      timer = setTimeout(reset, ASK_MS);
    });
  }

  /** As if this person had tapped the button, with the name from last time. */
  enter() { $('enter').requestSubmit(); }

  setAlerts(state, note = null) {
    this.alerts = state;
    const [text, button] = ALERTS[state] ?? ['', ''];
    $('alerts-text').textContent = note ?? text;
    $('alerts-go').textContent = button;
    $('alerts-go').hidden = !button;
    this.showAlerts();
  }
  /** Only the host is told, so only the host is asked. */
  showAlerts() { $('alerts').hidden = this.isAlone || !this.isHost || !ALERTS[this.alerts]; }

  /** A link such as /live?game=checkers has the game chosen already. */
  pickFromLink(id) {
    const radio = [...document.querySelectorAll('[name=pick]')].find((r) => r.value === id);
    if (!radio) return;
    radio.checked = true;
    document.body.classList.add('is-picked');           // the game was chosen on the page before
    document.querySelector('#home h1').textContent = radio.closest('label').textContent.trim();
    this.showRules(id);
  }
  /** On the page before the room: the rules of the game that is chosen. */
  showRules(id) { for (const rules of document.querySelectorAll('.rules')) rules.hidden = rules.dataset.of !== id; }

  pickedGame() { return document.querySelector('[name=pick]:checked')?.value ?? document.body.dataset.game; }
  gameName(id) { return this.games.find((g) => g.id === id)?.name ?? id; }
  show(screen) { document.body.dataset.screen = screen; }

  setGames(games) {
    this.games = games;
    fillSelect($('game'), games.map(({ id, name }) => ({ id, label: name })), document.body.dataset.game);
  }

  setMuted(isMuted) {
    $('mute').textContent = isMuted ? '🔇' : '🔊';
    $('mute').setAttribute('aria-label', isMuted ? 'Turn the sound on' : 'Turn the sound off');
  }

  setRoom(code) {
    $('room').textContent = code;
    this.code = code;
    this.setLink();
  }

  /** The link names the game too: it still opens the right one when the room is gone. */
  setLink(game = this.lobby?.game) {
    if (this.isAlone) return;
    const link = `${SITE}/live/${this.code}${game ? `/${game}` : ''}`;
    if (link === this.link) return;
    this.link = link;
    $('link').textContent = this.link;
    history.replaceState(null, '', new URL(this.link).pathname);   // the iPhone's app has another address in front
  }

  /** Without internet there is nobody to invite: only bots. */
  setAlone(isAlone) {
    this.isAlone = isAlone;
    document.body.classList.toggle('is-alone', isAlone);
  }

  async copyLink() {
    try {
      await navigator.clipboard.writeText(invite(this.link));
      this.toast('Link copied');
    } catch {
      this.toast('Copying did not work. Hold the link to copy it.');
    }
  }

  togglePanel(isOpen = !document.body.classList.contains('panel-open')) {
    document.body.classList.toggle('panel-open', isOpen);
  }

  setLobby(lobby, mySlot) {
    const wasLobby = this.lobby?.phase === 'lobby' && this.lobby.game === lobby.game;
    this.lobby = lobby;
    this.isHost = lobby.leader === mySlot;
    document.body.classList.toggle('is-guest', !this.isHost);
    this.showAlerts();
    this.names = lobby.seats.map((seat) => seat?.name ?? '');
    this.scores = lobby.scores ?? [];
    this.setLink();
    $('whatsapp').href = `https://wa.me/?text=${encodeURIComponent(invite(`Play ${this.gameName(lobby.game)} with me. Tap and you are in: ${this.link}`))}`;
    this.setSetup(lobby, mySlot);
    this.setOptions(lobby, mySlot);
    this.setRank(lobby);
    this.setPeople(lobby, mySlot);
    $('seats').replaceChildren(...lobby.seats.flatMap((seat, slot) => (seat ? [this.seatRow(seat, slot, mySlot)] : [])));
    $('chips').replaceChildren(...lobby.seats.map((seat, slot) => this.chip(seat, slot, mySlot, lobby.wins[slot])));
    this.chips = [...$('chips').children];
    this.forget();
    if (lobby.phase === 'lobby' && !wasLobby) this.togglePanel(true);
  }

  setSetup({ game, humans, bots, present, leader, phase }, mySlot) {
    const isLeader = leader === mySlot;
    const isLobby = phase === 'lobby';
    const { kind, maxBots = SLOTS - 1 } = this.games.find((g) => g.id === game) ?? {};
    $('humans').textContent = humans;
    $('bots').textContent = bots;
    $('humans-less').disabled = !isLeader || humans <= Math.max(1, present);
    $('humans-more').disabled = !isLeader || humans >= SLOTS;
    $('bots-less').disabled = !isLeader || bots <= 0;
    $('bots-more').disabled = !isLeader || bots >= Math.min(maxBots, SLOTS - Math.max(1, present));
    $('setup-note').textContent = !isLeader ? `${this.names[leader] || 'The host'} sets up the room.`
      : kind === 'duel' ? 'Two play at a time. The winner stays, the others take turns.'
        : isLobby ? 'At most 6 together.' : 'Changes count from the next round.';
    $('start').textContent = isLobby ? 'Start' : 'Start a new round now';
    $('start').hidden = !isLobby && !isLeader;
    $('stop').hidden = isLobby || !isLeader;
  }

  setOptions({ game, options, leader }, mySlot) {
    const isLeader = leader === mySlot;
    this.setRules(game);
    if ($('game').value !== game) $('game').value = game;
    $('game').disabled = !isLeader;
    const offered = this.games.find((g) => g.id === game)?.options ?? [];
    $('options').replaceChildren(...offered.map((option) => {
      const label = make('label', 'fill');
      const select = make('select');
      fillSelect(select, option.choices, options[option.id]);
      select.disabled = !isLeader;
      select.dataset.option = option.id;
      select.addEventListener('change', () => this.actions.option(option.id, select.value));
      label.append(make('span', '', option.label), select);
      return label;
    }));
  }

  /** The other people here, for whoever does not want to meet one of them again. Bots and an empty room have none. */
  setPeople({ seats }, mySlot) {
    const others = seats.filter((seat, slot) => seat?.id && slot !== mySlot), isSame = JSON.stringify(others) === JSON.stringify(this.others);
    if (isSame) return;                                  // somebody may be between the first and the second tap
    this.others = others;
    $('people').hidden = !others.length;
    if (!others.length) $('people').open = false;
    this.drawPeople();
  }
  drawPeople() {
    $('people-rows').replaceChildren(...this.others.map((seat) => {
      const row = make('li'), name = make('b', 'person', seat.name), block = make('button', '', 'Block this player');
      name.id = `person-${seat.id}`;
      block.type = 'button';
      block.setAttribute('aria-describedby', name.id);
      this.confirmed(block, () => this.actions.block(seat));
      row.append(name, block);
      const mail = reportMail(this.contact, { game: `${this.gameName(this.lobby.game)}, live room ${this.code}`, name: seat.name, pub: seat.marks[0] });
      if (!mail) return row;
      const report = make('a', '', 'Report by email');
      report.href = mail;
      report.setAttribute('aria-describedby', name.id);
      row.append(report);
      return row;
    }));
  }

  setRules(game) {
    if (this.rulesOf === game) return;
    this.rulesOf = game;
    const { howto = [] } = this.games.find((g) => g.id === game) ?? {};
    $('howto').hidden = !howto.length;
    $('howto').open = false;
    $('howto-lines').replaceChildren(...howto.map((line) => make('li', '', line)));
  }

  /** What counts for the leaderboard, said before anybody plays. */
  setRank({ rank, seats }) {
    $('rank-note').hidden = $('board-open').hidden = !rank;
    if (!rank) return;
    const names = rank.slots.map((slot) => seats[slot]?.name ?? '').filter(Boolean);
    $('rank-note').textContent = rank.why ? RANK_NOTES[rank.why] : `🏆 Counts for the leaderboard: ${names.map(inPage).join(', ')}. Bots never count.`;
  }

  openBoard(game) {
    this.boardGame = game;
    $('board-title').textContent = `${this.gameName(game)} leaderboard`;
    $('board-text').textContent = 'Loading';
    $('board-table').hidden = true;
    $('board').hidden = false;
    $('board-title').focus();
  }
  closeBoard() {
    if ($('board').hidden) return;
    $('board').hidden = true;
    $('board-open').focus();
  }

  /** players: as the server lists them, best first, or null when it did not answer. */
  setBoard(game, players, mine) {
    if (this.boardGame !== game) return;
    $('board-text').textContent = !players ? 'The leaderboard cannot be reached. Please try again.' : players.length ? '' : 'Nobody is on it yet. The first round that counts puts you here.';
    $('board-table').hidden = !players?.length;
    $('board-rows').replaceChildren(...(players ?? []).map((p, i) => {
      const row = make('tr', p.pub === mine ? 'is-me' : '');
      const name = make('th', 'person', p.pub === mine ? `${p.name} (you)` : p.name);
      name.scope = 'row';
      row.append(make('td', '', i + 1), name, ...[p.rating, p.wins, p.losses].map((n) => make('td', '', n)));
      return row;
    }));
  }

  seatRow(seat, slot, mySlot) {
    const row = make('li', seat.away ? 'is-away' : '');
    row.style.setProperty('--c', PALETTE[slot]);
    const role = slot === mySlot ? 'you' : seat.away ? 'coming back…' : seat.bot ? 'bot' : 'player';
    row.append(make('i'), make('b', 'person', seat.name), make('span', '', role));
    return row;
  }

  chip(seat, slot, mySlot, wins) {
    const chip = make('div', `chip${slot === mySlot ? ' is-me' : ''}${seat?.away ? ' is-away' : ''}`);
    chip.hidden = !seat;
    chip.style.setProperty('--c', PALETTE[slot]);
    chip.append(make('i'), make('b', 'person', seat?.name ?? ''), make('span', 'score', this.scores[slot] ?? ''), make('span', 'wins', wins ? `★${wins}` : ''));
    return chip;
  }

  setScore(slot, score, isOut = false) {
    const chip = this.chips?.[slot];
    if (!chip) return;
    this.put(`score${slot}`, score, (n) => { chip.querySelector('.score').textContent = n ?? ''; });
    this.put(`out${slot}`, isOut, (is) => chip.classList.toggle('is-out', is));
  }

  setScores(scores) {
    this.scores = scores;
    scores.forEach((score, slot) => this.setScore(slot, score));
  }

  emoteFrom(slot, emoji) {
    const chip = this.chips?.[slot];
    if (!chip) return;
    const bubble = make('em', '', emoji);
    bubble.addEventListener('animationend', () => bubble.remove());
    chip.append(bubble);
  }

  setWaiting(players) {
    $('wait-who').textContent = players.map(inPage).join(globalThis.language?.now === 'ro' ? ' și ' : ' and ');
  }

  /** Runs every frame, but touches the page only when something really changed. */
  put(key, value, apply) {
    if (this.shown.get(key) === value) return;
    this.shown.set(key, value);
    apply(value);
  }
  forget() { this.shown.clear(); }

  banner(text, detail = '') {
    const node = $('banner');
    node.replaceChildren(make('strong', '', text), make('span', '', detail));
    node.classList.remove('is-on');
    void node.offsetWidth;
    node.classList.add('is-on');
  }

  toast(text) {
    $('toast').textContent = text;
    $('toast').classList.add('is-on');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => $('toast').classList.remove('is-on'), TOAST_MS);
  }

  showResult({ w, columns, wins, rank }, mySlot, earned = null) {
    const did = w < 0 ? 'It was a draw' : w === mySlot ? 'I just won' : 'I just lost';
    $('tell').href = `https://wa.me/?text=${encodeURIComponent(invite(`${did} at ${this.gameName(this.lobby.game)}. Your turn! Tap and you are in the room: ${this.link}`))}`;
    $('earned').hidden = !earned;
    $('earned').replaceChildren(make('b', '', earned?.points), ` ${earned?.notes ?? ''}`);
    $('rated').hidden = !rank;
    if (rank) $('rated').textContent = rank.points === null ? '🏆 This round did not change your rating.' : `🏆 Rating ${rank.points < 0 ? '−' : '+'}${Math.abs(rank.points)}, now ${rank.rating}`;
    $('result-title').textContent = w < 0 ? 'A draw!' : w === mySlot ? 'You win!' : `${this.names[w]} wins`;
    $('result').style.setProperty('--c', w < 0 ? '#ffffff' : PALETTE[w]);
    const worth = (slot) => parseFloat(columns[0]?.values[slot]) || 0;
    const order = this.names.flatMap((name, slot) => (name ? [slot] : [])).sort((a, b) => (b === w) - (a === w) || worth(b) - worth(a));
    const head = make('tr');
    head.append(make('th', '', 'Player'), ...columns.map((c) => make('td', '', c.title)), make('td', '', 'Wins'));
    $('result-head').replaceChildren(head);
    $('result-rows').replaceChildren(...order.map((slot) => {
      const row = make('tr');
      row.style.setProperty('--c', PALETTE[slot]);
      row.append(make('th', '', this.names[slot]), ...columns.map((c) => make('td', '', c.values[slot])), make('td', '', wins[slot]));
      return row;
    }));
    $('result').classList.add('is-on');
  }

  hideResult() { $('result').classList.remove('is-on'); }
  setOnline(isOnline) { $('offline').hidden = isOnline; }
  showError(text) {
    this.show('home');
    $('home-error').textContent = text;
  }
}
