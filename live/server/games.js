/* The games a live room can play. All but Hot Chestnuts use the rules and the pages of games/. */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ARENA, DEFAULT_GAME } from './arena.js';
import { DuelGame } from './duel.js';
import { RaceGame } from './race.js';
import { fleetReferee } from './fleet-referee.js';
import { frogReferee } from './frog-referee.js';

export { DEFAULT_GAME, describe } from './arena.js';
const race = () => (rules) => ({ kind: 'race', humans: 4, bots: 2, maxBots: 5, minPlayers: 1, countdown: 0, create: (setup) => new RaceGame({ ...setup, rules }) });
const duel = (createReferee) => (rules, referee = createReferee?.(rules)) => ({ kind: 'duel', humans: 4, bots: 1, maxBots: 1, minPlayers: 2, countdown: 0, create: (setup) => new DuelGame({ ...setup, rules, referee }) });
const PLAYS = {
  shikaku: race(), avioane: duel(fleetReferee), 'frog-bluff': duel(frogReferee), gemhold: duel(),
  'thin-ice': duel(), supernova: duel(), flipside: duel(), starfall: duel(), tintar: duel(), checkers: duel(),
};

export const isHosted = (id) => Object.hasOwn(PLAYS, id);
/* library: the approved games, from readLibrary. Only those can be played here, and no rules run before that. */
export async function createCatalogue(library) {
  const own = [DEFAULT_GAME, ARENA];
  const others = library.filter((g) => isHosted(g.id)).map(async ({ id, name, options, howto, dir, rules }) => {
    const play = PLAYS[id](await import(pathToFileURL(path.join(dir, rules)).href));
    return [id, { id, name, options, howto, ...play }];
  });
  return new Map([own, ...await Promise.all(others)]);
}
