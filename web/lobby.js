/* All games, one tap away from everywhere: a list that opens over the page. /play and the live rooms share it. Whatever is
   being played goes on behind it, and nothing is left before the player has said so. */
const CHESTNUTS = { id: 'chestnuts', name: 'POC! Hot Chestnuts', url: '/live?game=chestnuts', hasCover: true };
const QUEST = { id: 'quest', name: 'Shikaku Quest', url: '/quest', cover: '/covers/shikaku', icon: '/icons/shikaku', hasCover: true };
const ASK_MS = 8000, NO_GAME = { id: null, warning: null };
let how = { now: () => NO_GAME, leave: async () => {} }, box = null, parts = null;

const el = (tag, props = {}, ...kids) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };
const isPlain = (event) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

async function allGames() {
  const answer = await fetch('/web/games.json', { credentials: 'omit', signal: AbortSignal.timeout(ASK_MS) });
  if (!answer.ok) throw new Error(`the server answered ${answer.status}`);
  const { games } = await answer.json();
  return [CHESTNUTS, ...games.map(({ id, name, hasCover }) => ({ id, name, hasCover, url: `/play/${id}`, isTable: true })), ...(games.some((g) => g.id === 'shikaku') ? [QUEST] : [])];
}
/* leave() ends what is being played. It may open the next game on this page; otherwise the browser goes there. */
async function go(game) {
  close();
  if (!(await how.leave(game))) location.assign(game.url);
}
function ask(game, warning) {
  parts.question.textContent = `${warning} Open ${game.name}?`;
  parts.yes.onclick = () => go(game);
  parts.list.hidden = parts.note.hidden = true;
  parts.sure.hidden = false;
  parts.stay.focus();
}
function pick(event, game) {
  if (!isPlain(event)) return;                          // a new tab leaves nothing behind
  event.preventDefault();
  const { id, warning } = how.now();
  if (id === game.id) close();
  else if (warning) ask(game, warning);
  else go(game);
}
function card(game, here) {
  const picture = el('img', { src: game.hasCover ? game.cover ?? `/covers/${game.id}` : game.icon ?? `/icons/${game.id}`, alt: '', className: game.hasCover ? '' : 'plain' });
  const link = el('a', { href: game.url, onclick: (event) => pick(event, game) }, picture, el('b', { textContent: game.name }), ...(game.id === here ? [el('small', { textContent: 'You are here' })] : []));
  if (game.id === here) link.setAttribute('aria-current', 'true');
  return el('li', {}, link);
}
function build() {
  const list = el('ul', { role: 'list' }), note = el('p', { className: 'note' }), question = el('p', { role: 'alert' });
  const stay = el('button', { type: 'button', textContent: 'Stay here', onclick: () => close() }), yes = el('button', { type: 'button', className: 'yes', textContent: 'Leave and open' });
  const sure = el('div', { className: 'sure', hidden: true }, question, el('div', { className: 'choice' }, stay, yes));
  parts = { list, note, question, stay, yes, sure };
  box = el('dialog', { id: 'lobby' }, el('div', { className: 'head' }, el('h2', { id: 'lobbyTitle', textContent: 'All games' }), el('button', { type: 'button', className: 'shut', ariaLabel: 'Close', textContent: '✕', onclick: () => close() })), note, list, sure);
  box.setAttribute('aria-labelledby', 'lobbyTitle');
  box.addEventListener('click', (event) => { if (event.target === box) close(); });
  box.addEventListener('keydown', (event) => event.stopPropagation());   // the arrows do not steer the game behind it
  document.body.append(box);
}
export const isOpen = () => !!box?.open;
export function close() { box?.close(); }
export async function open() {
  if (!box) build();
  if (isOpen()) return;
  const { id, warning } = how.now();
  parts.sure.hidden = true;
  parts.list.hidden = false;
  parts.note.hidden = !warning;
  parts.note.textContent = 'Your game goes on while you look.';
  box.showModal();
  try { parts.list.replaceChildren(...(await allGames()).map((game) => card(game, id))); }
  catch {
    // Without the list there is still the page that has it.
    if (!parts.list.children.length) parts.list.append(card({ id: 'all', name: 'All games', url: '/play', icon: '/web/icon-192.png' }, null));
  }
}
/* now(): the game that is open, and what leaving it means, or null when nothing would be lost.
   leave(game): ends it. True when it opened the next game itself. */
export function use(ways) { how = ways; }
for (const button of document.querySelectorAll('.allGames')) button.addEventListener('click', open);
