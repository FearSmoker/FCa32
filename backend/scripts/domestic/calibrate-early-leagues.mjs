import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Archive } from '../../src/db/catalog.mjs';
import { loadLeagues, selectLeagueEdition } from '../../src/db/leagues.mjs';
import { engineConfig, prepareHistories } from '../../src/game/engine/adapter.mjs';
import { calibrateToPool, simulateLeague } from '../../src/game/engine/football-engine.mjs';
import { historicalClubTeam, legacyLeagueConfig } from '../../src/game/historical-clubs.mjs';
import { historicalSchedule } from '../../src/game/tournament.mjs';

const {values:options}=parseArgs({options:{write:{type:'boolean'},editions:{type:'string'}}});
const output=new URL('../../db/reference/early-league-calibration.json',import.meta.url);
const selection=options.editions ? JSON.parse(readFileSync(options.editions,'utf8')) : null;
const ucl=new Archive('ucl');
const leagues=[...loadLeagues(ucl).values()].filter(league=>league.editions);
prepareHistories([ucl,new Archive('worldcup'),...leagues.map(league=>league.archive)]);
const rounded=value=>Number(value.toFixed(4));
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
const report=selection ? JSON.parse(readFileSync(output,'utf8')) : {};

function sample(plans,edition,schedule,entry,seeds) {
  const {id,competition,editionYear}=edition;
  const calibration={[competition]:{editions:{[editionYear]:entry}}};
  const cfg=engineConfig(competition,'realistic',calibration,editionYear);
  let games=0,home=0,away=0,draws=0;
  for(const part of seeds) {
    const outcome=simulateLeague(plans,{competition,cfg,schedule,seed:[id,editionYear,part].join('|')});
    for(const {score:[h,a]} of outcome.fixtures) {
      games++;
      home+=h;
      away+=a;
      draws+=Number(h===a);
    }
  }
  return {games,goals:rounded((home+away)/games),draws:rounded(draws/games),homeShare:rounded(home/(home+away))};
}

for(const league of leagues) {
  const entries=report[league.competition]??={};
  let fitted=0;
  for(const e of [...league.editions.values()].filter(edition=>edition.historical||edition.inProgress).reverse()) {
    if(selection&&!Object.hasOwn(selection[league.id]??{},e.editionYear)) continue;
    const edition=selectLeagueEdition(league,e.editionYear);
    const clubs=e.pool.map(squad=>historicalClubTeam(league.archive,squad));
    const plans=clubs.map(club=>club.plan);
    const schedule=historicalSchedule(edition,clubs,{playedOnly:e.inProgress});
    const historical={games:e.matches,goals:rounded(e.goalsPerMatch),draws:rounded(e.drawRate),
      homeShare:rounded(e.homeGoals/e.goalsPerMatch)};
    const base=legacyLeagueConfig(engineConfig(league.competition,'realistic',{},e.editionYear),edition);
    const draftable=clubs.filter(club=>!club.clubOnly&&!club.partialRoster).map(club=>club.plan);
    const neutral=draftable.length>=Math.ceil(clubs.length*.8)
      ? calibrateToPool(draftable,{cfg:base})
      : null;
    const entry={historical,competition:{...base.competition},
      match:{tied:base.match.tied,kAttackDefence:.034,kMidfield:.015,formSd:2.6,wildChance:.075,leading:.955,trailing:1.135}};
    if(neutral) {
      entry.chemNeutral=neutral.chemNeutral;
      entry.styleBase=Object.fromEntries(Object.entries(neutral.styleBase).map(([key,value])=>[key,rounded(value)]));
      entry.rosterSamples=draftable.length;
    }
    const adjust=(simulated,weight)=>{
      entry.competition.goals*=clamp(historical.goals/simulated.goals,.70,1.40)**weight;
      const home=clamp(entry.competition.home/2+weight*(historical.homeShare-simulated.homeShare),.44,.80);
      entry.competition.home=2*home;
      entry.competition.away=2*(1-home);
      entry.match.tied=clamp(entry.match.tied+2*weight*(simulated.draws-historical.draws),.58,1.24);
    };
    adjust(sample(plans,edition,schedule,entry,['fit-a','fit-b']),.88);
    adjust(sample(plans,edition,schedule,entry,['fit-c','fit-d']),.46);
    for(const values of [entry.competition,entry.match]) {
      for(const key of Object.keys(values)) values[key]=rounded(values[key]);
    }
    entry.holdout=sample(plans,edition,schedule,entry,['holdout-a','holdout-b','holdout-c']);
    entries[e.editionYear]=entry;
    fitted++;
  }
  console.log(league.name,fitted,'historical and in-progress editions fitted');
}

if(options.write) {
  writeFileSync(output,JSON.stringify(report,null,2)+'\n');
}
