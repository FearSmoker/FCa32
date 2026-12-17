import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { COMPETITIONS_META, FORMATIONS } from '../../../frontend/src/config/brand.ts';
import { slotPositions } from '../../../frontend/src/config/positionRules.ts';
import { assignRoles } from '../game/positions.mjs';

const paths = { ucl: 'UCL_Player_Dataset.sqlite', worldcup: 'WorldCup_Player_Dataset.sqlite', euro:'euro.sqlite', copa:'copa.sqlite' };
const dbDirectory = new URL('../../db/', import.meta.url);
export const normalize = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();
const legendNames = new Set([
  'pele', 'diego maradona', 'garrincha', 'didi', 'zico', 'romario', 'ronaldinho', 'cafú',
  'roberto carlos', 'lev yashin', 'bobby moore', 'george best', 'paolo maldini', 'franco baresi',
  'andres iniesta', 'xavi', 'xavi hernandez', 'thierry henry', 'lionel messi', 'cristiano ronaldo',
  'johan cruyff', 'franz beckenbauer', 'ferenc puskas', 'alfredo di stefano', 'eusebio',
  'ousmane dembele', 'lamine yamal', 'vitinha', 'harry kane', 'kylian mbappe',
].map(normalize));
for (const file of ['BallonDOr.csv','ballon_dor_rankings.csv']) {
  const lines=readFileSync(new URL('sources/'+file, dbDirectory),'utf8').split(/\r?\n/).slice(1);
  for (const line of lines) {
    const [,rank,name]=line.split(',');
    if (/^[123](?:st|nd|rd)?$/.test(rank??'')&&name)
      legendNames.add(normalize(name.replace(/\[[^\]]*\]|\(\d+\)|"/g,'')));
  }
}
const legendBirthDate = new Map(Object.entries({
  pele: ['1940'], didi: ['1928'], zico: ['1953'], romario: ['1966'], ronaldinho: ['1980'],
  ronaldo: ['1976'], kaka: ['1982'], cafu: ['1970'], xavi: ['1980'], deco: ['1977'],
  eusebio: ['1942'], figo: ['1972'], garrincha: ['1933'], rivaldo: ['1972'], neymar: ['1992'],
  rodri: ['1996'], vitinha: ['2000-02-13'], raul: ['1977'], jorginho: ['1991'], amancio: ['1939'],
}));

const yamalRatings = {
  ucl: { playerId: 'uefa:250176450', byYear: { 2024: 92, 2025: 92, 2026: 90, 2027: 90 } },
  'la-liga': { playerId: 'tm:937958', byYear: { 2023: 90, 2024: 94, 2025: 93, 2026: 91, 2027: 91 } },
  euro: { playerId: 'intl:2b9e70764d09662693', byYear: { 2024: 94 } },
  worldcup: { playerId: 'fifa:484320', byYear: { 2026: 89 } },
};

function card(row, catalogCode) {
  const full = normalize(row.player_name);
  const alias = JSON.parse(row.aliases);
  const isLegend = [full,...alias].some(name => {
    const key = normalize(name);
    return legendNames.has(key) && (legendBirthDate.get(key)?.some(date=>row.date_of_birth.startsWith(date)) ?? key.includes(' '));
  });
  const {aliases, chemistry, edition_chemistry, ...result} = row;
  for (const key of ['detailed_positions','shirt_numbers','awards','estimated_attributes','roster_sources'])
    result[key] = JSON.parse(result[key]);
  for (const key of ['played_in_edition','ovr_is_modeled','position_is_estimated'])
    result[key] = Boolean(result[key]);
  if(result.historical_stat_coverage) result.historical_stat_coverage=JSON.parse(result.historical_stat_coverage);
  if (result.rating_source === 'Top-five squad supplement') {
    const evidence = JSON.parse(result.rating_match_evidence);
    result.historical_stat_coverage = {
      appearances: Number(evidence.apps_known === true),
      starts: Number(evidence.starts != null),
      minutes: Number(evidence.minutes != null),
      goals: Number(evidence.goals != null),
      assists: Number(evidence.assists != null),
    };
  }
  if(result.positions) {
    result.positions=JSON.parse(result.positions);
    result.archive_ovr=result.ovr;
    result.ovr=result.game_ovr;
    result.rating_provisional=Boolean(result.rating_provisional);
  }
  const adjustment = yamalRatings[catalogCode];
  const ovr = row.player_id === adjustment?.playerId ? adjustment.byYear[row.edition_year] : undefined;
  if (ovr !== undefined && ovr !== result.ovr) {
    result.ovr = ovr;
    if (result.game_ovr !== undefined) result.game_ovr = ovr;
    result.game_rating_basis = 'Competition and season rating adjustment';
  }
  return {...result,legend:result.tier ? result.tier !== 'standard' : isLegend};
}

export const roles = { GK: 'goalkeepers', DF: 'defenders', MF: 'midfielders', FW: 'forwards' };
export const fits = (squad, f) => Object.values(roles).every(key => squad[key] >= f[key]);
export const completed = squad => squad.edition_status === 'completed' && !['qualifying','withdrawn'].includes(squad.stage_reached);

export class Archive {
  constructor(code, filename = paths[code]) {
    this.code = code;
    this.db = new DatabaseSync(new URL(filename,dbDirectory), {readOnly:true});
    this.squads = this.db.prepare(`
      SELECT s.*,t.country_code FROM game_draft_squads s JOIN teams t USING(team_id)
      ORDER BY s.edition_year DESC,s.team_name,s.team_id
    `).all();
    this.byId = new Map(this.squads.map(s=>[s.squad_id,s]));
    this.editions = this.db.prepare('SELECT edition_year,edition FROM editions ORDER BY edition_year DESC').all();
    this.historical = Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='historical_editions'").get());
    const historicFields=this.historical?`, CASE WHEN e.player_id IS NOT NULL THEN
      json_object('goals',e.goals_known,'assists',e.assists_known,'minutes',e.minutes_known,'starts',e.starts_known)
      END historical_stat_coverage`:'';
    const historicJoin=this.historical?' LEFT JOIN historical_player_evidence e USING(edition_year,team_id,player_id)':'';
    const enriched=!!this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='game_enriched_cards'").get();
    const cardTable=enriched?'game_enriched_cards':'game_draft_cards';
    this.cards = this.db.prepare(`
      SELECT c.*,p.aliases${historicFields} FROM ${cardTable} c JOIN players p USING(player_id)${historicJoin}
      WHERE c.edition_year=? AND c.team_id=? AND c.draft_roster_status<>'transferred_out'
      ORDER BY c.${enriched?'game_ovr':'ovr'} DESC,c.player_id
    `);
    this.oneCard = this.db.prepare(`
      SELECT c.*,p.aliases${historicFields} FROM ${cardTable} c JOIN players p USING(player_id)${historicJoin}
      WHERE c.edition_year=? AND c.team_id=? AND c.player_id=?
    `);
    this.link = this.db.prepare('SELECT shared_matches FROM chemistry_links WHERE player_a=? AND player_b=?');
    this.editionLink = this.db.prepare('SELECT shared_matches FROM edition_chemistry_links WHERE edition_year=? AND team_id=? AND player_a=? AND player_b=?');
    this.clubTactics = this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='club_tactics'").get()
      ? this.db.prepare('SELECT * FROM club_tactics WHERE edition_year=? AND team_id=?') : null;
    this.international = ['euro','copa'].includes(code);
    this.nationalTactics = this.international ? this.db.prepare('SELECT * FROM national_tactics WHERE edition_year=? AND team_id=?') : null;
    this.clubHistory = this.historical
      ? this.db.prepare('SELECT * FROM historical_clubs WHERE edition_year=? AND team_id=?') : null;
    this.cache = new Map();
    this.squadRoles = new Map();
    const departures = this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='draft_roster_departures'").get();
    if(enriched) for(const row of this.db.prepare(`
      SELECT g.edition_year,g.team_id,j.value role,count(*) n FROM game_card_profiles g,json_each(g.positions) j
      ${departures?`WHERE NOT EXISTS (SELECT 1 FROM draft_roster_departures d
        WHERE d.edition_year=g.edition_year AND d.team_id=g.team_id AND d.player_id=g.player_id)`:''}
      GROUP BY g.edition_year,g.team_id,j.value`).all()) {
      const id=`${row.edition_year}/${row.team_id}`;
      if(!this.squadRoles.has(id)) this.squadRoles.set(id,new Map());
      this.squadRoles.get(id).set(row.role,row.n);
    }
    this.teams = [...new Map(this.squads.map(s => [s.team_id,s])).values()]
      .sort((a,b)=>a.team_name.localeCompare(b.team_name) || a.team_id.localeCompare(b.team_id));
    this.stats = this.db.prepare(`
      SELECT count(*) cardsCount,count(DISTINCT player_id) playersCount,
             (SELECT count(*) FROM matches WHERE status NOT IN ('not_played','scheduled')) matchesCount
      FROM player_editions
    `).get();
  }

  roster(squad) {
    if (!this.cache.has(squad.squad_id)) {
      if (this.cache.size >= 180) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(squad.squad_id,this.cards.all(squad.edition_year,squad.team_id).map(row => card(row,this.code)).sort((a,b) => b.ovr-a.ovr));
    }
    return this.cache.get(squad.squad_id);
  }

  findCard(id) {
    const [c,y,t,p,...rest] = id.split('/');
    if (rest.length || c!==this.code || !/^\d{4}$/.test(y ?? '') || !t || !p) return null;
    const row=this.oneCard.get(+y,t,p);
    return row ? card(row,this.code) : null;
  }

  historicalClub(squad) {
    return this.clubHistory?.get(squad.edition_year,squad.team_id);
  }

  tactics(squad) {
    const row=(this.clubTactics??this.nationalTactics)?.get(squad.edition_year,squad.team_id);
    return row ? {...row,formation_counts:JSON.parse(row.formation_counts),
      ...(this.international&&{playstyles:JSON.parse(row.playstyles)})} : null;
  }

  compatibility(squad, formations=FORMATIONS) {
    const candidates=Object.values(formations).filter(f=>this.coversRoles(squad,f.slots));
    if(!candidates.length) return [];
    const cards=this.roster(squad);
    return candidates.filter(f=>assignRoles(f.slots,cards).every(Boolean)).map(f=>f.formation);
  }

  hasRole(squad,slot) {
    const counts=this.squadRoles.get(`${squad.edition_year}/${squad.team_id}`);
    return slotPositions(slot.role).some(role=>(counts?.get(role)??0)>0) ||
      (!this.squadRoles.size&&squad[roles[slot.line]]>0);
  }

  coversRoles(squad,slots) {
    const counts=this.squadRoles.get(`${squad.edition_year}/${squad.team_id}`);
    if(!counts) return slots.every(slot=>this.hasRole(squad,slot));
    return [...Map.groupBy(slots,slot=>slot.role)].every(([role,group])=>
      slotPositions(role).reduce((total,position)=>total+(counts.get(position)??0),0)>=group.length);
  }

  chem(a,b) {
    if (a.player_id===b.player_id) return null;
    const [x,y] = [a.player_id,b.player_id].sort();
    const same = a.squad_id===b.squad_id && this.editionLink.get(a.edition_year,a.team_id,x,y)?.shared_matches;
    const sharedMatches = same || this.link.get(x,y)?.shared_matches || 0;
    return sharedMatches ? {sharedMatches, tier:same?'edition':'career'} : null;
  }

  overview(collected) {
    const config = COMPETITIONS_META[this.code];
    return {competition:this.code,name:config.name,shortName:config.shortName,tagline:'Draft a cross-era XI and compete for the trophy.',
      perfectScoreTarget:config.perfectScore,formatSummary:config.formatHint,editionsCount:this.editions.length,
      yearRange:[this.editions.at(-1).edition_year,this.editions[0].edition_year], teamsCount:this.teams.length,
      squadsCount:this.squads.length,...this.stats,iconicCodes:this.code==='ucl'?['RMA','MIL','BAY','LIV']:['BRA','ARG','FRA','DEU'],
      albumCollected:collected,albumTotal:this.teams.length};
  }
}
