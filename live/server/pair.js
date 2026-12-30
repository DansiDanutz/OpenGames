/** Who plays next: the last winner stays, then whoever has waited longest. */
export function choosePair({ active, isHuman, lastPlayed, winner, round }) {
  const slots = active.flatMap((on, slot) => (on ? [slot] : []));
  const rank = (slot) => [isHuman(slot) ? 0 : 1, slot === winner ? 0 : 1, lastPlayed[slot], slot];
  const compare = (a, b) => rank(a).map((v, i) => v - rank(b)[i]).find(Boolean) ?? 0;
  const pair = slots.toSorted(compare).slice(0, 2).toSorted((a, b) => a - b);
  return round % 2 ? pair : pair.toReversed();
}
