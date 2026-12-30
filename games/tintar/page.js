// SPDX-License-Identifier: MIT
import * as rules from './rules.js';
import { connect } from '/kit/ui.js';
import { THREE } from '/kit/board3d.js';
import { marble, wood } from '/kit/scenery.js';
import { playTurns } from '/kit/turns.js';
import * as sound from '/kit/sound.js';

const COLORS = ['#fff1d0', '#c8322b'], { SIZE, POINTS } = rules, STONE_Y = 0.2, REST_SIZE = 0.72;
const cellOf = POINTS.map(([r, c]) => r * SIZE + c), pointAt = Array.from({ length: SIZE * SIZE }, (_, cell) => cellOf.indexOf(cell));
const stoneShape = new THREE.SphereGeometry(0.37, 32, 20), groove = new THREE.TorusGeometry(0.2, 0.035, 10, 30);
const polished = (map) => new THREE.MeshPhysicalMaterial({ map, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.08 });
const FACE = [polished(marble('#fff4da', '#b39a6b', { strength: 0.5 })), polished(marble('#c62a24', '#5c0a0a', { strength: 0.7 }))], CARVED = [new THREE.MeshStandardMaterial({ color: '#c9a66a', roughness: 0.5 }), new THREE.MeshStandardMaterial({ color: '#ffd9a0', roughness: 0.4 })];
const INK = new THREE.MeshStandardMaterial({ color: '#2a1408', roughness: 0.9 }), BRASS = new THREE.MeshStandardMaterial({ color: '#e0ab4a', metalness: 0.95, roughness: 0.28 });
const PLANK = wood('#c98a48', '#4a260f', { rings: 4 }), FRAME = wood('#7d431c', '#210d04', { rings: 5 });
let stones = [], waiting = [[], []], picked = null;

/* The pale stone has a ring carved in it, the red one a cross. */
function stone(seat) {
  const all = new THREE.Group(), body = new THREE.Mesh(stoneShape, FACE[seat]);
  body.scale.y = 0.42; body.castShadow = true;
  all.add(body);
  if (seat) for (const turn of [0.785, -0.785]) { const bar = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.05, 0.06), CARVED[1]); bar.position.y = 0.145; bar.rotation.y = turn; all.add(bar); }
  else { const ring = new THREE.Mesh(groove, CARVED[0]); ring.rotation.x = Math.PI / 2; ring.position.y = 0.125; all.add(ring); }
  return all;
}
const spot = (t, point, y = STONE_Y) => t.spot(cellOf[point], y);
function put(t, point, seat) { stones[point] = t.board.add(stone(seat)); stones[point].position.copy(spot(t, point)); return stones[point]; }
function line(t, a, b) {
  const from = spot(t, a, 0.055), to = spot(t, b, 0.055), bar = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(to.x - from.x) + 0.11, 0.03, Math.abs(to.z - from.z) + 0.11), INK);
  const inlay = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(to.x - from.x) + 0.02, 0.03, Math.abs(to.z - from.z) + 0.02), BRASS);
  bar.position.lerpVectors(from, to, 0.5);
  inlay.position.copy(bar.position).setY(0.062); inlay.receiveShadow = true;
  t.board.add(bar); t.board.add(inlay);
}
/* The stones that are not on the board yet lie beside it, on the side of their player. */
function layOut(t, seat) {
  waiting[seat] = Array.from({ length: t.view.hand[seat] }, (_, i) => { const node = t.board.add(stone(seat)); node.scale.setScalar(REST_SIZE); node.position.copy(t.rest(seat, i + 1.5)); return node; });
}
const lift = (t, point, isUp) => { const node = stones[point]; if (node) t.board.tween(140, (k) => { node.position.y = STONE_Y + 0.3 * (isUp ? k : 1 - k); }); };

playTurns(connect, rules, {
  look: { frame: '#c07a35', floor: '#5b3517', top: 0.1, place: 'cottage', map: FRAME, studs: '#e0ab4a' }, colors: COLORS, size: () => SIZE,
  build(t) {
    const plank = t.board.slab({ r0: 0, c0: 0, r1: SIZE - 1, c1: SIZE - 1 }, { height: 0.14, gap: 0, radius: 0.06, material: new THREE.MeshPhysicalMaterial({ map: PLANK, bumpMap: PLANK, bumpScale: 0.8, roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.4 }) });
    plank.position.y = -0.03;
    t.board.add(plank);
    rules.MILLS.forEach(([a, , b]) => line(t, a, b));
    const knob = new THREE.CylinderGeometry(0.16, 0.16, 0.05, 28), pin = new THREE.CylinderGeometry(0.115, 0.115, 0.05, 28);
    POINTS.forEach((_, point) => { const mesh = new THREE.Mesh(knob, INK); mesh.position.copy(spot(t, point, 0.055)); t.board.add(mesh); const top = new THREE.Mesh(pin, BRASS); top.position.copy(spot(t, point, 0.064)); t.board.add(top); });
    stones = [];
    t.view.cells.forEach((seat, point) => { if (seat !== -1) put(t, point, seat); });
    waiting = [[], []];
    for (const seat of [0, 1]) layOut(t, seat);
  },
  async show(t, before, by) {
    const { last, isTaking } = t.view, { board } = t;
    const wasPicked = picked;
    picked = null;
    if (!last) return;
    if (last.take !== null) {
      const node = stones[last.take], at = spot(t, last.take, 0.3);
      stones[last.take] = null;
      sound.play('hit', t.pan(cellOf[last.take]));
      board.burst(at, { color: COLORS[1 - by], count: 34, speed: 2.4 }); board.shake(0.08);
      board.flash(at, '#ff5a4f', 18); board.ripple(at.clone().setY(0.12), '#ff5a4f', 1.2);
      await board.tween(380, (k) => { node.position.y = STONE_Y + k * 1.4; node.rotation.set(k * 5, 0, k * 3); node.scale.setScalar(Math.max(0.01, 1 - k)); });
      t.lose(node);
      return;
    }
    if (last.from === null) {
      const taken = waiting[by].pop(), to = spot(t, last.to), from = taken?.position.clone() ?? to, node = put(t, last.to, by);
      t.lose(taken);
      await board.tween(360, (k) => { node.position.lerpVectors(from, to, k); node.position.y += Math.sin(k * Math.PI) * 1.1; node.scale.setScalar(REST_SIZE + (1 - REST_SIZE) * k); });
      board.ripple(spot(t, last.to, 0.1), COLORS[by], 0.7);
    } else {
      const node = stones[last.from], from = spot(t, last.from), to = spot(t, last.to);
      stones[last.from] = null; stones[last.to] = node;
      await board.tween(300, (k) => { node.position.lerpVectors(from, to, k); node.position.y += wasPicked === last.from ? 0.3 * (1 - k) : Math.sin(k * Math.PI) * 0.3; });
    }
    sound.play('place', t.pan(cellOf[last.to]));
    if (!isTaking) return;
    sound.play('right');
    const mills = rules.MILLS.filter((m) => m.includes(last.to) && m.every((p) => t.view.cells[p] === by));
    board.shout(mills.length > 1 ? 'Double mill!' : 'Mill!', spot(t, last.to, 0.5));
    for (const m of mills) {
      board.beam(spot(t, m[0], 0.4), spot(t, m[2], 0.4), '#ffd45e', { ms: 1100, width: 0.16 });
      for (const p of m) { board.ripple(spot(t, p, 0.12), '#ffe08a', 0.8); board.burst(spot(t, p, 0.3), { color: '#ffd45e', count: 12, speed: 1.4, size: 0.12, ms: 600 }); }
    }
  },
  isPiece: (t, cell) => !t.view.isTaking && !t.view.hand[t.me] && pointAt[cell] >= 0 && t.view.cells[pointAt[cell]] === t.me && rules.targets(t.view, t.me, pointAt[cell]).length > 0,
  can(t, cell) {
    const { view, me } = t, point = pointAt[cell];
    if (point < 0) return false;
    if (view.isTaking) return rules.takeable(view, me).includes(point);
    if (view.hand[me]) return view.cells[point] === -1;
    return this.isPiece(t, cell) || (picked !== null && rules.targets(view, me, picked).includes(point));
  },
  tap(t, cell) {
    const point = pointAt[cell], { view, me } = t;
    if (view.isTaking) return { take: point };
    if (view.hand[me]) return { to: point };
    if (view.cells[point] !== me) return { from: picked, to: point };
    if (picked !== point) { if (picked !== null) lift(t, picked, false); lift(t, point, true); }
    picked = point;
    return null;
  },
  no(t, cell) {
    const { view, me } = t;
    if (view.isTaking) return view.cells[pointAt[cell]] === 1 - me ? 'That stone is safe in a mill. Take a marked one.' : 'Take a marked stone of the other player.';
    return view.hand[me] ? 'Tap a free crossing.' : 'Pick a marked stone of yours, then a dot.';
  },
  marks(t) {
    const { view, me } = t, last = view.last && view.last.to !== null ? [{ cell: cellOf[view.last.to], kind: 'last' }] : [];
    if (!t.isMine()) return last;
    if (view.isTaking) return rules.takeable(view, me).map((p) => ({ cell: cellOf[p], kind: 'take' }));
    if (view.hand[me]) return last;
    if (picked !== null) return [{ cell: cellOf[picked], kind: 'ring' }, ...rules.targets(view, me, picked).map((p) => ({ cell: cellOf[p], kind: 'go' }))];
    return cellOf.filter((cell) => this.isPiece(t, cell)).map((cell) => ({ cell, kind: 'ring' }));
  },
  reset(t) { if (picked !== null) lift(t, picked, false); picked = null; },
  say({ view, me }) {
    if (view.isTaking) return 'A mill! Tap a red ring to take that stone.';
    if (view.hand[me]) return `Tap a free crossing. ${view.hand[me]} ${view.hand[me] === 1 ? 'stone' : 'stones'} left to place.`;
    if (picked !== null) return 'Tap a dot to move there.';
    return rules.canFly({ ...view }, me) ? 'Your last three stones can fly. Tap one.' : 'Tap one of your stones, then a dot.';
  },
  score: ({ view }, seat) => `${rules.stonesOf(view, seat) + view.hand[seat]} \u25cf`,
  describe({ view, me }, cell) { const p = pointAt[cell]; return p < 0 ? 'no crossing' : view.cells[p] === -1 ? 'free crossing' : view.cells[p] === me ? 'your stone' : 'their stone'; },
  over(t, result, won) {
    if (result.reason === 'stones') return won ? 'The other player has only two stones left.' : 'You have only two stones left.';
    if (result.reason === 'stuck') return won ? 'The other player cannot move.' : 'You cannot move.';
    return 'Sixty moves without a mill, so the stones were counted.';
  },
});
