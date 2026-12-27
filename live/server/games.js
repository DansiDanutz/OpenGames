/* The games a live room can play. Shikaku, Gemhold and Avioane & Bărcuțe use the rules and the pages of games/. */
import * as avioane from '../../games/avioane/rules.js';
import * as gemhold from '../../games/gemhold/rules.js';
import * as shikaku from '../../games/shikaku/rules.js';
import { ChestnutGame } from './chestnuts.js';
import { DuelGame } from './duel.js';
import { RaceGame } from './race.js';
import { fleetReferee } from './fleet-referee.js';

export const DEFAULT_GAME = 'chestnuts';
const race = (rules) => ({ kind: 'race', humans: 4, bots: 2, maxBots: 5, minPlayers: 1, countdown: 0, create: (setup) => new RaceGame({ ...setup, rules }) });
const duel = (rules, referee) => ({ kind: 'duel', humans: 4, bots: 1, maxBots: 1, minPlayers: 2, countdown: 0, create: (setup) => new DuelGame({ ...setup, rules, referee }) });
const PLAYS = {
  chestnuts: { kind: 'arena', humans: 4, bots: 2, maxBots: 5, minPlayers: 2, countdown: 3.4, create: (setup) => new ChestnutGame(setup) },
  shikaku: race(shikaku), avioane: duel(avioane, fleetReferee(avioane)), gemhold: duel(gemhold),
};

/* library: the approved games, from readLibrary. Only those can be played here. */
export function createCatalogue(library) {
  const own = { id: DEFAULT_GAME, name: 'POC! Hot Chestnuts', options: [] };
  return new Map([own, ...library.filter((g) => Object.hasOwn(PLAYS, g.id))].map(({ id, name, options }) => [id, { id, name, options, ...PLAYS[id] }]));
}
export const usualOptions = (game) => Object.fromEntries(game.options.map((o) => [o.id, o.default]));
export const describe = (catalogue) => [...catalogue.values()].map(({ id, name, kind, options, maxBots }) => ({ id, name, kind, options, maxBots }));
