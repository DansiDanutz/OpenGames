/* Lists the texts of the site that have no Romanian yet: node tools/words.js
   It reads the code roughly: a text is a string that begins with a capital and has a space in it. So it may name one
   that nobody sees; test/language.e2e.js looks at the real pages. What is missing here is shown in English. */
import fs from 'node:fs';
import path from 'node:path';
import { allInRomanian } from '../server/lang.js';

const ROOT = path.join(import.meta.dirname, '..'), PLACES = ['app/shell', 'web', 'live/client', 'live/server', 'games', 'kit'];
const LEFT_OUT = /^(?:web\/quest-boards|web\/sw|kit\/(?:three|check|check-run|engine)\.js|app\/shell\/admin\.js)/;
const files = PLACES.flatMap((place) => fs.readdirSync(path.join(ROOT, place), { recursive: true }).map((f) => `${place}/${f}`.replaceAll('\\', '/'))).filter((f) => f.endsWith('.js') && !LEFT_OUT.test(f));
let count = 0;
for (const file of files) {
  const code = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm, '');
  for (const [, , plain, filled] of code.matchAll(/(['`])(?:(?<=')((?:[^'\\\n]|\\.)*)'|(?<=`)((?:[^`\\]|\\.)*)`)/g)) {
    const text = (plain ?? filled).replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '7').replace(/\\u([0-9a-f]{4})/g, (_, x) => String.fromCharCode(parseInt(x, 16))).replace(/\\n/g, ' ').replace(/\\(.)/g, '$1');
    if (!/^[A-Z“🏆].* /su.test(text) || /[<>{};=]|^\w+ \d+px/.test(text) || allInRomanian(text) !== null) continue;
    console.log(`${file}: ${text}`);
    count += 1;
  }
}
console.log(count ? `${count} texts without Romanian.` : 'Every text that was found has Romanian.');
