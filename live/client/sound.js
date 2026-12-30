// SPDX-License-Identifier: MIT
/* Takes the place of /kit/sound.js for a game's page in a live room. A phone keeps a frame silent until it is tapped,
   and an iPhone does not count a drag; so the page around it, which was tapped to enter the room, makes the sound. */
export const play = (name, pan = 0) => globalThis.opengames.send({ t: 'play', name, pan });
