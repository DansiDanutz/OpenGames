/* Builds the app for the iPhone and iPad: node tools/pack-ios.js --server wss://play.example.org [--stun-port 3478] [what]
   Without more it only puts the pages of /play into dist/ios/site, and ios/OpenGames.xcodeproj can be opened in Xcode.
     --simulator   builds the app for the iPhone simulator
     --test <id>   runs ios/Tests on the simulator with that id or name; a match server has to run at --server
     --archive     builds dist/ios/OpenGames.xcarchive for the App Store; with --team <id> signed for that team
   Needs Xcode 26 or newer for everything but the pages. */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { phoneSite } from './phone-site.js';

const ROOT = path.join(import.meta.dirname, '..'), OUT = path.join(ROOT, 'dist/ios'), SITE = path.join(OUT, 'site');
const value = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? null : process.argv[i + 1]; };
const has = (name) => process.argv.includes(`--${name}`);
const stop = (text) => { console.error(text); process.exit(1); };
const [, scheme, host] = /^(wss?):\/\/([a-z0-9.-]+(?::\d{1,5})?)$/.exec(value('server') ?? '') ?? stop('Give the match server: --server wss://play.example.org');
if (scheme === 'ws' && (has('archive') || !/^(127\.0\.0\.1|localhost)(:|$)/.test(host))) stop('Only a test on this computer goes without TLS.');
const team = value('team');
if (team !== null && !/^[A-Z0-9]{10}$/.test(team)) stop('A team id has ten letters and numbers.');

const site = `${scheme === 'wss' ? 'https' : 'http'}://${host}`;
const { index, files } = await phoneSite({ host, stunPort: value('stun-port') ? Number(value('stun-port')) : null, app: 'ios', site });
fs.rmSync(SITE, { recursive: true, force: true });
fs.mkdirSync(SITE, { recursive: true });
for (const [name, body] of files) fs.writeFileSync(path.join(SITE, name), body);
fs.writeFileSync(path.join(SITE, 'index.json'), JSON.stringify({ ...index, site }));
console.log(`${files.size} files in dist/ios/site`);

const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
/* The App Store wants a higher number for every build that is sent there. */
const build = value('build') ?? '1';
if (!/^\d{1,9}$/.test(build)) stop('--build takes a whole number.');
const xcode = (...args) => execFileSync('xcodebuild', ['-project', path.join(ROOT, 'ios/OpenGames.xcodeproj'), '-scheme', 'OpenGames', '-derivedDataPath', path.join(OUT, 'build'), ...args, `MARKETING_VERSION=${version}`, `CURRENT_PROJECT_VERSION=${build}`, `APP_HOST=${host.split(':')[0]}`], { stdio: 'inherit' });
if (has('simulator')) xcode('-destination', 'generic/platform=iOS Simulator', '-configuration', 'Debug', 'build', 'CODE_SIGNING_ALLOWED=NO');
if (has('test')) xcode('-destination', `platform=iOS Simulator,${/^[0-9A-F-]{36}$/.test(value('test')) ? 'id' : 'name'}=${value('test')}`, 'test', '-retry-tests-on-failure', '-test-iterations', '3');   // GitHub's Macs sometimes stand still for half a minute
if (has('archive')) {
  xcode('-destination', 'generic/platform=iOS', '-archivePath', path.join(OUT, 'OpenGames.xcarchive'), 'archive', ...(team ? [`DEVELOPMENT_TEAM=${team}`, '-allowProvisioningUpdates'] : ['CODE_SIGNING_ALLOWED=NO']));
  console.log(team ? 'dist/ios/OpenGames.xcarchive' : 'dist/ios/OpenGames.xcarchive, without a signature: it can only be looked at');
}
