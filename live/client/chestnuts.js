/* The chestnut arena on the screen. Loaded only when somebody plays it, because it brings three.js along. */
import { DT, PALETTE, SLOTS, W, ROUND_TIME, FROST_START, FROST_LIMIT, frostRings } from '../shared/config.js';
import { ARENAS, buildArena } from '../shared/arenas.js';
import { createRandom } from '../shared/sim.js';
import { Stage } from './scene/stage.js';
import { Board } from './scene/board.js';
import { Actors } from './scene/actors.js';
import { Effects } from './scene/effects.js';
import { Input } from './input.js';
import { WorldState } from './world-state.js';
import { inPage } from './ui.js';

const $ = (id) => document.getElementById(id);
const PICKED = ['', '+1 chestnut', 'Chili: longer blasts', 'Skates: faster', 'Mitten: pushes chestnuts', 'Hat: saves you once'];
const panOf = (x) => (x - (W - 1) / 2) / (W / 2);
const buzz = (pattern) => navigator.vibrate?.(pattern);
const clockText = (left) => `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;

/** Quiet arena behind the home and lobby screens. */
function createBackdrop(board) {
  const arena = Math.floor(Math.random() * ARENAS.length);
  const { grid, spawns } = buildArena(arena, createRandom(Date.now()));
  const glow = new Int8Array(grid.length).map((_, cell) => (grid[cell] === 0 && (cell * 7) % 5 < 2 ? (Math.floor((cell % W) / 6) + (cell > 110 ? 3 : 0)) % SLOTS : -1));
  board.load({ arena, grid, items: new Uint8Array(grid.length), glow });
  return spawns.map(([x, y]) => ({ x, y, dir: 3, moving: false, alive: true, hat: false, grace: false, cold: 0 }));
}

export class ChestnutView {
  constructor({ ui, audio, send, onEmote, isTouch }) {
    Object.assign(this, { ui, audio, send });
    this.canvas = $('view');
    this.stage = new Stage(this.canvas, isTouch);
    this.board = new Board(this.stage.scene);
    this.actors = new Actors(this.stage.scene);
    this.effects = new Effects(this.stage.scene, isTouch);
    this.world = new WorldState();
    this.input = new Input({ pad: $('pad'), stick: $('stick'), drop: $('drop'), onEmote });
    this.phase = 'lobby';
    this.countLeft = 0;
    this.lastCount = 0;
    this.stepTimer = 0;
    this.carried = 0;
    this.hasRound = false;
    this.isActive = false;
    this.backdrop = createBackdrop(this.board);
    this.draw = (now) => this.frame(now);
    this.onEvent = this.eventHandlers();
  }

  /** While another game is on the table nothing here is drawn. */
  setActive(isActive) {
    if (isActive === this.isActive) return;
    this.isActive = isActive;
    this.input.release();
    if (!isActive) {
      cancelAnimationFrame(this.request);
      this.clear();
      return;
    }
    this.last = performance.now();
    this.request = requestAnimationFrame(this.draw);
  }

  setSlot(slot) { this.world.slot = slot; }

  lobby({ phase, seats }) {
    this.phase = phase;
    if (phase === 'lobby' && this.hasRound) this.clear();
    seats.forEach((seat, slot) => { this.actors.lanterns[slot].setName(inPage(seat?.name ?? ''), slot === this.world.slot); });
  }

  /** Back to the quiet arena once a round is stopped. */
  clear() {
    if (!this.hasRound) return;
    this.hasRound = false;
    this.countLeft = 0;
    this.audio.intensity = 0;
    this.actors.reset();
    this.resetHud();
    this.backdrop = createBackdrop(this.board);
  }

  round(message) {
    this.phase = message.phase;
    this.world.load(message);
    this.board.load(message);
    this.board.setFrost(frostRings(message.c));
    this.actors.reset();
    this.hasRound = true;
    this.countLeft = message.phase === 'count' ? message.left : 0;
    this.lastCount = 0;
    this.audio.intensity = message.c > 0 ? 1 : 0;
    if (message.phase === 'count') this.ui.banner(ARENAS[message.arena].name, 'Get ready');
  }

  go() {
    this.phase = 'play';
    this.countLeft = 0;
    this.audio.intensity = 1;
    this.audio.effect('go');
    this.ui.banner('POC!');
  }

  state(message) {
    if (!this.hasRound) return;
    this.world.apply(message);
    for (const [cell, grid, item, glow] of message.g) this.board.setCell(cell, grid, item, glow);
    for (const event of message.e) this.onEvent[event.k]?.(event);
  }

  end(message) {
    this.phase = 'end';
    this.audio.intensity = 0;
    this.audio.effect(message.w === this.world.slot ? 'win' : 'lose');
    const winner = this.world.players[message.w];
    if (winner) this.effects.confetti(winner.x, winner.y);
  }

  emote(slot, emoji) { this.actors.lanterns[slot].emote(emoji); }

  /** A hidden page stands still instead of walking on. */
  pause() {
    this.input.release();
    if (this.phase === 'play') this.send({ t: 'i', q: ++this.world.sequence, d: 0, b: 0 });
  }

  eventHandlers() {
    const { audio, effects, board, stage, ui, world } = this;
    return {
      place: (e) => audio.effect('place', { pan: panOf(e.x) }),
      boom: (e) => {
        effects.boom(e);
        e.cells.forEach((cell) => board.ignite(cell));
        e.crates.forEach((cell) => effects.crateBreak(cell));
        const me = world.players[world.slot];
        const distance = me ? Math.hypot(me.x - e.x, me.y - e.y) : 8;
        stage.addShake(0.32 / (1 + distance * 0.28));
        audio.effect('boom', { pan: panOf(e.x), power: Math.min(1, e.cells.length / 16) });
        if (e.crates.length) audio.effect('crate', { pan: panOf(e.x) });
      },
      pick: (e) => {
        effects.pickup(e.x, e.y, PALETTE[e.p]);
        if (e.p !== world.slot) return;
        audio.effect('pick');
        buzz(15);
        ui.toast(PICKED[e.i]);
      },
      kick: (e) => audio.effect('kick', { pan: panOf(e.x) }),
      hat: (e) => { effects.pickup(e.x, e.y, '#ffffff'); audio.effect('hat'); },
      out: (e) => this.knockOut(e),
      frost: (e) => {
        board.setFrost(e.n);
        audio.intensity = 2;
        audio.effect('frost');
        if (e.n === 1) ui.banner('Blizzard!', 'Run to the middle');
      },
    };
  }

  knockOut(e) {
    this.actors.lanterns[e.p].knockOut();
    this.effects.knockOut(e.x, e.y, PALETTE[e.p]);
    this.audio.effect('out', { pan: panOf(e.x) });
    if (e.p !== this.world.slot) return;
    this.stage.addShake(0.4);
    buzz([60, 40, 120]);
    this.ui.banner('You went out!', e.by < 0 ? 'The blizzard got you' : e.by === e.p ? 'Your own chestnut…' : `${this.ui.names[e.by]} got you`);
  }

  tickCountdown(dt) {
    if (this.phase !== 'count' || this.countLeft <= 0) return;
    this.countLeft -= dt;
    const shown = Math.ceil(this.countLeft);
    if (shown === this.lastCount || shown > 3 || shown < 1) return;
    this.lastCount = shown;
    this.ui.banner(String(shown));
    this.audio.effect('count');
  }

  trail(dt, view) {
    this.stepTimer -= dt;
    if (this.stepTimer > 0) return;
    this.stepTimer = 0.17;
    view.players.forEach((p, slot) => {
      if (!p?.alive || !p.moving) return;
      this.effects.snowPuff(p.x, p.y);
      if (slot === this.world.slot) this.audio.effect('step', { pan: panOf(p.x) });
    });
  }

  frame(now) {
    this.request = requestAnimationFrame(this.draw);
    const elapsed = (now - this.last) / 1000;
    const dt = Math.max(0, Math.min(0.1, elapsed));
    this.last = now;
    this.tickCountdown(dt);
    this.carried = Math.min(this.carried + dt, DT * 5);
    while (this.carried >= DT) {
      this.carried -= DT;
      const sample = this.input.sample();
      if (this.phase === 'play' && this.hasRound) this.send(this.world.predict(sample));
    }
    if (this.hasRound) this.drawRound(dt);
    else {
      this.actors.updatePlayers(dt, this.backdrop);
      this.stage.update(dt, null);
    }
    this.board.update(dt);
    this.effects.update(dt, { pixelHeight: this.canvas.height, fov: this.stage.camera.fov, storm: this.board.frost ? 1 : 0 });
    this.stage.render(elapsed);
  }

  drawRound(dt) {
    this.world.advance(dt);
    const view = this.world.view(this.carried / DT);
    this.actors.updatePlayers(dt, view.players);
    this.actors.updateNuts(view.nuts);
    if (this.phase === 'play') {
      this.trail(dt, view);
      for (const nut of view.nuts) this.effects.fuse(nut.x, nut.y);
    }
    // Somebody who is out watches one of those who still play.
    const me = view.players[this.world.slot];
    this.stage.update(dt, me?.alive ? me : view.players.find((p) => p?.alive) ?? me);
    this.updateHud();
  }

  updateHud() {
    const { ui, world } = this;
    const counts = Array(SLOTS).fill(0);
    for (const owner of world.glow) if (owner >= 0) counts[owner] += 1;
    counts.forEach((n, slot) => ui.setScore(slot, n, Boolean(world.players[slot]) && !world.players[slot].alive));
    ui.put('clock', clockText(Math.max(0, Math.ceil(ROUND_TIME - world.time))), (text) => { $('clock').textContent = text; });
    ui.put('cold', world.time >= FROST_START, (isCold) => $('clock').classList.toggle('is-cold', isCold));
    this.updateMine(world.players[world.slot]);
  }

  updateMine(me) {
    const { ui } = this;
    const isAlive = Boolean(me?.alive);
    ui.put('alive', isAlive, () => {
      $('stats').hidden = !isAlive;
      $('watching').hidden = isAlive;
      document.body.classList.toggle('is-watching', !isAlive);
    });
    ui.put('frost', isAlive ? Math.min(1, Math.round((me.cold / FROST_LIMIT) * 20) / 20) : 0, (k) => { $('frost').style.opacity = k; });
    if (!me) return;
    for (const [id, value] of [['nuts', me.nuts], ['range', me.range], ['speed', me.skates]]) ui.put(id, value, (n) => { $(`stat-${id}`).textContent = n; });
    ui.put('mitten', me.mitten, (has) => { $('stat-mitten').hidden = !has; });
    ui.put('hat', me.hat, (has) => { $('stat-hat').hidden = !has; });
  }

  resetHud() {
    this.ui.forget();
    for (const id of ['stats', 'watching']) $(id).hidden = true;
    $('frost').style.opacity = 0;
    $('clock').textContent = clockText(ROUND_TIME);
    $('clock').classList.remove('is-cold');
    document.body.classList.remove('is-watching');
  }
}
