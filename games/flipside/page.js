// SPDX-License-Identifier: MIT
import * as rules from './rules.js';
import { connect } from '/kit/ui.js';
import { THREE, bounce } from '/kit/board3d.js';
import { speckle } from '/kit/scenery.js';
import { playTurns } from '/kit/turns.js';
import * as sound from '/kit/sound.js';

/* One side is a golden sun with rays, the other a violet moon: a crescent and a star. */
const COLORS = ['#ffb81f', '#8b5cff'], DISC_Y = 0.12, THICK = 0.075;
const coin = (up) => new THREE.LatheGeometry([[0, 0], [0.41, 0], [0.425, 0.02], [0.425, 0.055], [0.405, THICK], [0.355, THICK], [0.335, 0.055], [0, 0.055]].map(([x, y]) => new THREE.Vector2(x, y * up)), 52);
const COINS = [coin(1), coin(-1)];
const relief = (shape) => new THREE.ExtrudeGeometry(shape, { depth: 0.012, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2, curveSegments: 20 });
function sunShape() {
  const shape = new THREE.Shape();
  for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2, r = i % 2 ? 0.15 : 0.26; shape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  shape.closePath();
  return shape;
}
function moonShape() {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, 0.25, 0.75, Math.PI * 2 - 0.75, false);
  shape.absarc(0.13, 0, 0.18, Math.PI * 2 - 1.24, 1.24, true);
  shape.closePath();
  return shape;
}
const SIGNS = [relief(sunShape()), relief(moonShape())], pearl = new THREE.SphereGeometry(0.045, 16, 10);
const shiny = (color, more = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.24, metalness: 0.45, clearcoat: 1, clearcoatRoughness: 0.12, side: THREE.DoubleSide, ...more });
const FACE = [shiny('#f7a50f', { emissive: '#7a3d00', emissiveIntensity: 0.35 }), shiny('#6a3cf0', { emissive: '#2a0c7a', emissiveIntensity: 0.5 })], MARK = [shiny('#fff3c4', { metalness: 0.15 }), shiny('#efe6ff', { metalness: 0.1 })];
const TILE = ['#17877d', '#0f6a64'].map((color) => new THREE.MeshStandardMaterial({ map: speckle(color, '#04302f', { fine: 60 }), roughness: 0.75 }));
let discs = [];

function disc(seat) {
  const all = new THREE.Group();
  [0, 1].forEach((side) => {
    const up = side ? -1 : 1, face = new THREE.Mesh(COINS[side], FACE[side]), mark = new THREE.Mesh(SIGNS[side], MARK[side]);
    mark.position.y = up * 0.05; mark.rotation.x = (-up * Math.PI) / 2;
    face.castShadow = face.receiveShadow = true;
    all.add(face, mark);
    if (side) { const star = new THREE.Mesh(pearl, MARK[1]); star.position.set(0.13, -0.065, 0); star.scale.y = 0.5; all.add(star); }
  });
  all.rotation.x = seat ? Math.PI : 0;
  return all;
}
function put(t, cell, seat) {
  const node = t.board.add(disc(seat));
  node.position.copy(t.spot(cell, DISC_Y));
  discs[cell] = node;
  return node;
}
function turn(t, cell, seat, delay) {
  const node = discs[cell], from = node.rotation.x, to = from + Math.PI;
  setTimeout(() => sound.play('tick', t.pan(cell)), delay);
  return t.board.tween(380, (k) => { node.rotation.x = k < 1 ? from + (to - from) * k : (seat ? Math.PI : 0); node.position.y = DISC_Y + Math.sin(k * Math.PI) * 0.6; }, { delay })
    .then(() => t.board.burst(t.spot(cell, 0.2), { color: COLORS[seat], count: 7, speed: 1.1, size: 0.1, ms: 380 }));
}

playTurns(connect, rules, {
  look: { frame: '#d9a441', floor: '#0c3b3a', top: 0.09, place: 'dusk', trim: '#ffcf6b', studs: '#ffe2a0' }, colors: COLORS,
  build(t) {
    discs = [];
    t.view.cells.forEach((seat, cell) => {
      const tile = t.board.slab({ r0: 0, c0: 0, r1: 0, c1: 0 }, { height: 0.12, gap: 0.04, radius: 0.05, grain: cell, material: TILE[(Math.floor(cell / t.n) + cell) % 2] });
      tile.position.copy(t.spot(cell, -0.02));
      t.board.add(tile);
      if (seat !== -1) put(t, cell, seat);
    });
  },
  async show(t, before, by) {
    const { last } = t.view, { n } = t;
    if (!last) return;
    const node = put(t, last.cell, by), y = node.position.y, far = (cell) => Math.max(Math.abs(Math.floor(cell / n) - Math.floor(last.cell / n)), Math.abs((cell % n) - (last.cell % n)));
    const way = (cell) => `${Math.sign(Math.floor(cell / n) - Math.floor(last.cell / n))},${Math.sign((cell % n) - (last.cell % n))}`;
    sound.play('place', t.pan(last.cell));
    await t.board.tween(220, (k) => { node.position.y = y + (1 - k) * 1.1; }, { curve: bounce });
    t.board.ripple(t.spot(last.cell, 0.12), COLORS[by], 1);
    // One beam for each row of discs that turns: to the disc furthest away in its direction.
    const ends = new Map(last.turned.toSorted((a, b) => far(a) - far(b)).map((cell) => [way(cell), cell]));
    for (const cell of ends.values()) t.board.beam(t.spot(last.cell, 0.3), t.spot(cell, 0.3), COLORS[by], { ms: 520 + far(cell) * 80 });
    if (last.turned.length > 2) t.board.shout(`+${last.turned.length}`, t.spot(last.cell, 0.6), { color: COLORS[by], size: Math.min(54, 26 + last.turned.length * 3) });
    await Promise.all(last.turned.map((cell) => turn(t, cell, by, (far(cell) - 1) * 80)));
  },
  can: (t, cell) => rules.flips(t.view, t.me, cell).length > 0,
  tap: (t, cell) => ({ cell }),
  no: () => 'That turns nothing over. Tap a cell with a dot.',
  marks: (t) => [...(t.view.last ? [{ cell: t.view.last.cell, kind: 'last' }] : []), ...(t.isMine() ? rules.choices(t.view, t.me).map((cell) => ({ cell, kind: 'go' })) : [])],
  say: (t) => (t.view.last?.player === t.me ? 'The other player has no move, so you go again. Tap a dot.' : 'Tap a dot. Discs caught between two of yours turn over.'),
  score: (t, seat) => `${rules.discs(t.view, seat)}`,
  describe: ({ view, me }, cell) => (view.cells[cell] === -1 ? 'free' : view.cells[cell] === me ? 'your disc' : 'their disc'),
  over: ({ view, me }) => `${rules.discs(view, me)} discs to ${rules.discs(view, 1 - me)}.`,
});
