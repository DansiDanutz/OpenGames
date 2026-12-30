// SPDX-License-Identifier: MIT
/* The page of a game where two players take turns on a square board, made for a thumb first. A tap or a drag works,
   a tap beside an allowed cell still counts, and the board can be turned so that your own side is near you.

     import { connect } from '/kit/ui.js';
     import { playTurns } from '/kit/turns.js';
     playTurns(connect, rules, game);

   game: {
     look,                          for createBoard, and `top`: how high the marks lie, `mark`: the colour of a dot
     colors: ['#..', '#..'],        one for each seat
     isTurned,                      whether seat 1 sees the board from the other side
     build(t),                      draws everything in t.view
     show(t, before, by),           moves what changed; may return a promise
     can(t, cell), tap(t, cell),    whether a cell can be tapped now; the move it makes, or null for half a move
     isPiece(t, cell),              own pieces, which a finger may also drag (optional)
     marks(t),                      [{ cell, kind: 'go' | 'ring' | 'take' | 'last' | 'win' }]
     aim(t, cell),                  a preview under the finger; null takes it away (optional)
     reset(t),                      forgets half a move (optional)
     buttons: [{ label(t), isShown(t), press(t) }],                    (optional)
     say(t), score(t, seat), describe(t, cell), over(t, result)        words
   }
   t.rest(seat, i) is a place beside the board for pieces that are out of the game.
   Cells are numbered row by row, as in the rules; t.spot(cell, y) is where one lies in the world. */
import { THREE, createBoard, isCalm } from './board3d.js';
import * as sound from './sound.js';

const $ = (id) => document.getElementById(id);
const NARROW = 640, NEAR = 0.95;                        // pixels, cells
const MARK = { go: '#ffe08a', ring: '#ffcf6b', take: '#ff5a4f', last: '#ffffff', win: '#ffffff', aim: '#ffffff' };
const STEP = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

export async function playTurns(connect, rules, game) {
  const field = $('board'), board = createBoard(field, game.look), top = game.look?.top ?? 0.08;
  let names = [], isOn = false, isSent = false, heard = null, busy = 0, epoch = 0, jobs = Promise.resolve(), aimed = null, held = null, cursor = 0, marks = [], table = null, wasMine = false, usesKeys = false, wasNarrow = null, wasTall = null;
  const shownScore = [];

  const flip = (cell) => (game.isTurned && t.me === 1 ? t.n * t.n - 1 - cell : cell);
  const isNarrow = () => field.clientWidth <= NARROW;
  const t = {
    board, view: null, me: 0, n: 0, isOver: false,
    isMine: () => isOn && !isSent && !busy && t.view.turn === t.me,
    spot: (cell, y = 0) => { const d = flip(cell); return board.at(Math.floor(d / t.n), d % t.n, y); },
    pan: (cell) => board.pan(flip(cell) % t.n),
    /* On a phone the camera looks from above, so figures lie back and show their faces. */
    lean: () => (isNarrow() ? -0.95 : -0.18),
    name: (seat) => names[seat]?.name ?? '',
    /* Takes a piece away and keeps its material for the others. */
    lose: (node) => { node?.removeFromParent(); board.redraw(); },
    refresh,
    /* A place beside the board for what is out of the game: mine near me, theirs across. There is room for twelve. */
    rest(seat, i, y = -0.3) {
      const side = (seat === t.me ? 1 : -1) * (t.n / 2 + 0.92), along = (i - 5.5) * Math.min(0.56, t.n / 12);
      return board.isTall ? new THREE.Vector3(along, y, side) : new THREE.Vector3(side + Math.sign(side) * 0.2, y, along);
    },
  };

  /* ---- marks on the board */
  const flat = (geometry, color, opacity) => { const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false })); mesh.rotation.x = -Math.PI / 2; mesh.renderOrder = 3; return mesh; };
  const BREATHES = ['go', 'ring', 'take', 'win'];
  function markOf({ cell, kind }) {
    const color = kind === 'go' || kind === 'ring' ? game.look?.mark ?? MARK[kind] : MARK[kind], mesh = new THREE.Group();
    mesh.add(kind === 'go' ? flat(new THREE.CircleGeometry(0.17, 28), color, 0.95)
      : flat(new THREE.RingGeometry(kind === 'last' ? 0.44 : 0.4, 0.49, 40), color, kind === 'last' ? 0.35 : 0.95));
    if (BREATHES.includes(kind)) mesh.add(board.halo(color, kind === 'go' ? 0.8 : 1.35, 0.35));
    mesh.position.copy(t.spot(cell, top));
    mesh.userData.breathes = BREATHES.includes(kind);
    return board.add(mesh);
  }
  /* What can be tapped breathes, so the eye finds it. */
  board.onAir((s) => { for (const mark of marks) if (mark.userData.breathes) mark.scale.setScalar(1 + 0.07 * Math.sin(s * 4)); });
  function drawMarks() {
    marks.forEach(board.remove);
    const focus = isOn && usesKeys && field.matches(':focus-visible') ? [{ cell: cursor, kind: 'aim' }] : [];
    marks = [...game.marks(t), ...(aimed === null ? [] : [{ cell: aimed, kind: 'aim' }]), ...focus].map(markOf);
    board.redraw();
  }

  /* ---- words and buttons */
  function drawSides() {
    const sides = $('sides');
    if (sides.children.length !== 2) sides.replaceChildren(...[0, 1].map(() => { const li = make('li', ''); li.append(make('span', ''), make('b', ''), make('i', '')); return li; }));
    [t.me, 1 - t.me].forEach((seat, i) => {
      const li = sides.children[i], [token, name, score] = li.children, points = String(game.score(t, seat)), isNew = shownScore[seat] !== undefined && shownScore[seat] !== points;
      shownScore[seat] = points;
      li.className = isOn && t.view.turn === seat ? 'on' : '';
      li.style.setProperty('--color', game.colors[seat]);
      token.className = `token p${seat}`;
      name.textContent = seat === t.me ? 'You' : t.name(seat);
      score.textContent = points;
      if (isNew && !isCalm()) score.animate([{ transform: 'none' }, { transform: 'scale(1.45)', offset: 0.35 }, { transform: 'none' }], { duration: 380, easing: 'ease-out' });
    });
  }
  function drawButtons() {
    $('tools').replaceChildren(...(game.buttons ?? []).filter((b) => isOn && !isSent && t.view.turn === t.me && b.isShown(t)).map((b) => {
      const button = make('button', b.isMain?.(t) ? 'main' : '', b.label(t));
      button.type = 'button';
      button.onclick = () => { if (t.isMine()) { sound.play('tick'); b.press(t); refresh(); field.focus({ preventScroll: true }); } };
      return button;
    }));
  }
  function refresh() {
    drawMarks(); drawSides(); drawButtons();
    if (isOn) drawWords();
  }
  function drawWords() {
    if (isSent) { $('say').textContent = ''; return; }
    const isMine = t.view.turn === t.me;
    $('whose').textContent = isMine ? 'Your turn' : `${t.name(1 - t.me)} is thinking\u2026`;
    $('whose').className = isMine ? 'mine' : '';
    $('say').textContent = isMine ? game.say(t) : '';
  }

  /* For those who listen: what the other player did. */
  function tellMove(by) {
    const last = by === t.me ? null : game.marks(t).find((m) => m.kind === 'last');
    if (!last) return;
    const d = flip(last.cell);
    heard.textContent = `${t.name(by)} moved. Row ${Math.floor(d / t.n) + 1}, column ${(d % t.n) + 1}: ${game.describe(t, last.cell)}.`;
  }

  /* ---- fingers, mouse and keys */
  const cellFrom = ({ r, c }) => flip(r * t.n + c);
  /* The cell under a finger, or the nearest one that can be tapped. */
  function cellAt(e) {
    const spot = board.cellAt(e, { isClamped: false });
    if (!spot) return null;
    const under = cellFrom(spot);
    if (game.can(t, under)) return under;
    const size = Math.abs(field.pointOf(0, 1).x - field.pointOf(0, 0).x), near = [];
    for (let r = Math.max(0, spot.r - 1); r <= Math.min(t.n - 1, spot.r + 1); r++) for (let c = Math.max(0, spot.c - 1); c <= Math.min(t.n - 1, spot.c + 1); c++) {
      const cell = cellFrom({ r, c }), { x, y } = field.pointOf(r, c), far = Math.hypot(x - e.clientX, y - e.clientY) / size;
      if (far < NEAR && game.can(t, cell)) near.push({ cell, far });
    }
    return near.length ? near.reduce((a, b) => (b.far < a.far ? b : a)).cell : under;
  }
  function aim(cell) {
    if (cell === aimed) return;
    aimed = cell !== null && game.can(t, cell) ? cell : null;
    game.aim?.(t, aimed);
    drawMarks();
  }
  function tap(cell) {
    if (!t.isMine()) return;
    if (!game.can(t, cell)) { sound.play('no'); $('say').textContent = game.no?.(t, cell) ?? game.say(t); return; }
    cursor = cell;
    const move = game.tap(t, cell);
    if (move) { isSent = true; table.play(move); } else sound.play('lift');
    refresh();
  }
  function letGo() { held = null; aim(null); }
  field.addEventListener('pointerdown', (e) => {
    usesKeys = false;
    if (e.button || !t.isMine()) return;
    try { field.setPointerCapture(e.pointerId); } catch { /* the finger is already gone */ }
    held = cellAt(e);
    if (held === null) return;
    if (game.isPiece?.(t, held)) { tap(held); return; }
    aim(held);
  });
  field.addEventListener('pointermove', (e) => { if (held !== null && t.isMine()) { const cell = cellAt(e); if (cell !== held || aimed !== null) aim(cell); } });
  field.addEventListener('pointerup', (e) => {
    if (held === null) return;
    const cell = cellAt(e), from = held, wasPiece = game.isPiece?.(t, from);
    letGo();
    if (cell === null || (wasPiece && (cell === from || !game.can(t, cell)))) return;
    tap(cell);
  });
  field.addEventListener('pointercancel', letGo);
  field.addEventListener('keydown', (e) => {
    if (!isOn) return;
    const step = STEP[e.key], d = flip(cursor), keep = (v) => Math.max(0, Math.min(t.n - 1, v));
    usesKeys = true;
    if (step) {
      cursor = cellFrom({ r: keep(Math.floor(d / t.n) + step[0]), c: keep((d % t.n) + step[1]) });
      drawMarks();
      const at = flip(cursor);
      $('say').textContent = `Row ${Math.floor(at / t.n) + 1}, column ${(at % t.n) + 1}: ${game.describe(t, cursor)}${t.isMine() && game.can(t, cursor) ? ', can be chosen' : ''}.`;
    } else if (e.key === ' ' || e.key === 'Enter') tap(cursor);
    else if (e.key === 'Escape') { game.reset?.(t); refresh(); } else return;
    e.preventDefault();
  });
  for (const type of ['focus', 'blur']) field.addEventListener(type, () => t.view && drawMarks());

  function build() {
    marks = []; aimed = held = null; wasNarrow = isNarrow(); wasTall = board.isTall;
    board.setSize(t.n);
    game.build(t);
  }
  /* A new drawing ends every movement. When the board was still turning into place, it starts that again: it would stay crooked. */
  function drawAgain() {
    const isTurning = board.world.rotation.y !== 0;
    game.reset?.(t); build();
    if (isTurning) board.intro();
  }
  /* A phone that was turned round gets its figures drawn again. */
  new ResizeObserver(() => { if (t.view && !busy && (isNarrow() !== wasNarrow || board.isTall !== wasTall)) { drawAgain(); refresh(); } }).observe(field);

  /* What happens is shown one after the other, also when it arrives faster than that. */
  function queue(job) {
    const mine = epoch;
    busy += 1;
    jobs = jobs.then(async () => { if (mine !== epoch) return; try { await job(); } catch (error) { console.error(error); if (mine === epoch) drawAgain(); } finally { if (mine === epoch) busy -= 1; } });
    return jobs.then(() => { if (mine === epoch) refresh(); });
  }
  field.inspect = () => ({ view: t.view, me: t.me, isMine: t.isMine(), isLevel: board.world.rotation.y === 0 });
  field.pointAt = (cell) => { const d = flip(cell); return field.pointOf(Math.floor(d / t.n), d % t.n); };

  heard = document.body.appendChild(make('p', 'heard'));
  heard.setAttribute('role', 'status');
  table = await connect(rules, {
    start({ view, me, players, round, rounds }) {
      epoch += 1; busy = 0; jobs = Promise.resolve();
      Object.assign(t, { view, me, n: game.size?.(view) ?? view.n, isOver: false });
      names = players; isOn = true; isSent = false; wasMine = view.turn === me;
      cursor = flip(Math.floor(t.n / 2) * t.n + Math.floor(t.n / 2));
      shownScore.length = 0;
      game.reset?.(t);
      build(); refresh();
      board.intro();
      sound.play('begin');
      if (rounds > 1) $('say').textContent = `Game ${round + 1}. ${$('say').textContent}`;
      field.focus({ preventScroll: true });
    },
    /* isAgain: the line was lost for a while, and this is how things stand now. */
    update({ view, by, players, isAgain }) {
      if (players) names = players;
      queue(async () => {
        const before = t.view;
        const isSame = JSON.stringify(view) === JSON.stringify(before);
        t.view = view; isSent = false;
        if (isAgain) { if (!isSame) drawAgain(); wasMine = isOn && view.turn === t.me; return; }
        letGo(); drawMarks();
        // Whoever has moved sees at once that it is the other player's turn.
        if (isOn && by === t.me && view.turn !== t.me) { drawSides(); drawButtons(); drawWords(); }
        await game.show(t, before, by);
        tellMove(by);
        const isMine = isOn && view.turn === t.me;
        if (isMine && !wasMine) sound.play('turn');
        wasMine = isMine;
      });
    },
    refused({ error }) {
      isSent = false;
      game.reset?.(t);
      refresh();
      $('say').textContent = `Not accepted: ${error}.`;
      sound.play('no');
    },
    end({ result, isLast }) {
      isOn = false;
      queue(async () => {
        t.isOver = true;
        const won = result.winner === t.me;
        $('whose').textContent = won ? 'You win!' : 'You lose';
        $('whose').className = won ? 'mine' : '';
        $('say').textContent = `${result.reason === 'resigned' ? 'The match is over.' : game.over(t, result, won)}${isLast ? '' : ' The next game starts in a moment.'}`;
        sound.play(won ? 'win' : 'lose');
        if (won && !isCalm()) board.celebrate();
      });
    },
  });
}
