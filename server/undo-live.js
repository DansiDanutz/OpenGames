/* Takes everything the live rooms changed out of the leaderboards: node server/undo-live.js <leaderboard.db>
   Stop the server first. A copy of the file as it was is kept beside it. Matches of /play stay as they are. */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

/* Returns { rounds, copy }. */
export function undoLive(file, copy = `${file}.before-undo-${Date.now()}`) {
  if (!fs.existsSync(file)) throw new Error(`there is no ${file}`);
  const db = new DatabaseSync(file);
  try {
    db.prepare('VACUUM INTO ?').run(copy);
    db.exec('BEGIN IMMEDIATE');
    const { rounds } = db.prepare('SELECT count(DISTINCT round) AS rounds FROM live').get();
    const sums = db.prepare('SELECT game, pub, sum(gain) AS gain, sum(wins) AS wins, sum(losses) AS losses, sum(draws) AS draws, sum(unfinished) AS unfinished FROM live GROUP BY game, pub').all();
    const back = db.prepare('UPDATE players SET rating = rating - ?, wins = wins - ?, losses = losses - ?, draws = draws - ?, unfinished = unfinished - ? WHERE game = ? AND pub = ?');
    const gone = db.prepare('DELETE FROM players WHERE game = ? AND pub = ? AND wins + losses + draws + unfinished = 0');
    for (const s of sums) {
      back.run(s.gain, s.wins, s.losses, s.draws, s.unfinished, s.game, s.pub);
      gone.run(s.game, s.pub);
    }
    db.exec("DELETE FROM matches WHERE ticket LIKE 'live:%'; DELETE FROM live; COMMIT");
    return { rounds, copy };
  } finally { db.close(); }                              // what was not finished is undone
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { rounds, copy } = undoLive(process.argv[2] ?? '');
  console.log(`${rounds} rounds of live rooms were taken back. The file as it was: ${copy}`);
}
