// SPDX-License-Identifier: MIT
/* Takes the place of /kit/ui.js for a game's page in a live room: the same `connect`, but the server plays the
   rules and sends what this player may see. */
import { setSound } from '/kit/sound.js';

export async function connect(rules, page) {
  const app = globalThis.opengames;
  if (!app) throw new Error('open this game in OpenGames');
  let now = null;
  const show = (message) => { now = { ...now, ...message }; return now; };
  const handlers = {
    start: (message) => page.start({ round: 0, rounds: 1, score: [0, 0], ...show(message) }),
    view: ({ isAgain = false, ...message }) => { if (now) page.update({ ...show(message), isAgain }); },
    refused: (message) => { if (now) page.refused?.(show(message)); },
    end({ view, winner, reason }) {
      if (!now) return;
      page.end({ ...show({ view }), result: { winner, reason }, isLast: false });
      now = null;
    },
    sound: ({ on }) => setSound(on !== false),
  };
  app.onMessage((message) => { if (Object.hasOwn(handlers, message?.t ?? '')) handlers[message.t](message); });
  app.send({ t: 'ready' });
  return { play: (move) => app.send({ t: 'move', move }) };
}
