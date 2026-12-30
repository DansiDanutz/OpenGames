/* Over plain HTTP: GET /leaderboard?game=<id> (without a game: all games together, me=<key> adds that player's place;
   of=missions&day=<number>: the daily missions), POST /result?ticket=<id>, GET /health, and the public pages (site.js). */
import { withLanguage } from './lang.js';

const MAX_RESULT_BYTES = 4 * 1024 * 1024, MAX_ACCOUNT_BYTES = 4096, MAX_POINTS_BYTES = 16_384;
const MAX_TICKETS = 200_000;
const GAME = /^[a-z0-9-]{1,40}$/, PLAYER = /^[0-9a-f]{64}$/, DAY = /^\d{1,6}$/;

/* A ticket names one match this server introduced. Only such a match can be ranked. */
export function createTickets(lifeMs, max = MAX_TICKETS) {
  const all = new Map();
  return {
    add(ticket, { key, pubs }) {
      if (all.size >= max) all.delete(all.keys().next().value);
      all.set(ticket, { key, pubs, until: Date.now() + lifeMs, pending: null, outcome: null });
    },
    get: (ticket) => { const t = all.get(ticket); return t && t.until > Date.now() ? t : null; },
    sweep: () => { const now = Date.now(); for (const [id, t] of all) if (t.until <= now) all.delete(id); },
  };
}
const reply = (res, status, body) => {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', connection: 'close' });
  res.end(JSON.stringify(body));
};
const send = (res, { status, headers, body }) => {
  if (res.destroyed) return;
  res.writeHead(status, headers);
  res.end(body);
};
async function readBody(req, ms, most = MAX_RESULT_BYTES) {
  const parts = [], slow = setTimeout(() => req.destroy(new Error('it arrived too slowly')), ms);
  let bytes = 0;
  try {
    for await (const part of req) {
      bytes += part.length;
      if (bytes > most) return null;
      parts.push(part);
    }
  } finally { clearTimeout(slow); }
  return Buffer.concat(parts).toString('utf8');
}
async function takeResult({ req, res, url, from, limits, tickets, leaderboard }) {
  const id = url.searchParams.get('ticket') ?? '', ticket = tickets.get(id);
  if (++from.results > limits.resultsPerMinute) return reply(res, 429, { error: 'too_many' });
  if (!ticket) return reply(res, 404, { error: 'unknown_ticket' });
  if (ticket.outcome) return reply(res, 200, ticket.outcome);
  // Read before anything waits: a player who sends slowly must not hold up the other one.
  const text = await readBody(req, limits.bodyMs);
  if (text === null) return reply(res, 413, { error: 'too_large' });
  let transcript;
  try { transcript = JSON.parse(text); } catch { return reply(res, 400, { error: 'bad_request' }); }
  // Both players send the same match, often at the same moment. The first is judged; both hear the outcome.
  await ticket.pending;
  if (ticket.outcome) return reply(res, 200, ticket.outcome);
  if (ticket.pending || leaderboard.isFull()) return reply(res, 503, { error: 'busy' });
  let done;
  ticket.pending = new Promise((r) => { done = r; });
  try {
    const out = await leaderboard.submit({ transcript, ticket: id, key: ticket.key, pubs: ticket.pubs });
    if (out.ok && out.finished) ticket.outcome = out;
    return reply(res, out.ok ? 200 : 422, out);
  } finally {
    ticket.pending = null;
    done();
  }
}
async function takeAccount({ req, res, action, from, limits, accounts }) {
  // Points are told after every game, so they have a limit of their own and never keep anybody from signing in.
  const isPoints = action === 'points';
  if (isPoints ? ++from.points > limits.pointsPerMinute : ++from.accounts > limits.accountsPerMinute) return reply(res, 429, { error: 'too_many' });
  const text = await readBody(req, limits.bodyMs, isPoints ? MAX_POINTS_BYTES : MAX_ACCOUNT_BYTES);
  if (text === null) return reply(res, 413, { error: 'too_large' });
  let body;
  try { body = JSON.parse(text); } catch { return reply(res, 400, { error: 'bad_request' }); }
  const out = await accounts.ask(action, body, from.address);
  return reply(res, out.status, out.body);
}
/* Google sends the browser here. The ticket goes on in the fragment, which the browser sends to no server. It works once, for two minutes, for one device. */
async function backFromGoogle({ res, url, from, limits, accounts }) {
  if (++from.accounts > limits.accountsPerMinute) return reply(res, 429, { error: 'too_many' });
  const ticket = await accounts.cameBack({ state: url.searchParams.get('state'), code: url.searchParams.get('code') })
    .catch((error) => { console.error('Google sign-in failed:', error.message); return null; });
  return send(res, { status: 302, headers: { location: `/play#google=${ticket ?? 'failed'}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' }, body: '' });
}
export function answerHttp(context) {
  const { req, res, from, limits, leaderboard, site, accounts, push } = context;
  if (!URL.canParse(req.url, 'http://server')) return reply(res, 400, { error: 'bad_request' });
  const url = new URL(req.url, 'http://server');
  const fail = (error) => { console.error('A request failed:', error.message); reply(res, 500, { error: 'failed' }); };
  req.on('error', () => res.destroy());
  if (req.method === 'GET' && url.pathname === '/health') return reply(res, 200, { ok: true });
  if (req.method === 'GET' && url.pathname === '/account') return reply(res, 200, { on: !!accounts, ...accounts?.ways, contact: accounts?.contact });
  // The key a browser wants before it takes notifications from here; null where there are none.
  if (req.method === 'GET' && url.pathname === '/alerts') return reply(res, 200, { key: push?.publicKey ?? null });
  if (accounts?.ways.google && req.method === 'GET' && url.pathname === '/account/google') return backFromGoogle({ ...context, url }).catch(fail);
  const action = accounts && req.method === 'POST' && /^\/account\/([a-z]{1,20})$/.exec(url.pathname)?.[1];
  if (action && accounts.has(action)) return takeAccount({ ...context, action }).catch(fail);
  if (site && req.method === 'GET') {
    try {
      if (site.has(url.pathname)) return ++from.pages > limits.pagesPerMinute ? reply(res, 429, { error: 'too_many' }) : send(res, site(url.pathname, withLanguage(req.headers, url)));
    } catch (error) { return fail(error); }
  }
  // A person with a wrong link gets a page with a way on, and not a line of code.
  const isPerson = req.method === 'GET' && /\btext\/html\b/.test(req.headers.accept ?? '') && !['/leaderboard', '/result'].includes(url.pathname);
  if (isPerson && site?.has('/404')) return ++from.pages > limits.pagesPerMinute ? reply(res, 429, { error: 'too_many' }) : send(res, site('/404', withLanguage(req.headers, url)));
  if (!leaderboard) return reply(res, 404, { error: 'not_found' });
  if (req.method === 'POST' && url.pathname === '/result') return takeResult({ ...context, url }).catch(fail);
  if (req.method === 'GET' && url.pathname === '/leaderboard') {
    const game = url.searchParams.get('game'), me = url.searchParams.get('me'), of = url.searchParams.get('of'), day = url.searchParams.get('day');
    if (++from.reads > limits.readsPerMinute) return reply(res, 429, { error: 'too_many' });
    if (game === null ? me !== null && !PLAYER.test(me) : !GAME.test(game)) return reply(res, 400, { error: 'bad_request' });
    if (of !== null) {
      if (of !== 'missions' || game !== null || (day !== null && !DAY.test(day))) return reply(res, 400, { error: 'bad_request' });
      try { return reply(res, 200, accounts?.missions({ me, day: day === null ? null : Number(day) }) ?? { players: [], total: 0, me: null }); } catch (error) { return fail(error); }
    }
    try { return reply(res, 200, game === null ? leaderboard.overall(me) : { players: leaderboard.top(game) }); } catch (error) { return fail(error); }
  }
  return reply(res, 404, { error: 'not_found' });
}
