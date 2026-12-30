import test from 'node:test';
import assert from 'node:assert/strict';
import { createNearby } from '../app/shell/nearby.js';
import { meet, link } from '../app/shell/wire.js';
import { Session, createIdentity } from '../app/shell/session.js';
import * as shikaku from '../games/shikaku/rules.js';
import { GAME, solution, tableFor, until } from './helpers.js';
import { air } from './air.js';

const KEY = `${GAME.id}@${GAME.hash}`;
/* What shell.js does with a room, without the screens. */
function phone(sky, id, name, { hasGame = true, terms = {} } = {}) {
  const me = { id, name, list: [], refused: [], asked: null, met: 0, over: 0, isLive: false, closed: null, games: 0 };
  const line = sky.phone(id);
  const start = (Socket, isHost) => {
    me.meeting = meet({ url: '', key: KEY, ask: { t: 'nearby', pub: null }, Socket, againMs: 20, page: null, on: {
      seat: ({ met }) => { if (met && !me.isLive) me.meeting.link(); },
      paired: (met) => { me.met += 1; begin(met, isHost); },
      link: () => { me.isLive = false; me.meeting.link(); },
      here: () => { if (!me.isLive) me.meeting.link(); },
      again: () => { me.theyAsk = true; },
      closed: (why) => { me.closed = why; me.nearby.end(); },
    } });
  };
  async function begin(met) {
    const isSame = met.match === me.matchNo;
    const wire = await link(met, { have: isSame ? me.session.match : null, hideAddress: true, directMs: 300 }).catch(() => null);
    if (!wire) return;
    if (isSame) { await me.session.resume(wire); return; }
    me.matchNo = met.match;
    me.table = tableFor(shikaku);
    me.isLive = true;
    me.session = new Session({ wire, table: me.table, identity: me.identity, host: met.host, game: GAME, terms, name, on: {
      started: () => { me.games += 1; }, over: () => { me.over += 1; }, failed: (why) => { me.failed = why; },
      lost: () => { me.isLive = false; me.meeting.link(); }, resumed: () => { me.isLive = true; me.resumed = (me.resumed ?? 0) + 1; },
    } });
    me.session.open();
  }
  me.nearby = createNearby({ line, againMs: 10, awayMs: 400, answerMs: 200, on: {
    phones: (all) => { me.list = all; },
    asked: (who) => { me.asked = who; return hasGame ? (Socket) => start(Socket, false) : null; },
    refused: (why) => me.refused.push(why),
  } });
  me.call = (to) => me.nearby.ask({ id: to, key: KEY, begin: (Socket) => start(Socket, true) });
  me.ready = createIdentity().then((x) => { me.identity = x; });
  return me;
}
async function two(options = {}) {
  const sky = air(), ann = phone(sky, '00000001', 'Ann'), bob = phone(sky, '00000002', 'Bob', options);
  await Promise.all([ann.ready, bob.ready]);
  ann.nearby.look('Ann'); bob.nearby.look('Bob');
  await until(() => ann.list.length && bob.list.length);
  return { sky, ann, bob };
}

test('two phones that search see each other, and nobody sees a phone that does not', async () => {
  const { sky, ann, bob } = await two();
  assert.deepEqual([ann.list, bob.list], [[{ id: '00000002', name: 'Bob' }], [{ id: '00000001', name: 'Ann' }]]);
  bob.nearby.rest();
  sky.tell();
  await until(() => ann.list.length === 0);
  ann.nearby.end();
});
test('one asks the other, and they play a whole match and another one', async () => {
  const { ann, bob } = await two();
  ann.call('00000002');
  await until(() => ann.games && bob.games);
  assert.equal(bob.asked.name, 'Ann');
  assert.deepEqual(ann.table.view().puzzle, bob.table.view().puzzle);
  await bob.session.play(solution(bob));
  await until(() => ann.over && bob.over);
  ann.meeting.again();
  await until(() => bob.theyAsk);
  bob.meeting.again();
  await until(() => ann.games === 2 && bob.games === 2);
  assert.equal(bob.session.players[0].name, 'Bob');       // who went second goes first now
  bob.meeting.cancel();
  await until(() => ann.closed === 'left');
  bob.nearby.end();
});
test('a line that is cut comes back, and the match goes on where it was', async () => {
  const { sky, ann, bob } = await two();
  bob.call('00000001');
  await until(() => ann.games && bob.games);
  sky.cut();
  await until(() => !ann.isLive && !bob.isLive);
  const sent = ann.session.play({ round: 0, move: { type: 'cover', cells: 9 } });     // ann was asked, so this waits
  await until(() => ann.resumed && bob.resumed);
  await sent;
  await until(() => bob.table.view().covered[1] === 9 && ann.table.view().covered[1] === 9);
  sky.cut();
  await until(() => ann.resumed === 2 && bob.resumed === 2);
  assert.equal(ann.failed ?? bob.failed, undefined);
  await bob.session.play(solution(bob));
  await until(() => ann.over && bob.over);
  ann.meeting.cancel(); ann.nearby.end();
  await until(() => bob.closed);
});
test('a phone that never comes back ends the match on the other one', async () => {
  for (const isHostGone of [true, false]) {
    const { sky, ann, bob } = await two();
    ann.call('00000002');
    await until(() => ann.games && bob.games);
    sky.off(isHostGone ? '00000001' : '00000002');
    await until(() => (isHostGone ? bob : ann).closed === 'expired');
  }
});
test('both tap at the same moment: one match', async () => {
  const { ann, bob } = await two();
  ann.call('00000002'); bob.call('00000001');
  await until(() => ann.games && bob.games);
  assert.deepEqual([ann.games, bob.games, ann.refused, bob.refused], [1, 1, [], []]);
  assert.deepEqual(ann.table.view().puzzle, bob.table.view().puzzle);
  ann.meeting.cancel(); ann.nearby.end();
  await until(() => bob.closed === 'left');
});
test('a phone without this version of the game says so, and both can go on', async () => {
  const { ann, bob } = await two({ hasGame: false });
  ann.call('00000002');
  await until(() => ann.refused.length);
  assert.deepEqual(ann.refused, ['version']);
  assert.equal(ann.nearby.isBusy, false);
  assert.equal(bob.nearby.isBusy, false);
});
test('a phone that connects and says nothing, or something wrong, blocks nobody', async () => {
  const { sky, ann, bob } = await two();
  const odd = sky.phone('00000003');
  odd.onEvent = () => {};
  odd.send({ t: 'look', name: 'Odd' });
  odd.send({ t: 'call', id: '00000001' });
  await until(() => sky.isLinked('00000001'));
  for (const data of ['', '{', 'null', '[]', '{"ask":null}', '{"ask":{"key":7}}', '{"room":{"t":"leave"}}', '{"yes":true}', '{"no":1}']) odd.send({ t: 'text', data });
  await until(() => !sky.isLinked('00000001'));
  sky.tell();
  bob.call('00000001');
  await until(() => ann.games && bob.games);
  odd.send({ t: 'call', id: '00000001' });
  ann.meeting.cancel(); ann.nearby.end();
  await until(() => bob.closed === 'left');
});
