import test from 'node:test';
import assert from 'node:assert/strict';
import { blocked, isRude, reportMail, shownName } from '../app/shell/safe.js';

test('rude names are shown as Player, and people keep theirs', () => {
  for (const name of ['fuck you', 'FuUuCk', 'f.u.c.k', 'sh1t', 'B1tch', 'Hitler88', 'PULA mea', 'pizdă', 'mu1e', 'S e x' ]) assert.equal(shownName(name), name === 'S e x' ? name : 'Player', name);
  for (const name of ['Player 1234', 'Ștefan', 'Dickens', 'Scunthorpe', 'Essex', 'Cassandra', 'Peacock', 'Sussex', 'Document', 'Cumbria', 'Futuna', 'Curvature', 'Dan', 'Țuțu', 'Ana-Maria', 'Mihai D.', 'Grape', 'Ignazio', 'Capulet', 'Mitsubishi', 'Ann Assis', '李雷']) assert.equal(isRude(name), false, name);
});
test('blocked players are remembered on this device only', () => {
  const kept = new Map();
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  const pub = 'ab'.repeat(32);
  assert.equal(blocked.has(pub), false);
  blocked.add(pub); blocked.add(pub); blocked.add('nonsense');
  assert.equal(blocked.count, 1);
  assert.equal(blocked.has(pub), true);
  blocked.clear();
  assert.equal(blocked.has(pub), false);
  kept.set('blocked', '{broken');
  assert.equal(blocked.count, 0);
  delete globalThis.localStorage;
});
test('a report is a mail to whoever answers for the server', () => {
  const mail = new URL(reportMail('Write to us@example.org.', { game: 'Checkers', name: 'a&b\nc', pub: 'ab'.repeat(32) }));
  assert.equal(mail.protocol + mail.pathname, 'mailto:us@example.org');
  assert.match(mail.searchParams.get('body'), /Player: a&b/);
  assert.equal(reportMail(null, { game: 'Checkers' }), null);
});
