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
