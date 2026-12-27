/* Builds live/www, the page of the live rooms: node tools/build-live.js
   The built files are kept in the repository, as kit/three.js is, so the server never needs this step. */
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const LIVE = path.join(import.meta.dirname, '../live'), OUT = path.join(LIVE, 'www');
for (const f of fs.existsSync(OUT) ? fs.readdirSync(OUT) : []) fs.unlinkSync(path.join(OUT, f));
await build({
  entryPoints: { app: path.join(LIVE, 'client/main.js') }, outdir: OUT, bundle: true, splitting: true, minify: true, format: 'esm', target: ['es2022', 'safari16'], legalComments: 'inline',
  chunkNames: '[name]-[hash]', banner: { js: '/* Built by tools/build-live.js. SPDX-License-Identifier: AGPL-3.0-only */' },
});
await build({ entryPoints: { app: path.join(LIVE, 'client/style.css') }, outdir: OUT, bundle: true, minify: true, loader: { '.woff2': 'file' }, assetNames: '[name]', target: ['safari16'] });
