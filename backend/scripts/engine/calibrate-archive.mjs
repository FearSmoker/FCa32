import { readFileSync, writeFileSync } from 'node:fs';
import { Archive, completed } from '../../src/db/catalog.mjs';
import { loadLeagues } from '../../src/db/leagues.mjs';
import { engineCompetition, engineConfig, engineTeam, prepareHistories } from '../../src/game/engine/adapter.mjs';
import { aiTeam, opponents, rng, simulateMatch } from '../../src/game/simulation.mjs';
import { playsRole } from '../../src/game/positions.mjs';
import { COMPETITIONS, aiTactics, calibrateToPool, simulateLeague, teamRatings } from '../../src/game/engine/football-engine.mjs';
import { FORMATIONS } from '../../../frontend/src/config/brand.ts';

const amount = Number(process.env.FCA_CALIBRATION_TEAMS ?? 450);
if (!Number.isInteger(amount) || amount < 60) throw new Error('Use at least 60 calibration drafts.');
const archives = ['worldcup','ucl'].map(code => new Archive(code));
const leagues = loadLeagues(archives[1],[]);
const all = new Set([...archives,...Array.from(leagues.values(),league=>league.archive)]);
prepareHistories([...all]);
const select = (options, random) => options[Math.floor(random()*options.length)];
const three = value => Number(value.toFixed(3));
const profiles = {};
const sources = [...archives.map(archive=>({archive,competition:engineCompetition(archive.code)})),
  ...Array.from(leagues.values()).filter(league=>league.id!=='archive')];
const fittedPool = new Map();
for (const {archive,competition,id} of sources) {
  const squads = archive.squads.filter(completed);
  const draws = [];
  const managed = [];
  const random = rng('archive-calibration-v2|'+competition);
  const formations = Object.entries(FORMATIONS);
  for (let i=0;i<amount;i++) {
    const [formation, shape] = formations[i%formations.length];
    const used = new Set(), slots = [];
    for (const slot of shape.slots) {
      const sources = squads.filter(squad => archive.hasRole(squad,slot));
      let card;
      for (let j=0;j<80&&!card;j++) {
        const options = archive.roster(select(sources,random)).filter(candidate =>
          !used.has(candidate.player_id) && playsRole(candidate,slot));
        card=options[0];
      }
      if (!card) throw new Error('Could not complete a calibration draft for '+formation);
      slots.push({...slot,card});
      used.add(card.player_id);
    }
    const plan=engineTeam(archive,'Draft '+i,formation,slots,'balanced','mid_block');
    draws.push(plan);
    managed.push({id:'draft-'+i,name:plan.name,ovr:plan.players.reduce((n,p)=>n+p.ovr,0)/11,plan});
  }
  const cfg = engineConfig(competition,'realistic',{});
  const raw=calibrateToPool(draws,{cfg});
  const profile={chemNeutral:three(raw.chemNeutral),
    styleBase:Object.fromEntries(Object.entries(raw.styleBase).map(([key,value])=>[key,three(value)]))};
  const history=archive.db.prepare(`
    SELECT count(*) matches,avg(home_goals+away_goals) goals,avg(home_goals=away_goals) draws
    FROM matches JOIN editions USING(edition_year)
    WHERE edition_year>=2000 AND editions.status='completed' AND phase!='qualifying'
      AND matches.status='played' AND nominal_duration=90 AND home_goals IS NOT NULL AND away_goals IS NOT NULL
      AND CASE WHEN ? IS NULL THEN lower(stage) LIKE '%group stage%' OR lower(stage)='league phase'
        ELSE edition_year=? END`).get(id??null,id?squads[0].edition_year:null);
  if(!history.matches||!history.goals) throw new Error('No played regulation matches for '+competition);
  fittedPool.set(competition,{history,profile,draws});
  if(id) continue;
  const rivals=[];
  while(rivals.length<Math.min(amount,200)) {
    const squad=select(squads,random);
    const team=aiTeam(archive,squad);
    if(team) rivals.push(team);
  }
  const sample=(drafts,clubs)=>Array.from({length:1800},(_,i)=>[
    i%3===0?select(drafts,random):select(clubs,random),select(clubs,random)]);
  const fixtures=sample(managed.slice(0,amount*0.8),rivals.slice(0,160));
  const holdout=sample(managed.slice(amount*0.8),rivals.slice(Math.floor(rivals.length*0.8)));
  function measure(overrides,seed,fixturesToPlay=fixtures) {
    const cfg=engineConfig(competition,'realistic',{[competition]:{...profile,...overrides}});
    let goals=0,draws=0,reds=0,shots=0;
    for(const [i,[home,away]] of fixturesToPlay.entries()) {
      const match=simulateMatch(home,away,{id:String(i),seed,cfg,competition});
      goals+=match.homeGoals+match.awayGoals;
      draws+=Number(match.homeGoals===match.awayGoals);
      reds+=match.events.filter(event=>event.type==='red_card').length;
      shots+=match.metrics.home.chances+match.metrics.away.chances;
    }
    const n=fixturesToPlay.length;
    return {goals:three(goals/n),draws:three(draws/n),reds:three(reds/n),shots:three(shots/n)};
  }
  const initial=measure({},'fca-fit');
  profile.goals=COMPETITIONS[competition].goals;
  profile.goals=three(profile.goals*history.goals/initial.goals);
  profile.match={leading:.94,trailing:1.15};
  const fitted=measure(profile,'fca-fit-2');
  profile.goals=three(profile.goals*history.goals/fitted.goals);
  const report=measure(profile,'fca-holdout',holdout);
  profiles[competition]=profile;
  console.log(JSON.stringify({competition,drafts:draws.length,simulatedFixtures:fixtures.length,historical:history,initial,holdout:report,profile}));
}

for(const league of leagues.values()) {
  const {archive,competition,teamCount,legs}=league;
  const {history,profile,draws}=fittedPool.get(league.id==='archive'?'ucl':competition);
  const seasonProfile={chemNeutral:profile.chemNeutral,styleBase:profile.styleBase,
    match:{leading:0.95,trailing:1.17,...(league.id==='archive'?
      {kAttackDefence:0.036,kMidfield:0.016,formSd:2.6,wildChance:0.075}:{})},
    goals:COMPETITIONS[competition].goals};
  const groups=Array.from({length:48},(_,index)=>{
    const random=rng('calibration-league|'+competition+'|'+index);
    const clubs=opponents(archive,teamCount,new Set(),random).map(team=>team.plan);
    // Include a manager draft with the default balanced approach in every simulated season.
    clubs[0]=select(draws,random);
    return clubs;
  });
  function runSeasons(samples,seed) {
    const cfg=engineConfig(competition,'realistic',{[competition]:seasonProfile});
    let goals=0,draws=0,matches=0,favouriteTitles=0;
    for(const [i,clubs] of samples.entries()) {
      const random=rng(seed+'|'+i);
      const plans=clubs.map((club,j)=>j===0?club:aiTactics(club,club,competition,{cfg,blind:true,rng:random}));
      const ratings=plans.map(plan=>teamRatings(plan,competition,{cfg}).overall);
      const favourite=ratings.indexOf(Math.max(...ratings));
      const season=simulateLeague(plans,{competition,cfg,legs,seed:seed+'|'+i});
      favouriteTitles+=Number(season.table[0].i===favourite);
      for(const fixture of season.fixtures) {
        goals+=fixture.score[0]+fixture.score[1];
        draws+=Number(fixture.score[0]===fixture.score[1]);
        matches++;
      }
    }
    return {matches,goals:three(goals/matches),draws:three(draws/matches),favouriteTitles:three(favouriteTitles/samples.length)};
  }
  const initial=runSeasons(groups.slice(0,28),'season-fit');
  seasonProfile.goals=three(seasonProfile.goals*history.goals/initial.goals);
  const holdout=runSeasons(groups.slice(28),'season-holdout');
  profiles[competition]=seasonProfile;
  console.log(JSON.stringify({competition,seasons:groups.length,historical:history,initial,holdout,profile:seasonProfile}));
}
if(process.argv.includes('--write')) {
  const output = new URL('../../db/reference/engine-calibration.json', import.meta.url);
  const previous = JSON.parse(readFileSync(output, 'utf8'));
  for (const [competition, profile] of Object.entries(profiles)) {
    const historicalReplay = previous[competition]?.historicalReplay;
    if (historicalReplay) profile.historicalReplay = historicalReplay;
  }
  writeFileSync(output, JSON.stringify(profiles, null, 2) + '\n');
}
for(const archive of all) archive.db.close();
