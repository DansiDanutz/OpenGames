// SPDX-License-Identifier: MIT
import * as rules from './rules.js';
import { connect } from '/kit/ui.js';
import { THREE, isCalm } from '/kit/board3d.js';
import { speckle } from '/kit/scenery.js';
import { playTurns } from '/kit/turns.js';
import * as sound from '/kit/sound.js';

const COLORS = ['#ff6a3c', '#46b4ff'], PAD_Y = 0.03, MOUTH_Y = 0.34, LIGHT = '#fff07a', TONGUE = '#ff4f86';
const paint = (color, more = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.5, ...more });
const SKIN = COLORS.map((c) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.2 })), SPOT = [paint('#c8401a'), paint('#1c6fc0')];
const BELLY = [paint('#ffd9b8'), paint('#d8f1ff')], WHITE = paint('#ffffff', { roughness: 0.2 }), DARK = paint('#10131f', { roughness: 0.1 });
const PADS = ['#3f8f3c', '#4a9c3f', '#357f3a'].map((c) => new THREE.MeshPhysicalMaterial({ map: speckle(c, '#1d5a2a', { coarse: 4, fine: 40, strength: 0.7 }), roughness: 0.5, clearcoat: 0.4, side: THREE.DoubleSide }));
const VEIN = paint('#8fce63', { roughness: 0.7 }), PETAL = paint('#ffd3ea', { roughness: 0.6 }), REED = paint('#3b6b34', { roughness: 0.9 }), TAIL = paint('#6b3d1e', { roughness: 0.95 }), STONE = paint('#5b6476', { roughness: 0.95 });
const GLOW = new THREE.MeshBasicMaterial({ color: new THREE.Color(LIGHT).multiplyScalar(1.7), toneMapped: false }), WING = new THREE.MeshBasicMaterial({ color: '#dff6ff', transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide });
const PINK = paint(TONGUE, { roughness: 0.35 });
const ball = new THREE.SphereGeometry(1, 24, 18), rod = new THREE.CylinderGeometry(1, 1, 1, 12);
let pads = [], flies = new Map(), frogs = [], picked = null, water = null, air = null, plan = null;

/* ---- what I have chosen. It leaves this page only as a seal, until both seals are there. */
const mine = new Map();                                 // seal -> choice
const newSalt = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
const chosen = (t) => mine.get(t.view.seals[t.me]) ?? (picked === null ? null : { to: picked, tongue: null });

/* When both players have chosen, the page opens my choice by itself. */
async function connectOpening(game, page) {
  let table = null, me = 0, opened = null, round = 0;
  const open = (view, isAgain) => {
    const hash = view.seals[me];
    if (view.reason || view.seals.includes(null) || view.open[me] || !mine.has(hash) || (opened === hash && !isAgain)) return;
    opened = hash;
    table.play({ type: 'reveal', ...mine.get(hash) });
  };
  table = await connect(game, {
    ...page,
    start(m) {
      ({ me, view: { round } } = m);
      // In a live room the server knows my choice, and gives it back to a page that was reloaded.
      if (m.view.mine) mine.set(m.view.seals[me], m.view.mine);
      page.start(m); open(m.view, true);
    },
    update(m) {
      // Both frogs have moved, whoever opened last. What the other one did is what a player wants to hear.
      page.update(m.view.round > round ? { ...m, by: 1 - me } : m);
      ({ round } = m.view);
      open(m.view, m.isAgain);
    },
    // After a lost line the same choice may arrive twice. That is nothing to worry a player with.
    refused(m) { if (!/already open/.test(m.error)) page.refused(m); },
  });
  return table;
}

/* ---- things in the pond */
function part(group, geometry, material, [x, y, z], [sx, sy, sz] = [1, 1, 1]) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz); mesh.castShadow = true;
  group.add(mesh);
  return mesh;
}
function lilyPad(cell) {
  const all = new THREE.Group(), gap = 0.5, turn = (cell * 2.4) % (Math.PI * 2);
  part(all, new THREE.CylinderGeometry(0.46, 0.43, 0.05, 40, 1, false, turn, Math.PI * 2 - gap), PADS[(cell * 7) % 3], [0, 0, 0]).receiveShadow = true;
  for (let i = 1; i < 6; i++) {
    const a = turn + ((Math.PI * 2 - gap) * i) / 6, vein = part(all, rod, VEIN, [Math.sin(a) * 0.2, 0.027, Math.cos(a) * 0.2], [0.008, 0.36, 0.008]);
    vein.rotation.set(Math.PI / 2, a, 0, 'YXZ'); vein.castShadow = false;
  }
  return all;
}
/* Both frogs have the same shape; one wears a flower, the other a leaf. */
function frog(seat) {
  const all = new THREE.Group(), body = new THREE.Group(), skin = SKIN[seat];
  for (const side of [-1, 1]) {
    part(body, ball, skin, [side * 0.23, 0.1, -0.04], [0.11, 0.1, 0.17]).rotation.y = side * 0.5;
    part(body, ball, SPOT[seat], [side * 0.3, 0.03, 0.14], [0.11, 0.035, 0.08]);
    part(body, ball, skin, [side * 0.14, 0.1, 0.2], [0.05, 0.11, 0.06]);
    part(body, ball, SPOT[seat], [side * 0.15, 0.03, 0.27], [0.08, 0.03, 0.07]);
    part(body, ball, skin, [side * 0.13, 0.46, 0.06], [0.115, 0.12, 0.11]);
    part(body, ball, WHITE, [side * 0.135, 0.48, 0.115], [0.088, 0.092, 0.075]);
    part(body, ball, DARK, [side * 0.128, 0.49, 0.175], [0.042, 0.055, 0.025]);
    part(body, ball, SPOT[seat], [side * 0.13, 0.31, -0.17], [0.05, 0.04, 0.04]);
  }
  part(body, ball, skin, [0, 0.2, -0.02], [0.25, 0.2, 0.24]);
  part(body, ball, BELLY[seat], [0, 0.17, 0.07], [0.19, 0.16, 0.18]);
  part(body, ball, skin, [0, 0.33, 0.06], [0.23, 0.15, 0.19]);
  const smile = part(body, new THREE.TorusGeometry(0.13, 0.013, 8, 24, Math.PI), DARK, [0, 0.335, 0.205]);
  smile.rotation.set(-0.35, 0, Math.PI); smile.scale.y = 0.5;
  if (seat) { const leaf = part(body, ball, VEIN, [0, 0.5, -0.07], [0.17, 0.025, 0.1]); leaf.rotation.set(-0.3, 0.4, 0.15); part(body, rod, REED, [0.02, 0.56, -0.08], [0.012, 0.12, 0.012]); }
  else { for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; part(body, ball, PETAL, [Math.cos(a) * 0.06, 0.5 + Math.sin(a) * 0.02, -0.06 + Math.sin(a) * 0.06], [0.045, 0.03, 0.045]); } part(body, ball, GLOW, [0, 0.52, -0.06], [0.03, 0.03, 0.03]); }
  all.add(body);
  all.scale.setScalar(1.12);
  return all;
}
function firefly(t, cell) {
  const all = new THREE.Group();
  part(all, ball, DARK, [0, 0.05, -0.1], [0.05, 0.045, 0.07]);
  part(all, ball, GLOW, [0, 0.03, 0.03], [0.1, 0.1, 0.125]).castShadow = false;
  for (const side of [-1, 1]) { const wing = part(all, ball, WING, [side * 0.12, 0.1, -0.05], [0.12, 0.008, 0.065]); wing.rotation.z = side * 0.5; wing.castShadow = false; }
  const halo = t.board.halo('#ffd84a', 1.05, 0.55); halo.position.y = -0.16;
  all.add(halo);
  all.position.copy(t.spot(cell, 0.3));
  return t.board.add(all);
}
/* Reeds, cattails and stones on the bank. */
function bank(board, group) {
  const out = board.n / 2 + 0.95;
  for (let i = 0; i < 34; i++) {
    const side = i % 4, along = (((i * 0.618) % 1) - 0.5) * (board.n + 2.6), off = out + ((i * 0.37) % 1) * 1.3, [x, z] = side < 2 ? [along, side ? off : -off] : [side === 2 ? off : -off, along];
    if (i % 5 === 0) { part(group, ball, STONE, [x, -0.35, z], [0.34, 0.2, 0.26]).rotation.y = i; continue; }
    const tuft = new THREE.Group();
    for (let k = 0; k < 4; k++) { const high = 0.55 + ((i * 0.31 + k * 0.23) % 0.6), stalk = part(tuft, rod, REED, [(k - 1.5) * 0.09, high / 2, (k % 2) * 0.08], [0.018, high, 0.018]); stalk.rotation.z = (k - 1.5) * -0.12; if (k === 1) part(tuft, new THREE.CapsuleGeometry(0.05, 0.16, 6, 12), TAIL, [-0.02, high, 0]); }
    tuft.position.set(x, -0.42, z);
    group.add(tuft);
  }
}

/* ---- what happens */
const place = (t, seat, cell) => frogs[seat].position.copy(t.spot(cell, PAD_Y));
function hop(t, seat, to, { ms = 430, high = 0.75 } = {}) {
  const all = frogs[seat], from = all.position.clone(), [body] = all.children;
  return t.board.tween(ms, (k) => { all.position.lerpVectors(from, to, k); all.position.y += Math.sin(k * Math.PI) * high; body.scale.set(1 - 0.12 * Math.sin(k * Math.PI), 1 + 0.2 * Math.sin(k * Math.PI), 1); if (k === 1) body.scale.setScalar(1); }, { curve: (k) => k });
}
const wobble = (t, seat) => { const [body] = frogs[seat].children; return t.board.tween(520, (k) => { const s = Math.sin(k * 15) * 0.22 * (1 - k); body.scale.set(1 + s, 1 - s, 1 + s); }, { curve: (k) => k }); };
/* The tongue goes out to a pad and comes back. Both are shown, also when they miss: that is how you learn what the other thinks. */
async function lick(t, seat, cell, isCaught) {
  const from = frogs[seat].position.clone().setY(MOUTH_Y), to = t.spot(cell, isCaught ? 0.3 : 0.12), all = new THREE.Group(), line = part(all, rod, PINK, [0, 0, 0]), tip = part(all, ball, PINK, [0, 0, 0], [0.095, 0.095, 0.095]), way = to.clone().sub(from), long = way.length();
  if (!isCalm()) t.board.add(all);
  line.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), long ? way.clone().normalize() : new THREE.Vector3(0, 1, 0));
  const reach = (k) => { line.scale.set(0.045, Math.max(0.001, long * k), 0.045); line.position.copy(from).addScaledVector(way, k / 2); tip.position.copy(from).addScaledVector(way, k); };
  await t.board.tween(210, reach);
  if (isCaught) {
    sound.play('hit', t.pan(cell)); t.board.shake(0.09); wobble(t, 1 - seat);
    t.board.burst(to, { color: TONGUE, count: 34, speed: 2.4, size: 0.18 });
    t.board.shout('+1', frogs[seat].position.clone().setY(0.9), { color: '#ff9dbd', size: 40 });
  } else t.board.ripple(t.spot(cell, 0.08), '#ff9dbd', 0.5);
  await t.board.tween(isCaught ? 420 : 260, () => {});
  await t.board.tween(170, (k) => reach(1 - k));
  t.board.remove(all);
}
function eat(t, seat, cell) {
  const fly = flies.get(cell);
  flies.delete(cell);
  t.lose(fly);
  if (seat === null) return;
  sound.play('gem', t.pan(cell));
  t.board.burst(t.spot(cell, 0.3), { color: LIGHT, count: 30, speed: 2, size: 0.18 });
  t.board.shout('+1', t.spot(cell, 0.5), { color: LIGHT, size: 36 });
}
async function showRound(t, last) {
  const { board } = t, away = last.isBump ? 0.17 : 0;
  sound.play('lift');
  frogs.forEach((f) => board.ripple(f.position.clone().setY(0.02), '#a9e6ff', 0.6));
  const middle = last.isBump ? t.spot(last.to[0], PAD_Y) : null, sideOf = (seat) => t.spot(last.from[seat], PAD_Y).sub(middle).normalize().multiplyScalar(away);
  await Promise.all([0, 1].map((seat) => hop(t, seat, middle ? middle.clone().add(sideOf(seat)) : t.spot(last.to[seat], PAD_Y))));
  sound.play('place');
  if (last.isBump) {
    sound.play('no'); board.shake(0.12);
    board.burst(middle.clone().setY(0.4), { color: '#ffffff', count: 30, speed: 2.2, size: 0.16 });
    board.shout('Bump!', middle.clone().setY(0.6), { color: '#ffffff', size: 38 });
    eat(t, null, last.to[0]);
    await board.tween(380, () => {});
    await Promise.all([0, 1].map((seat) => hop(t, seat, t.spot(last.from[seat], PAD_Y), { ms: 380, high: 0.5 })));
  } else {
    [0, 1].forEach((seat) => { board.ripple(t.spot(last.to[seat], 0.02), '#a9e6ff', 0.9); if (last.ate[seat]) eat(t, seat, last.to[seat]); });
    await board.tween(330, () => {});
    await Promise.all([0, 1].map((seat) => lick(t, seat, last.tongue[seat], last.caught[1 - seat])));
  }
  for (const cell of last.came) { const fly = firefly(t, cell); flies.set(cell, fly); board.tween(500, (k) => fly.scale.setScalar(k)); }
}
/* My own plan, only on my screen: a pale frog where I leap to, and a line to the pad I aim at. */
function drawPlan(t) {
  t.board.remove(plan); plan = null;
  const choice = chosen(t);
  if (!choice) return;
  plan = t.board.add(new THREE.Group());
  const pale = frog(t.me), at = t.spot(choice.to, PAD_Y);
  pale.traverse((x) => { if (x.isMesh) { x.material = x.material.clone(); Object.assign(x.material, { transparent: true, opacity: 0.45, depthWrite: false }); x.castShadow = false; } });
  pale.position.copy(at); pale.children[0].rotation.x = t.lean() * 0.55; pale.scale.multiplyScalar(0.92);
  plan.add(pale);
  if (choice.tongue === null) return;
  const from = at.clone().setY(0.14), way = t.spot(choice.tongue, 0.14).sub(from), line = new THREE.Mesh(rod, new THREE.MeshBasicMaterial({ color: TONGUE, transparent: true, opacity: 0.75, toneMapped: false }));
  line.scale.set(0.03, way.length(), 0.03); line.position.copy(from).addScaledVector(way, 0.5);
  line.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.clone().normalize());
  plan.add(line);
}

const marksOf = (t) => {
  const { view, me } = t, own = mine.get(view.seals[me]);
  if (t.isOver) return [];
  if (own) return [{ cell: own.to, kind: 'ring' }, { cell: own.tongue, kind: 'take' }];
  const last = view.last && view.seals.every((x) => x === null) && picked === null ? [{ cell: view.at[1 - me], kind: 'last' }] : [];
  if (!t.isMine()) return last;
  return picked === null ? [...last, ...rules.leaps(view, me).map((cell) => ({ cell, kind: 'go' }))] : [{ cell: picked, kind: 'ring' }, ...rules.targets(view, me, picked).map((cell) => ({ cell, kind: 'take' }))];
};
function howItWent({ view, me, name }) {
  const { last, seals } = view;
  if (!last || seals[me]) return '';
  if (last.isBump) return 'Bump! Nobody scored. ';
  return last.won.some(Boolean) ? `You +${last.won[me]}, ${name(1 - me)} +${last.won[1 - me]}. ` : 'Nobody scored. ';
}
playTurns(connectOpening, rules, {
  look: { frame: '#5a7a3a', floor: '#082c3c', top: 0.1, mark: '#fff2a8', place: 'dusk', map: speckle('#4c6b34', '#20351a', { repeat: 0.4, coarse: 5 }), trim: '#c8ff7a', decor: bank }, colors: COLORS, isTurned: true,
  build(t) {
    const map = speckle('#0f5a72', '#04202f', { coarse: 5, fine: 24, strength: 1.2, repeat: t.n / 3 });
    water = t.board.add(new THREE.Mesh(new THREE.PlaneGeometry(t.n + 0.1, t.n + 0.1), new THREE.MeshPhysicalMaterial({ map, bumpMap: map, bumpScale: 3, roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.5, envMapIntensity: 0.8 })));
    water.rotation.x = -Math.PI / 2; water.position.y = -0.08; water.receiveShadow = true;
    pads = Array.from({ length: t.n * t.n }, (_, cell) => { const pad = lilyPad(cell); pad.position.copy(t.spot(cell)); return t.board.add(pad); });
    flies = new Map(t.view.flies.map((cell) => [cell, firefly(t, cell)]));
    frogs = [0, 1].map((seat) => { const f = t.board.add(frog(seat)); f.children[0].rotation.x = t.lean() * 0.55; return f; });
    t.view.at.forEach((cell, seat) => place(t, seat, cell));
    plan = null;
    drawPlan(t);
    air ??= t.board.onAir((s) => {
      water.material.map.offset.set(s * 0.02, Math.sin(s * 0.3) * 0.05);
      pads.forEach((pad, i) => { pad.rotation.x = Math.sin(s * 0.9 + i) * 0.025; pad.rotation.z = Math.cos(s * 0.7 + i * 2) * 0.025; });
      for (const [cell, fly] of flies) { fly.position.copy(t.spot(cell, 0.3 + Math.sin(s * 2.1 + cell) * 0.05)); fly.position.x += Math.sin(s * 1.3 + cell * 2) * 0.06; fly.children[1].scale.setScalar(0.105 + 0.02 * Math.sin(s * 4 + cell)); }
      frogs.forEach((f, seat) => { f.children[0].rotation.z = Math.sin(s * 1.4 + seat * 2) * 0.03; });
    });
  },
  async show(t, before, by) {
    const { view } = t;
    if (view.round > before.round && view.last) {
      picked = null; drawPlan(t);
      await showRound(t, view.last);
      // In a live room my choice may end the round at once. Then it was my turn before and is again, and kit/turns.js says nothing.
      if (!before.seals[t.me] && view.turn === t.me) sound.play('turn');
      return;
    }
    if (by === t.me) { picked = null; drawPlan(t); return; }
    // The other one has chosen: its frog gets ready.
    if (view.seals[by] && !before.seals[by]) { sound.play('tick'); wobble(t, by); }
  },
  // The pad that was picked can be tapped again: that takes the leap back.
  can: (t, cell) => (picked === null ? rules.leaps(t.view, t.me).includes(cell) : cell === picked || rules.targets(t.view, t.me, picked).includes(cell)),
  tap(t, cell) {
    if (picked === null || picked === cell) { picked = picked === cell ? null : cell; drawPlan(t); return null; }
    const choice = { to: picked, tongue: cell, salt: newSalt() }, hash = rules.seal(t.view, t.me, choice);
    mine.set(hash, choice);
    return { type: 'seal', hash };
  },
  no: (t) => (picked === null ? 'Your frog leaps to a pad with a dot.' : 'The other frog cannot reach that pad.'),
  marks: marksOf,
  reset(t) { picked = null; if (t.view) drawPlan(t); },
  buttons: [{ label: () => 'Change my leap', isShown: () => picked !== null, press(t) { picked = null; drawPlan(t); } }],
  say: (t) => (picked !== null ? `Where will ${t.name(1 - t.me)} land? Tap that pad.` : `${howItWent(t)}Tap a dot to leap there.`),
  // The tick says that this player has chosen.
  score: (t, seat) => `${t.view.seals[seat] && !t.isOver ? '\u2713 ' : ''}${t.view.points[seat]} / ${t.view.goal}`,
  describe: ({ view, me }, cell) => `${cell === view.at[me] ? 'your frog' : cell === view.at[1 - me] ? 'the other frog' : view.flies.includes(cell) ? 'firefly' : 'lily pad'}`,
  over(t, result, won) {
    if (result.winner === null) { Object.assign(document.getElementById('whose'), { textContent: 'A draw', className: 'mine' }); return 'The sun is up, and both have as many points.'; }
    if (result.reason === 'unfair') return won ? 'The other player changed a choice that was already sealed.' : 'Your choice did not fit its seal.';
    if (result.reason === 'dawn') return won ? 'The sun is up, and you have more points.' : 'The sun is up, and the other frog has more points.';
    return won ? 'Your frog got there first.' : 'The other frog got there first.';
  },
});
