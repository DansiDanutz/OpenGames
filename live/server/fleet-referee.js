/* In a live room the server holds both fleets of Avioane & Bărcuțe. It answers every shot itself, so nobody can
   cheat, wait for the other player's phone, or lose a hidden fleet by reloading the page. */
export const fleetReferee = (rules) => ({
  /** A page sends its fleet with the seal; the seal has to fit. */
  receive(state, move, notes) {
    if (move.type === 'shoot') return { move };
    if (move.type !== 'commit') throw new Error('the server answers for you');
    const { fleet, salt, hash } = move;
    if (typeof salt !== 'string' || !/^[0-9a-f]{16,64}$/.test(salt) || !rules.isFleet(state.n, fleet)) throw new Error('that is not a fleet');
    if (rules.seal(fleet, salt) !== hash) throw new Error('the fleet does not fit its seal');
    const own = fleet.map(({ kind, r, c, dir }) => ({ kind, r, c, dir }));
    return { move: { type: 'commit', hash }, notes: { ...notes, fleet: own, salt } };
  },
  fromBot: (move, notes) => (move.type === 'commit' ? { ...move, fleet: notes.fleet, salt: notes.salt } : move),
  reply(state, notes) {
    if (state.phase === 'reveal') return { seat: state.claim, move: { type: 'reveal', fleet: notes[state.claim].fleet, salt: notes[state.claim].salt } };
    if (state.phase !== 'play' || state.shot === null) return null;
    const seat = 1 - state.turn;
    return { seat, move: { type: 'answer', ...rules.answer(state, notes[seat].fleet, state.log[seat], state.shot) } };
  },
  view: (view, notes) => (view.seals.includes(null) && !notes.fleet ? view : { ...view, mine: notes.fleet ?? null }),
});
