// SPDX-License-Identifier: MIT
import * as rules from './rules.js';
import { connect } from '/kit/ui.js';
import { THREE, bounce } from '/kit/board3d.js';
import { playTurns } from '/kit/turns.js';
import * as sound from '/kit/sound.js';

const COLORS = ['#fff1d0', '#c8322b'], { SIZE, POINTS } = rules, STONE_Y = 0.2;
const cellOf = POINTS.map(([r, c]) => r * SIZE + c), pointAt = Array.from({ length: SIZE * SIZE }, (_, cell) => cellOf.indexOf(cell));
const stoneShape = new THREE.SphereGeometry(0.37, 32, 20), groove = new THREE.TorusGeometry(0.2, 0.035, 10, 30);
const FACE = COLORS.map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.3 })), CARVED = [new THREE.MeshStandardMaterial({ color: '#c9a66a', roughness: 0.5 }), new THREE.MeshStandardMaterial({ color: '#ffd9a0', roughness: 0.4 })];
const INK = new THREE.MeshStandardMaterial({ color: '#2f1a0c', roughness: 0.9 });
let stones = [], picked = null;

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
function wood() {
  const c = Object.assign(document.createElement('canvas'), { width: 512, height: 512 }), g = c.getContext('2d');
  g.fillStyle = '#b5793e'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 90; i++) { g.strokeStyle = i % 3 ? '#8a552622' : '#e0a86533'; g.lineWidth = 1 + (i % 5); g.beginPath(); for (let x = 0; x <= 512; x += 32) g.lineTo(x, i * 5.8 + Math.sin(x / 90 + i * 0.6) * 5); g.stroke(); }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}
function line(t, a, b) {
  const from = spot(t, a, 0.055), to = spot(t, b, 0.055), bar = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(to.x - from.x) + 0.08, 0.03, Math.abs(to.z - from.z) + 0.08), INK);
  bar.position.lerpVectors(from, to, 0.5);
  t.board.add(bar);
}
const lift = (t, point, isUp) => { const node = stones[point]; if (node) t.board.tween(140, (k) => { node.position.y = STONE_Y + 0.3 * (isUp ? k : 1 - k); }); };

playTurns(connect, rules, {
  look: { frame: '#c07a35', floor: '#5b3517', top: 0.1 }, colors: COLORS, size: () => SIZE,
  build(t) {
    const plank = t.board.slab({ r0: 0, c0: 0, r1: SIZE - 1, c1: SIZE - 1 }, { height: 0.14, gap: 0, radius: 0.06, material: new THREE.MeshStandardMaterial({ map: wood(), roughness: 0.65 }) });
    plank.position.y = -0.03;
    t.board.add(plank);
    rules.MILLS.forEach(([a, , b]) => line(t, a, b));
    const knob = new THREE.CylinderGeometry(0.13, 0.13, 0.05, 24);
    POINTS.forEach((_, point) => { const mesh = new THREE.Mesh(knob, INK); mesh.position.copy(spot(t, point, 0.06)); t.board.add(mesh); });
    stones = [];
    t.view.cells.forEach((seat, point) => { if (seat !== -1) put(t, point, seat); });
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
      await board.tween(260, (k) => node.scale.setScalar(Math.max(0.01, 1 - k)));
      t.lose(node);
      return;
    }
    if (last.from === null) {
      const node = put(t, last.to, by);
      await board.tween(240, (k) => { node.position.y = STONE_Y + (1 - k) * 1.2; }, { curve: bounce });
    } else {
      const node = stones[last.from], from = spot(t, last.from), to = spot(t, last.to);
      stones[last.from] = null; stones[last.to] = node;
      await board.tween(300, (k) => { node.position.lerpVectors(from, to, k); node.position.y += wasPicked === last.from ? 0.3 * (1 - k) : Math.sin(k * Math.PI) * 0.3; });
    }
    sound.play('place', t.pan(cellOf[last.to]));
    if (!isTaking) return;
    sound.play('right');
    rules.MILLS.filter((m) => m.includes(last.to) && m.every((p) => t.view.cells[p] === by)).flat().forEach((p) => board.ripple(spot(t, p, 0.12), '#ffe08a', 0.8));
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
