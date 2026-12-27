// SPDX-License-Identifier: MIT
import * as rules from './rules.js';
import { connect } from '/kit/ui.js';
import { THREE, bounce } from '/kit/board3d.js';
import { playTurns } from '/kit/turns.js';
import * as sound from '/kit/sound.js';

/* One side is a golden sun with a ring, the other a violet moon with a dot. */
const COLORS = ['#ffb81f', '#8b5cff'], DISC_Y = 0.12, THICK = 0.075;
const half = new THREE.CylinderGeometry(0.42, 0.42, THICK, 44), ring = new THREE.TorusGeometry(0.24, 0.035, 12, 36), dot = new THREE.CylinderGeometry(0.14, 0.14, 0.04, 28);
const shiny = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.25 });
const FACE = COLORS.map(shiny), MARK = [shiny('#fff0b8'), shiny('#e2d6ff')];
let discs = [];

function disc(seat) {
  const all = new THREE.Group();
  [0, 1].forEach((side) => {
    const up = side ? -1 : 1, face = new THREE.Mesh(half, FACE[side]), mark = new THREE.Mesh(side ? dot : ring, MARK[side]);
    face.position.y = (up * THICK) / 2; mark.position.y = up * (THICK + 0.005);
    if (!side) mark.rotation.x = Math.PI / 2;
    face.castShadow = face.receiveShadow = true;
    all.add(face, mark);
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
  return t.board.tween(380, (k) => { node.rotation.x = k < 1 ? from + (to - from) * k : (seat ? Math.PI : 0); node.position.y = DISC_Y + Math.sin(k * Math.PI) * 0.6; }, { delay });
}

playTurns(connect, rules, {
  look: { frame: '#d9a441', floor: '#0c3b3a', top: 0.09 }, colors: COLORS,
  build(t) {
    discs = [];
    t.view.cells.forEach((seat, cell) => {
      const tile = t.board.slab({ r0: 0, c0: 0, r1: 0, c1: 0 }, { height: 0.12, gap: 0.04, radius: 0.05, material: new THREE.MeshStandardMaterial({ color: (Math.floor(cell / t.n) + cell) % 2 ? '#12716b' : '#0f655f', roughness: 0.7 }) });
      tile.position.copy(t.spot(cell, -0.02));
      t.board.add(tile);
      if (seat !== -1) put(t, cell, seat);
    });
  },
  async show(t, before, by) {
    const { last } = t.view, { n } = t;
    if (!last) return;
    const node = put(t, last.cell, by), y = node.position.y, far = (cell) => Math.max(Math.abs(Math.floor(cell / n) - Math.floor(last.cell / n)), Math.abs((cell % n) - (last.cell % n)));
    sound.play('place', t.pan(last.cell));
    await t.board.tween(220, (k) => { node.position.y = y + (1 - k) * 1.1; }, { curve: bounce });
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
