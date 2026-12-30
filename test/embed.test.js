import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { letIn, readEmbedOrigin } from '../server/embed.js';

const ROOT = path.join(import.meta.dirname, '..');
const WORLD = 'https://world.example.org';
const ancestors = (EMBED_ORIGIN) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
  import { readLibrary } from './app/library.js';
  import { createPlay } from './server/play.js';
  import { createSite } from './server/site.js';
  const games = readLibrary('games', 'kit'), g = games[0], play = createPlay({ games }), site = createSite({ games });
  const of = (page) => page.headers['content-security-policy'].split('; ').find((r) => r.startsWith('frame-ancestors'));
  console.log(JSON.stringify([of(site('/')), of(play('/play')), of(play('/quest')), of(play('/table/' + g.id + '/' + g.page)), of(play('/web/frame.html'))]));
`], { cwd: ROOT, env: { ...process.env, EMBED_ORIGIN } }));

test('nobody may show OpenGames in a page unless the server is told who', () => {
  assert.deepEqual(ancestors(''), [...Array(3).fill("frame-ancestors 'none'"), ...Array(2).fill("frame-ancestors 'self'")]);
});
test('one website is let in, also around the frames of the games', () => {
  assert.deepEqual(ancestors(WORLD), [...Array(3).fill(`frame-ancestors ${WORLD}`), ...Array(2).fill(`frame-ancestors 'self' ${WORLD}`)]);
});
test('nothing else in the rules changes', () => {
  assert.equal(letIn("default-src 'none'; frame-ancestors 'none'", null), "default-src 'none'; frame-ancestors 'none'");
  assert.equal(letIn("sandbox allow-scripts; frame-src 'none'; frame-ancestors 'self'", WORLD), `sandbox allow-scripts; frame-src 'none'; frame-ancestors 'self' ${WORLD}`);
});
test('only one exact https address is taken', () => {
  for (const none of [undefined, '']) assert.equal(readEmbedOrigin(none), null);
  assert.equal(readEmbedOrigin(WORLD), WORLD);
  for (const bad of ['*', 'https:', 'http://world.example.org', `${WORLD}/`, `${WORLD}/play`, 'https://*.example.org', `${WORLD} https://other.example.org`, `${WORLD}; script-src *`, 'world.example.org']) assert.throws(() => readEmbedOrigin(bad), /EMBED_ORIGIN/, bad);
});
