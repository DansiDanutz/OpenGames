/* How the arena is told in few bytes. */
const round3 = (n) => Math.round(n * 1000) / 1000;

export const packPlayer = (p, ack) => [
  round3(p.x), round3(p.y), p.dir, p.moving ? 1 : 0, p.alive ? 1 : 0,
  (p.mitten ? 1 : 0) | (p.hat ? 2 : 0) | (p.grace > 0 ? 4 : 0),
  round3(p.cold), p.nuts, p.range, p.skates, p.kills, ack,
];

export const packNut = (n) => [n.id, round3(n.x), round3(n.y), round3(n.fuse), n.owner, n.range];

/** Cells whose content changed between two ticks. */
export function diffCells(before, after) {
  const cells = [];
  for (let i = 0; i < after.grid.length; i++) {
    if (before.grid[i] !== after.grid[i] || before.items[i] !== after.items[i] || before.glow[i] !== after.glow[i]) {
      cells.push([i, after.grid[i], after.items[i], after.glow[i]]);
    }
  }
  return cells;
}
