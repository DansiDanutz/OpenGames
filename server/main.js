import fs from 'node:fs';
import path from 'node:path';
import { readLibrary } from '../app/library.js';
import { createLive } from '../live/server/index.js';
import { createAccounts } from './accounts.js';
import { createReport, readAdmins } from './admin.js';
import { createGitHub } from './github.js';
import { createGoogle } from './google.js';
import { createLeaderboard } from './leaderboard.js';
import { createMail } from './mail.js';
import { startMatchServer } from './match-server.js';
import { createPlay, joinPages } from './play.js';
import { createPush } from './push.js';
import { createSite } from './site.js';
import { inLanguages } from './lang.js';
import { counted, createStats } from './stats.js';
import { createOffline } from './offline.js';
import { startStun } from './stun.js';

const ROOT = path.join(import.meta.dirname, '..');
const { PORT = '4310', HOST = '127.0.0.1', TRUST_PROXY = '0', DATA_DIR, STUN_PORT, PLAY_DOMAIN, RESEND_API_KEY, MAIL_FROM, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PRIVACY_CONTACT, ADMIN_EMAILS } = process.env;
const number = (name, text, max) => {
  const n = Number(text);
  if (!Number.isInteger(n) || n < 0 || n > max) throw new Error(`${name} must be a whole number up to ${max}`);
  return n;
};
const approved = JSON.parse(fs.readFileSync(path.join(ROOT, 'library.lock.json'), 'utf8'));
const games = readLibrary(path.join(ROOT, 'games'), path.join(ROOT, 'kit'), approved);
const admins = readAdmins(ADMIN_EMAILS);
const library = games.map(({ id, hash, options, dir, rules }) => ({ id, hash, options, rulesPath: path.join(dir, rules) }));
let leaderboard = null, stats = null, accounts = null, push = null;
if (DATA_DIR) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // Each way to sign in is on only when it is set up, and only where somebody answers for the addresses.
  const host = () => PLAY_DOMAIN;
  if (PLAY_DOMAIN) push = createPush({ file: path.join(DATA_DIR, 'push.json'), contact: `https://${PLAY_DOMAIN}` });
  const mail = RESEND_API_KEY && MAIL_FROM ? createMail({ key: RESEND_API_KEY, from: MAIL_FROM }) : null;
  const google = GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET ? createGoogle({ id: GOOGLE_CLIENT_ID, secret: GOOGLE_CLIENT_SECRET, host }) : null;
  if ((mail || google) && PRIVACY_CONTACT && PLAY_DOMAIN) {
    const github = admins.length ? createGitHub() : null;
    accounts = createAccounts({ file: path.join(DATA_DIR, 'accounts.db'), contact: PRIVACY_CONTACT, host, mail, google, admins, games: games.map(({ id, name }) => ({ id, name })),
      report: () => createReport({ games, stats, leaderboard, github })(),
      moved: (m) => leaderboard.move(m), removed: (id) => leaderboard.remove(id) });
  }
  leaderboard = createLeaderboard({ file: path.join(DATA_DIR, 'leaderboard.db'), library, ...(accounts ? { owner: accounts.owner } : {}) });
  stats = createStats({ file: path.join(DATA_DIR, 'stats.db'), library });
}
const live = await createLive({ games, ranks: leaderboard?.live, push });
const play = createPlay({ games, stunPort: STUN_PORT ? number('STUN_PORT', STUN_PORT, 65535) : null });
const pages = joinPages(live.pages, inLanguages(createSite({ games, stats, ranked: leaderboard?.players, overall: leaderboard?.overall, missions: accounts?.missions, contact: accounts ? PRIVACY_CONTACT : null, ways: accounts?.ways, isAlerting: !!push })), play, createOffline({ play, live: live.pages }));
const site = stats ? counted(pages, stats) : pages;
const server = await startMatchServer({ port: number('PORT', PORT, 65535), host: HOST, proxies: number('TRUST_PROXY', TRUST_PROXY, 5), leaderboard, stats, site, accounts, live, push });
const stun = STUN_PORT ? await startStun({ port: number('STUN_PORT', STUN_PORT, 65535), host: HOST }) : null;
console.log(`OpenGames match server on port ${server.port}. Leaderboards: ${leaderboard ? 'on' : 'off (set DATA_DIR)'}. Sign-in: ${accounts ? Object.keys(accounts.ways).filter((w) => accounts.ways[w]).join(' and ') : 'off'}. STUN: ${stun ? `port ${stun.port}` : 'off (set STUN_PORT)'}. Notifications: ${push ? 'on' : 'off (set DATA_DIR and PLAY_DOMAIN)'}. Admins: ${accounts ? admins.length : 0}.`);

const stop = async () => {
  await Promise.all([server.close(), stun?.close()]);
  leaderboard?.close();
  stats?.close();
  accounts?.close();
  process.exit(0);
};
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop);
