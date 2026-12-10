import { existsSync, readFileSync } from 'node:fs';
import { FORMATIONS } from '../../../../frontend/src/config/brand.ts';
import { normalize } from '../../db/catalog.mjs';
import * as engine from './football-engine.mjs';
import { historicalProfile } from './historical-profiles.mjs';

const archivedPosition = { DM:'CDM', AM:'CAM' };
const fallbackPosition = { GK:'GK', DF:'CB', MF:'CM', FW:'ST' };
export const formations = Object.fromEntries(Object.entries(FORMATIONS).map(([id, formation]) =>
  [id, formation.slots.map(slot => ({ pos: archivedPosition[slot.role] ?? slot.role, x: slot.x, y: 100 - slot.y }))]));
const historicalShapes = {
  '2-3-5':[
    ['GK',50,8],['RB',69,25],['LB',31,25],['CM',73,46],['CDM',50,43],['CM',27,46],
    ['RW',88,69],['CF',69,73],['ST',50,83],['CF',31,73],['LW',12,69],
  ],
  '3-2-2-3':[
    ['GK',50,8],['RB',74,26],['CB',50,23],['LB',26,26],['CDM',63,44],['CDM',37,44],
    ['CAM',64,62],['CAM',36,62],['RW',82,79],['ST',50,85],['LW',18,79],
  ],
  '3-2-5':[
    ['GK',50,8],['RB',73,28],['CB',50,23],['LB',27,28],['CDM',65,45],['CDM',35,45],
    ['RW',88,69],['CF',68,73],['ST',50,82],['CF',32,73],['LW',12,69],
  ],
};
export const historicalFormations = {...formations,...Object.fromEntries(Object.entries(historicalShapes)
  .map(([id,slots])=>[id,slots.map(([pos,x,y])=>({pos,x,y}))]))};
const stored = JSON.parse(readFileSync(new URL('../../../db/reference/engine-calibration.json', import.meta.url), 'utf8'));
const domesticPath = new URL('../../../db/reference/league-era-calibration.json', import.meta.url);
const earlierPath = new URL('../../../db/reference/early-league-calibration.json', import.meta.url);
const earlier=existsSync(earlierPath)?JSON.parse(readFileSync(earlierPath,'utf8')):{};
const domestic = existsSync(domesticPath) ? JSON.parse(readFileSync(domesticPath,'utf8')) : {};
export const PRESET_NAMES = ['realistic','skillful','arcade','mastermind'];
const difficulty = {
  realistic:{}, skillful:{skill:1.4,surprise:0.7,tactics:1.8},
  arcade:{skill:1.9,surprise:0.5,tactics:2.6},
  mastermind:{skill:2.4,surprise:0.4,tactics:4,chemistry:2},
};
export const engineCompetition = code => code === 'worldcup' ? 'worldCup' : code;
export function engineConfig(competition, preset = 'realistic', calibration = stored, editionYear) {
  const historical = calibration===stored&&earlier[competition]?.[editionYear];
  const domesticProfile = calibration===stored ? domestic[competition] : undefined;
  const local = historical ? {} : domesticProfile ?? calibration[competition] ?? calibration.ucl ?? {};
  const season = historical || local.editions?.[editionYear];
  return engine.tuneConfig(difficulty[preset], {
    ...engine.CONFIG, formations:editionYear&&editionYear<2013?historicalFormations:formations,
    chem: {...engine.CONFIG.chem, neutral:season?.chemNeutral ?? local.chemNeutral ?? engine.CONFIG.chem.neutral,
      sharedSeasonWeight:recordedSeasonWeight},
    ratings: {...engine.CONFIG.ratings, styleBase:season?.styleBase ?? local.styleBase ?? engine.CONFIG.ratings.styleBase},
    match: {...engine.CONFIG.match, ...calibration[competition]?.match, ...season?.match},
    competition: season?.competition ?? (calibration[competition]?.goals ? {goals:calibration[competition].goals} : undefined),
  });
}

const tactics = {
  ultra_low_block:'ultraLowBlock', catenaccio:'catenaccio', low_block:'lowBlock', long_ball_counter:'longBallCounter',
  mid_block:'adaptiveMidBlock', short_ball_counter:'shortBallCounter', wide_build_up:'wideBuildUp',
  tiki_taka:'tikiTaka', vertical_possession:'verticalPossession', wing_play:'wingPlay',
  high_line:'highLine', gegenpress:'gegenpress', all_out:'allOutAttack',
};
export const appPlaystyle = Object.fromEntries(Object.entries(tactics).map(([app, core]) => [core, app]));
export const appMindset = {ultraDefensive:'ultra_defensive', defensive:'defensive', balanced:'balanced',
  attacking:'attacking', ultraAttacking:'ultra_attacking'};
export const engineTactics = (mindset, playstyle) => ({
  mindset: mindset === 'ultra_defensive' ? 'ultraDefensive' : mindset === 'ultra_attacking' ? 'ultraAttacking' : mindset,
  playstyle:tactics[playstyle],
});

const archiveIndices = new WeakMap();
const nameKeys = row => /^\d{4}-\d{2}-\d{2}$/.test(row.date_of_birth) ?
  [...new Set([row.player_name, ...JSON.parse(row.aliases)].map(normalize).filter(Boolean))]
    .map(name => row.date_of_birth + '|' + name) : [];

export function prepareHistories(archives) {
  const reference = new Map();
  const history = new Map();
  const cupHistory = new Map();
  const transfermarkt = new Map();
  const clubAliases = new Map();
  for (const archive of archives) {
    const people = new Map();
    for (const row of archive.db.prepare('SELECT player_id, player_name, date_of_birth, aliases FROM players ORDER BY player_id').iterate()) {
      people.set(row.player_id, nameKeys(row));
    }
    const localKeys = new Map();
    for (const [id, names] of people) for (const key of names) {
      localKeys.set(key, localKeys.has(key) ? null : id);
    }
    const ids = new Map();
    const claimed = new Set();
    for (const [id, names] of people) {
      const keys = names.filter(key => localKeys.get(key) === id);
      const suggestions = new Set(keys.map(key => reference.get(key)).filter(Boolean));
      const candidate = suggestions.size === 1 ? [...suggestions][0] : null;
      const sourceId = id.startsWith('tm:') ? id : null;
      const canonical = transfermarkt.get(sourceId) ?? (candidate && !claimed.has(candidate) ? candidate : sourceId ?? archive.code + '|' + id);
      if(sourceId) transfermarkt.set(sourceId,canonical);
      claimed.add(canonical);
      ids.set(id, canonical);
      for (const key of keys) {
        if (!reference.has(key)) reference.set(key, canonical);
        else if (reference.get(key) !== canonical) reference.set(key, null);
      }
    }

    const nat = archive.code === 'worldcup';
    const memberships = archive.db.prepare(`
      SELECT e.player_id,e.team_id,e.edition_year,t.team_name,t.country_code
      FROM player_editions e JOIN teams t USING(team_id)
      WHERE e.appearances>0 OR e.starts>0 ORDER BY e.edition_year,e.team_id,e.player_id`);
    const teams = new Map();
    const compact = name=>normalize(name).replaceAll(' ','');
    for(const row of archive.db.prepare('SELECT team_id,team_name,country_code,aliases FROM teams').iterate()) {
      const prefix='club|'+row.country_code+'|';
      const canonical=prefix+normalize(row.team_name);
      const matches=new Set([row.team_name,...JSON.parse(row.aliases)].map(name=>clubAliases.get(prefix+compact(name))).filter(Boolean));
      const team=nat?'nation|'+row.team_id:matches.size===1?[...matches][0]:canonical;
      teams.set(row.team_id,team);
      if(!nat) for(const name of [row.team_name,...JSON.parse(row.aliases)]) {
        const key=prefix+compact(name);
        if(!clubAliases.has(key)) clubAliases.set(key,team);
        else if(clubAliases.get(key)!==team) clubAliases.set(key,null);
      }
    }
    if(archive.clubTactics) {
      if(archive.historical) archive.historyCoverage=new Map(archive.db.prepare('SELECT edition_year,evidence FROM historical_editions').all()
        .map(row=>[row.edition_year,row.evidence]));
      archive.domesticPair=archive.db.prepare(`
        SELECT shared_matches,overlap_unresolved_matches FROM edition_chemistry_links
        WHERE edition_year=? AND team_id=? AND player_a=? AND player_b=?`);
    }
    if(!archive.clubTactics) {
      archive.cupCoverage=new Set(archive.db.prepare(
        'SELECT edition_year,team_id FROM edition_teams WHERE complete_timelines < played_matches'
      ).all().map(row=>row.edition_year+'|'+row.team_id));
      archive.cupPair=archive.db.prepare(`
        SELECT shared_matches,overlap_unresolved_matches FROM edition_chemistry_links
        WHERE edition_year=? AND team_id=? AND player_a=? AND player_b=?`);
      // Interval keys carry a period prefix. Bound the clock overlap by each
      // player's recorded duration and the length of a regulation match.
      archive.cupOverlap=archive.db.prepare(`
        SELECT coalesce(sum(max(0,min(5400,a.duration_seconds,b.duration_seconds,
          min(a.interval_end,b.interval_end)%100000-max(a.interval_start,b.interval_start)%100000
        ))),0) seconds
        FROM appearances a
        JOIN appearances b ON b.match_id=a.match_id AND b.team_id=a.team_id
        JOIN matches m ON m.match_id=a.match_id
        JOIN match_sides side ON side.match_id=a.match_id AND side.team_id=a.team_id
        WHERE m.edition_year=? AND a.team_id=? AND a.player_id=? AND b.player_id=?
          AND side.timeline_coverage='timeline' AND m.status='played'`);
    }
    for (const row of memberships.iterate()) {
      const team = teams.get(row.team_id);
      const pid = ids.get(row.player_id) ?? archive.code + '|' + row.player_id;
      if (!history.has(pid)) history.set(pid, new Map());
      const key=team+'|'+row.edition_year;
      const existing=history.get(pid).get(key);
      const evidence={archive,club:row.team_id,player:row.player_id};
      const domestic=archive.clubTactics?evidence:existing?.domestic;
      const cup=archive.cupPair?evidence:existing?.cup;
      history.get(pid).set(key,{team,year:row.edition_year,nat,domestic,cup});
      if(!archive.clubTactics) {
        if(!cupHistory.has(pid)) cupHistory.set(pid,new Map());
        const original=nat?'nation|'+row.team_id:'club|'+row.country_code+'|'+normalize(row.team_name);
        cupHistory.get(pid).set(original+'|'+row.edition_year,{team:original,year:row.edition_year,nat,cup});
      }
    }
    archiveIndices.set(archive, {ids,history:archive.clubTactics?history:cupHistory});
  }
  for(const entriesByPlayer of [history,cupHistory])
    for(const [pid,entries] of entriesByPlayer) entriesByPlayer.set(pid,[...entries.values()]);
}

const sharedWeights = new WeakMap();
function observedWeight(year, x, y) {
  if(!x||!y||x.archive!==y.archive||x.club!==y.club) return undefined;
  const [lo,hi]=x.player<y.player?[x,y]:[y,x];
  if(!sharedWeights.has(lo)) sharedWeights.set(lo,new WeakMap());
  const weights=sharedWeights.get(lo);
  if(!weights.has(hi)) {
    const {archive,club,player}=lo;
    if(archive.domesticPair) {
      const pair=archive.domesticPair.get(year,club,player,hi.player);
      weights.set(hi,pair?Math.min(1,Math.sqrt((pair.shared_matches+0.15*pair.overlap_unresolved_matches)/24)):
        archive.historyCoverage?.get(year)==='rosters' ? .28:0);
    } else {
      const pair=archive.cupPair.get(year,club,player,hi.player);
      const seconds=pair?.shared_matches ? archive.cupOverlap.get(year,club,player,hi.player).seconds : 0;
      const matches=seconds/5400+(pair?.overlap_unresolved_matches??0)*0.15;
      const national=archive.code==='worldcup';
      const sparse=archive.cupCoverage.has(year+'|'+club);
      weights.set(hi,pair ? Math.min(national?2.25:1.6,matches/(national?3.5:4.5)) : sparse ? .16 : 0);
    }
  }
  return weights.get(hi);
}

function recordedSeasonWeight(a, b, first, second) {
  const domestic=observedWeight(first.year,first.domestic,second.domestic);
  const cup=observedWeight(first.year,first.cup,second.cup);
  // Overlapping sources describe one season of familiarity.
  if(domestic!==undefined||cup!==undefined) return Math.max(domestic??0,cup??0);
  return 1;
}

function rolesFor(card, pos) {
  if (pos[0] === 'GK') return ['keeper'];
  const first = engine.ROLE_BY_POS[pos[0]];
  const score = (...names) => names.reduce((sum, name) => sum + (card[name] ?? card.ovr), 0) / names.length - card.ovr;
  const options = [['creator', score('passing','dribbling')], ['builder', score('passing','defending')],
    ['winner', score('defending','physicality')], ['runner', score('pace','physicality')],
    ['wide', score('pace','dribbling')], ['finisher', score('shooting')],
    ['target', score('shooting','physicality')], ['stopper', score('defending')]];
  const eligible = new Set(pos.map(role => engine.ROLE_BY_POS[role]));
  if (pos.some(role => ['CM','CAM','CF','RW','LW'].includes(role))) eligible.add('creator');
  if (pos.some(role => ['CDM','CM','CB','RB','LB'].includes(role))) eligible.add('builder');
  if (pos.some(role => ['ST','CF'].includes(role))) eligible.add('target');
  if (pos.some(role => ['RB','LB','RWB','LWB','CM','RM','LM','RW','LW'].includes(role))) eligible.add('runner');
  return [...new Set([first,...options.filter(([role,value]) => value >= 3 && eligible.has(role))
    .sort((a,b) => b[1]-a[1]).map(([role]) => role)])].slice(0,3);
}

export function engineCard(archive, card) {
  if (!archiveIndices.has(archive)) prepareHistories([archive]);
  const {ids,history} = archiveIndices.get(archive);
  const pid = ids.get(card.player_id) ?? archive.code + '|' + card.player_id;
  const mapped = (card.positions ?? card.detailed_positions ?? []).map(role => archivedPosition[role] ?? role)
    .filter(role => Object.hasOwn(engine.LINE, role));
  const pos = mapped.length ? [...new Set(mapped)] : [fallbackPosition[card.position] ?? 'CM'];
  return {id:card.card_id, pid, name:card.player_name, year:card.edition_year,
    ovr:card.ovr,pos,roles:rolesFor(card,pos),shooting:card.shooting,passing:card.passing,
    nation:card.nationality_code && !['UNK','FIFA'].includes(card.nationality_code) ? card.nationality_code : undefined,
    school:archive.clubTactics?undefined:historicalProfile(card.team_code,card.edition_year)?.school,history:history.get(pid) ?? []};
}

export const engineTeam = (archive, name, formation, slots, mindset, playstyle, matchesTogether = 0) => ({
  name,formation,players:slots.map(slot => slot.card && engineCard(archive,slot.card)),
  ...engineTactics(mindset,playstyle),matchesTogether,
});
