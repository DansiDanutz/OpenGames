/* Pictures of real matches, by game: node tools/make-covers.js takes them. */
import fs from 'node:fs';
import path from 'node:path';

const COVERS = path.join(import.meta.dirname, 'covers');
export const covers = new Map(fs.readdirSync(COVERS).filter((f) => f.endsWith('.jpg')).map((f) => [f.slice(0, -4), fs.readFileSync(path.join(COVERS, f))]));
/* What a chat shows under a link to a game. A game without a picture of its own shows the one of the live rooms. */
export const previewOf = (id) => (covers.has(id) ? { picture: `/covers/${id}`, width: 720, height: 480 } : { picture: '/live/og.jpg', width: 1200, height: 630 });
