/* Points, levels, three missions a day and days in a row. All of it is kept on this device and is worth nothing
   but fun: no money, nothing to buy, nothing is taken away. The rating on a leaderboard is something else.
   The live rooms (live/client) and Shikaku Quest (web/quest.js) use this file too. The rules are plain functions; load() and earn() keep the state. */

const WIN = { alone: 10, people: 25 }, DRAW = { alone: 5, people: 15 }, LOSS = { alone: 3, people: 10 };
const HARD = 5, FRIEND = 30, MISSION = 20, ALL = 40, PER_DAY = 5, MOST_DAYS = 7;
const REST_EVERY = 7;                                   // one day off in seven does not end the days in a row
const MAX_SEEN = 30, DAY_MS = 24 * 60 * 60 * 1000, KEY = 'progress';
const LEVELS = ['Newcomer', 'Player', 'Regular', 'Challenger', 'Expert', 'Master', 'Champion', 'Legend'];

/* The day where the player is, as a number. */
export const dayOf = (date = new Date()) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;

const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : 0);
const words = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []);
/* What was saved, or an empty start where it makes no sense. */
export function clean(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}, d = s.today && typeof s.today === 'object' ? s.today : {};
  return { points: count(s.points), days: count(s.days), last: count(s.last), rested: count(s.rested), seen: words(s.seen),
    today: { day: count(d.day), plays: count(d.plays), wins: count(d.wins), hard: count(d.hard), people: count(d.people), games: words(d.games), paid: words(d.paid) } };
}
const newDay = (day) => clean({ today: { day } }).today;
/* A clock that goes back a day, as on a journey, brings no second set of missions. One that was far ahead is forgotten. */
function onDay(state, day) {
  const isBack = state.today.day === day + 1, now = isBack ? state.today.day : day;
  const { last, rested } = state;
  return { ...state, last: last > now ? now - 1 : last, rested: rested > now ? 0 : rested, today: state.today.day === now ? state.today : newDay(now) };
}

/* Everybody has the same missions on the same day. games: [{ id, name }]. */
function missionsOf(day, games) {
  const all = [...games].sort((a, b) => (a.id < b.id ? -1 : 1)), game = all[day % all.length];
  return [
    day % 2 ? { id: 'different', text: 'Play 2 different games', goal: 2, have: (d) => d.games.length } : { id: 'plays', text: 'Play 3 games', goal: 3, have: (d) => d.plays },
    ...(game ? [{ id: 'game', text: `Play ${game.name}`, game: game.id, goal: 1, have: (d) => +d.games.includes(game.id) }] : []),
    day % 3 ? { id: 'wins', text: 'Win 2 games', goal: 2, have: (d) => d.wins } : { id: 'hard', text: 'Beat the computer on Hard or Sharp', goal: 1, have: (d) => d.hard },
  ];
}
const FRIENDLY = { id: 'friend', text: 'Play with another person', goal: 1, have: (d) => d.people };
const seenAs = (m, today, points) => ({ id: m.id, text: m.text, goal: m.goal, points, ...(m.game ? { game: m.game } : {}), have: Math.min(m.goal, m.have(today)), isDone: today.paid.includes(m.id) });

export function levelOf(points) {
  const from = (n) => 50 * n * (n - 1);                  // 0, 100, 300, 600, 1000 points
  let level = 1;
  while (points >= from(level + 1)) level += 1;
  return { level, name: LEVELS[Math.min(level, LEVELS.length) - 1], from: from(level), next: from(level + 1) };
}
const canRest = (s) => s.today.day - s.last === 2 && s.today.day - s.rested >= REST_EVERY;
const daysNow = (s) => (s.today.day - s.last <= 1 || canRest(s) ? s.days : 0);

/* What the page shows. */
export function overview(saved, games, day = dayOf()) {
  const s = onDay(clean(saved), day), { today } = s;
  const missions = missionsOf(today.day, games).map((m) => seenAs(m, today, MISSION));
  return { points: s.points, ...levelOf(s.points), days: daysNow(s), hasPlayed: s.last === today.day, missions, all: { points: ALL, isDone: today.paid.includes('all') }, friend: seenAs(FRIENDLY, today, FRIEND) };
}

/* A finished game. outcome: 'win', 'draw' or 'loss'. withPeople: at least one other person played. rounds: best of how many.
   key: names a round that may be told twice. Gives the new state and what it brought, or null when it was counted before. */
export function add(saved, { game, outcome, withPeople = false, isHard = false, rounds = 1, key = null }, games, day = dayOf()) {
  const s = onDay(clean(saved), day), who = withPeople ? 'people' : 'alone', isWin = outcome === 'win';
  if (key && s.seen.includes(key)) return null;
  const isFirst = s.last !== s.today.day, days = isFirst ? daysNow(s) + 1 : s.days;
  const t = s.today, beatHard = isWin && isHard && !withPeople;
  const today = { ...t, plays: t.plays + 1, wins: t.wins + isWin, hard: t.hard + beatHard, people: t.people + withPeople, games: t.games.includes(game) ? t.games : [...t.games, game] };
  const missions = missionsOf(today.day, games);
  const done = [...missions.map((m) => ({ ...m, points: MISSION })), { ...FRIENDLY, points: FRIEND }].filter((m) => !today.paid.includes(m.id) && m.have(today) >= m.goal);
  const paid = [...today.paid, ...done.map((m) => m.id)];
  // The arena without internet knows no list of games, so the mission of the day's game may be missing here.
  const hasAll = !paid.includes('all') && paid.includes('game') && missions.every((m) => paid.includes(m.id));
  const parts = [
    { what: 'game', points: ({ win: WIN, draw: DRAW, loss: LOSS }[outcome][who] + (beatHard ? HARD : 0)) * ((rounds + 1) / 2) },
    ...(isFirst ? [{ what: 'days', days, points: PER_DAY * Math.min(days, MOST_DAYS) }] : []),
    ...done.map((m) => ({ what: 'mission', text: m.text, points: m.points })),
    ...(hasAll ? [{ what: 'all', points: ALL }] : []),
  ];
  const points = parts.reduce((sum, p) => sum + p.points, 0), was = levelOf(s.points), is = levelOf(s.points + points);
  const state = { ...s, points: s.points + points, days, last: s.today.day, rested: isFirst && canRest(s) ? s.today.day - 1 : s.rested,
    seen: key ? [...s.seen, key].slice(-MAX_SEEN) : s.seen, today: { ...today, paid: hasAll ? [...paid, 'all'] : paid } };
  return { state, gain: { points, parts, level: is.level > was.level ? is : null } };
}
/* What one game brought, in words for the end of it. */
export function tell({ points, parts, level }) {
  const say = { days: (p) => (p.days > 1 ? `${p.days} days in a row.` : ''), mission: (p) => `Mission done: ${p.text}.`, all: () => 'All missions of today are done!' };
  return { points: `+${points} points`, notes: [...(level ? [`Level ${level.level}: ${level.name}!`] : []), ...parts.map((p) => say[p.what]?.(p)).filter(Boolean)].join(' ') };
}

export function load() {
  try { return clean(JSON.parse(localStorage.getItem(KEY))); } catch { return clean(null); }
}
/* Counts a finished game on this device. Null when nothing was added; points never get in the way of a game. */
export function earn(played, games) {
  try {
    const out = add(load(), played, games);
    if (!out) return null;
    localStorage.setItem(KEY, JSON.stringify(out.state));
    return out.gain;
  } catch (error) {
    console.warn('The points were not saved:', error.message);
    return null;
  }
}
