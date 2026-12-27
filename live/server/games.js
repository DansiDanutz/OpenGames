/* The games a live room can play. All but Hot Chestnuts use the rules and the pages of games/. */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ChestnutGame } from './chestnuts.js';
import { DuelGame } from './duel.js';
import { RaceGame } from './race.js';
import { fleetReferee } from './fleet-referee.js';

export const DEFAULT_GAME = 'chestnuts';
const race = () => (rules) => ({ kind: 'race', humans: 4, bots: 2, maxBots: 5, minPlayers: 1, countdown: 0, create: (setup) => new RaceGame({ ...setup, rules }) });
const duel = (createReferee) => (rules, referee = createReferee?.(rules)) => ({ kind: 'duel', humans: 4, bots: 1, maxBots: 1, minPlayers: 2, countdown: 0, create: (setup) => new DuelGame({ ...setup, rules, referee }) });
const ARENA = { kind: 'arena', humans: 4, bots: 2, maxBots: 5, minPlayers: 2, countdown: 3.4, create: (setup) => new ChestnutGame(setup) };
const PLAYS = {
  shikaku: race(), avioane: duel(fleetReferee), gemhold: duel(),
  'thin-ice': duel(), supernova: duel(), flipside: duel(), starfall: duel(), tintar: duel(), checkers: duel(),
};

export const isHosted = (id) => Object.hasOwn(PLAYS, id);
/* library: the approved games, from readLibrary. Only those can be played here, and no rules run before that. */
export async function createCatalogue(library) {
  const own = [DEFAULT_GAME, { id: DEFAULT_GAME, name: 'POC! Hot Chestnuts', options: [], ...ARENA }];
  const others = library.filter((g) => isHosted(g.id)).map(async ({ id, name, options, dir, rules }) => {
    const play = PLAYS[id](await import(pathToFileURL(path.join(dir, rules)).href));
    return [id, { id, name, options, ...play }];
  });
  return new Map([own, ...await Promise.all(others)]);
}
export const usualOptions = (game) => Object.fromEntries(game.options.map((o) => [o.id, o.default]));
export const describe = (catalogue) => [...catalogue.values()].map(({ id, name, kind, options, maxBots }) => ({ id, name, kind, options, maxBots }));
