/* Live rooms: everything the match server needs of them. */
import { createCatalogue } from './games.js';
import { Hub } from './hub.js';
import { createLivePages } from './pages.js';

/* games: from readLibrary. */
export async function createLive({ games, log = console, roomOptions = {}, joinMs, now }) {
  const catalogue = await createCatalogue(games);
  const hub = new Hub({ catalogue, log, roomOptions, joinMs, now });
  return { catalogue, pages: createLivePages({ games, catalogue, gameOf: (code) => hub.rooms.get(code)?.kind.id ?? null }), hub };
}
