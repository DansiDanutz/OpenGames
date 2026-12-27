export const W = 17;
export const H = 13;
export const CELLS = W * H;
export const SLOTS = 6;
export const TICK_RATE = 30;
export const DT = 1 / TICK_RATE;

export const FLOOR = 0;
export const WALL = 1;
export const CRATE = 2;

export const ITEM = Object.freeze({ NONE: 0, NUT: 1, CHILI: 2, SKATES: 3, MITTEN: 4, HAT: 5 });
/** Item odds when a crate breaks; the remainder drops nothing. */
export const ITEM_TABLE = Object.freeze([
  [ITEM.NUT, 0.14], [ITEM.CHILI, 0.14], [ITEM.SKATES, 0.09], [ITEM.MITTEN, 0.05], [ITEM.HAT, 0.04],
]);

export const FUSE = 2.4;
export const BLAST_TIME = 0.45;
export const CHAIN_DELAY = 0.06;
export const BASE_SPEED = 3.9;
export const SPEED_STEP = 0.4;
export const GLOW_BOOST = 1.14;
export const KICK_SPEED = 8;
export const MAX_NUTS = 6;
export const MAX_RANGE = 8;
export const MAX_SKATES = 5;
export const SHIELD_GRACE = 1.4;

export const FROST_START = 90;
export const FROST_STEP = 12;
export const FROST_RINGS = 4;
export const FROST_LIMIT = 2;
export const ROUND_TIME = 150;

/** Direction codes sent over the wire: none, up, right, down, left. */
export const DIRS = Object.freeze([[0, 0], [0, -1], [1, 0], [0, 1], [-1, 0]]);

export const PALETTE = Object.freeze(['#ffb02e', '#ff5548', '#35e0a1', '#46b4ff', '#ae78ff', '#ff7cc8']);

export const idx = (x, y) => y * W + x;
export const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
export const ringOf = (x, y) => Math.min(x, y, W - 1 - x, H - 1 - y);
/** Number of outer rings already swallowed by the blizzard at time t. */
export const frostRings = (t) =>
  t < FROST_START ? 0 : Math.min(FROST_RINGS, 1 + Math.floor((t - FROST_START) / FROST_STEP));
