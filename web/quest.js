/* Shikaku Quest: one player, 108 boards, one new board a day and boards without end. What is solved stays in this browser.
   The rules and the look are those of games/shikaku; this page is not a game of the library, because nobody else plays. */
import { cells, generate, isRight, isSolved, solve } from '/table/shikaku/rules.js';
import * as sound from '/kit/sound.js';
import { whatsappUrl } from '/app/shell/invite.js';
import { earn } from '/app/shell/points.js';
import { tell } from '/app/shell/progress.js';
import { guardBack } from '/web/back.js';
import { BOARDS } from '/web/quest-boards.js';
import { LEVELS, TIERS, WORLDS, addDaily, better, daily, dayOf, score, streakOn, unpack } from '/web/quest-levels.js';

const $ = (id) => document.getElementById(id), KEY = 'opengames.quest';
const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const clock = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const starsOf = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);
function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/* ---- what is kept */
function load() {
  try { const kept = JSON.parse(localStorage.getItem(KEY)); return { levels: {}, daily: {}, isLoud: true, ...kept }; } catch { return { levels: {}, daily: {}, isLoud: true }; }
}
const kept = load();
let library = [];                                       // the games of the site, for the missions of the day
fetch('/web/games.json').then((r) => r.json()).then(({ games }) => { library = games; }).catch(() => {});
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* a private window: this visit only */ } };

/* ---- the map */
const nextLevel = (from = 0) => { const open = LEVELS.findIndex((_, i) => i >= from && !kept.levels[i]); return open >= 0 ? open : LEVELS.findIndex((_, i) => !kept.levels[i]); };
function drawMap() {
  const all = Object.values(kept.levels), next = nextLevel(), day = dayOf(new Date()), streak = streakOn(kept.daily, day), isDone = kept.daily.last === day;
  $('total').textContent = all.length ? `${all.length} of ${LEVELS.length} boards solved, ${all.reduce((sum, x) => sum + x.stars, 0)} stars, a score of ${all.reduce((sum, x) => sum + x.points, 0).toLocaleString('en')}` : '';
  $('dayTitle').textContent = streak > 1 ? `Board of the day: ${streak} days in a row` : 'Board of the day';
  $('dayText').textContent = isDone ? 'Solved. A new one comes tomorrow.' : streak ? 'Solve it today to keep your streak.' : 'The same board for everyone, a new one every day.';
  $('day').textContent = isDone ? 'Play again' : 'Play';
  $('next').textContent = next < 0 ? 'All solved' : all.length ? `Go on: ${WORLDS[LEVELS[next].world]} ${LEVELS[next].number}` : 'Start the quest';
  $('next').disabled = next < 0;
  $('worlds').replaceChildren(...WORLDS.map((name, world) => {
    const section = make('section', 'world'), title = make('h2', '', name), list = make('div', 'levels'), its = LEVELS.map((level, i) => ({ ...level, i })).filter((x) => x.world === world);
    const got = its.reduce((sum, x) => sum + (kept.levels[x.i]?.stars ?? 0), 0);
    title.append(make('span', '', `${got} / ${its.length * 3} ★`));
    list.append(...its.map(({ i, number, size, tier }) => {
      const had = kept.levels[i], button = make('button', `level${had ? ' is-done' : ''}${kept.open?.what.i === i ? ' is-open' : ''}${i === next ? ' is-next' : ''}`);
      button.type = 'button';
      button.setAttribute('aria-label', `${name} ${number}, ${size} by ${size}, ${TIERS[tier].name}${had ? `, solved with ${had.stars} of 3 stars in ${clock(had.seconds)}` : ''}`);
      button.append(make('b', '', number), make('span', '', `${size}×${size}`), had ? make('span', 'got', '★'.repeat(had.stars)) : make('span', '', TIERS[tier].name));
      button.onclick = () => openLevel(i);
      return button;
    }));
    section.append(title, list);
    return section;
  }));
}
function show(id) { for (const screen of ['map', 'play']) $(screen).hidden = screen !== id; screenChanged(); }
const screenChanged = guardBack({ isInside: () => !$('play').hidden, back: () => goHome() });
function goHome() { if (isPlaying) keepBoard(); isPlaying = false; $('won').close(); drawMap(); show('map'); }

/* ---- the board */
const board = $('board'), shown = new Map();              // key -> element of a rectangle
let now = null, puzzle = [], rects = [], isPlaying = false, from = null, at = { r: 0, c: 0 }, marks = [], moves = 0, hints = 0, seconds = 0, solution = null;
const PANES = ['#39e6ff', '#b48cff', '#4dffa1', '#ffcf4d', '#5b9dff', '#ff8fd8'];
const key = (x) => [x.r0, x.c0, x.r1, x.c1].join();
const box = (a, b) => ({ r0: Math.min(a.r, b.r), c0: Math.min(a.c, b.c), r1: Math.max(a.r, b.r), c1: Math.max(a.c, b.c) });
const overlap = (a, b) => !(a.c1 < b.c0 || a.c0 > b.c1 || a.r1 < b.r0 || a.r0 > b.r1);
const pan = (rect) => ((rect.c0 + rect.c1) / Math.max(1, puzzle.length - 1)) - 1;

function over(className, rect, gap = 0) {
  const part = 100 / puzzle.length, element = make('div', className);
  Object.assign(element.style, { left: `calc(${rect.c0 * part}% + ${gap}px)`, top: `calc(${rect.r0 * part}% + ${gap}px)`, width: `calc(${(rect.c1 - rect.c0 + 1) * part}% - ${gap * 2}px)`, height: `calc(${(rect.r1 - rect.r0 + 1) * part}% - ${gap * 2}px)` });
  return board.appendChild(element);
}
/* The block under the finger, with the number of cells it covers: the finger hides them. */
function preview(rect) { const element = over('preview', rect, 2); element.append(make('b', '', cells(rect).length)); return element; }
function pop(element, delay = 0) { if (!isCalm()) element.animate([{ transform: 'scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, delay, easing: 'cubic-bezier(.2,1.4,.4,1)', fill: 'backwards' }); }
function draw() {
  const there = new Set(rects.map(key));
  for (const [k, element] of shown) if (!there.has(k)) { element.remove(); shown.delete(k); }
  for (const rect of rects) if (!shown.has(key(rect))) {
    const element = over(isRight(puzzle, rect) ? 'rect ok' : 'rect bad', rect, 2);
    element.style.setProperty('--pane', PANES[(rect.r0 * 5 + rect.c0 * 3) % PANES.length]);
    shown.set(key(rect), element); pop(element);
  }
  marks.forEach((x) => x.remove());
  marks = [...(from ? [preview(box(from, at))] : []), ...(isPlaying && board.matches(':focus-visible') ? [over('at', box(at, at), 4)] : [])];
  $('moves').textContent = moves;
  $('left').textContent = puzzle.flat().filter(Boolean).length - rects.filter((x) => isRight(puzzle, x)).length;
  $('time').textContent = clock(seconds);
  if (isPlaying) keepBoard();
  for (const id of ['undo', 'clear']) $(id).disabled = !isPlaying || !rects.length;
  $('hint').disabled = !isPlaying;
}
/* A board that is not finished waits, also after the page was closed. One board waits at a time. */
const nameOf = ({ kind, i, day }) => `${kind} ${i ?? day ?? ''}`;
function keepBoard() { if (moves || hints) { kept.open = { what: now, rects, moves, hints, seconds }; keep(); } }
const waiting = (kind) => (kept.open?.what.kind === kind ? kept.open.what : null);
function begin(what) {
  const was = kept.open && nameOf(kept.open.what) === nameOf(what) ? kept.open : { rects: [], moves: 0, hints: 0, seconds: 0 };
  now = what; puzzle = what.puzzle; ({ rects, moves, hints, seconds } = was); from = null; at = { r: 0, c: 0 }; solution = null; isPlaying = true;
  $('won').close();
  board.replaceChildren(); shown.clear(); board.classList.remove('is-solved');
  $('name').textContent = what.name;
  $('say').textContent = 'Drag to make a rectangle. Tap one to remove it.';
  puzzle.forEach((row, r) => row.forEach((v, c) => {
    const here = { r0: r, c0: c, r1: r, c1: c };
    over('cell', here);
    if (!v) return;
    const number = over('num', here);
    number.textContent = v; number.style.fontSize = `${46 / puzzle.length}cqmin`;
    pop(number, (r + c) * 30);
  }));
  show('play'); draw(); sound.play('begin'); board.focus({ preventScroll: true });
}
function openLevel(i) {
  const { world, number, size, tier, worth } = LEVELS[i];
  begin({ kind: 'level', i, size, worth, puzzle: unpack(BOARDS[i]), name: `${WORLDS[world]} ${number}: ${size}×${size}, ${TIERS[tier].name}` });
}
function openDaily() { const day = dayOf(new Date()), { size, worth, puzzle: made } = daily(day, generate); begin({ kind: 'daily', day, size, worth, puzzle: made, name: `Board of the day: ${size}×${size}` }); }
/* Every third board is larger. */
function openEndless(solved = 0) { const size = Math.min(9, 5 + Math.floor(solved / 3)); begin({ kind: 'endless', solved, size, worth: 1, puzzle: generate(Math.random, size), name: `Endless, board ${solved + 1}: ${size}×${size}` }); }

function add(rect) { rects = [...rects.filter((x) => !overlap(x, rect)), rect]; sound.play(isRight(puzzle, rect) ? 'right' : 'place', pan(rect)); changed(); }
function changed() { draw(); if (isSolved(puzzle, rects)) win(); }
function remove(cell) {
  const rest = rects.filter((x) => !overlap(x, box(cell, cell)));
  if (rest.length === rects.length) return false;
  rects = rest; moves += 1; sound.play('remove'); draw();
  return true;
}
/* Puts one right block on the board, best where nothing has to move for it. */
function hint() {
  solution ??= solve(puzzle);
  const missing = solution.filter((x) => !rects.some((y) => key(x) === key(y)));
  const block = missing.find((x) => !rects.some((y) => overlap(x, y))) ?? missing[0];
  hints += 1; from = null;
  $('say').textContent = `A hint: the block of ${cells(block).length} that starts in row ${block.r0 + 1}, column ${block.c0 + 1}.`;
  add(block);
}
setInterval(() => { if (isPlaying && !document.hidden) { seconds += 1; $('time').textContent = clock(seconds); } }, 1000);

/* ---- the end of a board */
/* A board solved for the first time counts for the points and missions of the site: as a win, or with hints as a draw. */
function showEarned(isNew) {
  const gain = isNew && earn({ game: 'shikaku', outcome: hints ? 'draw' : 'win' }, library), { points, notes } = gain ? tell(gain) : {};
  $('earned').hidden = !gain;
  $('earned').replaceChildren(make('b', '', points), ` ${notes ?? ''}`);
}
function sparks() {
  if (isCalm()) return;
  const { left, top, width } = board.getBoundingClientRect();
  for (let i = 0; i < 50; i++) {
    const spark = $('won').appendChild(make('div', 'spark')), x = (Math.random() - 0.5) * width * 1.3;
    Object.assign(spark.style, { left: `${left + width / 2}px`, top: `${top + width / 2}px`, background: PANES[i % PANES.length] });
    spark.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${x}px,${-width * (0.2 + Math.random() * 0.5)}px) rotate(${x}deg)`, opacity: 1, offset: 0.35, easing: 'ease-in' }, { transform: `translate(${x * 1.3}px,${width * 0.7}px) rotate(${x * 4}deg)`, opacity: 0 }], { duration: 1500 + Math.random() * 900, easing: 'ease-out' }).onfinish = () => spark.remove();
  }
}
function win() {
  isPlaying = false; delete kept.open; board.classList.add('is-solved'); draw(); sound.play('win');
  const got = score({ size: now.size, worth: now.worth, seconds, moves, blocks: rects.length, hints });
  let title = 'Solved', best = `${clock(seconds)}, ${moves} ${moves === 1 ? 'move' : 'moves'}`, onward = 'Next board', isFirst = !now.isCounted;        // endless: once for each board
  now.isCounted = true;
  if (now.kind === 'level') {
    const had = kept.levels[now.i];
    isFirst = !had;
    kept.levels[now.i] = better(had, { points: got.total, stars: got.stars, seconds });
    if (had) best += seconds < had.seconds ? `. A new best time, it was ${clock(had.seconds)}.` : `. Your best time is ${clock(had.seconds)}.`;
    if (nextLevel() < 0) { title = 'The whole quest is solved!'; onward = 'All boards'; }
  } else if (now.kind === 'daily') {
    const before = kept.daily, isNew = before.last !== now.day;
    kept.daily = addDaily(before, now.day);
    isFirst = kept.daily !== before;
    const { streak } = kept.daily;
    if (isNew) title = streak > 1 ? `${streak} days in a row!` : 'Solved. A streak starts here.';
    onward = 'All boards';
  }
  keep();
  showEarned(isFirst);
  $('wonTitle').textContent = title; $('best').textContent = best; $('onward').textContent = onward;
  $('stars').textContent = starsOf(got.stars); $('stars').setAttribute('aria-label', `${got.stars} of 3 stars`); $('stars').setAttribute('role', 'img');
  $('points').replaceChildren(...[['Solved', got.base], ['Fast', got.time], ['No wasted moves', got.care], ...(hints ? [['Hints', -got.hint]] : []), ['Score', got.total]].flatMap(([label, n], i, all) => {
    const className = i === all.length - 1 ? 'sum' : '';
    return [make('dt', className, label), make('dd', className, n.toLocaleString('en'))];
  }));
  now.says = `Shikaku Quest, ${now.name}\n${starsOf(got.stars)} in ${clock(seconds)}${now.kind === 'daily' && kept.daily.streak > 1 ? `, ${kept.daily.streak} days in a row` : ''}\nCan you beat my time? ${location.origin}/quest`;
  setTimeout(() => { if (!isPlaying && !$('play').hidden) { $('won').showModal(); sparks(); } }, isCalm() ? 0 : 450);
}
$('onward').onclick = () => { if (now.kind === 'endless') openEndless(now.solved + 1); else if (now.kind === 'level' && nextLevel() >= 0) openLevel(nextLevel(now.i + 1)); else goHome(); };
$('again').onclick = () => begin(now);
$('tell').onclick = () => open(whatsappUrl(now.says), '_blank', 'noopener,noreferrer');
$('won').addEventListener('cancel', (e) => { e.preventDefault(); goHome(); });
for (const id of ['home', 'leave']) $(id).onclick = goHome;
$('day').onclick = openDaily;
$('next').onclick = () => openLevel(nextLevel());
$('endless').onclick = () => { const what = waiting('endless'); if (what) begin(what); else openEndless(); };
addEventListener('pagehide', () => { if (isPlaying) keepBoard(); });
$('hint').onclick = hint;
$('undo').onclick = () => { rects = rects.slice(0, -1); moves += 1; sound.play('remove'); draw(); };
$('clear').onclick = () => { rects = []; moves += 1; sound.play('remove'); draw(); };
function setSound(isLoud) { kept.isLoud = isLoud; sound.setSound(isLoud); $('sound').textContent = isLoud ? 'Sound on' : 'Sound off'; $('sound').setAttribute('aria-pressed', String(isLoud)); }
$('sound').onclick = () => { setSound(!kept.isLoud); keep(); };

/* ---- hand and keys */
function cellAt(e, isClamped) {
  const { left, top, width } = board.getBoundingClientRect(), n = puzzle.length;
  const r = Math.floor(((e.clientY - top) / width) * n), c = Math.floor(((e.clientX - left) / width) * n);
  if (!isClamped && (r < 0 || c < 0 || r >= n || c >= n)) return null;
  const inside = (v) => Math.max(0, Math.min(n - 1, v));
  return { r: inside(r), c: inside(c) };
}
const place = (rect) => { from = null; moves += 1; add(rect); };
board.addEventListener('pointerdown', (e) => {
  const cell = isPlaying && !e.button ? cellAt(e, false) : null;
  if (!cell) return;
  board.setPointerCapture(e.pointerId);
  from = at = cell; sound.play('lift'); draw();
});
board.addEventListener('pointermove', (e) => { if (!from || !e.buttons) return; const cell = cellAt(e, true); if (cell.r !== at.r || cell.c !== at.c) { at = cell; sound.play('tick'); draw(); } });
board.addEventListener('pointerup', () => {
  if (!from) return;
  const rect = box(from, at), cell = from, isTap = cells(rect).length === 1;
  from = null;
  if (!isTap || !remove(cell)) place(rect);
});
board.addEventListener('pointercancel', () => { from = null; draw(); });
board.addEventListener('keydown', (e) => {
  if (!isPlaying) return;
  const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key], inside = (v) => Math.max(0, Math.min(puzzle.length - 1, v));
  if (step) at = { r: inside(at.r + step[0]), c: inside(at.c + step[1]) };
  else if (e.key === ' ') { if (from) place(box(from, at)); else from = at; } else if (e.key === 'Escape') from = null;
  else if (e.key === 'Backspace' || e.key === 'Delete') remove(at);
  else return;
  e.preventDefault();
  if (!isPlaying) return;
  draw();
  $('say').textContent = `Row ${at.r + 1}, column ${at.c + 1}${puzzle[at.r][at.c] ? `, number ${puzzle[at.r][at.c]}` : ''}.`;
});
for (const type of ['focus', 'blur']) board.addEventListener(type, () => { if (puzzle.length) draw(); });
/* What is on the board and where its cells are, for tests. */
board.inspect = () => ({ puzzle, rects, isPlaying });
board.pointOf = (r, c) => { const { left, top, width } = board.getBoundingClientRect(), part = width / puzzle.length; return { x: left + (c + 0.5) * part, y: top + (r + 0.5) * part }; };

setSound(kept.isLoud);
drawMap(); show('map');
// Later than the page itself, which should not wait for the other games.
if ('serviceWorker' in navigator) setTimeout(() => navigator.serviceWorker.register('/sw.js').catch(() => {}), 4000);
