/* Every page and file of the app in a browser, as the server sends them, for the app on a phone (android/ and ios/). */
import fs from 'node:fs';
import path from 'node:path';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { asset, createPlay, joinPages, serve, swap } from '../server/play.js';

const ROOT = path.join(import.meta.dirname, '..');
const PLAY = '/web/play.html';
/* A phone reads these from the file itself, or has no use for them. */
const LEFT_OUT = ['content-type', 'cache-control', 'vary', 'etag'];

/* host: the server the app belongs to. stunPort: its STUN port. app: 'android' or 'ios'. site: the address of the website,
   for an app whose pages have another one. Returns { index, files }; index.pages says which file
   stands for /play, /live and /quest. */
export async function phoneSite({ host, stunPort = null, app = 'android', site = null }) {
  const approved = JSON.parse(fs.readFileSync(path.join(ROOT, 'library.lock.json'), 'utf8'));
  const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'), approved);
  const live = await createLive({ games }), play = createPlay({ games, stunPort });
  const shell = play(PLAY).body.toString(), phone = fs.readFileSync(path.join(ROOT, 'web/phone.js'));
  const policy = play(PLAY).headers['content-security-policy'];
  const rooms = live.pages(live.pages.standIn);
  const own = serve(new Map([
    [PLAY, asset('play.html', swap(swap(shell, '<html lang="en">', `<html lang="en" data-app="${app}"${site ? ` data-site="${site}"` : ''}>`),
      '<script type="module" src="/web/desk.js"></script>', '<script type="module" src="/web/desk.js"></script><script type="module" src="/web/phone.js"></script>'), policy.replace("connect-src 'self'", "connect-src 'self' WSHOST"))],
    ['/web/phone.js', asset('phone.js', phone)],
    // The live rooms hear it too, so that they do not offer to install an app somebody is already in (web/install.js).
    [live.pages.standIn, asset('live.html', swap(rooms.body.toString(), '<html lang="en">', `<html lang="en" data-app="${app}">`), rooms.headers['content-security-policy'].replace("connect-src 'self'", "connect-src 'self' WSHOST"))],
  ]));
  const pages = joinPages(own, play, live.pages);
  const index = { host, pages: { play: play.standIn, live: live.pages.standIn, quest: play.quest }, files: {} }, files = new Map();
  for (const address of new Set([...play.saved, ...live.pages.saved].map(([a]) => a).concat('/web/phone.js'))) {
    const { headers, body } = pages(address, { host });
    const [, type, charset = null] = /^([^;]+)(?:;\s*charset=(.+))?$/.exec(headers['content-type']);
    const file = `${files.size}${path.extname(address) || '.bin'}`;
    files.set(file, Buffer.from(body));
    index.files[address] = { file, type, charset, headers: Object.fromEntries(Object.entries(headers).filter(([name]) => !LEFT_OUT.includes(name))) };
  }
  return { index, files };
}
