import { randomInt } from 'node:crypto';
import { shownName } from '../../app/shell/safe.js';
import { cleanAlert } from '../../server/push.js';
import { SLOTS } from '../shared/config.js';

export const MAX_MESSAGE_BYTES = 8192;
const ROOM_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;
const TOKEN_PATTERN = /^[a-z0-9-]{16,40}$/;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_LENGTH = 6;
const MAX_NAME = 12;
const ID_PATTERN = /^[a-z0-9-]{1,40}$/;
const EMOTES = 6;
const isHex = (value, length) => typeof value === 'string' && value.length === length && /^[0-9a-f]+$/.test(value);

export const isRoomCode = (value) => typeof value === 'string' && ROOM_PATTERN.test(value);

export const makeRoomCode = (random = randomInt) =>
  Array.from({ length: ROOM_LENGTH }, () => ALPHABET[random(ALPHABET.length)]).join('');

/** Letters, digits, spaces and a little punctuation only; never trusted as markup. */
export const cleanName = (value) => {
  const text = typeof value === 'string' ? value.normalize('NFC').replace(/[^\p{L}\p{N} ._-]/gu, '') : '';
  return [...text.replace(/\s+/g, ' ').trim()].slice(0, MAX_NAME).join('') || 'Player';
};

/** Everybody in the room sees it. */
const nameFor = (value) => shownName(cleanName(value));

const isInt = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

const isId = (value) => typeof value === 'string' && ID_PATTERN.test(value);
/** A move of a table game: its rules judge the rest. Giving up is the room's business, not a move. */
const isMove = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && !Object.hasOwn(value, '$');

const PARSERS = {
  join: (m) => ({
    t: 'join', name: nameFor(m.name),
    room: isRoomCode(m.room) ? m.room : null,
    game: isId(m.game) ? m.game : null,
    token: typeof m.token === 'string' && TOKEN_PATTERN.test(m.token) ? m.token : null,
    isRanked: m.ranked === true,
    isHidden: m.hidden === true,
  }),
  me: (m) => (isHex(m.pub, 64) && isHex(m.sig, 128) ? { t: 'me', pub: m.pub, sig: m.sig } : null),
  i: (m) => (isInt(m.q, 0, 1e9) && isInt(m.d, 0, 4) ? { t: 'i', q: m.q, d: m.d, b: m.b === 1 } : null),
  alert: (m) => ({ t: 'alert', alert: m.to ? cleanAlert(m) : null }),
  look: (m) => ({ t: 'look', isHidden: m.hidden === true }),
  start: () => ({ t: 'start' }),
  humans: (m) => (isInt(m.n, 1, SLOTS) ? { t: 'humans', n: m.n } : null),
  bots: (m) => (isInt(m.n, 0, SLOTS - 1) ? { t: 'bots', n: m.n } : null),
  stop: () => ({ t: 'stop' }),
  block: (m) => (isInt(m.id, 1, 1e9) ? { t: 'block', id: m.id } : null),
  leave: () => ({ t: 'leave' }),
  sync: () => ({ t: 'sync' }),
  game: (m) => (isId(m.id) ? { t: 'game', id: m.id } : null),
  option: (m) => (isId(m.id) && isId(m.value) ? { t: 'option', id: m.id, value: m.value } : null),
  m: (m) => (isInt(m.r, 0, 1e9) && isMove(m.move) ? { t: 'm', r: m.r, move: m.move } : null),
  emote: (m) => (isInt(m.e, 0, EMOTES - 1) ? { t: 'emote', e: m.e } : null),
  ping: (m) => (Number.isFinite(m.c) ? { t: 'ping', c: m.c } : null),
};

/** Returns a validated message or null; anything unexpected is rejected. */
export function parseMessage(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || typeof data.t !== 'string' || !Object.hasOwn(PARSERS, data.t)) return null;
  return PARSERS[data.t](data);
}
