/* Builds the app for Android phones: node tools/pack-android.js --server wss://play.example.org [--stun-port 3478] [--debug]
   Needs a JDK (17 or newer) and the Android SDK (ANDROID_HOME) with a platform of 35 or newer and its build tools. No
   Gradle and no libraries. The key that signs it is made once and kept in ANDROID_KEYSTORE (or ~/.android/opengames.keystore):
   a phone takes an update only when the same key signed it, so keep that file. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { androidSite } from './android-site.js';

const ROOT = path.join(import.meta.dirname, '..'), HERE = path.join(ROOT, 'android'), OUT = path.join(ROOT, 'dist/android');
const value = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? null : process.argv[i + 1]; };
const stop = (text) => { console.error(text); process.exit(1); };
const host = /^wss:\/\/([a-z0-9.-]+(?::\d{1,5})?)$/.exec(value('server') ?? '')?.[1];
if (!host) stop('Give the match server: --server wss://play.example.org');
const stunPort = value('stun-port') ? Number(value('stun-port')) : null;
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
if (!sdk) stop('Set ANDROID_HOME to the Android SDK.');

const numbers = (v) => v.replace(/^\D+/, '').split('.').map(Number);
const newest = (dir, isGood) => {
  const all = fs.existsSync(path.join(sdk, dir)) ? fs.readdirSync(path.join(sdk, dir)).filter((v) => /^(android-)?\d+(\.\d+)*$/.test(v) && isGood(numbers(v)[0])) : [];
  const [best] = all.sort((a, b) => { const x = numbers(a), y = numbers(b); return y[0] - x[0] || (y[1] ?? 0) - (x[1] ?? 0) || (y[2] ?? 0) - (x[2] ?? 0); });
  return best ? path.join(sdk, dir, best) : stop(`The Android SDK has no ${dir} of 35 or newer.`);
};
const tools = newest('build-tools', (n) => n >= 35), platform = path.join(newest('platforms', (n) => n >= 35), 'android.jar');
const isWindows = process.platform === 'win32';
const run = (program, args) => execFileSync(program, args, { stdio: ['ignore', 'inherit', 'inherit'], shell: isWindows && program.endsWith('.bat') });
const tool = (name, isScript = false) => path.join(tools, name + (isWindows ? (isScript ? '.bat' : '.exe') : ''));
const find = (dir, end) => fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(end)).map((f) => path.join(dir, f));

fs.rmSync(OUT, { recursive: true, force: true });
for (const dir of ['assets/site', 'res', 'java', 'classes']) fs.mkdirSync(path.join(OUT, dir), { recursive: true });
const { index, files } = await androidSite({ host, stunPort });
for (const [name, body] of files) fs.writeFileSync(path.join(OUT, 'assets/site', name), body);
fs.writeFileSync(path.join(OUT, 'assets/site/index.json'), JSON.stringify(index));
fs.cpSync(path.join(HERE, 'res'), path.join(OUT, 'res'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'res/drawable-nodpi'));
fs.copyFileSync(path.join(ROOT, 'packaging/icon.png'), path.join(OUT, 'res/drawable-nodpi/icon.png'));

const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')), [a, b, c] = numbers(version);
const at = (f) => path.join(OUT, f);
run(tool('aapt2'), ['compile', '--dir', at('res'), '-o', at('res.zip')]);
run(tool('aapt2'), ['link', '-I', platform, '--manifest', path.join(HERE, 'AndroidManifest.xml'), '-A', at('assets'), '--java', at('java'), '-o', at('open.apk'),
  '--version-name', version, '--version-code', String(a * 10000 + b * 100 + c), ...(process.argv.includes('--debug') ? ['--debug-mode'] : []), at('res.zip')]);
run('javac', ['--release', '17', '-Xlint:-options', '-nowarn', '-cp', platform, '-d', at('classes'), ...find(path.join(HERE, 'src'), '.java'), ...find(at('java'), '.java')]);
run(tool('d8', true), ['--release', '--min-api', '29', '--lib', platform, '--output', OUT, ...find(at('classes'), '.class')]);
run('jar', ['--update', '--file', at('open.apk'), '--no-manifest', '-C', OUT, 'classes.dex']);
run(tool('zipalign'), ['-f', '4', at('open.apk'), at('aligned.apk')]);

const store = process.env.ANDROID_KEYSTORE ?? path.join(os.homedir(), '.android/opengames.keystore'), word = `${store}.password`;
if (!fs.existsSync(store)) {
  fs.mkdirSync(path.dirname(store), { recursive: true });
  fs.writeFileSync(word, randomBytes(24).toString('hex'), { mode: 0o600 });
  run('keytool', ['-genkeypair', '-keystore', store, '-storetype', 'PKCS12', '-storepass:file', word, '-alias', 'opengames', '-keyalg', 'RSA', '-keysize', '3072', '-validity', '12000', '-dname', 'CN=OpenGames']);
  fs.chmodSync(store, 0o600);
  console.log(`A new key: ${store}. Keep it and ${path.basename(word)}, or phones will not take an update.`);
}
const apk = path.join(ROOT, 'dist', `OpenGames-${version}.apk`);
run(tool('apksigner', true), ['sign', '--ks', store, '--ks-key-alias', 'opengames', '--ks-pass', `file:${word}`, '--out', apk, at('aligned.apk')]);
run(tool('apksigner', true), ['verify', apk]);
console.log(`${path.relative(ROOT, apk)}, ${(fs.statSync(apk).size / 1e6).toFixed(1)} MB`);
