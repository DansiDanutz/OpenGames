/* A game without internet. Browsers do not give saved files to a locked frame, so the app sends the whole game as one
   page, and it runs here, locked as always: no origin, no network. This page only passes messages on. */
(() => {
  let game = null;
  addEventListener('message', ({ source, origin, data }) => {
    if (game && source === game.contentWindow) { parent.postMessage(data, location.origin); return; }
    if (source !== parent || origin !== location.origin) return;
    if (game) { game.contentWindow?.postMessage(data, '*'); return; }
    let loads = 0;
    game = document.createElement('iframe');
    game.setAttribute('sandbox', 'allow-scripts');
    game.title = 'Game';
    game.name = name;                                    // the language
    game.srcdoc = data;
    // A frame that loads a second time tried to go somewhere else.
    game.onload = () => { if (++loads > 1) game.remove(); };
    document.body.append(game);
  });
})();
