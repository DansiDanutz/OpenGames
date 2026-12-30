// SPDX-License-Identifier: MIT
import * as rules from './rules.js';
import { connect } from '/kit/ui.js';
import { THREE } from '/kit/board3d.js';
import { marble, wood } from '/kit/scenery.js';
import { playTurns } from '/kit/turns.js';
import * as sound from '/kit/sound.js';

const COLORS = ['#f04a3a', '#f6ead2'], EDGES = ['#a81f16', '#c9b48a'], MAN_Y = 0.16, MEN = 12, REST_SIZE = 0.62;
/* A turned piece: a foot, a groove round its side, and a raised edge. */
const turned = [[0, -0.085], [0.37, -0.085], [0.41, -0.055], [0.41, -0.015], [0.385, 0], [0.41, 0.015], [0.41, 0.05], [0.385, 0.085], [0.3, 0.085], [0.27, 0.06], [0, 0.06]].map(([x, y]) => new THREE.Vector2(x, y));
const body = new THREE.LatheGeometry(turned, 48), rim = new THREE.TorusGeometry(0.335, 0.03, 12, 44), middle = new THREE.TorusGeometry(0.17, 0.035, 12, 32), star = new THREE.CylinderGeometry(0.1, 0.1, 0.05, 6);
const paint = (color, more = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, clearcoat: 0.9, clearcoatRoughness: 0.12, ...more });
const STONE = [paint('#fff', { map: marble('#efe1bf', '#b08d58'), roughness: 0.28 }), paint('#fff', { map: marble('#23604a', '#0a2219'), roughness: 0.24 })];
const FACE = COLORS.map((c) => paint(c)), EDGE = EDGES.map((c) => paint(c)), GOLD = paint('#ffc42e', { metalness: 0.75, roughness: 0.25, emissive: '#6b4300', emissiveIntensity: 0.5 });
const band = new THREE.CylinderGeometry(0.24, 0.21, 0.12, 28, 1, true), spike = new THREE.ConeGeometry(0.075, 0.18, 10), pearl = new THREE.SphereGeometry(0.045, 12, 10);
let men = [], picked = null, jumps = 0;

function crown() {
  const all = new THREE.Group(), ring = new THREE.Mesh(band, GOLD);
  GOLD.side = THREE.DoubleSide;
  all.add(ring);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2, tip = new THREE.Mesh(spike, GOLD), ball = new THREE.Mesh(pearl, GOLD);
    tip.position.set(Math.cos(a) * 0.23, 0.12, Math.sin(a) * 0.23); ball.position.set(Math.cos(a) * 0.23, 0.23, Math.sin(a) * 0.23);
    all.add(tip, ball);
  }
  all.position.y = 0.17;
  return all;
}
/* Red men have rings, pale men a six-sided stud, so they differ without colour. */
function man(kind) {
  const seat = rules.ownerOf(kind), all = new THREE.Group(), disc = new THREE.Mesh(body, FACE[seat]), ring = new THREE.Mesh(rim, EDGE[seat]);
  disc.castShadow = disc.receiveShadow = true;
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.085;
  all.add(disc, ring);
  if (rules.isCrowned(kind)) all.add(crown());
  else { const mark = new THREE.Mesh(seat ? star : middle, EDGE[seat]); if (!seat) mark.rotation.x = Math.PI / 2; mark.position.y = 0.088; all.add(mark); }
  return all;
}
function put(t, cell, kind) { men[cell] = t.board.add(man(kind)); men[cell].position.copy(t.spot(cell, MAN_Y)); return men[cell]; }
/* Pieces that were taken lie beside the board, on the side of whoever took them. */
const restOf = (t, taker, i) => t.rest(taker, i);
function layOut(t, taker, i, kind = rules.MAN[1 - taker]) { const node = t.board.add(man(kind)); node.scale.setScalar(REST_SIZE); node.position.copy(restOf(t, taker, i)); }
const lift = (t, cell, isUp) => { const node = men[cell]; if (node) t.board.tween(140, (k) => { node.position.y = MAN_Y + 0.28 * (isUp ? k : 1 - k); }); };
const movable = (t) => [...new Set(rules.choices(t.view, t.me).map((m) => m.from))];
/* In the middle of a jump the piece is already chosen. */
const chosen = (t) => t.view.chain ?? picked;

playTurns(connect, rules, {
  look: { frame: '#c98b3c', floor: '#20140e', top: 0.09, place: 'parlour', map: wood('#8a4a22', '#2a1106', { rings: 5 }), studs: '#e2b04a', trim: '#7a4a12' }, colors: COLORS, isTurned: true,
  build(t) {
    men = [];
    t.view.cells.forEach((kind, cell) => {
      const isDark = (Math.floor(cell / t.n) + (cell % t.n)) % 2 === 1;
      const tile = t.board.slab({ r0: 0, c0: 0, r1: 0, c1: 0 }, { height: 0.12, gap: 0.015, radius: 0.03, grain: cell, material: STONE[isDark ? 1 : 0] });
      tile.position.copy(t.spot(cell, -0.02));
      t.board.add(tile);
      if (kind) put(t, cell, kind);
    });
    for (const taker of [0, 1]) for (let i = 0; i < MEN - rules.piecesOf(t.view, 1 - taker); i++) layOut(t, taker, i);
  },
  async show(t, before, by) {
    const { last } = t.view, { board } = t, wasPicked = picked;
    picked = null;
    jumps = before.chain === null ? 0 : jumps;
    if (!last) return;
    const node = men[last.from], from = t.spot(last.from, MAN_Y), to = t.spot(last.to, MAN_Y), high = last.take === null ? 0.14 : 0.85;
    men[last.from] = null; men[last.to] = node;
    await board.tween(last.take === null ? 240 : 360, (k) => { node.position.lerpVectors(from, to, k); node.position.y += Math.sin(k * Math.PI) * high + (wasPicked === last.from ? 0.28 * (1 - k) : 0); });
    sound.play('place', t.pan(last.to));
    if (last.take !== null) {
      const taken = men[last.take], at = t.spot(last.take, 0.3), start = taken.position.clone(), rest = restOf(t, by, MEN - 1 - rules.piecesOf(t.view, 1 - by));
      jumps += 1;
      men[last.take] = null;
      sound.play('hit', t.pan(last.take));
      board.burst(at, { color: COLORS[1 - by], count: 36, speed: 2.6 }); board.shake(0.09);
      board.ripple(at.clone().setY(0.12), COLORS[1 - by], 1.1);
      if (jumps > 1) board.shout(`${jumps} in a row!`, at, { color: COLORS[by] });
      await board.tween(460, (k) => { taken.position.lerpVectors(start, rest, k); taken.position.y += Math.sin(k * Math.PI) * 1.7; taken.rotation.set(k * Math.PI * 2, 0, k * Math.PI * 2); taken.scale.setScalar(1 - k * (1 - REST_SIZE)); });
    }
    if (!last.isNew) return;
    t.lose(node);
    const king = put(t, last.to, t.view.cells[last.to]), top = king.children.at(-1), y = top.position.y;
    sound.play('gem', t.pan(last.to));
    board.burst(t.spot(last.to, 0.5), { color: '#ffd45e', count: 40, speed: 2 });
    board.shout('King!', t.spot(last.to, 0.5), { color: '#ffd45e' }); board.flash(t.spot(last.to, 1), '#ffd45e', 18);
    await board.tween(320, (k) => { top.position.y = y + (1 - k) * 1.2; });
  },
  isPiece: (t, cell) => t.view.chain === null && movable(t).includes(cell),
  can(t, cell) { const from = chosen(t); return this.isPiece(t, cell) || (from !== null && rules.choices(t.view, t.me).some((m) => m.from === from && m.to === cell)); },
  tap(t, cell) {
    if (!this.isPiece(t, cell)) return { from: chosen(t), to: cell };
    if (picked !== cell) { if (picked !== null) lift(t, picked, false); lift(t, cell, true); }
    picked = cell;
    return null;
  },
  no(t, cell) {
    const isJump = rules.choices(t.view, t.me)[0]?.take !== undefined;
    if (t.view.chain !== null) return 'The same piece must jump again. Tap the dot.';
    if (rules.ownerOf(t.view.cells[cell]) === t.me) return isJump ? 'You can jump, so you must. Pick a piece with a ring.' : 'That piece cannot move now.';
    return chosen(t) === null ? 'First pick one of your pieces with a ring.' : 'It cannot go there. Tap a dot.';
  },
  marks(t) {
    const last = t.view.last ? [{ cell: t.view.last.from, kind: 'last' }] : [], from = chosen(t);
    if (!t.isMine()) return last;
    if (from === null) return [...last, ...movable(t).map((cell) => ({ cell, kind: 'ring' }))];
    const goes = rules.choices(t.view, t.me).filter((m) => m.from === from);
    return [{ cell: from, kind: 'ring' }, ...goes.map((m) => ({ cell: m.to, kind: 'go' })), ...goes.filter((m) => m.take !== undefined).map((m) => ({ cell: m.take, kind: 'take' }))];
  },
  reset(t) { if (picked !== null) lift(t, picked, false); picked = null; },
  say(t) {
    if (t.view.chain !== null) return 'Jump again with the same piece!';
    if (picked !== null) return 'Tap a dot to go there.';
    return rules.choices(t.view, t.me)[0]?.take !== undefined ? 'You can jump! Tap a piece with a ring.' : 'Tap a piece with a ring, then a dot. Or drag it.';
  },
  score: (t, seat) => `${rules.piecesOf(t.view, seat)}`,
  describe({ view, me }, cell) { const x = view.cells[cell]; return !x ? 'empty' : `${rules.ownerOf(x) === me ? 'your' : 'their'} ${rules.isCrowned(x) ? 'crowned piece' : 'man'}`; },
  over(t, result, won) {
    if (result.reason === 'pieces') return won ? 'You took every piece.' : 'All your pieces are gone.';
    if (result.reason === 'stuck') return won ? 'The other player cannot move.' : 'You cannot move.';
    return 'Sixty quiet moves, so the pieces were counted.';
  },
});
