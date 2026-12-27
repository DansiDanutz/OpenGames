// SPDX-License-Identifier: MIT
import * as rules from './rules.js';
import { connect } from '/kit/ui.js';
import { THREE } from '/kit/board3d.js';
import { playTurns } from '/kit/turns.js';
import * as sound from '/kit/sound.js';

const COLORS = ['#ff8a1f', '#e83e8c'], ICE_Y = 0.07;
const paint = (color, more = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.5, ...more });
const DARK = paint('#26324f'), WHITE = paint('#fbfdff'), BEAK = paint('#ffa51f'), EYE = paint('#0b0f1a', { roughness: 0.1 }), WOOL = COLORS.map((c) => paint(c, { roughness: 0.8 }));
const ball = new THREE.SphereGeometry(1, 24, 18);
let tiles = [], birds = [], picked = null;

function part(group, geometry, material, [x, y, z], [sx, sy, sz] = [1, 1, 1]) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz); mesh.castShadow = true;
  group.add(mesh);
  return mesh;
}
/* One penguin has a scarf, the other a woolly hat with a bobble. */
function penguin(seat) {
  const all = new THREE.Group(), body = new THREE.Group();
  part(body, ball, DARK, [0, 0.33, 0], [0.27, 0.35, 0.25]);
  part(body, ball, WHITE, [0, 0.29, 0.07], [0.21, 0.28, 0.21]);
  part(body, ball, DARK, [0, 0.72, 0], [0.22, 0.2, 0.21]);
  for (const side of [-1, 1]) {
    part(body, ball, WHITE, [side * 0.085, 0.72, 0.13], [0.09, 0.11, 0.09]);
    part(body, ball, EYE, [side * 0.085, 0.74, 0.215], [0.032, 0.042, 0.02]);
    part(body, ball, BEAK, [side * 0.12, 0.03, 0.12], [0.1, 0.045, 0.14]);
    part(body, ball, DARK, [side * 0.27, 0.36, 0.02], [0.06, 0.2, 0.12]).rotation.z = side * 0.35;
  }
  part(body, new THREE.ConeGeometry(0.06, 0.15, 12), BEAK, [0, 0.66, 0.27]).rotation.x = Math.PI / 2;
  if (seat) { part(body, ball, WOOL[1], [0, 0.86, -0.01], [0.215, 0.14, 0.205]); part(body, new THREE.TorusGeometry(0.2, 0.045, 10, 26), WHITE, [0, 0.83, 0]).rotation.x = Math.PI / 2; part(body, ball, WHITE, [0, 1.02, 0], [0.075, 0.075, 0.075]); }
  else { part(body, new THREE.TorusGeometry(0.19, 0.065, 12, 28), WOOL[0], [0, 0.55, 0.01]).rotation.x = Math.PI / 2; part(body, new THREE.RoundedBoxGeometry(0.11, 0.26, 0.05, 2, 0.02), WOOL[0], [0.12, 0.42, 0.24]); }
  all.add(body);
  all.scale.setScalar(1.15);
  return all;
}
const place = (t, seat, cell) => birds[seat].position.copy(t.spot(cell, ICE_Y));
function hop(t, seat, cell) {
  const bird = birds[seat], from = bird.position.clone(), to = t.spot(cell, ICE_Y), body = bird.children[0];
  sound.play('place', t.pan(cell));
  return t.board.tween(260, (k) => { bird.position.lerpVectors(from, to, k); bird.position.y += Math.sin(k * Math.PI) * 0.45; body.scale.set(1 + 0.12 * Math.sin(k * 6.3), 1 - 0.1 * Math.sin(k * 6.3), 1); });
}
function breakTile(t, cell) {
  const tile = tiles[cell], at = t.spot(cell, 0.05), { board } = t;
  tiles[cell] = null;
  if (!tile) return null;
  t.lose(tile);
  sound.play('splash', t.pan(cell)); sound.play('remove');
  board.burst(at, { color: '#d9f4ff', count: 26, speed: 2, size: 0.13, ms: 800 });
  board.ripple(at.clone().setY(-0.08), '#9fe4ff', 1);
  board.shake(0.05);
  const shards = Array.from({ length: 5 }, (_, i) => {
    const shard = new THREE.Mesh(new THREE.TetrahedronGeometry(0.24), new THREE.MeshStandardMaterial({ color: '#dff6ff', roughness: 0.2, transparent: true })), a = (i / 5) * Math.PI * 2 + cell;
    shard.position.copy(at); board.add(shard);
    return { shard, x: Math.cos(a) * 0.3, z: Math.sin(a) * 0.3, a };
  });
  return board.tween(650, (k) => shards.forEach(({ shard, x, z, a }) => { shard.position.set(at.x + x * k, at.y + 0.25 * Math.sin(k * 3) - 0.32 * k, at.z + z * k); shard.rotation.set(a + k * 3, k * 2, a); shard.material.opacity = 1 - k ** 2; }))
    .then(() => shards.forEach(({ shard }) => board.remove(shard)));
}

playTurns(connect, rules, {
  look: { frame: '#8fd0f2', floor: '#0b3f6b', top: 0.13, mark: '#ff7a00' }, colors: COLORS, isTurned: true,
  build(t) {
    const { ice, at } = t.view;
    tiles = ice.map((x, cell) => {
      if (!x) return null;
      const shade = ['#a9dcf5', '#93cfef', '#bde7fa'][(cell * 7) % 3];
      const tile = t.board.slab({ r0: 0, c0: 0, r1: 0, c1: 0 }, { height: 0.24, gap: 0.05, radius: 0.09, material: new THREE.MeshStandardMaterial({ color: shade, roughness: 0.6 }) });
      tile.position.copy(t.spot(cell, -0.03));
      return t.board.add(tile);
    });
    birds = [0, 1].map((seat) => { const bird = t.board.add(penguin(seat)); bird.children[0].rotation.x = t.lean(); return bird; });
    at.forEach((cell, seat) => place(t, seat, cell));
  },
  async show(t, before, by) {
    const { last } = t.view;
    picked = null;
    if (!last) return;
    const isThere = birds[by].position.distanceTo(t.spot(last.to, ICE_Y)) < 0.05;
    if (!isThere) await hop(t, by, last.to);
    await breakTile(t, last.crack);
  },
  can: (t, cell) => (picked === null ? rules.steps(t.view, t.me).includes(cell) : rules.isBreakable(t.view, t.me, picked, cell)),
  tap(t, cell) {
    if (picked !== null) return { to: picked, crack: cell };
    picked = cell;
    hop(t, t.me, cell);
    return null;
  },
  no: (t) => (picked === null ? 'Your penguin takes one step, to a tile with a dot.' : 'Tap a free tile that is still there.'),
  marks: (t) => [...(t.view.last && !t.isMine() ? [{ cell: t.view.last.crack, kind: 'last' }] : []), ...(!t.isMine() ? [] : picked === null ? [...rules.steps(t.view, t.me).map((cell) => ({ cell, kind: 'go' })), { cell: t.view.at[t.me], kind: 'ring' }] : [])],
  reset(t) { if (picked !== null && birds[t.me]) place(t, t.me, t.view.at[t.me]); picked = null; },
  buttons: [{ label: () => 'Take the step back', isShown: () => picked !== null, press(t) { picked = null; hop(t, t.me, t.view.at[t.me]); } }],
  say: (t) => (picked === null ? 'Tap a dot to step there.' : 'Now tap any tile to break it.'),
  score: (t, seat) => { const n = rules.steps(t.view, seat).length; return `${n} ${n === 1 ? 'way' : 'ways'}`; },
  describe: ({ view, me }, cell) => (cell === view.at[me] ? 'your penguin' : cell === view.at[1 - me] ? 'the other penguin' : view.ice[cell] ? 'ice' : 'water'),
  over: (t, result, won) => (won ? 'The other penguin has nowhere left to go.' : 'Your penguin has nowhere left to go.'),
});
