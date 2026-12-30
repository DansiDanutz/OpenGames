/* Runs before the page of /play is drawn, while the rest of its code is still on the way. Somebody who taps an invite in a
   chat sees it at once, and not the list of all games first. A tap that comes too early is kept for app/shell/shell.js. */
(() => {
  /* The list of games is what the page waits for next (web/desk.js), so it is asked for now.
     When nothing comes back, desk.js asks again. */
  globalThis.gamesSoon = fetch('/web/games.json', { signal: AbortSignal.timeout(8000), credentials: 'omit', redirect: 'error' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const game = /^\/play\/([a-z0-9-]{1,40})$/.exec(location.pathname)?.[1], [first] = new URLSearchParams(location.hash.slice(1));
  if (!game || first?.[0] !== game || !/^[A-HJ-NP-Z2-9]{8}$/.test(first[1])) return;
  document.documentElement.classList.add('is-invite');   // web.css hides the list until the invite stands there
  document.addEventListener('readystatechange', () => {
    const $ = (id) => document.getElementById(id), yes = $('invitedYes');
    $('library').hidden = true;
    $('invited').hidden = false;
    document.body.dataset.screen = 'invited';
    document.documentElement.classList.remove('is-invite');
    yes.onclick = () => { globalThis.isEarlyYes = yes.disabled = true; yes.textContent = 'Connecting'; };
  }, { once: true });
})();
