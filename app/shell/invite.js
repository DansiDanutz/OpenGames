/* What a player sends to a friend: the game, the code and a link that joins with one tap. */
import { cleanTerms } from '../../kit/engine.js';
import { cleanName } from './session.js';

const CODE = /^[A-HJ-NP-Z2-9]{8}$/;                       // what the match server gives out
export const isCode = (v) => typeof v === 'string' && CODE.test(v);

/* The rules and the name travel in the link, so the friend reads them before joining. The game is in the path as well:
   that is all a chat sees when it makes the preview. */
export function inviteLink({ game, code, server, terms = {}, name = '' }) {
  if (!isCode(code)) throw new Error('not a code');
  const url = new URL(server);
  if (!['wss:', 'https:'].includes(url.protocol)) return null;
  const { options, rounds } = cleanTerms(game.options ?? [], { options: terms.options, rounds: terms.rounds });
  const says = new URLSearchParams([[game.id, code], ...Object.entries(options), ['games', rounds], ...(terms.ranked ? [['ranked', 1]] : []), ['by', cleanName(name)]]);
  return `https://${url.host}/play/${game.id}#${says}`;
}
/* null when this is not an invite to a game of the library. The text in a link can be anything. */
export function readInvite(hash, library) {
  if (typeof hash !== 'string' || hash.length > 600) return null;
  const says = new URLSearchParams(hash.replace(/^#/, '')), [first] = says;
  const game = first && library.find((g) => g.id === first[0]);
  if (!game || !isCode(first[1])) return null;
  const names = game.options.map((o) => o.id);
  let terms = null;
  try {
    const options = Object.fromEntries([...says].filter(([k]) => names.includes(k)));
    if (says.has('games')) terms = { ...cleanTerms(game.options, { options, rounds: Number(says.get('games')) }), ranked: says.get('ranked') === '1' };
  } catch { /* rules this version does not know: the player is asked about them later */ }
  return { game, code: first[1], terms, by: says.has('by') ? cleanName(says.get('by')) : '' };
}
/* What a player says about the match that has just ended. result: { outcome: 'win' | 'draw' | 'loss', score, computer, isHard }. */
export function boast({ name }, { outcome, score = '', computer = false, isHard = false }) {
  const did = { win: 'won', draw: 'drew', loss: 'lost' }[outcome];
  if (!did) return `Let\u2019s play ${name} again!`;
  const tally = /^\d{1,2} : \d{1,2}$/.test(score) ? ` ${score.replaceAll(' ', '')}` : '';
  const dare = { win: 'Can you beat me?', draw: 'Can you do better?', loss: 'Can you do better?' }[outcome];
  return `I just ${did}${tally} at ${name}${computer ? ` against the ${isHard ? 'hard ' : ''}computer` : ''}. ${dare}`;
}
/* Without a code: the result of a match, with a link that opens the same game for whoever taps it. */
export function resultText({ game, server, result }) {
  const { protocol, host } = new URL(server);
  return `${boast(game, result)}${['wss:', 'https:'].includes(protocol) ? `\nTap to play: https://${host}/play/${game.id}` : ''}`;
}
export function inviteText({ game, code, server, terms, name, result = null }) {
  const link = inviteLink({ game, code, server, terms, name });
  return `${result ? boast(game, result) : `Play ${game.name} with me on OpenGames!`}\n${link ? `Tap to play: ${link}\n` : ''}Or type this code in the app: ${code}`;
}
export const whatsappUrl = (text) => `https://wa.me/?text=${encodeURIComponent(globalThis.language?.invite(text) ?? text)}`;
