import { readFileSync } from 'node:fs';
import { engineTactics } from './adapter.mjs';

const data = JSON.parse(readFileSync(new URL('../../../db/reference/historical-ai-tactics.json', import.meta.url), 'utf8'));

export function historicalTacticsLookup({profiles, squads, leagueFallbacks = {}}) {
  const supported = profiles.map(([formations, styles]) => ({
    formations, playstyles: styles.map(style => engineTactics(undefined, style).playstyle),
  }));
  return (squadId, allowLeagueFallback = true) => {
    const direct = supported[squads[squadId]];
    const fallback = allowLeagueFallback ? supported[leagueFallbacks[squadId]] : undefined;
    return direct ?? (fallback && {...fallback, leagueFallback:true});
  };
}

export const originalAiTactics = historicalTacticsLookup(data);

export function archivedAiTactics(archive, squad) {
  if (!archive.international) return originalAiTactics(squad.squad_id);
  const profile=archive.nationalTactics.get(squad.edition_year,squad.team_id);
  if (!profile) return;
  return {formations:Object.keys(JSON.parse(profile.formation_counts)),
    playstyles:JSON.parse(profile.playstyles).map(style=>engineTactics(undefined,style).playstyle)};
}

export class OriginalTacticsUnavailable extends Error {}
