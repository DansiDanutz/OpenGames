// SPDX-License-Identifier: MIT
import * as rules from './rules.js';
import { connect } from '/kit/ui.js';
import { THREE, bounce } from '/kit/board3d.js';
import { speckle } from '/kit/scenery.js';
import { playTurns } from '/kit/turns.js';
import * as sound from '/kit/sound.js';

const COLORS = ['#ff8f1f', '#22b8ff'], FLY_MS = 250, FAST_MS = 110, SLOW_WAVES = 6, MOST_WAVES = 26, STAR_Y = 0.24, CHAIN = 3;
const SHAPES = [new THREE.IcosahedronGeometry(0.2, 2), new THREE.OctahedronGeometry(0.235)];
const LIGHT = COLORS.map((color) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.75, roughness: 0.2, flatShading: true }));
const GLASS = speckle('#ffffff', '#6f63b8', { coarse: 4, fine: 40, strength: 0.9 });
/* Where one to four stars lie in a cell. */
const PLACES = [[], [[0, 0]], [[-0.2, 0.1], [0.2, -0.1]], [[0, -0.21], [-0.21, 0.15], [0.21, 0.15]], [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]];
let tiles = [], stars = [], ready = [], holes = [], glow = [], air = null;

const star = (seat) => { const mesh = new THREE.Mesh(SHAPES[seat], LIGHT[seat]); mesh.castShadow = true; mesh.add(glow[seat].clone()); return mesh; };
/* Stars turn round each other, a cell that is about to explode trembles, and a black hole swallows light. */
function breathe(s) {
  stars.forEach((group, cell) => { if (group) { group.rotation.y = s * (ready[cell] ? 2.6 : 0.5) + cell; group.position.y = STAR_Y + Math.sin(s * 2 + cell) * 0.02; } });
  tiles.forEach((tile, cell) => { if (tile && ready[cell]) tile.material.emissiveIntensity = 0.5 + 0.28 * Math.sin(s * 7 + cell); });
  for (const hole of holes) hole.children.forEach((ring, i) => { if (i) ring.rotation.z = s * (2.4 - i * 0.5); });
}
/* Draws what a cell holds. One that is about to explode glows. */
function fill(t, sky, cell) {
  t.lose(stars[cell]);
  stars[cell] = null;
  const seat = sky.owner[cell], count = sky.count[cell], tile = tiles[cell];
  ready[cell] = false;
  if (seat === rules.VOID || !tile) return;
  const isReady = count > 0 && count >= rules.around(sky, cell).length - 1;
  ready[cell] = isReady;
  tile.material.color.set(count ? COLORS[seat] : '#4a3c92').multiplyScalar(count ? 0.24 : 1);
  tile.material.emissive.set(count ? COLORS[seat] : '#000000');
  tile.material.emissiveIntensity = isReady ? 0.5 : 0.08;
  if (!count) return;
  const group = new THREE.Group();
  PLACES[Math.min(4, count)].forEach(([x, z]) => { const s = star(seat); s.position.set(x, 0, z); if (count > 1) s.scale.setScalar(0.86); group.add(s); });
  group.position.copy(t.spot(cell, STAR_Y));
  stars[cell] = t.board.add(group);
}
async function explode(t, sky, wave, seat, ms) {
  const { board } = t, flying = wave.from.flatMap((from) => {
    const at = t.spot(from, STAR_Y + 0.1);
    t.lose(stars[from]); stars[from] = null;
    board.burst(at, { color: COLORS[seat], count: 16, speed: 2, size: 0.15, ms: 520 });
    board.ripple(at, COLORS[seat], 1.3);
    return rules.around(sky, from).map((to) => { const s = board.add(star(seat)); return { s, at, to: t.spot(to, STAR_Y + 0.1) }; });
  });
  board.flash(t.spot(wave.from[0], 0.8), COLORS[seat], 14, 300);
  board.shake(Math.min(0.14, 0.03 * wave.from.length));
  sound.play('hit', t.pan(wave.from[0]));
  await board.tween(ms, (k) => flying.forEach(({ s, at, to }) => { s.position.lerpVectors(at, to, k); s.position.y += Math.sin(k * Math.PI) * 0.35; }));
  flying.forEach(({ s }) => t.lose(s));
  wave.owner.forEach((_, cell) => fill(t, wave, cell));
}
function blackHole(t, cell) {
  const hole = new THREE.Group();
  hole.add(new THREE.Mesh(new THREE.SphereGeometry(0.2, 28, 20), new THREE.MeshBasicMaterial({ color: '#000' })));
  // Broken rings, so that one can see them turn.
  [['#ffb27a', 0.27, 5.2], ['#ff5fc0', 0.33, 4.4], ['#8a5dff', 0.39, 5]].forEach(([color, r, arc]) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.022, 10, 48, arc), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.5), toneMapped: false }));
    ring.rotation.x = -Math.PI / 2;
    hole.add(ring);
  });
  holes.push(hole);
  const light = t.board.halo('#a45dff', 1.6, 0.5);
  light.position.copy(t.spot(cell, 0.05)); t.board.add(light);
  hole.position.copy(t.spot(cell, 0.1));
  t.board.add(hole);
}

playTurns(connect, rules, {
  look: { frame: '#8e7bff', floor: '#0a0718', top: 0.1, place: 'nebula', trim: '#b48cff', studs: '#cbb8ff' }, colors: COLORS,
  build(t) {
    stars = []; ready = []; holes = [];
    glow = COLORS.map((color) => t.board.halo(color, 0.8, 0.35));
    for (const x of glow) x.position.y = -0.12;
    air ??= t.board.onAir(breathe);
    tiles = t.view.owner.map((seat, cell) => {
      if (seat === rules.VOID) { blackHole(t, cell); return null; }
      const tile = t.board.slab({ r0: 0, c0: 0, r1: 0, c1: 0 }, { height: 0.16, gap: 0.07, radius: 0.07, grain: cell, material: new THREE.MeshPhysicalMaterial({ map: GLASS, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.15 }) });
      tile.position.copy(t.spot(cell, -0.02));
      return t.board.add(tile);
    });
    t.view.owner.forEach((_, cell) => fill(t, t.view, cell));
  },
  async show(t, before, by) {
    const { last } = t.view;
    if (!last) return;
    const waves = rules.waves(before, by, last.cell);
    fill(t, waves[0], last.cell);
    sound.play('gem', t.pan(last.cell));
    const group = stars[last.cell];
    await t.board.tween(200, (k) => group?.scale.setScalar(0.5 + 0.5 * k), { curve: bounce });
    for (const [i, wave] of waves.slice(1, MOST_WAVES).entries()) {
      await explode(t, before, wave, by, i < SLOW_WAVES ? FLY_MS : FAST_MS);
      if (i + 1 >= CHAIN && (i + 1) % CHAIN === 0) t.board.shout(`Chain \u00d7${i + 1}`, t.spot(wave.from[0], 0.8), { color: COLORS[by], size: Math.min(58, 30 + i * 2) });
    }
    t.view.owner.forEach((_, cell) => fill(t, t.view, cell));
  },
  can: (t, cell) => rules.isFree(t.view, t.me, cell),
  tap: (t, cell) => ({ cell }),
  no: (t, cell) => (t.view.owner[cell] === rules.VOID ? 'Nothing stays in a black hole.' : 'Those stars are not yours. Pick an empty cell or your own.'),
  marks: (t) => (t.view.last ? [{ cell: t.view.last.cell, kind: 'last' }] : []),
  say: (t) => (t.view.played < 2 ? 'Tap an empty cell to put a star there.' : 'Tap an empty cell or your own stars. Bright cells explode next.'),
  score: (t, seat) => `${rules.starsOf(t.view, seat)} \u2605`,
  describe({ view, me }, cell) {
    const seat = view.owner[cell], count = view.count[cell];
    return seat === rules.VOID ? 'a black hole' : seat === -1 ? `empty, explodes at ${rules.around(view, cell).length}` : `${count} of ${rules.around(view, cell).length} stars, ${seat === me ? 'yours' : 'theirs'}`;
  },
  over: (t, result, won) => (won ? 'The whole sky is yours.' : 'Your last star changed sides.'),
});
