/* Live rooms: everything the match server needs of them. */
import { createCatalogue } from './games.js';
import { Hub } from './hub.js';
import { createLivePages } from './pages.js';

/* games: from readLibrary. ranks: `live` of a leaderboard, or null when nothing counts here. */
export async function createLive({ games, ranks = null, log = console, roomOptions = {}, joinMs, now }) {
  const catalogue = await createCatalogue(games);
  const hub = new Hub({ catalogue, log, roomOptions, ranks, joinMs, now });
  return { catalogue, pages: createLivePages({ games, catalogue, isRanked: Boolean(ranks), gameOf: (code) => hub.rooms.get(code)?.kind.id ?? null }), hub };
}
