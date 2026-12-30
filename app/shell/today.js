/* The box above the games: level, points, days in a row and the missions of today. */
import { load } from './points.js';
import { overview } from './progress.js';
import { account } from './store.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };

function streak({ days, hasPlayed }) {
  const row = days === 1 ? '1 day' : `${days} days in a row`;
  if (!days) return 'Play a game to begin your days in a row.';
  return hasPlayed ? `${row}. See you tomorrow.` : `${row}. Play today to make it ${days + 1}.`;
}
function mission({ text, goal, have, points, isDone, game }, open) {
  const state = isDone ? 'Done' : goal > 1 ? `${have} of ${goal}` : '';
  return el('li', { className: isDone ? 'done' : '' }, el('i', { ariaHidden: 'true', textContent: isDone ? '✓' : '' }),
    el('span', { className: 'what' }, text, ...(state ? [el('small', { textContent: state })] : [])),
    ...(game && !isDone ? [el('button', { type: 'button', textContent: 'Play', ariaLabel: `${text} now`, onclick: () => open(game) })] : []),
    el('b', { textContent: `+${points}` }));
}
/* open(id): opens the game of a mission. */
export function drawToday(library, open) {
  const now = overview(load(), library), { level, name, points, from, next, missions, all, friend } = now;
  $('level').textContent = level;
  $('levelName').textContent = `Level ${level}, ${name}`;
  $('levelText').textContent = `${points} points. ${next - points} more to level ${level + 1}.`;
  $('levelBar').max = next - from;
  $('levelBar').value = points - from;
  $('streak').textContent = streak(now);
  $('missions').replaceChildren(...[...missions, friend].map((m) => mission(m, open)));
  $('pointsWhere').textContent = account.value ? 'Points are for fun and follow your account to all your devices.' : $('account').hidden ? 'Points are for fun and stay on this device.' : 'Points are for fun and stay on this device. Sign in to have them on all your devices.';
  // Somebody who has never played looks for a game, not for missions.
  const box = $('today'), list = $('games').closest('section'), [first, second] = points ? [box, list] : [list, box];
  if (first.nextElementSibling !== second) second.before(first);
  $('allDone').textContent = all.isDone ? 'All missions done. New ones come tomorrow.' : `Do the first ${missions.length} for ${all.points} more points.`;
}
