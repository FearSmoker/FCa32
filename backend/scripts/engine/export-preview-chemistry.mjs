import { writeFileSync } from 'node:fs';
import { Archive } from '../../src/db/catalog.mjs';
import { loadLeagues } from '../../src/db/leagues.mjs';
import { chemistryIdentity, prepareHistories } from '../../src/game/engine/adapter.mjs';

// Rebuild the browser-only preview index after updating the catalogs.
const ucl = new Archive('ucl');
const worldCup = new Archive('worldcup');
const leagues = loadLeagues(ucl);
const archives = [...new Set([ucl,worldCup,...Array.from(leagues.values(),league => league.archive)])];
const competitions = archives.map(archive => archive.code);
try {
  prepareHistories(archives);
  for (const archive of [ucl,worldCup]) {
    const squads = [];
    const indices = new Map();
    const players = Object.create(null);
    for (const row of archive.db.prepare('SELECT player_id,nationality_code FROM players ORDER BY player_id').iterate()) {
      const {chemistryNation,squadHistory} = chemistryIdentity(archive,row.player_id,row.nationality_code);
      if (!chemistryNation && !squadHistory.length) continue;
      players[row.player_id] = [chemistryNation ?? null,squadHistory.map(squad => {
        if (!indices.has(squad)) {
          indices.set(squad,squads.length);
          squads.push([squad.squadId,squad.teamId,competitions.indexOf(squad.competitionId),
            squad.season,squad.nationalTeam ? 1 : 0,squad.finishStage,squad.championStage,
            squad.wins ?? 0,squad.matchesPlayed ?? 0]);
        }
        return indices.get(squad);
      })];
    }
    const output = new URL(`../../../frontend/public/data/${archive.code}/lineup-chemistry.json`,import.meta.url);
    writeFileSync(output,JSON.stringify({competitions,squads,players})+'\n');
  }
} finally {
  for (const archive of archives) archive.db.close();
}
