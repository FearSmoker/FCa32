import { FORMATIONS, LEGACY_FORMATIONS } from '../../../frontend/src/config/brand.ts';
import { assignRoles } from './positions.mjs';
import { appMindset, appPlaystyle, engineCompetition, engineConfig, engineTactics } from './engine/adapter.mjs';
import { adviseTactics, autoArrange, predict } from './engine/football-engine.mjs';
import { archivedAiTactics } from './engine/historical-ai-tactics.mjs';
import { fixturePlans, makeTeam, opponentRangePool, opponents, OpponentPoolError, rng, shuffle, simulateMatch } from './simulation.mjs';
import { historicalClubTeam, legacyLeagueConfig, managedHistoricalClubTeam } from './historical-clubs.mjs';

const archiveOutcomes=new WeakMap();
export function historicalOutcomes(archive,mindset,playstyle) {
  let stored=archiveOutcomes.get(archive);
  if(!stored) {
    const scores=archive.historical?['played_home_goals','played_away_goals']:['home_goals','away_goals'];
    const [home,away]=scores;
    const played="status NOT IN ('not_played','scheduled','abandoned','cancelled')";
    const baseline=archive.db.prepare(`SELECT count(*) matches,
      sum(${home}=${away}) draws FROM matches WHERE ${played}`).get();
    const draws=baseline.draws??0;
    const aggregate={matches:baseline.matches*2,wins:baseline.matches-draws,losses:baseline.matches-draws,draws:draws*2};
    const profiles=new Map();
    if(archive.clubTactics||archive.international) {
      const tacticsTable=archive.international?'national_tactics':'club_tactics';
      const evidenceType=archive.international?'documented_tactical_profile':'documented_coach_season';
      const sql=`WITH sides AS (
        SELECT edition_year,home_team_id team_id,${home} gf,${away} ga FROM matches WHERE ${played}
        UNION ALL
        SELECT edition_year,away_team_id team_id,${away} gf,${home} ga FROM matches WHERE ${played}
      ) SELECT mindset,playstyle,count(*) matches,sum(gf>ga) wins,sum(gf=ga) draws,sum(gf<ga) losses
        FROM sides JOIN ${tacticsTable} USING(edition_year,team_id)
        WHERE evidence_type=? GROUP BY mindset,playstyle`;
      for(const profile of archive.db.prepare(sql).all(evidenceType)) profiles.set(profile.mindset+'|'+profile.playstyle,profile);
    }
    stored={aggregate,profiles};
    archiveOutcomes.set(archive,stored);
  }
  return {aggregate:stored.aggregate,profile:stored.profiles.get(mindset+'|'+playstyle)};
}

export function practiceFixture(archive, draft, league, useLegacyChemistry=false, engineVersion) {
  const {sessionId,teamName,featuredSquad,formation,slots,style,playstyle}=draft;
  const seed=draft.seed+'|practice', id='friendly';
  const competition=draft.engineCompetition??engineCompetition(archive.code);
  const range=draft.aiOpponentRange;
  const editionYear=draft.season?.editionYear??(archive.international&&range?.from===range?.to ? range?.from : undefined);
  const base=engineConfig(competition,draft.simulationPreset,undefined,editionYear,engineVersion);
  const cfg=league?legacyLeagueConfig(base,league):base;
  cfg.useLegacyChemistry=useLegacyChemistry;
  const historical=archive.international&&draft.aiTacticsSource==='historical';
  const historicalOptions={legacyTactics:cfg.legacyTactics};
  const home=draft.historicalClub?managedHistoricalClubTeam(archive,draft,cfg):
    makeTeam(archive,{id:sessionId,name:teamName,code:featuredSquad.team_code,
    country:featuredSquad.country_code,edition:'Draft XI',formation,matchesTogether:draft.seasonCarry?.matchesTogether},
    slots,style,playstyle);
  let away;
  if(draft.aiOpponentRange) {
    [away]=opponents(archive,1,new Set([featuredSquad.team_id]),rng(seed),opponentRangePool(archive,draft.aiOpponentRange),
      {custom:true,makeOpponent:league?historicalClubTeam:undefined,...historicalOptions});
    if(!away) throw new OpponentPoolError('The AI opponent range contains no eligible rival squads for this friendly.');
  } else if(league?.fixtures) {
    const clubs=shuffle(league.pool.filter(squad=>squad.team_id!==featuredSquad.team_id),rng(seed));
    for(const squad of clubs) {
      away=historicalClubTeam(archive,squad,historicalOptions);
      if(away) break;
    }
  }
  const initialPool=draft.season?.editionYear?archive.squads.filter(squad=>squad.edition_year===draft.season.editionYear):undefined;
  away??=opponents(archive,1,new Set([featuredSquad.team_id]),rng(seed),
    historical?(initialPool??archive.squads).filter(squad=>archivedAiTactics(archive,squad)):initialPool,historicalOptions)[0];
  const settings={id,seed,competition,cfg,neutral:true,decisive:false,historical,recordLiveStats:true};
  if(draft.historicalClub) {
    Object.assign(home.plan,engineTactics(style,playstyle));
    home.canAdapt=false;
  }
  const options=new Map([[formation,home.plan.players]]);
  const originals=slots.map(slot=>slot.card);
  for(const shape of Object.values(cfg.legacyTactics?LEGACY_FORMATIONS:FORMATIONS)) {
    if(shape.formation===formation) continue;
    if(draft.historicalClub) {
      options.set(shape.formation,autoArrange(home.plan.players,shape.formation,{cfg}));
      continue;
    }
    const assigned=assignRoles(shape.slots,originals);
    if(assigned.every(Boolean)) options.set(shape.formation,assigned.map(card=>home.plan.players[originals.indexOf(card)]));
  }
  const legal=[...options.keys()];
  cfg.arrange=(players,shape)=>players.every(player=>home.plan.players.includes(player))?options.get(shape):undefined;
  function withTactics(opening) {
    if(!opening) return home;
    const plan={...home.plan,...engineTactics(opening.style,opening.playstyle)};
    if(opening.formation!==formation) {
      plan.formation=opening.formation;
      plan.players=options.get(opening.formation);
    }
    return {...home,plan};
  }
  function odds(opening) {
    const [first,second]=fixturePlans(withTactics(opening),away,{...settings,seed:seed+'|'+id});
    const {homeWin,draw,awayWin}=predict(first.plan,second.plan,{...settings,n:600,seed:seed+'|forecast'});
    return {win:homeWin,draw,loss:awayWin};
  }

  return {
    opponent:{name:away.name,edition:away.edition},
    formations:legal,
    odds,
    scout() {
      const sides=fixturePlans(home,away,{...settings,seed:seed+'|'+id});
      const advice=adviseTactics(sides[0].plan,sides[1].plan,{competition,formations:legal,cfg,top:3,objective:'win'})
        .map(plan=>({...plan,mindset:appMindset[plan.mindset],playstyle:appPlaystyle[plan.playstyle]}));
      return {advice,odds:odds()};
    },
    play({interactive,openingTactics,halfTime}={}) {
      const result=simulateMatch(withTactics(openingTactics),away,{...settings,interactive,halfTime});
      if(halfTime?.formation&&result.pitch.home.lineup) {
        const players=options.get(halfTime.formation);
        result.pitch.home.lineup=cfg.formations[halfTime.formation].map((slot,index)=>({
          id:players[index]?.id,role:slot.pos==='CDM'?'DM':slot.pos==='CAM'?'AM':slot.pos,x:slot.x,y:100-slot.y,
        }));
      }
      return {...result,stageId:'FRIENDLY',stageLabel:'Friendly',roundLabel:'Tactics lab'};
    },
  };
}
