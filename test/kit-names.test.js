/* The kit holds only a part of three.js. A name that is missing there is undefined, and nothing says so until a picture is wrong. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.join(import.meta.dirname, '..');
const files = [...fs.readdirSync(path.join(ROOT, 'kit')).filter((f) => f.endsWith('.js') && f !== 'three.js').map((f) => path.join('kit', f)),
  ...fs.readdirSync(path.join(ROOT, 'games')).flatMap((g) => fs.readdirSync(path.join(ROOT, 'games', g)).filter((f) => f.endsWith('.js')).map((f) => path.join('games', g, f)))];

test('every part of three.js that the kit and the games use is in kit/three.js', async () => {
  const kit = await import('../kit/three.js'), missing = [];
  for (const file of files) {
    for (const [, name] of fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(/\b(?:T|THREE)\.([A-Z]\w+)/g)) if (!(name in kit)) missing.push(`${file}: ${name}`);
  }
  assert.deepEqual(missing, []);
});
test('every sound that a page asks for is in kit/sound.js', () => {
  const known = [...fs.readFileSync(path.join(ROOT, 'kit/sound.js'), 'utf8').matchAll(/^ {4}(\w+)\((?:pan)?\) \{/gm)].map((m) => m[1]), missing = [];
  assert.equal(known.length, 15);
  for (const file of [...files, 'web/quest.js']) for (const [, name] of fs.readFileSync(path.join(ROOT, file), 'utf8').matchAll(/\b(?:sound\.)?play\('(\w+)'/g)) if (!known.includes(name)) missing.push(`${file}: ${name}`);
  assert.deepEqual(missing, []);
});
