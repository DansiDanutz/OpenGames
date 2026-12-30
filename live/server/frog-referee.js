/* In a live room the server keeps what both players chose in Frog Bluff and opens it when both have chosen. So nobody
   can hold a choice back, and a page that is reloaded, or a phone that goes away, does not stop the round. */
export const frogReferee = (rules) => ({
  /** A page sends its choice with the seal; the choice has to be allowed and the seal has to fit. */
  receive(state, move, notes) {
    if (move.type !== 'seal') throw new Error('the server answers for you');
    const { hash, to, tongue, salt } = move, player = state.turn;
    if (typeof salt !== 'string' || !/^[0-9a-f]{32}$/.test(salt)) throw new Error('that is not a seal');
    if (!rules.leaps(state, player).includes(to) || !rules.targets(state, player, to).includes(tongue)) throw new Error('your frog cannot do that');
    if (rules.seal(state, player, { to, tongue, salt }) !== hash) throw new Error('your choice does not fit its seal');
    return { move: { type: 'seal', hash }, notes: { ...notes, chosen: { hash, choice: { to, tongue, salt } } } };
  },
  fromBot: (move, notes) => ({ ...move, ...notes.sealed[move.hash] }),
  reply(state, notes) {
    if (state.seals.includes(null)) return null;
    const seat = state.open.indexOf(null);
    return { seat, move: { type: 'reveal', ...notes[seat].chosen.choice } };
  },
  /** Only its own player gets a choice back. */
  view: (view, { chosen }) => (chosen && view.seals.includes(chosen.hash) ? { ...view, mine: chosen.choice } : view),
});
