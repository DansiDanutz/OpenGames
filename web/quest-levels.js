/* Shikaku Quest: the levels, the board of the day, and what a solved board is worth. No page and no storage in here.
   The worlds, their order and the scoring come from Shikaku: Puzzle Quest by DansiDanutz. */
import { createRandom, fingerprint } from '../kit/engine.js';

export const WORLDS = ['Zen Garden', 'Crystal Caves', 'Sky Citadel', 'Ember Forge', 'Tide Pools', 'Aurora Peaks', 'Clockwork City', 'Mirage Dunes', 'Frost Hollow', 'Neon Grid', 'Starfall Reach', 'Obsidian Throne'];
export const LEVELS_EACH = 9;
/* The more ways there are to solve a board, the easier it is: easy has 6 or more, expert has one. */
export const TIERS = { easy: { name: 'Easy', min: 6, max: Infinity }, medium: { name: 'Medium', min: 3, max: 5 }, hard: { name: 'Hard', min: 2, max: 2 }, expert: { name: 'Expert', min: 1, max: 1 } };
const [E, M, H, X] = Object.keys(TIERS);
/* The smallest and the largest board of a world, and how hard its first, middle and last three boards are. */
const PLAN = [[4, 4, E, E, M], [4, 5, E, M, M], [5, 5, M, M, H], [5, 6, M, H, H], [6, 6, M, H, X], [6, 7, H, H, X], [7, 7, H, X, X], [7, 8, H, X, X], [8, 8, H, X, X], [8, 9, H, X, X], [9, 9, H, X, X], [9, 9, X, X, X]];

export const LEVELS = PLAN.flatMap(([from, to, ...tiers], world) => Array.from({ length: LEVELS_EACH }, (_, i) => {
  const size = from + Math.round((to - from) * (i / (LEVELS_EACH - 1))), tier = tiers[Math.floor(i / 3)];
  return { world, number: i + 1, size, tier, worth: Number((1 + (size - 4) * 0.45 + Object.keys(TIERS).indexOf(tier) * 0.5 + world * 0.12).toFixed(2)) };
}));

/* A board as one line of text, a digit or a letter for each cell. */
export const pack = (puzzle) => puzzle.flat().map((v) => v.toString(36)).join('');
export function unpack(text) {
  const n = Math.sqrt(text.length);
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => parseInt(text[r * n + c], 36)));
}

export const randomOf = (text) => createRandom(fingerprint(text).repeat(4));

/* ---- the board of the day: the same for everyone, by the calendar of the player */
const two = (v) => String(v).padStart(2, '0');
export const dayOf = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
export function daily(day, generate) {
  const size = 5 + (((daysBetween('2026-01-01', day) % 3) + 3) % 3);
  return { size, worth: 1.5, puzzle: generate(randomOf(`shikaku-quest ${day}`), size) };
}
/* How many days in a row, when `day` is today. A streak lives until the end of the day after its last board. */
export const streakOn = ({ last, streak } = {}, day) => (last && [0, 1].includes(daysBetween(last, day)) ? streak : 0);
export function addDaily(kept = {}, day) {
  if (kept.last && daysBetween(kept.last, day) <= 0) return kept;    // done already, or the clock went back
  const streak = streakOn(kept, day) + 1;
  return { last: day, streak, best: Math.max(kept.best ?? 0, streak) };
}

/* ---- the score of a board, which is not the points of the whole site (app/shell/progress.js) */
const HINT = 100, TRY = 15, SECONDS_PER_CELL = 6;
export function score({ size, worth, seconds, moves, blocks, hints }) {
  const base = Math.round(500 * worth), time = Math.round(Math.max(0, 300 * (1 - seconds / (size * size * SECONDS_PER_CELL))) * worth);
  const care = Math.round(Math.max(0, 150 - Math.max(0, moves - blocks) * TRY) * worth), hint = Math.round(hints * HINT * worth);
  const total = Math.max(Math.round(100 * worth), base + time + care - hint);
  return { base, time, care, hint, total, stars: total >= 780 * worth ? 3 : total >= 600 * worth ? 2 : 1 };
}
/* The best of what was there and what is new, each on its own: a fast try may have fewer points. */
export const better = (had, now) => (had ? { points: Math.max(had.points, now.points), stars: Math.max(had.stars, now.stars), seconds: Math.min(had.seconds, now.seconds) } : now);
