/* Points, levels, three missions a day and days in a row. They are worth nothing but fun: no money, nothing to buy,
   nothing is taken away. The rating on a leaderboard is something else. These are the rules, as plain functions; the
   phone (points.js) and the server (server/accounts.js) use the same ones. */

const WIN = { alone: 10, people: 25 }, DRAW = { alone: 5, people: 15 }, LOSS = { alone: 3, people: 10 };
const HARD = 5, FRIEND = 30, MISSION = 20, ALL = 40, PER_DAY = 5, MOST_DAYS = 7;
const REST_EVERY = 7;                                   // one day off in seven does not end the days in a row
const MAX_SEEN = 30, DAY_MS = 24 * 60 * 60 * 1000;
const KEPT = 14;                                         // so many days are remembered one by one, for devices that were offline
const MOST = { points: 1e9, days: 5000, words: 40, letters: 64 };
const LEVELS = ['Newcomer', 'Player', 'Regular', 'Challenger', 'Expert', 'Master', 'Champion', 'Legend'];

/* The day where the player is, as a number. */
export const dayOf = (date = new Date()) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;

const count = (n, most = Number.MAX_SAFE_INTEGER) => (Number.isSafeInteger(n) && n >= 0 ? Math.min(n, most) : 0);
const words = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x.length <= MOST.letters).slice(-MOST.words) : []);
const object = (x) => (x && typeof x === 'object' ? x : {});
const cleanDay = (d) => ({ day: count(d.day), plays: count(d.plays), wins: count(d.wins), hard: count(d.hard), people: count(d.people), games: words(d.games), paid: words(d.paid) });
const cleanRow = (r) => ({ days: count(r.days, MOST.days), last: count(r.last), rested: count(r.rested) });
/* What was saved, or an empty start where it makes no sense. today is the newest day and past the days before it. base is
   the row of days up to where past begins. shared: the points of an account, which several devices add to. */
export function clean(raw) {
  const s = object(raw), row = cleanRow(s);
  return { points: count(s.points, MOST.points), ...row, base: s.base ? cleanRow(object(s.base)) : row, seen: words(s.seen), shared: s.shared === true,
    today: cleanDay(object(s.today)), past: (Array.isArray(s.past) ? s.past : []).slice(-KEPT).map((d) => cleanDay(object(d))) };
}
const newDay = (day) => cleanDay({ day });

/* ---- days in a row: { days, last, rested }, counted from the days themselves, in whatever order they came in */
const canRest = ({ last, rested }, day) => day - last === 2 && day - rested >= REST_EVERY;
function step(row, day) {
  if (day <= row.last) return row;
  const isRest = canRest(row, day);
  return { days: day - row.last === 1 || isRest ? row.days + 1 : 1, last: day, rested: isRest ? day - 1 : row.rested };
}
const rowOf = (base, all) => all.filter((d) => d.plays).reduce((row, d) => step(row, d.day), base);
const daysNow = (row, day) => (day - row.last <= 1 || canRest(row, day) ? row.days : 0);
/* The state with these days, of which the old ones only live on in the base. */
function pack(s, all) {
  const sorted = [...all].sort((a, b) => a.day - b.day), today = sorted.at(-1), from = today.day - KEPT;
  const base = rowOf(s.base, sorted.filter((d) => d.day <= from)), kept = sorted.filter((d) => d.day > from);
  return { ...s, base, ...rowOf(base, kept), today, past: kept.slice(0, -1) };
}
/* A clock that was far ahead is forgotten. */
function forgetAfter(s, day) {
  if (s.today.day <= day && s.last <= day && s.base.last <= day) return s;
  const row = { days: s.days, last: s.last > day ? day - 1 : s.last, rested: s.rested > day ? 0 : s.rested };
  return { ...s, ...row, base: row, today: s.today.day > day ? newDay(day) : s.today, past: s.past.filter((d) => d.day <= day) };
}
/* One day of the state: { s, today, others }. On one device a clock that goes back a day, as on a journey, brings no
   second set of missions. In an account every day stands for itself: the devices may be in different places, and one
   that was offline tells about its days later. */
function open(saved, day) {
  let s = clean(saved), now = day;
  if (!s.shared) {
    if (s.today.day === day + 1) now = s.today.day;
    s = forgetAfter(s, now);
  }
  const all = [...s.past, s.today];
  return { s, today: all.find((d) => d.day === now) ?? newDay(now), others: all.filter((d) => d.plays && d.day !== now) };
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
/* The missions that are done now and were not paid before. */
function pay(today, games) {
  const missions = missionsOf(today.day, games);
  const done = [...missions.map((m) => ({ ...m, points: MISSION })), { ...FRIENDLY, points: FRIEND }].filter((m) => !today.paid.includes(m.id) && m.have(today) >= m.goal);
  const paid = [...today.paid, ...done.map((m) => m.id)];
  // The arena without internet knows no list of games, so the mission of the day's game may be missing here.
  const hasAll = !paid.includes('all') && paid.includes('game') && missions.every((m) => paid.includes(m.id));
  return { today: { ...today, paid: hasAll ? [...paid, 'all'] : paid }, parts: [...done.map((m) => ({ what: 'mission', text: m.text, points: m.points })), ...(hasAll ? [{ what: 'all', points: ALL }] : [])] };
}
const sum = (parts) => parts.reduce((n, p) => n + p.points, 0);

/* For the leaderboard of missions: how many were done on this day and in the seven days up to it, and the days in a row.
   At most four a day count, whatever a device told. */
const COUNTED = ['different', 'plays', 'game', 'wins', 'hard', 'friend'], A_DAY = 4, WEEK = 7;
export function missionsDone(saved, day = dayOf()) {
  const s = clean(saved), done = (d) => Math.min(A_DAY, new Set(d.paid.filter((id) => COUNTED.includes(id))).size);
  const week = new Map([...s.past, s.today].filter((d) => d.day <= day && d.day > day - WEEK).map((d) => [d.day, done(d)]));
  return { week: sum([...week.values()].map((points) => ({ points }))), today: week.get(day) ?? 0, days: daysNow(s, day) };
}

/* What the page shows. */
export function overview(saved, games, day = dayOf()) {
  const { s, today } = open(saved, day);
  const missions = missionsOf(today.day, games).map((m) => seenAs(m, today, MISSION));
  return { points: s.points, ...levelOf(s.points), days: daysNow(s, today.day), hasPlayed: today.plays > 0 || s.last === today.day, missions, all: { points: ALL, isDone: today.paid.includes('all') }, friend: seenAs(FRIENDLY, today, FRIEND) };
}

/* A finished game. outcome: 'win', 'draw' or 'loss'. withPeople: at least one other person played. rounds: best of how many.
   key: names a round that may be told twice. Gives the new state and what it brought, or null when it was counted before. */
export function add(saved, { game, outcome, withPeople = false, isHard = false, rounds = 1, key = null }, games, day = dayOf()) {
  const { s, today: t, others } = open(saved, day), who = withPeople ? 'people' : 'alone', isWin = outcome === 'win';
  if (key && s.seen.includes(key)) return null;
  const beatHard = isWin && isHard && !withPeople;
  const played = { what: 'game', points: ({ win: WIN, draw: DRAW, loss: LOSS }[outcome][who] + (beatHard ? HARD : 0)) * ((rounds + 1) / 2) };
  const end = (state, parts) => {
    const points = sum(parts), was = levelOf(s.points), is = levelOf(s.points + points);
    return { state: { ...state, points: s.points + points, seen: key ? [...s.seen, key].slice(-MAX_SEEN) : s.seen }, gain: { points, parts, level: is.level > was.level ? is : null } };
  };
  if (t.day <= s.today.day - KEPT) return end(s, [played]);   // too long ago to know what that day had
  const isFirst = !t.plays && t.day > s.base.last;
  const { today, parts } = pay({ ...t, plays: t.plays + 1, wins: t.wins + isWin, hard: t.hard + beatHard, people: t.people + withPeople, games: t.games.includes(game) ? t.games : [...t.games, game] }, games);
  const all = [...others, today].sort((a, b) => a.day - b.day), { days } = rowOf(s.base, all.filter((d) => d.day <= today.day));
  return end(pack(s, all), [played, ...(isFirst ? [{ what: 'days', days, points: PER_DAY * Math.min(days, MOST_DAYS) }] : []), ...parts]);
}

/* ---- the points of an account */
const both = (a, b) => ({ ...a, plays: a.plays + b.plays, wins: a.wins + b.wins, hard: a.hard + b.hard, people: a.people + b.people, games: [...new Set([...a.games, ...b.games])], paid: [...new Set([...a.paid, ...b.paid])] });
function daysOf({ days, last, rested }) {
  const all = [];
  for (let day = last; all.length < days && day > 0; day -= 1) if (day !== rested) all.push(day);
  return all;
}
/* What a device had before it signed in comes on top. Days in a row are counted from the days of both. */
export function join(account, device, games) {
  const a = clean(account), b = clean(device), later = b.last > a.last ? b : a;
  const byDay = new Map(a.past.concat(a.today).filter((d) => d.plays).map((d) => [d.day, d]));
  let points = a.points + b.points;
  for (const d of b.past.concat(b.today).filter((x) => x.plays)) {
    const other = byDay.get(d.day), { today, parts } = other ? pay(both(other, d), games) : { today: d, parts: [] };
    points += sum(parts);
    byDay.set(d.day, today);
  }
  const all = [...byDay.values()], until = Math.max(a.base.last, b.base.last);
  const known = new Set([...daysOf(a.base), ...daysOf(b.base), ...all.map((d) => d.day).filter((day) => day <= until)]);
  const base = [...known].sort((x, y) => x - y).reduce(step, { days: 0, last: 0, rested: 0 });
  const s = pack({ ...a, points: Math.min(points, MOST.points), base, seen: [...a.seen, ...b.seen].slice(-MAX_SEEN) }, all.length ? all : [newDay(later.today.day)]);
  // A day off that joins two rows may be missing later on: the row somebody already has never gets shorter.
  const row = { days: later.days, last: later.last, rested: later.rested };
  return s.days < later.days && s.last === later.last ? { ...s, ...row, base: row } : s;
}
const OUTCOMES = ['win', 'draw', 'loss'], GAME = /^[a-z0-9-]{1,40}$/;
/* Counts what a device tells: { state } is all it had until then, anything else a finished game with its day. Nothing is
   believed about days after `today`. What makes no sense changes nothing. */
export function tellAccount(saved, told, games, today = dayOf()) {
  const s = clean(saved), t = object(told);
  if (t.state) return join(s, forgetAfter(clean(t.state), today), games);
  if (!OUTCOMES.includes(t.outcome) || !GAME.test(t.game) || ![1, 3, 5].includes(t.rounds)) return s;
  const key = typeof t.key === 'string' && t.key.length <= MOST.letters ? t.key : null;
  return add(s, { game: t.game, outcome: t.outcome, withPeople: t.withPeople === true, isHard: t.isHard === true, rounds: t.rounds, key }, games, Math.min(count(t.day), today))?.state ?? s;
}
/* What one game brought, in words for the end of it. */
export function tell({ points, parts, level }) {
  const say = { days: (p) => (p.days > 1 ? `${p.days} days in a row.` : ''), mission: (p) => `Mission done: ${p.text}.`, all: () => 'All missions of today are done!' };
  return { points: `+${points} points`, notes: [...(level ? [`Level ${level.level}: ${level.name}!`] : []), ...parts.map((p) => say[p.what]?.(p)).filter(Boolean)].join(' ') };
}
