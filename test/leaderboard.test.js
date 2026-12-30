import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { createLeaderboard, gain } from '../server/leaderboard.js';
import { startMatchServer } from '../server/match-server.js';
import { createIdentity } from '../app/shell/session.js';
import { GAME, pair, solution, inRound, until } from './helpers.js';

const TICKETS = Array.from({ length: 9 }, (_, i) => `01234567-89ab-cdef-0123-45678900000${i}`);
const KEY = `${GAME.id}@${GAME.hash}`;
const library = [{ ...GAME, options: [], rulesPath: path.join(import.meta.dirname, '../games/shikaku/rules.js') }];
/* Unless a test says otherwise, the ticket belongs to the players in the match. */
function board(limits) {
  const real = createLeaderboard({ file: ':memory:', library, limits });
  return { ...real, submit: (r) => real.submit({ pubs: r.transcript?.players?.map?.((p) => p?.pub) ?? [], ...r }) };
}
const two = async () => [await createIdentity(), await createIdentity()];
/* A signed match between two players; `winner` gives nothing when nobody finished. */
async function played({ identities, ticket = TICKETS[0], winner = 1, ranked = true }) {
  const { host, guest } = await pair({ identities, ticket, terms: { ranked } });
  for (const side of [host, guest]) await side.session.play(inRound(side, { type: 'cover', cells: 3 }));
  await until(() => host.session.transcript().entries.length === 2);
  if (winner === null) return host.session.transcript();
  const side = [host, guest][winner];
  await side.session.play(solution(side));
  await until(() => host.over && guest.over);
  return host.over.transcript;
}

test('a ranked match moves points from the loser to the winner', async () => {
  const b = board(), identities = await two(), transcript = await played({ identities });
  assert.deepEqual(await b.submit({ transcript, ticket: TICKETS[0], key: KEY }), { ok: true, finished: true, counted: true, points: [-16, 16] });
  assert.deepEqual(b.top('shikaku').map((p) => [p.name, p.rating, p.wins, p.losses]), [['Bob', 1216, 1, 0], ['Ann', 1184, 0, 1]]);
  assert.deepEqual(b.top('gemhold'), []);
});
test('a match counts once, however often it is sent', async () => {
  const b = board(), identities = await two(), transcript = await played({ identities });
  await b.submit({ transcript, ticket: TICKETS[0], key: KEY });
  assert.equal((await b.submit({ transcript, ticket: TICKETS[0], key: KEY })).counted, false);
  assert.equal(b.top('shikaku')[0].wins, 1);
});
test('only a match that both players agreed to rank, with the ticket of this server, counts', async () => {
  const b = board(), identities = await two();
  const transcript = await played({ identities }), friendly = await played({ identities, ranked: false });
  const send = (t, ticket = TICKETS[0], key = KEY) => b.submit({ transcript: t, ticket, key });
  assert.match((await send(friendly)).error, /did not agree/);
  assert.match((await send(transcript, TICKETS[1])).error, /did not agree/);
  assert.match((await send(transcript, TICKETS[0], `gemhold@${GAME.hash}`)).error, /not a game/);
  for (const bad of [null, {}, { ...transcript, players: [] }, { ...transcript, entries: 1 }, { ...transcript, hash: 'b'.repeat(64) }, { ...transcript, terms: { ...transcript.terms, rounds: 2 } }]) assert.equal((await send(bad)).ok, false);
  assert.deepEqual(b.top('shikaku'), []);
});
test('an account has the points of all its devices, and cannot play itself', async () => {
  const [a, b, phone] = [...await two(), await createIdentity()], account = 'ab'.repeat(32);
  let mine = [];
  const real = createLeaderboard({ file: ':memory:', library, owner: (pub) => (mine.includes(pub) ? account : pub) });
  const send = (transcript, ticket) => real.submit({ transcript, ticket, key: KEY, pubs: transcript.players.map((p) => p.pub) });
  await send(await played({ identities: [a, b] }), TICKETS[0]);            // before signing in
  mine = [b.pub];
  real.move({ from: b.pub, to: account });
  mine = [b.pub, phone.pub];
  await send(await played({ identities: [a, phone], ticket: TICKETS[1] }), TICKETS[1]);
  assert.deepEqual(real.top('shikaku').map((p) => [p.pub === account, p.wins, p.losses]), [[true, 2, 0], [false, 0, 2]]);
  const self = await send(await played({ identities: [b, phone], ticket: TICKETS[2] }), TICKETS[2]);
  assert.match(self.error, /same person/);
  real.remove(account);
  assert.deepEqual(real.top('shikaku').map((p) => p.pub), [a.pub]);
});
test('an unfinished match is taken back from whoever it was counted for', async () => {
  const [a, b] = await two(), account = 'cd'.repeat(32), whole = await played({ identities: [a, b] });
  let mine = [a.pub];
  const c = createLeaderboard({ file: ':memory:', library, owner: (pub) => (mine.includes(pub) ? account : pub) });
  const send = (transcript) => c.submit({ transcript, ticket: TICKETS[0], key: KEY, pubs: [a.pub, b.pub] });
  const { finished, counted } = await send({ ...whole, entries: whole.entries.slice(0, -1) });
  assert.deepEqual([finished, counted], [false, true]);
  mine = [];
  assert.equal((await send(whole)).finished, true);
  mine = [a.pub];
  c.move({ from: a.pub, to: account });
  assert.deepEqual(c.top('shikaku').map((p) => p.unfinished), [0, 0]);
});
test('two devices that become one person while the referee is busy count nothing', async () => {
  const [a, b] = await two(), account = 'ef'.repeat(32), transcript = await played({ identities: [a, b] });
  let mine = [];
  const c = createLeaderboard({ file: ':memory:', library, owner: (pub) => (mine.includes(pub) ? account : pub), referee: async () => { mine = [a.pub, b.pub]; return { ok: true, result: { winner: 0 } }; } });
  assert.match((await c.submit({ transcript, ticket: TICKETS[0], key: KEY, pubs: [a.pub, b.pub] })).error, /same person/);
  assert.deepEqual(c.top('shikaku'), []);
});
test('where an account has points, its rating stays and a new device adds its numbers', async () => {
  const [a, b] = await two(), c = board(), transcript = await played({ identities: [a, b] });
  await c.submit({ transcript, ticket: TICKETS[0], key: KEY });
  c.move({ from: a.pub, to: b.pub });
  assert.deepEqual(c.top('shikaku').map((p) => [p.pub === b.pub, p.rating, p.wins, p.losses]), [[true, 1216, 1, 1]]);
});
test('a changed match is refused by the referee', async () => {
  const b = board(), transcript = await played({ identities: await two() });
  for (const change of [(t) => t.players.reverse(), (t) => { t.players[0].name = 'Eve'; }, (t) => { t.entries.at(-1).player = 0; }, (t) => { t.entries[0].move.move.cells = 9; }, (t) => { t.seed = 'f'.repeat(64); }]) {
    const t = structuredClone(transcript);
    change(t);
    assert.equal((await b.submit({ transcript: t, ticket: TICKETS[0], key: KEY })).ok, false);
  }
  assert.deepEqual(b.top('shikaku'), []);
});
test('a match somebody left is remembered for both, until its result arrives', async () => {
  const b = board(), identities = await two();
  const left = await played({ identities, winner: null });
  assert.deepEqual(await b.submit({ transcript: left, ticket: TICKETS[0], key: KEY }), { ok: true, finished: false, counted: true });
  assert.equal((await b.submit({ transcript: left, ticket: TICKETS[0], key: KEY })).counted, false);
  await b.submit({ transcript: await played({ identities, ticket: TICKETS[1] }), ticket: TICKETS[1], key: KEY });
  assert.deepEqual(b.top('shikaku').map((p) => p.unfinished), [1, 1]);
});
test('players who often leave are not shown', async () => {
  const b = board({ newPlayer: 2 }), identities = await two();
  await b.submit({ transcript: await played({ identities }), ticket: TICKETS[0], key: KEY });
  assert.equal(b.top('shikaku').length, 2);
  await b.submit({ transcript: await played({ identities, ticket: TICKETS[1], winner: null }), ticket: TICKETS[1], key: KEY });
  assert.equal(b.top('shikaku').length, 0);
});
test('the same two players cannot collect points all day', async () => {
  const b = board({ perPairPerDay: 2 }), identities = await two(), counted = [];
  for (const ticket of TICKETS.slice(0, 3)) counted.push((await b.submit({ transcript: await played({ identities, ticket }), ticket, key: KEY })).counted);
  assert.deepEqual(counted, [true, true, false]);
});
test('a referee that never answers is stopped', async () => {
  const transcript = await played({ identities: await two() });
  const b = createLeaderboard({ file: ':memory:', library, limits: { refereeMs: 1 } });
  assert.match((await b.submit({ transcript, ticket: TICKETS[0], key: KEY, pubs: transcript.players.map((p) => p.pub) })).error, /too long/);
});
test('a ticket belongs to the two players it was given to', async () => {
  const b = board(), real = await two(), pubs = real.map((x) => x.pub);
  const decoys = [await played({ identities: await two(), winner: null }), await played({ identities: await two() })];
  for (const transcript of decoys) assert.match((await b.submit({ transcript, ticket: TICKETS[0], key: KEY, pubs })).error, /not the players/);
  const out = await b.submit({ transcript: await played({ identities: real }), ticket: TICKETS[0], key: KEY, pubs: pubs.toReversed() });
  assert.equal(out.counted, true);
  assert.deepEqual(b.top('shikaku').map((p) => p.unfinished), [0, 0]);
});
test('beating a stronger player is worth more', () => {
  assert.deepEqual([gain(1200, 1200, 1), gain(1200, 1600, 1), gain(1600, 1200, 1), gain(1200, 1200, 0.5)], [16, 29, 3, 0]);
});

test('the leaderboard of all games counts everybody once, with every game', () => {
  const b = board({ rankSameAddress: true, top: 2 }), [ann, bob, cat, dan] = ['a', 'b', 'c', 'd'].map((x, i) => ({ slot: i, pub: x.repeat(64), name: `P${x}`, address: '1' }));
  let round = 0;
  const win = (game, ...people) => b.live.finish({ round: `r${++round}`, game, people, winner: 0 });
  assert.deepEqual(b.overall(ann.pub), { players: [], total: 0, me: null });
  win('shikaku', ann, bob); win('gemhold', ann, bob); win('chestnuts', bob, cat);
  b.live.finish({ round: 'draw', game: 'gemhold', people: [bob, cat], winner: null });
  const { players, total, me } = b.overall(cat.pub);
  assert.deepEqual(players.map((p) => [p.place, p.name, p.score, p.wins, p.losses, p.draws, p.games]), [[1, 'Pa', 6, 2, 0, 0, 2], [2, 'Pb', 4, 1, 2, 1, 3]]);
  assert.deepEqual([total, me.place, me.score], [3, 3, 1], 'the own place is known below the last one shown');
  assert.equal(b.overall(dan.pub).me, null);
  b.remove(ann.pub);
  assert.deepEqual(b.overall().players.map((p) => p.name), ['Pb', 'Pc']);
});
test('who often leaves is not on the leaderboard of all games either', () => {
  const b = board({ rankSameAddress: true, newPlayer: 3 }), [ann, bob] = ['a', 'b'].map((x, i) => ({ slot: i, pub: x.repeat(64), name: `P${x}`, address: '1' }));
  b.live.finish({ round: 'r', game: 'shikaku', people: [ann, bob], winner: 0 });
  for (const game of ['gemhold', 'tintar']) b.live.leave({ round: game, game, person: ann });
  assert.deepEqual([b.overall(ann.pub).me, b.overall().players.map((p) => p.name)], [null, ['Pb']]);
});

/* ---- over the network */
const withServer = async (options, run) => { const s = await startMatchServer(options); try { await run(s, `http://127.0.0.1:${s.port}`); } finally { await s.close(); } };
async function ticketFrom(port, identities) {
  const open = (ask, pub) => new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`), got = {};
    ws.onopen = () => ws.send(JSON.stringify({ ...ask, key: KEY, pub }));
    ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.t === 'seat') return; if (m.t === 'paired') { got.done({ ticket: m.ticket, pub: m.pub, ws }); } else resolve({ code: m.code, paired }); };
    const paired = new Promise((r) => { got.done = (x) => { resolve(x); r(x); }; });
  });
  const first = await open({ t: 'find' }, identities[0].pub), second = await open({ t: 'find' }, identities[1].pub), one = await first.paired;
  assert.equal(one.ticket, second.ticket);
  if (one.ticket) assert.deepEqual([one.pub, second.pub], [identities[1].pub, identities[0].pub]);
  return one.ticket;
}
test('a result travels to the leaderboard over HTTP, and everybody can read it', async () => {
  const leaderboard = board();
  await withServer({ leaderboard, limits: { rankSameAddress: true } }, async (s, url) => {
    const identities = await two(), ticket = await ticketFrom(s.port, identities), transcript = await played({ identities, ticket });
    const send = () => fetch(`${url}/result?ticket=${ticket}`, { method: 'POST', body: JSON.stringify(transcript) });
    assert.deepEqual(await (await send()).json(), { ok: true, finished: true, counted: true, points: [-16, 16] });
    const again = await Promise.all([send(), send()]);
    for (const r of again) assert.deepEqual(await r.json(), { ok: true, finished: true, counted: true, points: [-16, 16] });
    const { players } = await (await fetch(`${url}/leaderboard?game=shikaku`)).json();
    assert.deepEqual(players.map((p) => p.name), ['Bob', 'Ann']);
    const all = await (await fetch(`${url}/leaderboard?me=${identities[0].pub}`)).json();
    assert.deepEqual([all.players.map((p) => p.name), all.total, all.me.place], [['Bob', 'Ann'], 2, 2]);
    assert.equal((await fetch(`${url}/leaderboard?me=x`)).status, 400);
    assert.deepEqual(await (await fetch(`${url}/leaderboard?of=missions&day=20000`)).json(), { players: [], total: 0, me: null });
    for (const wrong of ['of=x', 'of=missions&day=x', 'of=missions&game=shikaku']) assert.equal((await fetch(`${url}/leaderboard?${wrong}`)).status, 400);
    assert.equal((await fetch(`${url}/health`)).status, 200);
  });
});
test('when both players send their match at once, both hear the outcome and it counts once', async () => {
  const leaderboard = board();
  await withServer({ leaderboard, limits: { rankSameAddress: true } }, async (s, url) => {
    const identities = await two(), ticket = await ticketFrom(s.port, identities), transcript = await played({ identities, ticket });
    const both = await Promise.all([1, 2].map(() => fetch(`${url}/result?ticket=${ticket}`, { method: 'POST', body: JSON.stringify(transcript) }).then((r) => r.json())));
    assert.deepEqual(both.map((x) => x.points), [[-16, 16], [-16, 16]]);
    assert.equal(leaderboard.top('shikaku')[0].wins, 1);
  });
});
test('bad requests are refused and cost little', async () => {
  await withServer({ leaderboard: board(), limits: { rankSameAddress: true, resultsPerMinute: 4, readsPerMinute: 3 } }, async (s, url) => {
    assert.equal((await fetch(`${url}/result?ticket=${TICKETS[0]}`, { method: 'POST', body: '{}' })).status, 404);
    const ticket = await ticketFrom(s.port, await two()), send = (body) => fetch(`${url}/result?ticket=${ticket}`, { method: 'POST', body });
    assert.equal((await send('{')).status, 400);
    assert.equal((await send('{}')).status, 422);
    assert.equal((await send('x'.repeat(5 * 1024 * 1024)).catch(() => ({ status: 413 }))).status, 413);
    assert.equal((await send('{}')).status, 429);
    assert.equal((await fetch(`${url}/leaderboard?game=../x`)).status, 400);
    assert.equal((await fetch(`${url}/nothing`)).status, 404);
    await fetch(`${url}/leaderboard?game=a`); await fetch(`${url}/leaderboard?game=a`);
    assert.equal((await fetch(`${url}/leaderboard?game=a`)).status, 429);
  });
});
test('two players in one home cannot rank against each other', () => withServer({ leaderboard: board() }, async (s) => assert.equal(await ticketFrom(s.port, await two()), null)));
test('a server without a leaderboard has no results', () => withServer({}, async (s, url) => assert.equal((await fetch(`${url}/leaderboard?game=shikaku`)).status, 404)));
test('no ticket without two different players', () => withServer({ leaderboard: board(), limits: { rankSameAddress: true } }, async (s) => {
  const [a] = await two();
  assert.equal(await ticketFrom(s.port, [a, a]), null);
  assert.equal(await ticketFrom(s.port, [a, { pub: 'x' }]), null);
}));
/* Sends text as it is, without the checks of a real browser. */
const rawHttp = (port, text) => new Promise((resolve) => {
  const socket = net.connect(port, '127.0.0.1', () => socket.write(text));
  let got = '';
  socket.on('data', (d) => { got += d; }).on('close', () => resolve(got)).on('error', () => resolve(got));
});
test('an address that cannot be read does not stop the server', async () => {
  for (const options of [{}, { leaderboard: board() }]) await withServer(options, async (s, url) => {
    for (const target of ['//[', '//', 'http://[', '*']) await rawHttp(s.port, `GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
    assert.match(await rawHttp(s.port, 'GET //[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'), /^HTTP\/1.1 400/);
    assert.equal((await fetch(`${url}/health`)).status, 200);
  });
});
test('a result that never finishes arriving does not hold up the other player', () => withServer({ leaderboard: board(), limits: { rankSameAddress: true, bodyMs: 300 } }, async (s, url) => {
  const identities = await two(), ticket = await ticketFrom(s.port, identities), transcript = await played({ identities, ticket });
  const held = rawHttp(s.port, `POST /result?ticket=${ticket} HTTP/1.1\r\nHost: x\r\nContent-Length: 9000\r\n\r\n{`);
  const at = Date.now(), out = await (await fetch(`${url}/result?ticket=${ticket}`, { method: 'POST', body: JSON.stringify(transcript) })).json();
  assert.equal(out.counted, true);
  assert.ok(Date.now() - at < 2000);
  await held;
}));
