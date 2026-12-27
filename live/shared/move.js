import { DIRS, FLOOR, BASE_SPEED, SPEED_STEP, GLOW_BOOST, idx, inside } from './config.js';

const CORNER_REACH = 0.12;

export const speedOf = (skates, onOwnGlow) =>
  (BASE_SPEED + skates * SPEED_STEP) * (onOwnGlow ? GLOW_BOOST : 1);

export const isBlocked = (grid, nuts, x, y) =>
  !inside(x, y) || grid[idx(x, y)] !== FLOOR ||
  nuts.some((n) => Math.round(n.x) === x && Math.round(n.y) === y);

const toward = (value, target, amount) =>
  Math.abs(target - value) <= amount ? target : value + Math.sign(target - value) * amount;

/**
 * Lane-based movement shared by server and client prediction.
 * Works on (along, across) axes so both directions use the same code.
 */
export function movePos(pos, dir, dist, blocked) {
  const [dx, dy] = DIRS[dir];
  if (!dx && !dy) return { x: pos.x, y: pos.y };
  const horizontal = dx !== 0;
  const sign = horizontal ? dx : dy;
  const along = horizontal ? pos.x : pos.y;
  const across = horizontal ? pos.y : pos.x;
  const isBlockedAt = (a, c) => (horizontal ? blocked(a, c) : blocked(c, a));
  const result = (a, c) => (horizontal ? { x: a, y: c } : { x: c, y: a });

  const cellA = Math.round(along);
  const cellC = Math.round(across);
  const offset = across - cellC;

  if (!isBlockedAt(cellA + sign, cellC)) {
    const aligned = toward(across, cellC, dist);
    const left = dist - Math.abs(aligned - across);
    return result(along + sign * left, aligned);
  }
  if ((cellA - along) * sign > 0) return result(toward(along, cellA, dist), across);

  // Blocked and leaning towards a neighbouring lane that is open: slide round the corner.
  const lean = Math.sign(offset);
  if (Math.abs(offset) > CORNER_REACH && !isBlockedAt(cellA, cellC + lean) && !isBlockedAt(cellA + sign, cellC + lean)) {
    return result(along, toward(across, cellC + lean, dist));
  }
  return result(along, across);
}
