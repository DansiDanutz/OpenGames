/* The worker that keeps the app on a phone (web/sw.js), with the list of every file it has to keep, and the small one that
   shows notifications (web/alerts-sw.js). */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { asset, serve } from './play.js';

const WORKER = fs.readFileSync(path.join(import.meta.dirname, '../web/sw.js'));
const ALERTS = fs.readFileSync(path.join(import.meta.dirname, '../web/alerts-sw.js'));
const POLICY = "default-src 'none'; connect-src 'self'";

/* Each set of pages names its files in `saved` as [address, mark], and the page that stands for all of its pages in `standIn`. */
export function createOffline({ play, live = null }) {
  const files = [...play.saved, ...(live?.saved ?? [])].sort(([a], [b]) => (a < b ? -1 : 1));
  const facts = { VERSION: createHash('sha256').update(JSON.stringify(files)).update(WORKER).digest('hex').slice(0, 16), FILES: files, PAGES: { play: play.standIn, live: live?.standIn ?? null, quest: play.quest ?? null } };
  const head = Object.entries(facts).map(([name, value]) => `const ${name} = ${JSON.stringify(value)};\n`).join('');
  return serve(new Map([['/sw.js', asset('sw.js', head + WORKER, POLICY)], ['/alerts-sw.js', asset('alerts-sw.js', ALERTS, POLICY)]]));
}
