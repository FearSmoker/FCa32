import { writeFileSync } from 'node:fs';
import { Archive } from '../../src/db/catalog.mjs';
import { loadLeagues, selectLeagueEdition } from '../../src/db/leagues.mjs';
import { engineConfig, engineTeam, prepareHistories } from '../../src/game/engine/adapter.mjs';
import { COMPETITIONS, calibrateToPool, simulateLeague } from '../../src/game/engine/football-engine.mjs';
import { aiTeam, filledSlots, rng, shuffle } from '../../src/game/simulation.mjs';
import { historicalSchedule } from '../../src/game/tournament.mjs';
import { FORMATIONS } from '../../../frontend/src/config/brand.ts';

const worldcup = new Archive('worldcup'), ucl = new Archive('ucl');
const leagues = [...loadLeagues(ucl).values()].filter(league=>league.editions);
const archives = [ucl,worldcup,...leagues.map(league=>league.archive)];
prepareHistories(archives);
const rounded = value => Number(value.toFixed(4));
const clamp = (value,min,max)=>Math.max(min,Math.min(max,value));
const want = process.argv.find(arg=>arg.startsWith('--league='))?.slice(9);
const replicates = 3;

function summarize(simulations, stop) {
  let draws=0, home=0, away=0, shots=0, onTarget=0, n=0, titles=0, pointSpread=0;
  for(const season of simulations) {
    titles+=Number(season.table[0].i===stop);
    pointSpread+=season.table[0].Pts/season.table[0].P-season.table.at(-1).Pts/season.table.at(-1).P;
    for(const fixture of season.fixtures) {
      const [h,a]=fixture.score;
      home+=h;away+=a;draws+=Number(h===a);n++;
      shots+=fixture.shots[0]+fixture.shots[1];
      onTarget+=fixture.shotsOnTarget[0]+fixture.shotsOnTarget[1];
    }
  }
  return {games:n,goals:rounded((home+away)/n),draws:rounded(draws/n),
    homeShare:rounded(home/(home+away)),shots:rounded(shots/n),onTarget:rounded(onTarget/n),
    historicalChampionShare:rounded(titles/simulations.length),pointSpread:rounded(pointSpread/simulations.length)};
}

function sampleDrafts(league) {
  const formations=Object.values(FORMATIONS);
  const random=rng('domestic-drafts-v1|'+league.id);
  return [...league.editions.values()].filter(season=>!season.historical&&!season.inProgress).flatMap(season=>{
    const rosters=season.pool.map(squad=>league.archive.roster(squad));
    return Array.from({length:40},(_,i)=>{
      const {formation}=formations[i%formations.length];
      const cards=rosters.flatMap(roster=>shuffle(roster,random).slice(0,7));
      let slots=filledSlots(formation,cards);
      if(!slots.every(slot=>slot.card)) slots=filledSlots(formation,shuffle(rosters.flat(),random));
      if(!slots.every(slot=>slot.card)) throw new Error('Could not calibrate '+league.name+' '+season.edition+' '+formation);
      return engineTeam(league.archive,'League draft',formation,slots,'balanced','mid_block');
    });
  });
}

const report={};
for(const league of leagues) {
  if(want&&want!==league.id) continue;
  const {archive,competition}=league;
  const profile={editions:{}};
  const drafts=sampleDrafts(league);
  const fitted=calibrateToPool(drafts,{cfg:engineConfig(competition,'realistic',{},league.editionYear)});
  profile.chemNeutral=rounded(fitted.chemNeutral);
  profile.styleBase=Object.fromEntries(Object.entries(fitted.styleBase).map(([key,value])=>[key,rounded(value)]));
  profile.drafts=drafts.length;
  console.log(league.name, 'chemistry neutral', profile.chemNeutral);
  for(const e of league.editions.values()) {
    if(e.historical||e.inProgress) continue;
    const edition=selectLeagueEdition(league,e.editionYear);
    const clubs=e.pool.map(squad=>aiTeam(archive,squad));
    if(clubs.some(team=>!team)) throw new Error('A historical club does not have a playable XI in '+league.id+' '+e.edition);
    const schedule=historicalSchedule(edition,clubs);
    const champion=clubs.findIndex(club=>club.name===e.champion);
    const realShots=archive.db.prepare(`SELECT avg(home_shots+away_shots) attempts,
      avg(home_on_target+away_on_target) target,avg(played_home_goals+played_away_goals) goals
      FROM matches WHERE edition_year=? AND home_shots IS NOT NULL`).get(e.editionYear);
    const spread=archive.db.prepare(`SELECT max(1.0*points/played_matches)-min(1.0*points/played_matches) n
      FROM edition_teams WHERE edition_year=?`).get(e.editionYear).n;
    const historic={games:e.matches,goals:rounded(e.goalsPerMatch),draws:rounded(e.drawRate),
      homeShare:rounded(e.homeGoals/e.goalsPerMatch),shots:rounded(realShots.attempts),onTarget:rounded(realShots.target),pointSpread:rounded(spread)};
    const homeShare=historic.homeShare;
    const conversion=clamp((realShots.goals-.21)/(realShots.attempts-.26),.075,.18);
    const entry={competition:{goals:COMPETITIONS[competition].goals,home:homeShare*2,away:(1-homeShare)*2},
      match:{kAttackDefence:.038,kMidfield:.017,formSd:2.5,wildChance:.075,leading:.955,trailing:1.135,tied:.92,
        shotConversion:conversion,shotOnTarget:clamp((realShots.target-.23)/(realShots.attempts-.26),.25,.46)}};
    profile.editions[e.editionYear]=entry;

    function sample(part, count=replicates) {
      const cfg=engineConfig(competition,'realistic',{[competition]:profile},e.editionYear);
      return summarize(Array.from({length:count},(_,i)=>simulateLeague(clubs.map(club=>club.plan),{
        competition,cfg,schedule,seed:[league.id,e.editionYear,part,i].join('|'),
      })),champion);
    }
    const initial=sample('fit-a');
    const adjust = (from, influence) => {
      entry.competition.goals*=clamp(historic.goals/from.goals,.78,1.24)**influence;
      const newHome=clamp(entry.competition.home/2 + (historic.homeShare-from.homeShare)*influence,.45,.67);
      entry.competition.home=2*newHome;
      entry.competition.away=2*(1-newHome);
      entry.match.tied=clamp(entry.match.tied+(from.draws-historic.draws)*3*influence,.64,1.18);
      const spread=clamp(historic.pointSpread/from.pointSpread,.75,1.25);
      entry.match.kAttackDefence*=spread**(.70*influence);
      entry.match.kMidfield*=spread**(.48*influence);
    };
    adjust(initial,.86);
    const fitted=sample('fit-b');
    adjust(fitted,.40);
    for(const field of ['competition','match']) {
      for(const key of Object.keys(entry[field])) entry[field][key]=rounded(entry[field][key]);
    }
    entry.historical=historic;
    entry.holdout=sample('unseen',6);
    console.log(e.edition, JSON.stringify({historic,holdout:entry.holdout}));
  }
  report[competition]=profile;
}
if(process.argv.includes('--write')) {
  if(want) throw new Error('Write the calibration for all five leagues together.');
  writeFileSync(new URL('../../db/reference/league-era-calibration.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
}
for(const archive of archives) archive.db.close();
