import { W, H, FLOOR, WALL, CRATE, idx } from './config.js';

// Each arena is one hand-drawn quarter (centre row/column included), mirrored on both axes.
// S spawn, # obstacle, + crate candidate, . always free
export const ARENAS = Object.freeze([
  { id: 'piata', name: 'Market Square', wall: 'stone', quarter: [
    'S..++.+.S',
    '.#.+#+++.',
    '..+++.#++',
    '+#+#++++#',
    '+++++#+++',
    '#+#+++++.',
    '++++#++.#'] },
  { id: 'brazi', name: 'Among the Pines', wall: 'pine', quarter: [
    'S.+++.+.S',
    '..#++#++.',
    '.+.#+++#+',
    '+#++.+#++',
    '++#+++++#',
    '+++#.#+++',
    '#+++++.+.'] },
  { id: 'casute', name: 'The Stalls', wall: 'cabin', quarter: [
    'S.++#++.S',
    '.##+++#+.',
    '..#+#++++',
    '+++++++##',
    '+#+##+.++',
    '++++++.#+',
    '##+#++..#'] },
]);

const CRATE_DENSITY = 0.8;

export function buildArena(index, random) {
  const { quarter } = ARENAS[index % ARENAS.length];
  const grid = new Uint8Array(W * H);
  const corners = [];
  const middles = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const mark = quarter[Math.min(y, H - 1 - y)][Math.min(x, W - 1 - x)];
      if (mark === '#') grid[idx(x, y)] = WALL;
      else if (mark === '+') grid[idx(x, y)] = random() < CRATE_DENSITY ? CRATE : FLOOR;
      else if (mark === 'S') (x === (W - 1) / 2 ? middles : corners).push([x, y]);
    }
  }
  // Opposite corners first so two players start far apart.
  const [a, b, c, d] = corners;
  return { grid, spawns: [a, d, b, c, ...middles] };
}
