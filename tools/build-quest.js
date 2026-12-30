/* Makes the boards of Shikaku Quest (web/quest-boards.js): node tools/build-quest.js
   Each level has one board, so a best time means something. A board is kept when it has as many solutions as its tier asks for. */
import fs from 'node:fs';
import path from 'node:path';
import { generate, isRight } from '../games/shikaku/rules.js';
import { LEVELS, TIERS, pack, randomOf } from '../web/quest-levels.js';

/* How many ways there are to solve a board. Stops at `most`. */
export function countSolutions(puzzle, most) {
  const n = puzzle.length, near = Array.from({ length: n * n }, () => []);
  puzzle.forEach((row, r) => row.forEach((v, c) => {
    for (let h = 1; v && h <= v; h++) {
      const w = v / h;
      if (!Number.isInteger(w)) continue;
      for (let r0 = Math.max(0, r - h + 1); r0 <= r && r0 + h <= n; r0++) for (let c0 = Math.max(0, c - w + 1); c0 <= c && c0 + w <= n; c0++) {
        const rect = { r0, c0, r1: r0 + h - 1, c1: c0 + w - 1 };
        if (!isRight(puzzle, rect)) continue;
        let mask = 0n;
        for (let i = r0; i < r0 + h; i++) for (let j = c0; j < c0 + w; j++) mask |= 1n << BigInt(i * n + j);
        for (let i = r0; i < r0 + h; i++) for (let j = c0; j < c0 + w; j++) near[i * n + j].push(mask);
      }
    }
  }));
  const all = (1n << BigInt(n * n)) - 1n;
  let found = 0;
  /* Fills the cell that the fewest blocks can cover. */
  const go = (used) => {
    if (used === all) { found += 1; return; }
    let best = null;
    for (let i = 0; i < n * n; i++) {
      if ((used >> BigInt(i)) & 1n) continue;
      const fits = near[i].filter((mask) => !(mask & used));
      if (!best || fits.length < best.length) best = fits;
      if (best.length < 2) break;
    }
    for (const mask of best) { go(used | mask); if (found >= most) return; }
  };
  go(0n);
  return found;
}
/* Small blocks only fill holes: too many of them make a dull board. */
const isLively = (puzzle) => { const ones = puzzle.flat().filter((v) => v === 1).length; return ones <= puzzle.length / 2; };

if (import.meta.main) {
  const made = new Set();
  const boards = LEVELS.map(({ size, tier }, i) => {
    const random = randomOf(`quest ${i}`), { min, max } = TIERS[tier];
    for (;;) {
      const puzzle = generate(random, size, size > 7 ? 'hard' : 'easy'), text = pack(puzzle);
      if (made.has(text) || !isLively(puzzle)) continue;
      const n = countSolutions(puzzle, max === Infinity ? min : max + 1);
      if (n < min || n > max) continue;
      made.add(text);
      return text;
    }
  });
  fs.writeFileSync(path.join(import.meta.dirname, '../web/quest-boards.js'), `/* Made by tools/build-quest.js: the board of each level, in the order of LEVELS. */\nexport const BOARDS = [\n${boards.map((b) => `  '${b}',`).join('\n')}\n];\n`);
}
