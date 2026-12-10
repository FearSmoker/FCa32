import { readFileSync } from 'node:fs';
import { Archive, completed } from './catalog.mjs';
import { COMPETITIONS } from '../game/engine/football-engine.mjs';

const profiles = ['premierLeague','laLiga','bundesliga','serieA','ligue1'];
const defaultManifest = new URL('../../db/league-catalogs.json',import.meta.url);

function readDefinitions() {
  try { return JSON.parse(readFileSync(defaultManifest,'utf8')); }
  catch(error) {
    if(error.code==='ENOENT') return [];
    throw error;
  }
}

export function loadLeagues(ucl, definitions=readDefinitions()) {
  if(!Array.isArray(definitions)) throw new Error('league-catalogs.json must contain an array of league definitions.');
  const leagues=new Map([['archive',{id:'archive',name:'Archive League',competition:'archiveLeague',teamCount:12,legs:2,archive:ucl}]]);
  const configured=new Set();
  for(const item of definitions) {
    const {id,name,competition,filename,editionYear,teamCount,legs=2}=item;
    if(!/^[a-z][a-z0-9-]{1,31}$/.test(id)||leagues.has(id)||!name?.trim()||
      !profiles.includes(competition)||!Object.hasOwn(COMPETITIONS,competition)||configured.has(competition)||
      !/^[\w.-]+\.sqlite$/.test(filename)||!Number.isInteger(editionYear)||
      !Number.isInteger(teamCount)||teamCount<4||teamCount>24||![1,2].includes(legs))
      throw new Error('Invalid league catalog definition for '+(id??'unknown league'));
    const archive=new Archive(id,filename);
    const league={id,name,competition,teamCount,legs,archive};
    const domestic=archive.db.prepare("SELECT 1 FROM sqlite_master WHERE name='club_tactics'").get();
    if(domestic) {
      league.editions=new Map();
      const heritage=archive.historical ? new Map(archive.db.prepare('SELECT * FROM historical_editions').all()
        .map(row=>[row.edition_year,row])) : new Map();
      const byYear=Map.groupBy(archive.squads.filter(squad=>completed(squad)||squad.edition_status==='in_progress'),
        squad=>squad.edition_year);
      for(const row of archive.db.prepare(`
        SELECT edition_year,edition,team_count,matches,scheduled_matches,goals_per_match,draw_rate,home_goals,away_goals,
               teams.team_name champion,editions.status
        FROM editions LEFT JOIN teams ON teams.team_id=editions.champion_id ORDER BY edition_year DESC`).all()) {
        const pool=byYear.get(row.edition_year)??[];
        const historical=heritage.get(row.edition_year);
        const inProgress=row.status==='in_progress';
        const snapshot=inProgress ? archive.db.prepare(`
          SELECT max(CASE WHEN status='played' THEN match_date END) resultsThrough,
            max(CASE WHEN EXISTS (SELECT 1 FROM appearances a WHERE a.match_id=m.match_id) THEN match_date END) lineupsThrough
          FROM matches m WHERE edition_year=?`).get(row.edition_year) : undefined;
        if(pool.length!==row.team_count||(!historical&&pool.some(squad=>squad.draft_cards<11||!squad.goalkeepers)))
          throw new Error('Incomplete league edition '+id+' '+row.edition);
        league.editions.set(row.edition_year,{editionYear:row.edition_year,edition:row.edition,teamCount:row.team_count,pool,
          matches:row.matches,scheduledMatches:row.scheduled_matches,goalsPerMatch:row.goals_per_match,drawRate:row.draw_rate,
          homeGoals:row.home_goals,awayGoals:row.away_goals,champion:historical?historical.historical_champion:row.champion,
          historical:Boolean(historical)&&!inProgress,inProgress,snapshot,
          clubsWithPlayerCards:pool.filter(squad=>squad.draft_cards>0).length,
          competitionName:historical?.competition_name,format:historical?.format,
          pointsForWin:historical?.points_for_win??3,rosterEvidence:historical?.evidence??'lineups',
          bonusRule:id==='ligue-1'&&[1974,1975,1976].includes(row.edition_year)
            ? row.edition_year===1974?'three_goals':'three_goal_win'
            : undefined,
          sourceUrls:historical?JSON.parse(historical.source_urls):undefined,fixtureDatesRecorded:historical?.fixture_dates_recorded,
          draftAvailable:historical?historical.club_draft_count>=Math.ceil(row.team_count*.8):true});
      }
      if(league.editions.get(editionYear)?.teamCount!==teamCount) throw new Error('Invalid default league edition '+id);
      league.editionYear=editionYear;
      league.fixtures=archive.db.prepare(`
        SELECT home_team_id,away_team_id,stage,phase,match_date,status FROM matches WHERE edition_year=?
        ORDER BY CAST(stage AS INTEGER),match_date,match_id`);
    } else {
      const pool=archive.squads.filter(squad=>completed(squad)&&squad.edition_year===editionYear&&archive.compatibility(squad).length);
      if(new Set(pool.map(squad=>squad.team_id)).size<teamCount)
        throw new Error('League catalog '+id+' has fewer playable clubs than its team count.');
      archive.squads=pool;
      archive.byId=new Map(pool.map(squad=>[squad.squad_id,squad]));
    }
    leagues.set(id,league);
    configured.add(competition);
  }
  return leagues;
}

export function selectLeagueEdition(league, year=league.editionYear) {
  if(!league.editions) return year===undefined ? league : null;
  const selected=league.editions.get(year);
  return selected ? {...league,...selected} : null;
}

export function publicLeague(league) {
  const {id,name,teamCount,legs,editionYear,edition,matches,scheduledMatches,goalsPerMatch,drawRate,champion,historical,
    competitionName,format,pointsForWin,rosterEvidence,sourceUrls,fixtureDatesRecorded,draftAvailable,inProgress,snapshot,
    clubsWithPlayerCards}=league;
  return {id,name,teamCount,legs,editionYear,edition,matches,scheduledMatches,goalsPerMatch,drawRate,champion,historical,
    competitionName,format,pointsForWin,rosterEvidence,sourceUrls,fixtureDatesRecorded,draftAvailable,inProgress,snapshot,
    clubsWithPlayerCards};
}
export const publicLeagueCatalog = league => ({...publicLeague(selectLeagueEdition(league)),
  editions:league.editions ? [...league.editions.values()].map(entry=>publicLeague({...league,...entry})) : undefined});
