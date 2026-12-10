import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const catalogs = {
  worldcup: 'WorldCup_Player_Dataset.sqlite',
  ucl: 'UCL_Player_Dataset.sqlite',
  'premier-league': 'premier-league.sqlite',
  'la-liga': 'la-liga.sqlite',
  'ligue-1': 'ligue-1.sqlite',
  bundesliga: 'bundesliga.sqlite',
  'serie-a': 'serie-a.sqlite',
};

// UEFA's numeric IDs are the largest list. Store them without the repeated provider prefix.
const compactId = (id) => /^uefa:[1-9]\d{0,13}$/.test(id) ? Number(id.slice(5)) : id;

for (const [catalog, filename] of Object.entries(catalogs)) {
  const file = new URL(`../src/data/player-badges/${catalog}.json`, import.meta.url);
  const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  const players = new Set(saved.map(id => typeof id === 'number' ? id : compactId(id)));
  const db = new DatabaseSync(new URL(`../../backend/db/${filename}`, import.meta.url), { readOnly: true });
  try {
    for (const { player_id } of db.prepare('SELECT DISTINCT player_id FROM player_editions ORDER BY player_id').iterate()) {
      players.add(compactId(player_id));
    }
  } finally {
    db.close();
  }
  writeFileSync(file, JSON.stringify([...players]) + '\n');
  console.log(catalog, players.size, 'player badges');
}
