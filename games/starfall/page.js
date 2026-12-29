// SPDX-License-Identifier: MIT
import * as rules from './rules.js';
import { connect } from '/kit/ui.js';
import { THREE } from '/kit/board3d.js';
import { speckle } from '/kit/scenery.js';
import { playTurns } from '/kit/turns.js';
import * as sound from '/kit/sound.js';

const COLORS = ['#ffc21f', '#23cfe8'], STAR_Y = 0.16;
/* The line that won, drawn from star to star. */
function shine(t, isNew) {
  const four = rules.line(t.view);
  if (!four) return;
  t.board.beam(t.spot(four[0], 0.42), t.spot(four.at(-1), 0.42), COLORS[t.view.cells[four[0]]], { isKept: true, ms: 700, width: 0.14 });
  if (isNew) { t.board.shout('Four!', t.spot(four[1], 0.6), { color: COLORS[t.view.cells[four[0]]], size: 48 }); for (const cell of four) t.board.burst(t.spot(cell, 0.4), { color: '#ffffff', count: 22, speed: 2.2, size: 0.15 }); }
}
/* A five-pointed star and a four-pointed spark. */
function starShape(points, inner) {
  const shape = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) { const a = (i / (points * 2)) * Math.PI * 2 + Math.PI / 2, r = i % 2 ? inner : 0.33; shape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, { depth: 0.07, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.05, bevelSegments: 4 });
}
const SHAPES = [starShape(5, 0.17), starShape(4, 0.14)];
const FACE = COLORS.map((color) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.4, roughness: 0.22, metalness: 0.25 }));
const PANEL = new THREE.MeshPhysicalMaterial({ map: speckle('#3a4cc4', '#141c5c', { coarse: 4, fine: 70 }), roughness: 0.35, metalness: 0.3, clearcoat: 0.8 }), DEEP = new THREE.MeshStandardMaterial({ color: '#050822', roughness: 0.95 }), RIM = new THREE.MeshStandardMaterial({ color: '#8fa0ff', metalness: 0.9, roughness: 0.25 });
const GHOST = COLORS.map((color) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.42, depthWrite: false }));
let stars = [], glow = [], ghost = null, isArmed = false, air = null;

function star(seat, material = FACE[seat]) {
  const mesh = new THREE.Mesh(SHAPES[seat], material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.castShadow = material === FACE[seat];
  const light = glow[seat].clone();
  light.rotation.x = 0; light.position.z = -0.04;
  mesh.add(light);
  return mesh;
}
const landing = (t, col) => rules.rowOf(t.view, col) * t.n + col;
const topStar = (t, col) => (rules.rowOf(t.view, col) + 1) * t.n + col;
const moveFor = (t, cell) => ({ col: cell % t.n, ...(isArmed ? { meteor: true } : {}) });
const fall = (k) => (k < 0.75 ? (k / 0.75) ** 2 : 1 - 0.09 * Math.sin(((k - 0.75) / 0.25) * Math.PI));

function drop(t, cell, seat) {
  const node = t.board.add(star(seat)), to = t.spot(cell, STAR_Y), from = to.clone();
  let left = 0;                                          // where the last sparks were left behind
  from.z = t.spot(0).z - 1.1;
  stars[cell] = node;
  return t.board.tween(230 + 55 * (Math.floor(cell / t.n) + 1), (k) => { node.position.lerpVectors(from, to, k); node.rotation.z = (1 - Math.min(1, k)) * 2.4; if (k < 0.95 && k - left > 0.12) { left = k; t.board.burst(node.position, { color: COLORS[seat], count: 4, speed: 0.4, size: 0.13, ms: 420, gravity: 0 }); } }, { curve: fall })
    .then(() => { sound.play('place', t.pan(cell)); t.board.burst(to, { color: COLORS[seat], count: 12, speed: 1.4, size: 0.12, ms: 450 }); t.board.ripple(to, COLORS[seat], 0.7); shine(t, true); });
}
async function burn(t, cell) {
  const { board } = t, rock = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3, 1), new THREE.MeshStandardMaterial({ color: '#ff5a1f', emissive: '#ff3a00', emissiveIntensity: 1.4, flatShading: true }));
  const to = t.spot(cell, 0.4), from = to.clone().add(new THREE.Vector3(1.4, 2.2, -2.6));
  rock.add(board.halo('#ff6a2a', 1.8, 0.8));
  board.add(rock); sound.play('fire', t.pan(cell));
  await board.tween(420, (k) => { rock.position.lerpVectors(from, to, k); rock.rotation.set(k * 5, k * 4, 0); board.burst(rock.position, { color: '#ff8a3a', count: 3, speed: 0.7, size: 0.22, ms: 420, gravity: -1 }); }, { curve: (k) => k * k });
  board.remove(rock); t.lose(stars[cell]); stars[cell] = null;
  sound.play('hit', t.pan(cell));
  board.burst(to, { color: '#ff7a2f', count: 60, speed: 3, size: 0.2 }); board.flash(to, '#ff7a2f', 26); board.shake(0.16); board.ripple(to, '#ffb36b', 1.8); board.burst(to, { color: '#3a2a3a', count: 16, speed: 1, size: 0.5, ms: 1100, gravity: -0.6, isSmoke: true });
}

playTurns(connect, rules, {
  look: { frame: '#7d8cff', floor: '#080b22', top: 0.1, place: 'space', trim: '#6f8bff', studs: '#dfe6ff' }, colors: COLORS,
  build(t) {
    stars = []; ghost = null;
    glow = COLORS.map((color) => t.board.halo(color, 1.15, 0.4));
    air ??= t.board.onAir((s) => glow.forEach((x, seat) => { x.material.opacity = 0.4 + 0.12 * Math.sin(s * 1.8 + seat * 2); }));
    const hole = new THREE.CircleGeometry(0.42, 36), edge = new THREE.TorusGeometry(0.42, 0.022, 8, 40);
    t.view.cells.forEach((seat, cell) => {
      const tile = t.board.slab({ r0: 0, c0: 0, r1: 0, c1: 0 }, { height: 0.12, gap: 0.02, radius: 0.04, grain: cell, material: PANEL }), dark = new THREE.Mesh(hole, DEEP), ring = new THREE.Mesh(edge, RIM);
      tile.position.copy(t.spot(cell, -0.02));
      dark.rotation.x = -Math.PI / 2; dark.position.copy(t.spot(cell, 0.045)); dark.receiveShadow = true;
      ring.rotation.x = Math.PI / 2; ring.position.copy(t.spot(cell, 0.045));
      t.board.add(tile); t.board.add(dark); t.board.add(ring);
      if (seat !== -1) { stars[cell] = t.board.add(star(seat)); stars[cell].position.copy(t.spot(cell, STAR_Y)); }
    });
    shine(t, false);
  },
  show(t, before, by) {
    const { last } = t.view;
    isArmed = false;
    if (!last) return null;
    return last.isMeteor ? burn(t, last.cell) : drop(t, last.cell, by);
  },
  /* The whole column can be tapped, so there is always a large target. */
  can: (t, cell) => !rules.problem(t.view, t.me, moveFor(t, cell)),
  tap: moveFor,
  no: (t) => (isArmed ? 'A meteor needs a column with a star of the other player on top.' : 'That column is full.'),
  aim(t, cell) {
    t.lose(ghost); ghost = null;
    if (cell === null || isArmed) return;
    ghost = t.board.add(star(t.me, GHOST[t.me]));
    ghost.position.copy(t.spot(landing(t, cell % t.n), STAR_Y));
  },
  marks(t) {
    const four = rules.line(t.view), cols = Array.from({ length: t.n }, (_, c) => c);
    if (four) return four.map((cell) => ({ cell, kind: 'win' }));
    const targets = isArmed && t.isMine() ? cols.filter((col) => !rules.problem(t.view, t.me, { col, meteor: true })).map((col) => ({ cell: topStar(t, col), kind: 'take' })) : [];
    return [...(t.view.last && !t.view.last.isMeteor ? [{ cell: t.view.last.cell, kind: 'last' }] : []), ...targets];
  },
  reset() { isArmed = false; },
  buttons: [{ label: () => (isArmed ? 'Keep the meteor' : 'Use my meteor'), isMain: () => isArmed, isShown: (t) => t.view.meteors[t.me] > 0 && Array.from({ length: t.n }, (_, col) => col).some((col) => !rules.problem(t.view, t.me, { col, meteor: true })), press() { isArmed = !isArmed; } }],
  say: () => (isArmed ? 'Tap a column to burn the marked star on top.' : 'Tap a column to drop your star. Four in a line win.'),
  score: (t, seat) => (t.view.meteors[seat] ? 'meteor' : ''),
  describe: ({ view, me }, cell) => (view.cells[cell] === -1 ? 'free' : view.cells[cell] === me ? 'your star' : 'their star'),
  over: (t, result, won) => (result.reason === 'four' ? (won ? 'Four of your stars in a line.' : 'The other player has four in a line.') : 'The sky is full, so the player who went second wins.'),
});
