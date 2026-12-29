/* The arena as a game of a room. No imports of Node here or in what this uses: without internet it runs in the browser. */
import { ChestnutGame } from './chestnuts.js';

export const DEFAULT_GAME = 'chestnuts';
export const ARENA = { id: DEFAULT_GAME, name: 'POC! Hot Chestnuts', options: [], kind: 'arena', humans: 4, bots: 2, maxBots: 5, minPlayers: 2, countdown: 3.4, create: (setup) => new ChestnutGame(setup) };
export const usualOptions = (game) => Object.fromEntries(game.options.map((o) => [o.id, o.default]));
export const describe = (catalogue) => [...catalogue.values()].map(({ id, name, kind, options, maxBots }) => ({ id, name, kind, options, maxBots }));
