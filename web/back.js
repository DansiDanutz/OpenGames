/* The Back button of a phone goes one step back inside the app, and does not throw the player out of a game.
   While somebody is inside something, one extra entry stands in the history of the page. Back takes that entry away,
   and we do the step ourselves. A browser jumps over an entry that was made without a touch since the last one, so
   two quick Backs still leave the site, as people expect. */
const SETTLE_MS = 250;

/* isInside() says whether there is a step to go back; back() does it, or refuses with a word to the player. */
export function guardBack({ isInside, back }) {
  let isArmed = history.state?.guard === true, isOurs = false, timer;
  const settle = () => {
    if (isInside() && !isArmed) { history.pushState({ guard: true }, ''); isArmed = true; }
    else if (!isInside() && isArmed) { isArmed = false; isOurs = true; history.back(); }
  };
  addEventListener('popstate', () => {
    if (isOurs) { isOurs = false; settle(); return; }
    isArmed = history.state?.guard === true;
    if (isArmed || !isInside()) return;
    back();
    settle();
  });
  /* Call after every change of screen. It waits a moment, because one screen often follows another at once. */
  return () => { clearTimeout(timer); timer = setTimeout(settle, SETTLE_MS); };
}
